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
// Provider window lengths: bound an idle-baseline reset-time slide and declare segment gaps (Q.1).
export const WINDOW_MS = { fiveHour: 5 * 3600000, weekly: 7 * 86400000 };
// Timestamp rounding allowance; it only narrows the accepted slide.
export const SLIDE_MARGIN_MS = 60000;
// Ceilings are increments since the mission baseline, never absolute provider usage.
export const CEILING_BASIS = 'consumed-since-baseline';
// INT-09Z-Q.1: cumulative consumption since the baseline across renewal segments (closed segments are
// observed lower bounds). Selected only by an explicit `segmented` admission request.
export const SEGMENTED_CEILING_BASIS = 'consumed-since-baseline-segmented';
const sources = value => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(s => SOURCES.includes(s));

function validReserve(reserve) {
  return exact(reserve, RESERVED) && RESERVED.every(p => points(reserve[p]));
}

const MODES = ['strict', 'adaptive', 'advisory'];
const GOV_KEYS = ['schemaVersion', 'budgetMode', 'deadline', 'phaseDeadlines', 'timeTargetsMs', 'userReserve', 'allowAdaptiveAllocation', 'requireVerifiedCeiling', 'reserveCalibration'];
// INT-09Z-Q.5 governance schema 3 = schema 2 + the explicit strict-only `requireVerifiedCeiling` (default off).
export const GOVERNANCE_VERSIONS = [2, 3];
export const governed = version => GOVERNANCE_VERSIONS.includes(version);
function validDeadlines(value) {
  return object(value) && Object.keys(value).every(k => PHASES.includes(k) && (value[k] === null || Number.isFinite(time(value[k]))));
}
// Explicit historical account-level samples; no acquisition or session attribution.
function validCalibration(c) {
  return c === null || (exact(c, ['version', 'mode', 'headroomPoints', 'samples']) && c.version === 1 &&
    ['recommend', 'enforce'].includes(c.mode) && points(c.headroomPoints) && c.headroomPoints >= 1 && c.headroomPoints <= 100 &&
    Array.isArray(c.samples) && c.samples.length > 0 && c.samples.length <= 256 && c.samples.every(s =>
      exact(s, ['provider', 'window', 'phase', 'points', 'evidenceSha256']) && ['codex', 'claude'].includes(s.provider) &&
      WINDOWS.includes(s.window) && RESERVED.includes(s.phase) && points(s.points) && s.points <= 100 && /^[a-f0-9]{64}$/.test(s.evidenceSha256 ?? '')));
}
function validGovernance(g, partial = false) {
  if (!object(g) || Object.keys(g).some(k => !GOV_KEYS.includes(k)) || !governed(g.schemaVersion)) return false;
  if (g.requireVerifiedCeiling !== undefined && (g.schemaVersion !== 3 || typeof g.requireVerifiedCeiling !== 'boolean')) return false;
  if (g.reserveCalibration !== undefined && !validCalibration(g.reserveCalibration)) return false;
  if (g.budgetMode !== undefined && !MODES.includes(g.budgetMode)) return false;
  if (!partial && !MODES.includes(g.budgetMode)) return false;
  if (g.deadline !== undefined && g.deadline !== null && !Number.isFinite(time(g.deadline))) return false;
  if (g.phaseDeadlines !== undefined && !validDeadlines(g.phaseDeadlines)) return false;
  if (g.timeTargetsMs !== undefined && (!object(g.timeTargetsMs) || Object.keys(g.timeTargetsMs).some(k => !['mission', ...PHASES].includes(k) || !points(g.timeTargetsMs[k])))) return false;
  if (g.userReserve !== undefined && (!object(g.userReserve) || Object.keys(g.userReserve).some(k => !WINDOWS.includes(k) || !points(g.userReserve[k]) || g.userReserve[k] >= 100))) return false;
  return g.allowAdaptiveAllocation === undefined || typeof g.allowAdaptiveAllocation === 'boolean';
}
export function defaultBudgetPolicy() {
  return { schemaVersion: 2, budgetMode: 'advisory', deadline: null,
    timeReserveMs: { correction: 0, validation: 0, closure: 0 }, maxSnapshotAgeMs: 120000,
    snapshotSources: ['native'], correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling: 25, reserve: { correction: 2, validation: 4, closure: 3 } }, weekly: { ceiling: 8, reserve: { correction: 1, validation: 1, closure: 1 } } } };
}
// One versioned effective policy view, evaluated at the decision clock; base/history are never rewritten.
export function governanceAt(policy, now = Date.now()) {
  let g = { schemaVersion: policy.schemaVersion ?? 1, budgetMode: policy.budgetMode ?? 'strict', deadline: policy.deadline,
    phaseDeadlines: policy.phaseDeadlines ?? {}, timeTargetsMs: policy.timeTargetsMs ?? {}, userReserve: policy.userReserve ?? {},
    allowAdaptiveAllocation: policy.allowAdaptiveAllocation === true, ...(policy.reserveCalibration !== undefined ? { reserveCalibration: policy.reserveCalibration } : {}), ...(policy.requireVerifiedCeiling === true ? { requireVerifiedCeiling: true } : {}) };
  for (const o of policy.overrides ?? []) if (o.governance && time(o.at) <= now) g = { ...g, ...o.governance };
  return g;
}

export function validateBudgetPolicy(policy) {
  if (!exact(policy, ['deadline', 'timeReserveMs', 'maxSnapshotAgeMs', 'correction', 'windows'], ['overrides', 'snapshotSources', ...GOV_KEYS.filter(k => k !== 'deadline')]) ||
      (policy.snapshotSources !== undefined && !sources(policy.snapshotSources)) ||
      !((governed(policy.schemaVersion) && policy.deadline === null) || Number.isFinite(time(policy.deadline))) || !exact(policy.timeReserveMs, RESERVED) ||
      !RESERVED.every(p => points(policy.timeReserveMs[p])) || !Number.isSafeInteger(policy.maxSnapshotAgeMs) || policy.maxSnapshotAgeMs <= 0 ||
      !exact(policy.correction, ['maxCycles']) || !points(policy.correction.maxCycles) ||
      !exact(policy.windows, Object.keys(policy.windows)) || !Object.keys(policy.windows).length ||
      Object.keys(policy.windows).some(w => !WINDOWS.includes(w))) throw new Error('invalid budget policy');
  if (policy.schemaVersion !== undefined && (!governed(policy.schemaVersion) || !validGovernance(Object.fromEntries(GOV_KEYS.filter(k => Object.hasOwn(policy, k)).map(k => [k, policy[k]]))))) throw new Error('invalid governance policy');
  if (policy.schemaVersion === undefined && GOV_KEYS.filter(k => k !== 'deadline').some(k => Object.hasOwn(policy, k))) throw new Error('versioned governance fields require schemaVersion 2');
  for (const window of Object.values(policy.windows)) {
    if (window?.basis !== undefined && window.basis !== CEILING_BASIS) {
      throw new Error(`invalid budget window: basis must be ${CEILING_BASIS} (ceilings are points consumed since the baseline, not absolute usage)`);
    }
    if (!exact(window, ['ceiling', 'reserve'], ['basis', 'hardCeiling']) || !points(window.ceiling) || !validReserve(window.reserve) ||
        sum(window.reserve, RESERVED) >= window.ceiling || (window.hardCeiling !== undefined && (!points(window.hardCeiling) || window.hardCeiling < window.ceiling))) throw new Error('invalid budget window: reserves must leave execution capacity');
  }
  // Overrides are an append-only owner record; historical ceilings stay in the policy.
  let previous = -Infinity;
  const reserves = Object.fromEntries(Object.entries(policy.windows).map(([name, w]) => [name, w.reserve]));
  for (const o of policy.overrides ?? []) {
    if (exact(o, ['at', 'governance', 'reason', 'authorizedBy'])) {
      // A governance override never lowers the policy's governance schema.
      if (!validGovernance(o.governance, true) || (policy.schemaVersion === 3 && o.governance.schemaVersion !== 3) || o.authorizedBy !== 'owner' || typeof o.reason !== 'string' || !o.reason.trim() || !(time(o.at) >= previous)) throw new Error('invalid owner governance override');
      previous = time(o.at); continue;
    }
    // INT-09Z-A1 (Z-32): dated owner adjustment of the correction allowance; history and used corrections stay.
    if (exact(o, ['at', 'correction', 'reason', 'authorizedBy'])) {
      if (!exact(o.correction, ['maxCycles']) || !points(o.correction.maxCycles) || o.authorizedBy !== 'owner' || typeof o.reason !== 'string' || !o.reason.trim() ||
          o.reason.length > 500 || !(time(o.at) >= previous)) throw new Error('invalid owner correction allowance override');
      previous = time(o.at); continue;
    }
    // Source exceptions (for example an explicit manual fallback) are appended owner records too.
    if (exact(o, ['at', 'snapshotSources', 'reason'])) {
      if (!sources(o.snapshotSources) || typeof o.reason !== 'string' || !o.reason.trim() || !(time(o.at) >= previous)) {
        throw new Error('invalid budget override: dated reason and valid snapshot sources required');
      }
      previous = time(o.at);
      continue;
    }
    if (!exact(o, ['at', 'window', 'ceiling', 'reason'], ['reserve', 'hardCeiling']) || !Object.hasOwn(policy.windows, o.window) || !points(o.ceiling) ||
        typeof o.reason !== 'string' || !o.reason.trim() || !(time(o.at) >= previous) || (o.reserve !== undefined && !validReserve(o.reserve)) ||
        sum(o.reserve ?? reserves[o.window], RESERVED) >= o.ceiling || (o.hardCeiling !== undefined && o.hardCeiling !== null && (!points(o.hardCeiling) || o.hardCeiling < o.ceiling))) throw new Error('invalid budget override: dated reason and execution capacity required');
    // Validate against the reserve actually in effect after earlier overrides.
    reserves[o.window] = o.reserve ?? reserves[o.window];
    previous = time(o.at);
  }
  if (policy.correction.maxCycles === 0 && (policy.timeReserveMs.correction || Object.values(policy.windows).some(w => w.reserve.correction))) {
    throw new Error('invalid budget policy: correction reserve without correction allowance');
  }
  for (const point of [-Infinity, ...(policy.overrides ?? []).map(o => time(o.at))]) {
    const g = governanceAt(policy, point);
    if (Object.keys(policy.windows).some(n => { const w = effective(policy, n, point); return w.hardCeiling !== undefined && w.hardCeiling < w.ceiling; })) throw new Error('allocation exceeds hard ceiling');
    if (g.budgetMode === 'adaptive' && Object.keys(policy.windows).some(n => effective(policy, n, point).hardCeiling === undefined)) throw new Error('adaptive policy requires explicit hard ceilings');
    if (g.requireVerifiedCeiling && g.budgetMode !== 'strict') throw new Error('requireVerifiedCeiling requires the strict budget mode');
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
  const last = applied.at(-1), hardEntry = applied.filter(o => Object.hasOwn(o, 'hardCeiling')).at(-1);
  const hard = hardEntry ? hardEntry.hardCeiling : base.hardCeiling;
  return { originalCeiling: base.ceiling, ceiling: last ? last.ceiling : base.ceiling,
    ...(hard != null ? { hardCeiling: hard } : {}),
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

// Contract 1 is exact native identity. Contract 2 admits one provider-second of
// Codex fiveHour metadata uncertainty around one fixed positive-use anchor only. Contract 3 (INT-09Z-Q.7) applies
// the same rule, with the same safeguards, to the Codex weekly window (evidence: both windows' resetsAt reported one
// second earlier after the baseline, a server-side rounding of the remaining time).
export const NATIVE_CONTINUITY_VERSION = 2;
export const CONTINUITY_VERSIONS = Object.freeze([1, 2, 3]);
export const QUANTUM_WINDOWS = Object.freeze({ 1: [], 2: ['fiveHour'], 3: ['fiveHour', 'weekly'] });
// Whether the fixed-anchor provider-second rule of contracts 2/3 governs this window (the window, provider and
// sources qualify and a positive-use anchor is established). Shared by admission and renewal (INT-09Z B9).
export function quantumApplies({ anchor, current, name, before, establishedReset = null, establishedApproximate = false, continuityVersion = 1 }) {
  if (!CONTINUITY_VERSIONS.includes(continuityVersion) || !before) return false;
  const approximate = establishedApproximate === true || approximateSources(anchor, current);
  return !approximate && QUANTUM_WINDOWS[continuityVersion].includes(name) && anchor?.provider === 'codex' && current?.provider === 'codex' &&
    anchor.source === 'native' && current.source === 'native' &&
    (before.used > 0 || establishedReset !== null);
}
export function windowContinuity({ anchor, current, name, before, after, establishedReset = null, establishedApproximate = false,
  minimumUsed = before?.used, continuityVersion = 1, now = Date.parse(current?.capturedAt) }) {
  if (!CONTINUITY_VERSIONS.includes(continuityVersion) || !before || !after || !points(after.used) || after.used < minimumUsed) return false;
  if (anchor?.provider && current?.provider && anchor.provider !== current.provider) return false;
  const approximate = establishedApproximate === true || approximateSources(anchor, current);
  const fixed = establishedReset ?? before.resetsAt;
  const quantum = quantumApplies({ anchor, current, name, before, establishedReset, establishedApproximate, continuityVersion });
  if (quantum) {
    const reset = time(fixed), reported = time(after.resetsAt), captured = time(current.capturedAt);
    const earliest = reset - 1000;
    return Number.isFinite(now) && Number.isFinite(captured) && captured <= now &&
      Math.abs(reported - reset) <= 1000 && captured < earliest && now < earliest;
  }
  if (establishedReset !== null) return resetIdentity(after.resetsAt, fixed, { approximate }) === 'same';
  return resetIdentity(before.resetsAt, after.resetsAt, { approximate }) === 'same' || idleSlide(anchor, name, before, after);
}

// Accepted sources at `now`: the latest applied source exception, else the policy (absent means any).
export function acceptedSources(policy, now) {
  const last = (policy.overrides ?? []).filter(o => o.snapshotSources && time(o.at) <= now).at(-1);
  return last ? last.snapshotSources : policy.snapshotSources;
}

// INT-09Z-Q.2 strict integrity of a segmented window state (P0 before activation): every closed segment is
// well formed and ordered, `carried` equals the exact sum of closed consumption, and the open segment is
// consistent with the retained high-water mark. Anything else is refused, never repaired.
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
export function validSegmentedWindow(w) {
  if (!object(w) || !points(w.high) || !object(w.segment) || !points(w.segment.base) || w.segment.base > w.high ||
      typeof w.segment.measured !== 'boolean' || !instant(w.segment.observedAt) || !points(w.carried) || !Array.isArray(w.closed)) return false;
  let total = 0, reset = -Infinity, renewed = -Infinity;
  for (const s of w.closed) {
    if (!object(s) || !points(s.base) || !points(s.high) || s.high < s.base || s.consumed !== s.high - s.base ||
        ![s.reset, s.lastObservedAt, s.renewedAt].every(instant) || !['measured', 'observed'].includes(s.measurement) ||
        !object(s.unobserved) || !instant(s.unobserved.from) || !instant(s.unobserved.to) || time(s.unobserved.from) > time(s.lastObservedAt) ||
        time(s.unobserved.from) > time(s.unobserved.to) || time(s.unobserved.to) > time(s.renewedAt) ||
        (s.gap !== undefined && !(object(s.gap) && s.gap.windows === 'possible' && s.gap.from === s.reset && instant(s.gap.to) && time(s.gap.to) > time(s.gap.from))) ||
        !(time(s.reset) > reset) || time(s.renewedAt) < renewed || time(s.renewedAt) > time(w.segment.observedAt)) return false;
    total += s.consumed; reset = time(s.reset); renewed = time(s.renewedAt);
  }
  return Number.isSafeInteger(total) && total === w.carried;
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
export function reserveRecommendation(policy, name, { provider, correctionsUsed = 0, now = Date.now() } = {}) {
  validateBudgetPolicy(policy);
  if (!Object.hasOwn(policy.windows, name) || (provider !== undefined && !['codex', 'claude'].includes(provider)) || !points(correctionsUsed) || !Number.isFinite(now)) throw new Error('invalid reserve calibration request');
  const calibration = governanceAt(policy, now).reserveCalibration;
  if (calibration == null) return null;
  const limit = effective(policy, name, now), remaining = Math.max(0, correctionAllowance(policy, now) - correctionsUsed);
  const reserve = {}, evidence = {}, rounds = { correction: Math.min(100, remaining), validation: Math.min(100, remaining + 1), closure: 1 };
  for (const phase of RESERVED) {
    const samples = calibration.samples.filter(s => s.window === name && s.phase === phase && (provider === undefined || s.provider === provider));
    const floor = Math.max(policy.windows[name].reserve[phase], limit.reserve[phase]);
    const maximum = samples.length ? Math.max(...samples.map(s => s.points)) : null;
    reserve[phase] = maximum === null ? floor : Math.max(floor, Math.min(100, (maximum + calibration.headroomPoints) * rounds[phase]));
    evidence[phase] = { samples: samples.length, maximumAccountMovementPoints: maximum, rounds: rounds[phase], floor,
      evidenceSha256: [...new Set(samples.map(s => s.evidenceSha256))] };
  }
  return { version: 1, mode: calibration.mode, provider: provider ?? 'conservative-across-providers', window: name, reserve, evidence,
    headroomPoints: calibration.headroomPoints, correctionsUsed, remainingCorrections: remaining,
    basis: 'historical-account-movement-upper-bound', missionAttribution: 'not-inferred', humanTime: 'unknown' };
}
export function phaseCapacity(policy, phase, now = Date.now(), calibrationContext = {}) {
  validateBudgetPolicy(policy);
  if (!PHASES.includes(phase) || !Number.isFinite(now)) throw new Error('invalid phase capacity request');
  const governance = governanceAt(policy, now);
  const missionDeadline = governance.deadline === null ? Infinity : time(governance.deadline) - sum(policy.timeReserveMs, LATER[phase]);
  const phaseDeadline = governance.phaseDeadlines[phase] == null ? Infinity : time(governance.phaseDeadlines[phase]);
  const deadline = Math.min(missionDeadline, phaseDeadline);
  return { phase, governance, protectedPhases: [...LATER[phase]], protectedTimeMs: sum(policy.timeReserveMs, LATER[phase]),
    deadline: Number.isFinite(deadline) ? new Date(deadline).toISOString() : null,
    windows: Object.fromEntries(Object.keys(policy.windows).map(name => {
      const calibration = reserveRecommendation(policy, name, { ...calibrationContext, now });
      const limit = effective(policy, name, now);
      const w = { ...phaseWindowCapacity(calibration?.mode === 'enforce' ? { ...limit, reserve: calibration.reserve } : limit, phase), ...(calibration ? { calibration } : {}) };
      return [name, governed(governance.schemaVersion) ? { ...w, thresholdMode: governance.budgetMode === 'strict' ? 'hard' : 'estimate',
        hardThreshold: governance.budgetMode === 'strict' ? w.threshold : w.limit.hardCeiling === undefined ? null : w.limit.hardCeiling - w.protectedPoints,
        userReservedPoints: governance.userReserve[name] ?? 0,
        providerUsedExclusiveLimit: w.providerUsedExclusiveLimit - (governance.userReserve[name] ?? 0) } : w];
    })),
    note: 'Estimates in advisory/adaptive mode; strict thresholds and explicit hard caps remain limits. No admission, measurement, attribution or future account-capacity guarantee.' };
}
export function strictHeadroom(threshold, consumed) {
  if (!points(threshold) || !points(consumed)) return { status: 'unavailable', distanceToRefusal: null, additionalWholePointsBeforeRefusal: null };
  return { status: 'derived', distanceToRefusal: threshold - consumed,
    additionalWholePointsBeforeRefusal: Math.max(0, threshold - consumed - 1), belowThresholdAtObservation: consumed < threshold,
    comparison: 'consumed < threshold', note: 'Integer observation margin only; consumption between observations and concurrent usage remain unknown.' };
}

// Admit iff every configured window, the deadline and the correction allowance permit `phase`.
export function admitDispatch({ policy, phase, baseline, current, now = Date.now(), correctionsUsed = 0, windowBaselines = {}, continuityVersion = 1, retainedWindows = {}, segmented = false }) {
  validateBudgetPolicy(policy);
  if (!PHASES.includes(phase) || !Number.isFinite(now) || !points(correctionsUsed) || !CONTINUITY_VERSIONS.includes(continuityVersion) || typeof segmented !== 'boolean') throw new Error('invalid admission request');
  let provider;
  try { provider = normalizeSnapshot(baseline).provider; } catch {}
  const capacity = phaseCapacity(policy, phase, now, { provider, correctionsUsed });
  const reasons = [], warnings = [], windows = {};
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
      if (!windowContinuity({ anchor, current: snapshot, name, before, after, establishedReset: retainedWindows[name]?.reset ?? null, establishedApproximate: retainedWindows[name]?.approximate === true, minimumUsed: retainedWindows[name]?.high ?? before.used, continuityVersion, now })) { reasons.push(`${name}: unexpected reset`); continue; }
      if (!(time(after.resetsAt) > now)) { reasons.push(`${name}: reset time passed`); continue; }
      const { limit, protectedPoints: later, threshold } = capacity.windows[name];
      // Segmented (Q.1): closed segments carry their observed consumption; the current segment counts from
      // its own base. A missing or malformed segmented state fails closed instead of falling back.
      const segment = segmented ? retainedWindows[name] : null;
      if (segmented && !(validSegmentedWindow(segment) && segment.segment.base <= after.used)) { reasons.push(`${name}: segmented accounting state missing or invalid`); continue; }
      const base = segmented ? segment.segment.base : before.used, carried = segmented ? segment.carried : 0;
      const consumed = carried + after.used - base;
      // Strict comparison is unchanged; shared preflight exposes the same limit.
      // basis: ceiling/threshold/consumed are points since the baseline; used/baselineUsed/stopAtUsed are absolute.
      windows[name] = { ...(capacity.windows[name].calibration ? { calibration: capacity.windows[name].calibration } : {}), ...(governed(capacity.governance.schemaVersion) ? { thresholdMode: capacity.windows[name].thresholdMode, hardThreshold: capacity.windows[name].hardThreshold, providerUsedExclusiveLimit: capacity.windows[name].providerUsedExclusiveLimit } : {}), basis: segmented ? SEGMENTED_CEILING_BASIS : CEILING_BASIS, baselineUsed: base, used: after.used, consumed, threshold,
        stopAtUsed: Math.max(base, base + threshold - carried), resetsAt: after.resetsAt, ...(slid ? { baselineWindow: 'idle-slid' } : {}),
        ...(segmented ? { carried, segments: segment.closed.length + 1, measurementBound: segment.closed.length ? 'lower-bound' : 'exact-at-observation' } : {}), ...limit };
      if (Object.hasOwn(windowBaselines, name)) Object.assign(windows[name], { baselineSource: anchor.source, baselineCapturedAt: anchor.capturedAt });
      const mode = capacity.governance.budgetMode;
      if (!(consumed < threshold)) (mode === 'strict' ? reasons : warnings).push(`${name}: ${phase} budget exhausted (${consumed}/${threshold})`);
      if (limit.hardCeiling !== undefined && !(consumed < limit.hardCeiling - later)) reasons.push(`${name}: ${phase} hard budget exhausted (${consumed}/${limit.hardCeiling - later})`);
      // Provider/user/phase reserves and evidence checks remain imperative in every mode.
      const reserved = later + (capacity.governance.userReserve[name] ?? 0);
      if (!(after.used < 100 - reserved)) reasons.push(`${name}: ${phase} provider capacity exhausted (${after.used}% used, ${reserved} reserved)`);
    }
  }
  const deadline = capacity.deadline === null ? Infinity : time(capacity.deadline);
  if (!(now < deadline)) reasons.push(`${phase} deadline expired`);
  if (phase === 'correction' && !(correctionsUsed < correctionAllowance(policy, now))) reasons.push('correction allowance exhausted');
  return { admit: reasons.length === 0, phase, reasons, source: snapshot?.source ?? null, windows, deadline: Number.isFinite(deadline) ? new Date(deadline).toISOString() : null, ...(governed(capacity.governance.schemaVersion) ? { governance: { schemaVersion: capacity.governance.schemaVersion, budgetMode: capacity.governance.budgetMode, ...(capacity.governance.requireVerifiedCeiling ? { requireVerifiedCeiling: true } : {}) }, warnings } : {}), at: new Date(now).toISOString(),
    ...(reasons.length ? { next: nextActions(reasons, { segmented }) } : {}) };
}

// One concise owner action per refusal class. None weakens a control: provider capacity, resets and
// accounting and provider limits cannot be waived; configured limits change only through dated owner records.
const NEXT = [
  [/stale snapshot|missing or invalid current snapshot/, 'obtain a current observation (Codex: rerun; Claude: only a changed reading is stored, since a response alone does not prove an unchanged one fresh), or write the owner manual observation file when the snapshotCommand was begun with prefer-manual and the policy accepts manual'],
  [/source \S+ not accepted/, 'append a dated owner override { at, snapshotSources, reason } accepting that source (a current snapshot may instead be native; a baseline cannot change)'],
  [/missing or invalid baseline|provider changed|window missing/, 'begin a new mission with a valid baseline for the same provider and windows'],
  [/unexpected reset|reset time passed/, 'the quota window reset or ended since the baseline: consumption across it cannot be measured; close and begin a new mission (new baseline)'],
  [/clock invalid/, 'check the host clock and the snapshot capturedAt (future or earlier than the baseline)'],
  [/usage limit reached|provider capacity exhausted/, 'wait for the provider window reset shown in windows[].resetsAt; no override creates provider capacity'],
  [/budget exhausted/, 'stop, or append a dated owner ceiling override with a reason (reserves stay mandatory)'],
  [/deadline expired/, 'stop; prepare an explicit owner-authorized governance deadline adjustment, then obtain fresh admission (historical refusals remain)'],
  [/correction allowance exhausted/, 'owner review: corrections beyond the allowance are not admitted; the owner may record a dated correction allowance adjustment (governance correctionMaxCycles) with a reason'],
  [/account capacity reserved by peer missions/, 'other active missions on the same provider account hold reservations (protected reserves and remaining envelopes); wait for their closure or abandonment, or have the owner record a motivated release for a vanished mission — nothing is reset'],
  [/older than the latest account observation/, 'obtain a fresh native observation: another mission on the account has already observed a later state'],
  [/account registry unavailable/, 'inspect the account registry (busy lock, truncated, corrupt or unknown version); it fails closed and is never repaired automatically'],
  [/ceiling compliance unverifiable/, 'strict requireVerifiedCeiling: a closed segment lacks an observation after its last admission; nothing is estimated — the owner may record a dated governance override disabling the option, or stop'],
];
// INT-09Z-Q.3: under the segmented renewal contract v2 an unexpected reset is reconciled automatically at the
// next admission once its evidence is valid; no new mission or baseline is needed.
const NEXT_V2 = [[/unexpected reset|reset time passed/, 'renewal contract v2: the window reset could not yet be reconciled from valid evidence (stale, premature or ambiguous); obtain a fresh native observation after the reset and admit again (reconciliation is automatic), or run renew; nothing is reset or granted']];
/** Effective correction allowance at `now`: the latest applied owner adjustment, else the policy. */
export function correctionAllowance(policy, now = Date.now()) {
  const last = (policy.overrides ?? []).filter(o => o.correction && time(o.at) <= now).at(-1);
  return last ? last.correction.maxCycles : policy.correction.maxCycles;
}
export function nextActions(reasons, { segmented = false } = {}) {
  const table = segmented ? [...NEXT_V2, ...NEXT.filter(([pattern]) => !NEXT_V2.some(([v2]) => String(v2) === String(pattern)))] : NEXT;
  return [...new Set(reasons.flatMap(r => table.filter(([pattern]) => pattern.test(r)).map(([, action]) => action)))];
}

// Account-level window movement between two snapshots. A delta is `measured` only when both ends are
// native observations; any manual or unspecified end yields `observed` (owner readings, not a measured
// consumption), and identical manual readings are never reported as zero consumption.
// Segmented (INT-09Z-Q.3, renewal contract v2): a window's movement is its cumulative consumption across
// segments (carried closed segments + the current segment from its base), reported with its bound and
// declared unobserved intervals; an invalid segmented state is reported invalid, never recomputed.
export function quotaMovement(baseline, current, { windowBaselines = {}, continuityVersion = 1, retainedWindows = {}, segmented = false } = {}) {
  if (!current) return { status: 'unavailable' };
  const before = normalizeSnapshot(baseline), after = normalizeSnapshot(current);
  const measured = before.source === 'native' && after.source === 'native' && Object.values(windowBaselines).every(s => normalizeSnapshot(s).source === 'native');
  const windows = {};
  for (const [name, w] of Object.entries(after.windows)) {
    const anchor = Object.hasOwn(windowBaselines, name) ? normalizeSnapshot(windowBaselines[name]) : before;
    const b = anchor.windows[name];
    const identity = b ? resetIdentity(b.resetsAt, w.resetsAt, { approximate: approximateSources(anchor, after) }) : null;
    const slid = b && identity !== 'same';
    windows[name] = !b ? { status: 'missing-baseline' } : (continuityVersion === 1 ? slid && !idleSlide(anchor, name, b, w) : !windowContinuity({ anchor, current: after, name, before: b, after: w, establishedReset: retainedWindows[name]?.reset ?? null, establishedApproximate: retainedWindows[name]?.approximate === true, minimumUsed: retainedWindows[name]?.high ?? b.used, continuityVersion })) ? { status: 'reset', used: w.used }
      : { status: measured ? 'measured' : 'observed', baselineUsed: b.used, used: w.used, delta: measured ? w.used - b.used : null, ...(slid ? { baselineWindow: 'idle-slid' } : {}) };
    if (Object.hasOwn(windowBaselines, name)) Object.assign(windows[name], { baselineSource: anchor.source, baselineCapturedAt: anchor.capturedAt });
    if (segmented && b && windows[name].status !== 'reset') {
      const s = retainedWindows[name];
      if (!validSegmentedWindow(s) || s.segment.base > w.used) { windows[name] = { status: 'invalid', reason: 'segmented accounting state missing or invalid' }; continue; }
      Object.assign(windows[name], { basis: SEGMENTED_CEILING_BASIS, baselineUsed: s.segment.base, carried: s.carried, segments: s.closed.length + 1,
        delta: measured ? s.carried + w.used - s.segment.base : null, bound: s.closed.length ? 'lower-bound' : 'exact-at-observation',
        unobserved: s.closed.map(c => ({ ...c.unobserved, ...(c.gap ? { gap: c.gap } : {}) })) });
    }
  }
  return { status: measured ? 'measured' : 'observed', source: after.source, baselineSource: before.source, capturedAt: after.capturedAt, windows,
    ...(segmented ? { basis: SEGMENTED_CEILING_BASIS } : {}), missionAttribution: 'not-inferred' };
}
