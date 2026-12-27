// Pure conversion of supported native quota interfaces into budget-gate snapshots.
// No acquisition, authentication or network access happens here; identities are dropped.
import { createHash } from 'node:crypto';
import { normalizeSnapshot } from './budget-gate.mjs';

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
export function preferManual({ native, manual, now }) {
  if (manual.capturedAt === undefined || Date.parse(manual.capturedAt) > now) throw new Error('invalid manual observation: capturedAt missing or in the future');
  if (native && native.provider !== manual.provider) throw new Error(`invalid manual observation: provider ${manual.provider} does not match native ${native.provider}`);
  if (!native) return manual;
  if (!(Date.parse(manual.capturedAt) > Date.parse(native.capturedAt)) || native.limitReached === true) return native;
  // Conservative: a newer owner reading below the native reading of the same window is not used.
  const under = Object.entries(normalizeSnapshot(manual).windows).some(([name, w]) => {
    const n = normalizeSnapshot(native).windows[name];
    return n && n.resetsAt === w.resetsAt && w.used < n.used;
  });
  return under ? native : manual;
}

const sameWindows =(a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

// Classifies a status line observation against the stored Claude snapshot. Store writes re-date the
// measurement, so only these classes are written:
//   new / changed / reset  the reading carries new information;
//   refreshed-unchanged    identical reading, but `refreshed` is independent evidence that a provider
//                          response arrived since this session's previous render (see claudeActivity).
// Never written: unchanged (a repeated render of the same reading), regressed (lower usage in the same
// window: another session's older state), older (a previous window), expired (a window whose reset
// time already passed at capture: the process still shows pre-reset state) and fewer windows.
export function claudeObservation(stored, observed, { refreshed = false } = {}) {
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
  return result === 'unchanged' && refreshed ? 'refreshed-unchanged' : result;
}

const WRITTEN = ['new', 'changed', 'reset', 'refreshed-unchanged'];
// Boolean form kept for existing callers: true iff the observation may replace the stored snapshot.
export function claudeStoreUpdate(stored, observed, options) {
  return WRITTEN.includes(claudeObservation(stored, observed, options));
}

// Refresh evidence from the documented status line input. Claude Code fills `rate_limits` from
// process-wide state updated by provider response headers; the session's cumulative
// `cost.total_api_duration_ms` advances only when a provider response completes. An advance since the
// same session's previous render therefore shows the reading was refreshed, even if unchanged.
// Only a truncated digest of the session identifier is kept, as a private correlation key.
export function claudeActivity(input) {
  const id = object(input) ? input.session_id : undefined;
  const apiMs = object(input) && object(input.cost) ? input.cost.total_api_duration_ms : undefined;
  if (typeof id !== 'string' || !id || !Number.isSafeInteger(apiMs) || apiMs < 0) return null;
  return { key: createHash('sha256').update(`aee-quota:${id}`).digest('hex').slice(0, 16), apiMs };
}

const MAX_SESSIONS = 32;
// Pure update of the private activity record kept beside the store: { schemaVersion, sessions, changedAt, refreshedAt }.
// Returns whether this render is refresh evidence and the next record (sessions bounded, most recent kept).
export function advanceActivity(record, activity) {
  const sessions = object(record) && object(record.sessions) ? { ...record.sessions } : {};
  if (!activity) return { refreshed: false, sessions };
  const previous = sessions[activity.key];
  const refreshed = Number.isSafeInteger(previous) && activity.apiMs > previous;
  delete sessions[activity.key];
  sessions[activity.key] = activity.apiMs;
  const keys = Object.keys(sessions);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_SESSIONS))) delete sessions[key];
  return { refreshed, sessions };
}

// Validates a stored Claude snapshot exactly as written by the status line capture.
export function storedClaudeSnapshot(value) {
  if (!object(value) || value.provider !== 'claude' || value.source !== 'native') throw new Error('invalid claude quota store: native claude snapshot required');
  normalizeSnapshot(value);
  return value;
}
