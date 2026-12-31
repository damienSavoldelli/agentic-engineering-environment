// Pure conversion of supported native quota interfaces into budget-gate snapshots.
// No acquisition, authentication or network access happens here; identities are dropped.
import { createHash } from 'node:crypto';
import { normalizeSnapshot, resetIdentity } from './budget-gate.mjs';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const iso = ms => new Date(ms).toISOString();
// Window identity comes from the provider's declared duration, never from the field position.
const CODEX_WINDOWS = { 300: 'fiveHour', 10080: 'weekly' };

function epochSeconds(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`unreliable quota measurement: ${label} reset time unavailable`);
  return iso(value * 1000);
}

function percent(value, label, round) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`unreliable quota measurement: ${label} usage unavailable`);
  // Fractional readings round up so admission never under-counts consumption; values above 100 are exhausted.
  return Math.min(100, round ? Math.ceil(value) : value);
}

// Codex app-server `account/rateLimits/read` result (GetAccountRateLimitsResponse).
export function fromCodexRateLimits(result, capturedAt) {
  if (!object(result)) throw new Error('unreliable quota measurement: codex response unavailable');
  const bucket = object(result.rateLimitsByLimitId) && object(result.rateLimitsByLimitId.codex) ? result.rateLimitsByLimitId.codex : result.rateLimits;
  if (!object(bucket)) throw new Error('unreliable quota measurement: codex rate limits unavailable');
  const windows = {};
  for (const slot of ['primary', 'secondary']) {
    const w = bucket[slot];
    if (w == null) continue;
    const name = CODEX_WINDOWS[w.windowDurationMins];
    if (!name || windows[name]) throw new Error(`unreliable quota measurement: codex ${slot} window duration ${w.windowDurationMins ?? 'unknown'} unsupported`);
    if (!Number.isInteger(w.usedPercent)) throw new Error(`unreliable quota measurement: codex ${name} usage unavailable`);
    windows[name] = { usedPercent: percent(w.usedPercent, `codex ${name}`, false), resetsAt: epochSeconds(w.resetsAt, `codex ${name}`) };
  }
  if (!Object.keys(windows).length) throw new Error('unreliable quota measurement: codex reported no quota window');
  // Fail closed on any backend statement that ordinary included usage is not currently allowed.
  const limitReached = bucket.rateLimitReachedType != null || bucket.spendControlReached === true || result.ordinaryUsageAllowed === false;
  const snapshot = { provider: 'codex', source: 'native', capturedAt: iso(capturedAt), limitReached, windows };
  normalizeSnapshot(snapshot);
  return snapshot;
}

// Documented Claude Code status line input (`rate_limits.five_hour` / `seven_day`).
export function fromClaudeStatusline(input, capturedAt) {
  const limits = object(input) ? input.rate_limits : undefined;
  if (!object(limits)) throw new Error('unreliable quota measurement: claude rate_limits unavailable (subscriber session after a first response required)');
  const windows = {};
  for (const [field, name] of [['five_hour', 'fiveHour'], ['seven_day', 'weekly']]) {
    const w = limits[field];
    if (w == null) continue;
    if (!object(w)) throw new Error(`unreliable quota measurement: claude ${name} window invalid`);
    windows[name] = { usedPercent: percent(w.used_percentage, `claude ${name}`, true), resetsAt: epochSeconds(w.resets_at, `claude ${name}`) };
  }
  if (!Object.keys(windows).length) throw new Error('unreliable quota measurement: claude reported no subscription window');
  const snapshot = { provider: 'claude', source: 'native', capturedAt: iso(capturedAt), windows };
  normalizeSnapshot(snapshot);
  return snapshot;
}

// Owner-recorded display reading: explicit fallback, always labelled manual.
export function manualSnapshot(snapshot) {
  if (!object(snapshot) || (snapshot.source !== undefined && snapshot.source !== 'manual')) throw new Error('invalid manual snapshot: source must be manual');
  const manual = { ...snapshot, source: 'manual' };
  normalizeSnapshot(manual);
  return manual;
}

// Deterministic choice between a native acquisition and an explicit owner manual observation. The
// manual one is returned unchanged (source stays `manual`, so the policy decides whether it is
// accepted) only when it is for the same provider, not in the future, and newer than the native
// capture and not below the native reading of the same window (and native reports no reached limit), or
// when native acquisition failed. It is never converted into a native observation.
// INT-09Z-A3 (Z-12): the selection reason is part of the provenance (closed set, recorded in decisions).
export const SELECTION_REASONS = Object.freeze(['manual-absent', 'manual-selected', 'manual-not-newer', 'manual-below-native', 'native-limit-reached', 'native-unavailable']);
export function preferManualSelection({ native, manual, now }) {
  if (manual.capturedAt === undefined || Date.parse(manual.capturedAt) > now) throw new Error('invalid manual observation: capturedAt missing or in the future');
  if (native && native.provider !== manual.provider) throw new Error(`invalid manual observation: provider ${manual.provider} does not match native ${native.provider}`);
  if (!native) return { snapshot: manual, reason: 'native-unavailable' };
  if (!(Date.parse(manual.capturedAt) > Date.parse(native.capturedAt))) return { snapshot: native, reason: 'manual-not-newer' };
  if (native.limitReached === true) return { snapshot: native, reason: 'native-limit-reached' };
  // Conservative: a newer owner reading below the native reading of the same window is not used.
  const under = Object.entries(normalizeSnapshot(manual).windows).some(([name, w]) => {
    const n = normalizeSnapshot(native).windows[name];
    return n && resetIdentity(n.resetsAt, w.resetsAt, { approximate: true }) === 'same' && w.used < n.used;
  });
  return under ? { snapshot: native, reason: 'manual-below-native' } : { snapshot: manual, reason: 'manual-selected' };
}
export function preferManual(options) { return preferManualSelection(options).snapshot; }

const sameWindows =(a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

// Classifies a status line observation against the stored Claude snapshot. Store writes re-date the
// measurement, so only these classes are written:
//   new / changed / reset  the reading carries new information.
// Never written: unchanged (a repeated render of the same reading), response-unchanged (identical
// reading after a provider response: a response alone does not prove the rate-limit headers were
// refreshed, so freshness is not established and admission stays conservative), regressed (lower usage in the same
// window: another session's older state), older (a previous window), expired (a window whose reset
// time already passed at capture: the process still shows pre-reset state) and fewer windows.
export function claudeObservation(stored, observed, { responded = false } = {}) {
  const taken = Date.parse(observed.capturedAt);
  if (Object.values(observed.windows).some(w => !(Date.parse(w.resetsAt) > taken))) return 'expired';
  if (!stored) return 'new';
  if (!sameWindows(stored.windows, observed.windows)) {
    return taken > Date.parse(stored.capturedAt) && Object.keys(observed.windows).length >= Object.keys(stored.windows).length ? 'changed' : 'older';
  }
  let result = 'unchanged';
  for (const [name, w] of Object.entries(observed.windows)) {
    const before = stored.windows[name];
    const reset = Date.parse(w.resetsAt) - Date.parse(before.resetsAt);
    if (reset < 0) return 'older';
    if (reset > 0) { result = 'reset'; continue; }
    if (w.usedPercent < before.usedPercent) return 'regressed';
    if (w.usedPercent > before.usedPercent && result === 'unchanged') result = 'changed';
  }
  return result === 'unchanged' && responded ? 'response-unchanged' : result;
}

const WRITTEN = ['new', 'changed', 'reset'];
// Boolean form kept for existing callers: true iff the observation may replace the stored snapshot.
export function claudeStoreUpdate(stored, observed, options) {
  return WRITTEN.includes(claudeObservation(stored, observed, options));
}

// Response evidence from the documented status line input: the session's cumulative
// `cost.total_api_duration_ms` advances when a provider response completes. It is diagnostic only: a
// response may carry no rate-limit headers, so it never re-dates an unchanged reading (INT-08 integration).
// Only a truncated digest of the session identifier is kept, as a private correlation key.
export function claudeActivity(input) {
  const id = object(input) ? input.session_id : undefined;
  const apiMs = object(input) && object(input.cost) ? input.cost.total_api_duration_ms : undefined;
  if (typeof id !== 'string' || !id || !Number.isSafeInteger(apiMs) || apiMs < 0) return null;
  return { key: createHash('sha256').update(`aee-quota:${id}`).digest('hex').slice(0, 16), apiMs };
}

const MAX_SESSIONS = 32;
// Pure update of the private activity record kept beside the store: { schemaVersion, sessions, changedAt, responseAt }.
// Returns whether a response completed since the session's previous render and the bounded sessions.
export function advanceActivity(record, activity) {
  const sessions = object(record) && object(record.sessions) ? { ...record.sessions } : {};
  if (!activity) return { responded: false, sessions };
  const previous = sessions[activity.key];
  const responded = Number.isSafeInteger(previous) && activity.apiMs > previous;
  delete sessions[activity.key];
  sessions[activity.key] = activity.apiMs;
  const keys = Object.keys(sessions);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_SESSIONS))) delete sessions[key];
  return { responded, sessions };
}

// Validates a stored Claude snapshot exactly as written by the status line capture.
export function storedClaudeSnapshot(value) {
  if (!object(value) || value.provider !== 'claude' || value.source !== 'native') throw new Error('invalid claude quota store: native claude snapshot required');
  normalizeSnapshot(value);
  return value;
}

// --- Observation freshness (INT-09D4.1) ---------------------------------------------------------------
// Separates what each provider actually evidences:
//   measuredAt   when the stored value was established. Claude: the render that stored a new/changed/reset
//                reading (the documented status line input carries no provider measurement time). Codex: the
//                `account/rateLimits/read` response time (an explicit query: every read is a measurement).
//   changedAt    last value change (Claude activity record).
//   receivedAt   last observation receipt of any kind (Claude activity record `observedAt`, schema 3; throttled).
//   providerMeasuredAt  always null today: neither documented interface exposes a provider-side timestamp.
// An unchanged Claude reading is never treated as fresh (no independent evidence exists), and a recent receipt
// is never converted into measurement freshness. States: fresh, unchanged-fresh (only with independent
// evidence: an explicit query such as Codex), unchanged-unknown, stale, missing, invalid, native-unavailable.
export const FRESHNESS_STATES = Object.freeze(['fresh', 'unchanged-fresh', 'unchanged-unknown', 'stale', 'missing', 'invalid', 'native-unavailable']);
const UNCHANGED = ['unchanged', 'response-unchanged'];
const UNUSABLE = ['regressed', 'older', 'expired'];
export const FRESHNESS_NEXT = Object.freeze({
  fresh: null,
  'unchanged-fresh': null,
  'unchanged-unknown': 'the status line is receiving an unchanged reading and Claude exposes no measurement time: record an owner manual observation (mission begun with prefer-manual and a policy accepting manual), or wait for a changed reading; never generate activity to refresh it',
  stale: 'no recent status line observation: open an interactive Claude Code session with the AEE status line (aee quota statusline status), or record an owner manual observation',
  missing: 'no native capture yet: enable the AEE quota status line (aee quota statusline preview / enable --yes) and use a subscriber session, or record an owner manual observation',
  invalid: 'the stored capture is invalid: inspect it with aee quota statusline status; no automatic repair',
  'native-unavailable': 'recent native observations are not usable (older, regressed or expired state): record an owner manual observation or wait for a changed reading',
});

const isoOrNull = v => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/**
 * Classify the freshness of a stored native Claude capture with its activity record (pure; deterministic clock).
 * @param {{ snapshot: any, activity?: any, now: number, maxAgeMs: number }} input
 */
export function claudeFreshness({ snapshot, activity = null, now, maxAgeMs }) {
  const base = { provider: 'claude', source: 'native', providerMeasuredAt: null, maxAgeMs };
  if (snapshot == null) return { ...base, state: 'missing', measuredAt: null, changedAt: null, receivedAt: null, windows: null, next: FRESHNESS_NEXT.missing };
  let valid;
  try { valid = storedClaudeSnapshot(snapshot); } catch { return { ...base, state: 'invalid', measuredAt: null, changedAt: null, receivedAt: null, windows: null, next: FRESHNESS_NEXT.invalid }; }
  const measuredAt = valid.capturedAt;
  const age = now - Date.parse(measuredAt);
  const record = object(activity) ? activity : {};
  const receivedAt = record.schemaVersion >= 3 ? isoOrNull(record.observedAt) : null; // legacy records carry no receipt time
  const windows = Object.fromEntries(Object.entries(valid.windows).map(([name, w]) => [name, { usedPercent: w.usedPercent, resetsAt: w.resetsAt }]));
  const result = (state, extra = {}) => ({ ...base, state, measuredAt, changedAt: isoOrNull(record.changedAt), receivedAt, lastObservation: record.lastObservation ?? null, ageMs: age, windows, next: FRESHNESS_NEXT[state], ...extra });
  if (!(age >= 0)) return result('invalid', { reason: 'capture time is in the future' });
  if (age <= maxAgeMs) return result('fresh');
  const recentReceipt = receivedAt !== null && now - Date.parse(receivedAt) <= maxAgeMs && Date.parse(receivedAt) > Date.parse(measuredAt);
  if (recentReceipt && UNCHANGED.includes(record.lastObservation)) return result('unchanged-unknown');
  if (recentReceipt && UNUSABLE.includes(record.lastObservation)) return result('native-unavailable');
  return result('stale');
}

/**
 * Freshness of any acquired snapshot by its own evidence (INT-09D4.3 resolves the earlier ambiguity):
 *   basis `explicit-query` (native Codex): the read time is the measurement time, so a recent read is
 *     `fresh`; `unchanged-fresh` only when a supplied `previous` explicit query carried identical windows.
 *   basis `value-change` (native Claude): delegated to claudeFreshness (the single authority), so an
 *     unchanged status line reading is never re-dated or upgraded.
 *   basis `owner-observation` (manual): fresh/stale by its own time; never converted into native.
 */
export function snapshotFreshness({ snapshot, now, maxAgeMs, previous = null, activity = null }) {
  let s;
  try { s = normalizeSnapshot(snapshot); } catch { return { state: 'invalid', measuredAt: null, providerMeasuredAt: null }; }
  const source = snapshot.source ?? 'native';
  if (snapshot.provider === 'claude' && source === 'native') return { ...claudeFreshness({ snapshot, activity, now, maxAgeMs }), basis: 'value-change' };
  const age = now - Date.parse(snapshot.capturedAt);
  const query = snapshot.provider === 'codex' && source === 'native';
  let same = false;
  if (query && previous) { try { same = JSON.stringify(normalizeSnapshot(previous).windows) === JSON.stringify(s.windows); } catch { same = false; } }
  const state = !(age >= 0) ? 'invalid' : age <= maxAgeMs ? (same ? 'unchanged-fresh' : 'fresh') : 'stale';
  return { provider: snapshot.provider, source, state, basis: query ? 'explicit-query' : source === 'manual' ? 'owner-observation' : 'unspecified',
    measuredAt: snapshot.capturedAt, providerMeasuredAt: null, ageMs: age, maxAgeMs, windows: s.windows,
    note: source === 'manual' ? 'owner observation: accepted only where the policy allows manual; never converted into native' : query ? 'explicit query: the read time is the measurement time' : null };
}
