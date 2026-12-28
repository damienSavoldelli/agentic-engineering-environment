// Deterministic dispatch admission for quota windows, deadlines and corrections.
// Pure decisions only: snapshots are supplied by owner-selected native mechanisms.
const WINDOWS = ['fiveHour', 'weekly'];
export const PHASES = ['execution', 'correction', 'validation', 'closure'];
// Later mandatory phases whose capacity each phase must leave untouched.
const LATER = { execution: ['correction', 'validation', 'closure'], correction: ['validation', 'closure'], validation: ['closure'], closure: [] };
const RESERVED = ['correction', 'validation', 'closure'];
// native: a supported provider interface read by an acquisition command; manual: an owner-recorded display reading.
export const SOURCES = ['native', 'manual'];
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys, optional = []) => object(value) && keys.every(k => Object.hasOwn(value, k)) && Object.keys(value).every(k => keys.includes(k) || optional.includes(k));
const points = value => Number.isSafeInteger(value) && value >= 0;
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;
const sum = (reserve, phases) => phases.reduce((total, p) => total + reserve[p], 0);
// Provider window lengths, used only to bound an idle-baseline reset-time slide.
const WINDOW_MS = { fiveHour: 5 * 3600000, weekly: 7 * 86400000 };
// Timestamp rounding allowance; it only narrows the accepted slide.
const SLIDE_MARGIN_MS = 60000;
// Ceilings are increments since the mission baseline, never absolute provider usage.
export const CEILING_BASIS = 'consumed-since-baseline';
const sources = value => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(s => SOURCES.includes(s));

function validReserve(reserve) {
  return exact(reserve, RESERVED) && RESERVED.every(p => points(reserve[p]));
}

export function validateBudgetPolicy(policy) {
  if (!exact(policy, ['deadline', 'timeReserveMs', 'maxSnapshotAgeMs', 'correction', 'windows'], ['overrides', 'snapshotSources']) ||
      (policy.snapshotSources !== undefined && !sources(policy.snapshotSources)) ||
      !Number.isFinite(time(policy.deadline)) || !exact(policy.timeReserveMs, RESERVED) ||
      !RESERVED.every(p => points(policy.timeReserveMs[p])) || !Number.isSafeInteger(policy.maxSnapshotAgeMs) || policy.maxSnapshotAgeMs <= 0 ||
      !exact(policy.correction, ['maxCycles']) || !points(policy.correction.maxCycles) ||
      !exact(policy.windows, Object.keys(policy.windows)) || !Object.keys(policy.windows).length ||
      Object.keys(policy.windows).some(w => !WINDOWS.includes(w))) throw new Error('invalid budget policy');
  for (const window of Object.values(policy.windows)) {
    if (window?.basis !== undefined && window.basis !== CEILING_BASIS) {
      throw new Error(`invalid budget window: basis must be ${CEILING_BASIS} (ceilings are points consumed since the baseline, not absolute usage)`);
    }
    if (!exact(window, ['ceiling', 'reserve'], ['basis']) || !points(window.ceiling) || !validReserve(window.reserve) ||
        sum(window.reserve, RESERVED) >= window.ceiling) throw new Error('invalid budget window: reserves must leave execution capacity');
  }
  // Overrides are an append-only owner record; historical ceilings stay in the policy.
  let previous = -Infinity;
  const reserves = Object.fromEntries(Object.entries(policy.windows).map(([name, w]) => [name, w.reserve]));
  for (const o of policy.overrides ?? []) {
    // Source exceptions (for example an explicit manual fallback) are appended owner records too.
    if (exact(o, ['at', 'snapshotSources', 'reason'])) {
      if (!sources(o.snapshotSources) || typeof o.reason !== 'string' || !o.reason.trim() || !(time(o.at) >= previous)) {
        throw new Error('invalid budget override: dated reason and valid snapshot sources required');
      }
      previous = time(o.at);
      continue;
    }
    if (!exact(o, ['at', 'window', 'ceiling', 'reason'], ['reserve']) || !Object.hasOwn(policy.windows, o.window) || !points(o.ceiling) ||
        typeof o.reason !== 'string' || !o.reason.trim() || !(time(o.at) >= previous) || (o.reserve !== undefined && !validReserve(o.reserve)) ||
        sum(o.reserve ?? reserves[o.window], RESERVED) >= o.ceiling) throw new Error('invalid budget override: dated reason and execution capacity required');
    // Validate against the reserve actually in effect after earlier overrides.
    reserves[o.window] = o.reserve ?? reserves[o.window];
    previous = time(o.at);
  }
  if (policy.correction.maxCycles === 0 && (policy.timeReserveMs.correction || Object.values(policy.windows).some(w => w.reserve.correction))) {
    throw new Error('invalid budget policy: correction reserve without correction allowance');
  }
  return policy;
}

// Resumed runs may only append overrides; the base policy and earlier overrides are history.
export function assertPolicyContinuation(recorded, policy) {
  const { overrides: before = [], ...base } = recorded;
  const { overrides: after = [], ...next } = policy;
  if (JSON.stringify(base) !== JSON.stringify(next) || before.length > after.length ||
      before.some((o, i) => JSON.stringify(o) !== JSON.stringify(after[i]))) {
    throw new Error('budget policy changed; record an appended owner override instead');
  }
}

// Manual readings follow the display: Codex shows remaining, Claude shows used percentage. Native
// interfaces of both providers report used percentage. Everything becomes used points.
export function normalizeSnapshot(snapshot) {
  if (!exact(snapshot, ['provider', 'capturedAt', 'windows'], ['source', 'limitReached']) || !['codex', 'claude'].includes(snapshot.provider) ||
      !Number.isFinite(time(snapshot.capturedAt)) || !object(snapshot.windows) ||
      (snapshot.source !== undefined && !SOURCES.includes(snapshot.source)) ||
      (snapshot.limitReached !== undefined && typeof snapshot.limitReached !== 'boolean')) throw new Error('invalid quota snapshot');
  const field = snapshot.source !== 'native' && snapshot.provider === 'codex' ? 'remainingPercent' : 'usedPercent';
  const windows = {};
  for (const [name, w] of Object.entries(snapshot.windows)) {
    if (!WINDOWS.includes(name) || !exact(w, [field, 'resetsAt']) || !points(w[field]) || w[field] > 100 || !Number.isFinite(time(w.resetsAt))) {
      throw new Error(`invalid quota snapshot: ${snapshot.provider} requires integer ${field} and resetsAt`);
    }
    windows[name] = { used: field === 'remainingPercent' ? 100 - w[field] : w[field], resetsAt: new Date(time(w.resetsAt)).toISOString() };
  }
  // Legacy snapshots without a declared source stay accepted unless the policy restricts sources.
  return { provider: snapshot.provider, source: snapshot.source ?? 'unspecified', limitReached: snapshot.limitReached === true,
    capturedAt: new Date(time(snapshot.capturedAt)).toISOString(), windows };
}

function effective(policy, name, now) {
  const base = policy.windows[name];
  const applied = (policy.overrides ?? []).filter(o => o.window !== undefined && o.window === name && time(o.at) <= now);
  const last = applied.at(-1);
  return { originalCeiling: base.ceiling, ceiling: last ? last.ceiling : base.ceiling,
    reserve: applied.reduce((reserve, o) => o.reserve ?? reserve, base.reserve), overrides: applied.map(o => ({ at: o.at, ceiling: o.ceiling, reason: o.reason })) };
}

// An idle Codex window (0% used) reports resetsAt = capture time + window length, so it slides
// between snapshots until usage starts. Accept a changed resetsAt only when the baseline showed 0%
// and the current window started before any window open at baseline time could have ended:
// a window started after an earlier one ended has resetsAt >= min(baseline resetsAt, baseline
// capture + length) + length, so no consumption since the baseline can be hidden. Usage is then
// counted from 0, the full current window. Anything else stays an unexpected reset.
// Accounting window identity (INT-09D4.3). Reset times are compared as instants, never as strings.
// A manual (owner) reading is approximate: within APPROXIMATE_RESET_MS of the other reading it is the
// same window. `different` is never itself proof of a new window: admission still refuses it as an
// unexpected reset (except the native Codex idle slide) and renewal still requires the established
// reset to have elapsed. Unparseable instants are `different` (fail closed).
export const APPROXIMATE_RESET_MS = 5 * 60 * 1000;
export function resetIdentity(a, b, { approximate = false } = {}) {
  const delta = Math.abs(time(a) - time(b));
  return delta === 0 || (approximate && delta <= APPROXIMATE_RESET_MS) ? 'same' : 'different';
}
export const approximateSources = (...snapshots) => snapshots.some(s => s && s.source === 'manual');

export function idleSlide(start, name, before, after) {
  const length = WINDOW_MS[name];
  if (start.provider !== 'codex' || before.used !== 0 || !length) return false;
  const anchor = Math.min(time(before.resetsAt), time(start.capturedAt) + length);
  return time(after.resetsAt) < anchor + length - SLIDE_MARGIN_MS;
}

// Accepted sources at `now`: the latest applied source exception, else the policy (absent means any).
function acceptedSources(policy, now) {
  const last = (policy.overrides ?? []).filter(o => o.snapshotSources && time(o.at) <= now).at(-1);
  return last ? last.snapshotSources : policy.snapshotSources;
}

// Header/provenance and individual windows are separate validation domains.
// Admission keeps normalizeSnapshot's strict all-required-information contract.
export function splitSnapshot(snapshot) {
  if (!object(snapshot?.windows)) throw new Error('invalid quota snapshot windows');
  const header = normalizeSnapshot({ ...snapshot, windows: {} });
  const windows = {}, invalid = [];
  for (const [name, value] of Object.entries(snapshot.windows)) {
    try { Object.assign(windows, normalizeSnapshot({ ...snapshot, windows: { [name]: value } }).windows); }
    catch { invalid.push(name); }
  }
  return { ...header, windows, invalid };
}

export function accountingSnapshot(snapshot, baseline, policy, now) {
  const current = splitSnapshot(snapshot), start = normalizeSnapshot(baseline);
  const accepted = acceptedSources(policy, now), taken = time(current.capturedAt);
  const credible = current.provider === start.provider && taken >= time(start.capturedAt) && taken <= now &&
    now - taken <= policy.maxSnapshotAgeMs && (!accepted || (accepted.includes(current.source) && accepted.includes(start.source)));
  const windows = Object.fromEntries(Object.entries(current.windows).filter(([name, w]) =>
    Object.hasOwn(policy.windows, name) && time(w.resetsAt) > now));
  return { ...current, credible, windows: credible ? windows : {} };
}

// Shared limits used by admission and read-only preflight; no acquisition or policy changes.
export function phaseWindowCapacity(limit, phase) {
  if (!PHASES.includes(phase) || !points(limit?.ceiling) || !validReserve(limit?.reserve)) return null;
  const protectedPoints = sum(limit.reserve, LATER[phase]);
  return { limit, protectedPoints, threshold: limit.ceiling - protectedPoints, providerUsedExclusiveLimit: 100 - protectedPoints };
}
export function phaseCapacity(policy, phase, now = Date.now()) {
  validateBudgetPolicy(policy);
  if (!PHASES.includes(phase) || !Number.isFinite(now)) throw new Error('invalid phase capacity request');
  return { phase, protectedPhases: [...LATER[phase]], protectedTimeMs: sum(policy.timeReserveMs, LATER[phase]),
    deadline: new Date(time(policy.deadline) - sum(policy.timeReserveMs, LATER[phase])).toISOString(),
    windows: Object.fromEntries(Object.keys(policy.windows).map(name => [name, phaseWindowCapacity(effective(policy, name, now), phase)])),
    note: 'Limits only; no admission, measurement, attribution or future account-capacity guarantee.' };
}
export function strictHeadroom(threshold, consumed) {
  if (!points(threshold) || !points(consumed)) return { status: 'unavailable', distanceToRefusal: null, additionalWholePointsBeforeRefusal: null };
  return { status: 'derived', distanceToRefusal: threshold - consumed,
    additionalWholePointsBeforeRefusal: Math.max(0, threshold - consumed - 1), belowThresholdAtObservation: consumed < threshold,
    comparison: 'consumed < threshold', note: 'Integer observation margin only; consumption between observations and concurrent usage remain unknown.' };
}

// Admit iff every configured window, the deadline and the correction allowance permit `phase`.
export function admitDispatch({ policy, phase, baseline, current, now = Date.now(), correctionsUsed = 0, windowBaselines = {} }) {
  validateBudgetPolicy(policy);
  if (!PHASES.includes(phase) || !Number.isFinite(now) || !points(correctionsUsed)) throw new Error('invalid admission request');
  const capacity = phaseCapacity(policy, phase, now);
  const reasons = [], windows = {};
  let start, snapshot;
  try { start = normalizeSnapshot(baseline); } catch { reasons.push('missing or invalid baseline snapshot'); }
  try { snapshot = normalizeSnapshot(current); } catch { reasons.push('missing or invalid current snapshot'); }
  if (start && snapshot) {
    const taken = time(snapshot.capturedAt);
    if (snapshot.provider !== start.provider) reasons.push('snapshot provider changed');
    const accepted = acceptedSources(policy, now);
    if (accepted && !accepted.includes(start.source)) reasons.push(`baseline snapshot source ${start.source} not accepted`);
    if (accepted && !accepted.includes(snapshot.source)) reasons.push(`snapshot source ${snapshot.source} not accepted`);
    if (snapshot.limitReached) reasons.push(`${snapshot.provider} reports a usage limit reached`);
    if (taken < time(start.capturedAt) || taken > now) reasons.push('snapshot clock invalid');
    else if (now - taken > policy.maxSnapshotAgeMs) reasons.push('stale snapshot');
    for (const name of Object.keys(policy.windows)) {
      let anchor = start;
      if (Object.hasOwn(windowBaselines, name)) {
        try { anchor = normalizeSnapshot(windowBaselines[name]); } catch { reasons.push(`${name}: invalid renewal anchor`); continue; }
        if (anchor.provider !== start.provider || time(anchor.capturedAt) > taken || (accepted && !accepted.includes(anchor.source))) {
          reasons.push(`${name}: invalid renewal anchor provenance`); continue;
        }
      }
      const before = anchor.windows[name], after = snapshot.windows[name];
      if (!before || !after) { reasons.push(`${name}: window missing from snapshot`); continue; }
      const identity = resetIdentity(before.resetsAt, after.resetsAt, { approximate: approximateSources(anchor, snapshot) });
      const slid = identity !== 'same';
      if (after.used < before.used || (slid && !idleSlide(anchor, name, before, after))) { reasons.push(`${name}: unexpected reset`); continue; }
      if (!(time(after.resetsAt) > now)) { reasons.push(`${name}: reset time passed`); continue; }
      const { limit, protectedPoints: later, threshold } = capacity.windows[name];
      const consumed = after.used - before.used;
      // Strict comparison is unchanged; shared preflight exposes the same limit.
      // basis: ceiling/threshold/consumed are points since the baseline; used/baselineUsed/stopAtUsed are absolute.
      windows[name] = { basis: CEILING_BASIS, baselineUsed: before.used, used: after.used, consumed, threshold,
        stopAtUsed: before.used + threshold, resetsAt: after.resetsAt, ...(slid ? { baselineWindow: 'idle-slid' } : {}), ...limit };
      if (Object.hasOwn(windowBaselines, name)) Object.assign(windows[name], { baselineSource: anchor.source, baselineCapturedAt: anchor.capturedAt });
      if (!(consumed < threshold)) reasons.push(`${name}: ${phase} budget exhausted (${consumed}/${threshold})`);
      // The provider window itself must still hold the later mandatory reserves, whatever the mission ceiling.
      if (!(after.used < 100 - later)) reasons.push(`${name}: ${phase} provider capacity exhausted (${after.used}% used, ${later} reserved)`);
    }
  }
  const deadline = time(capacity.deadline);
  if (!(now < deadline)) reasons.push(`${phase} deadline expired`);
  if (phase === 'correction' && !(correctionsUsed < policy.correction.maxCycles)) reasons.push('correction allowance exhausted');
  return { admit: reasons.length === 0, phase, reasons, source: snapshot?.source ?? null, windows, deadline: new Date(deadline).toISOString(), at: new Date(now).toISOString(),
    ...(reasons.length ? { next: nextActions(reasons) } : {}) };
}

// One concise owner action per refusal class. None weakens a control: provider capacity, resets and
// deadlines have no override; ceilings and sources change only through appended, dated owner records.
const NEXT = [
  [/stale snapshot|missing or invalid current snapshot/, 'obtain a current observation (Codex: rerun; Claude: only a changed reading is stored, since a response alone does not prove an unchanged one fresh), or write the owner manual observation file when the snapshotCommand was begun with prefer-manual and the policy accepts manual'],
  [/source \S+ not accepted/, 'append a dated owner override { at, snapshotSources, reason } accepting that source (a current snapshot may instead be native; a baseline cannot change)'],
  [/missing or invalid baseline|provider changed|window missing/, 'begin a new mission with a valid baseline for the same provider and windows'],
  [/unexpected reset|reset time passed/, 'the quota window reset or ended since the baseline: consumption across it cannot be measured; close and begin a new mission (new baseline)'],
  [/clock invalid/, 'check the host clock and the snapshot capturedAt (future or earlier than the baseline)'],
  [/usage limit reached|provider capacity exhausted/, 'wait for the provider window reset shown in windows[].resetsAt; no override creates provider capacity'],
  [/budget exhausted/, 'stop, or append a dated owner ceiling override with a reason (reserves stay mandatory)'],
  [/deadline expired/, 'close the mission or begin a new one with a new deadline'],
  [/correction allowance exhausted/, 'owner review: corrections beyond the policy allowance are not admitted'],
];
export function nextActions(reasons) {
  return [...new Set(reasons.flatMap(r => NEXT.filter(([pattern]) => pattern.test(r)).map(([, action]) => action)))];
}

// Account-level window movement between two snapshots. A delta is `measured` only when both ends are
// native observations; any manual or unspecified end yields `observed` (owner readings, not a measured
// consumption), and identical manual readings are never reported as zero consumption.
export function quotaMovement(baseline, current, { windowBaselines = {} } = {}) {
  if (!current) return { status: 'unavailable' };
  const before = normalizeSnapshot(baseline), after = normalizeSnapshot(current);
  const measured = before.source === 'native' && after.source === 'native' && Object.values(windowBaselines).every(s => normalizeSnapshot(s).source === 'native');
  const windows = {};
  for (const [name, w] of Object.entries(after.windows)) {
    const anchor = Object.hasOwn(windowBaselines, name) ? normalizeSnapshot(windowBaselines[name]) : before;
    const b = anchor.windows[name];
    const identity = b ? resetIdentity(b.resetsAt, w.resetsAt, { approximate: approximateSources(anchor, after) }) : null;
    const slid = b && identity !== 'same';
    windows[name] = !b ? { status: 'missing-baseline' } : slid && !idleSlide(anchor, name, b, w) ? { status: 'reset', used: w.used }
      : { status: measured ? 'measured' : 'observed', baselineUsed: b.used, used: w.used, delta: measured ? w.used - b.used : null, ...(slid ? { baselineWindow: 'idle-slid' } : {}) };
    if (Object.hasOwn(windowBaselines, name)) Object.assign(windows[name], { baselineSource: anchor.source, baselineCapturedAt: anchor.capturedAt });
  }
  return { status: measured ? 'measured' : 'observed', source: after.source, baselineSource: before.source, capturedAt: after.capturedAt, windows,
    missionAttribution: 'not-inferred' };
}
