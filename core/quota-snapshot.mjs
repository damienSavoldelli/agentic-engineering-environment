// Pure conversion of supported native quota interfaces into budget-gate snapshots.
// No acquisition, authentication or network access happens here; identities are dropped.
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

const sameWindows = (a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

// Decides whether a status line observation may replace the stored Claude snapshot. A store write
// re-dates the measurement, so only new information qualifies: an unchanged reading never refreshes
// a stale capture, and a lower or older reading (another session's stale render) never replaces it.
export function claudeStoreUpdate(stored, observed) {
  if (!stored) return true;
  if (!sameWindows(stored.windows, observed.windows)) return Date.parse(observed.capturedAt) > Date.parse(stored.capturedAt) && Object.keys(observed.windows).length >= Object.keys(stored.windows).length;
  let newer = false;
  for (const [name, w] of Object.entries(observed.windows)) {
    const before = stored.windows[name];
    const reset = Date.parse(w.resetsAt) - Date.parse(before.resetsAt);
    if (reset < 0) return false;
    if (reset > 0) { newer = true; continue; }
    if (w.usedPercent < before.usedPercent) return false;
    if (w.usedPercent > before.usedPercent) newer = true;
  }
  return newer;
}

// Validates a stored Claude snapshot exactly as written by the status line capture.
export function storedClaudeSnapshot(value) {
  if (!object(value) || value.provider !== 'claude' || value.source !== 'native') throw new Error('invalid claude quota store: native claude snapshot required');
  normalizeSnapshot(value);
  return value;
}
