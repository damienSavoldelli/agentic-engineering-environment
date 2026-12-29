// Pure native renewal contract. Observations remain intact; per-window anchors reference them.
import { createHash } from 'node:crypto';
import { accountingSnapshot, admitDispatch, APPROXIMATE_RESET_MS, approximateSources, assertPolicyContinuation, idleSlide, normalizeSnapshot, resetIdentity, validateBudgetPolicy, WINDOW_MS, windowContinuity } from '../../core/budget-gate.mjs';

const canonical = value => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
// Shared by authoritative and advisory readers; presence is supplied by each I/O adapter.
export const requiresDecisionHistory = (mission, renewalJournalPresent) => mission.renewalVersion === 1 || renewalJournalPresent;
const refuse = message => { throw new Error(`renewal refused: ${message}`); };
const missionIdentity = m => digest({ version: m.version, startedAt: m.startedAt, task: m.task, gates: m.gates,
  baseline: m.baseline, snapshotCommand: m.snapshotCommand, requireFreeze: m.requireFreeze });

export function checkHistory(mission, decisions, now) {
  validateBudgetPolicy(mission.policy);
  normalizeSnapshot(mission.baseline);
  let previous = Date.parse(mission.startedAt);
  const fields = ['version', 'startedAt', 'task', 'gates', 'policy', 'snapshotCommand', 'baseline', 'prerequisites', 'requireFreeze', 'renewalVersion', 'observationVersion', 'mode', 'criteriaHash', 'reliabilityVersion', 'recovery', 'continuityVersion'];
  if (mission.version !== 1 || !Number.isFinite(previous) || previous > now || !Array.isArray(mission.gates) || (mission.mode === 'analysis' ? mission.gates.length !== 0 : !mission.gates.length) ||
      new Set(mission.gates).size !== mission.gates.length || mission.gates.some(g => !['validator', 'reviewer'].includes(g)) ||
      mission.prerequisites?.budget !== 'ready' || mission.prerequisites?.snapshot !== 'ready' ||
      Object.keys(mission).some(k => !fields.includes(k))) refuse('invalid or ambiguous mission identity or clock');
  for (const row of decisions) {
    const d = row.decision;
    const at = Date.parse(d?.at);
    if (row.type !== 'budget' || typeof d?.admit !== 'boolean' || !['execution', 'validation', 'correction', 'closure'].includes(d.phase) ||
        !Array.isArray(d.reasons) || (!d.admit && !d.reasons.length) || !d.windows || Array.isArray(d.windows) ||
        !Number.isFinite(at) || at < previous || at > now) refuse('inconsistent admission history');
    for (const w of Object.values(d.windows)) {
      if (!w || !Number.isSafeInteger(w.used) || w.used < 0 || w.used > 100 || !Number.isFinite(Date.parse(w.resetsAt))) refuse('invalid recorded window evidence');
    }
    if (d.admit) refuse('a historical admission succeeded; renewal is permanently forbidden');
    previous = at;
  }
}

export function planRenewal(mission, decisions, windowBaselines, snapshot, now, observations = [], events = [], readings = []) {
  checkHistory(mission, decisions, now);
  const original = normalizeSnapshot(mission.baseline);
  const current = normalizeSnapshot(snapshot);
  if (current.provider !== original.provider) refuse('snapshot provider changed');
  const taken = Date.parse(current.capturedAt);
  if (!Number.isFinite(now) || taken > now || taken < Date.parse(original.capturedAt) || now - taken > mission.policy.maxSnapshotAgeMs) refuse('stale or invalid snapshot clock');
  if (observations.some(s => Date.parse(s.capturedAt) > taken)) refuse('capture regressed against renewal evidence');
  const retained = retainedAccounting(mission, decisions, events, readings);
  const next = { ...windowBaselines }, renewed = [];
  for (const name of Object.keys(mission.policy.windows)) {
    const anchor = normalizeSnapshot(windowBaselines[name] ?? mission.baseline);
    const before = anchor.windows[name], after = current.windows[name];
    if (!before || !after || taken < Date.parse(anchor.capturedAt)) refuse(`${name}: missing window or regressing capture`);
    const recorded = [...decisions.map(row => row.decision.windows[name]), ...observations.map(s => normalizeSnapshot(s).windows[name])];
    for (const observed of recorded) {
      if (observed && (Date.parse(observed.resetsAt) > Date.parse(after.resetsAt) ||
          (Date.parse(observed.resetsAt) === Date.parse(after.resetsAt) && observed.used > after.used))) refuse(`${name}: window or usage regressed against recorded evidence`);
    }
    const identity = resetIdentity(before.resetsAt, after.resetsAt, { approximate: approximateSources(anchor, current) });
    if (identity === 'same') {
      if (after.used < before.used || Date.parse(after.resetsAt) <= now) refuse(`${name}: regressing usage or expired unchanged window`);
      continue;
    }
    if (Date.parse(after.resetsAt) < Date.parse(before.resetsAt)) refuse(`${name}: regressing window identity`);
    // A zero-use Codex reset can be a projection. Its expiry does not prove a
    // reset while the new identity still fits the existing bounded idle slide.
    // Retain the original anchor and all consumption, even after that projection.
    if (idleSlide(anchor, name, before, after)) continue;
    const established = retained[name].reset ?? before.resetsAt;
    if (Date.parse(established) > taken || Date.parse(after.resetsAt) <= now || Date.parse(after.resetsAt) <= Date.parse(established)) {
      refuse(`${name}: reset is ambiguous, premature or regressing`);
    }
    next[name] = snapshot;
    renewed.push(name);
  }
  // Use the ordinary gate to validate sources, deadline, capacity and all mandatory
  // reserves. This is eligibility only: no admission decision is recorded or granted.
  const decision = admitDispatch({ policy: mission.policy, phase: 'execution', baseline: mission.baseline,
    current: snapshot, windowBaselines: next, now });
  if (!decision.admit) refuse(decision.reasons.join('; '));
  const continuity = accountingObservation(retained, current, renewed);
  if (continuity.conflicts.length) refuse(continuity.conflicts.join('; '));
  return { renewed, windowBaselines: next };
}

export function renewalEvent(mission, decisions, events, snapshot, renewed, now) {
  const body = { type: 'quota-renewal', version: 1, sequence: events.length + 1, previous: events.at(-1)?.hash ?? null,
    mission: missionIdentity(mission), decisions: { count: decisions.length, hash: digest(decisions) },
    policy: mission.policy, snapshot, renewed, at: new Date(now).toISOString() };
  return { ...body, hash: digest(body) };
}

// INT-09Z-Q.1 segmented accounting (pure; opt-in through `{ segmented: true }`, never selected by a
// v1 mission). A provider window becomes a sequence of segments: a renewal closes the current segment
// at its observed high-water mark (an observed lower bound, never an estimate) and opens a new one
// counted from 0, since a renewed provider window holds only usage after the previous window. The
// interval between the last observation of a closed segment and its reset is declared unobserved.
export const SEGMENTED_ACCOUNTING_VERSION = 1;
const segmentOf = (used, observation) => ({ base: used, observedAt: observation.capturedAt, measured: observation.source === 'native' });
function closeSegment(name, before, current, after) {
  const reset = before.reset ?? before.projection;
  const lastObservedAt = before.segment.observedAt;
  const unobserved = { from: lastObservedAt, to: new Date(Math.max(Date.parse(lastObservedAt), Date.parse(reset))).toISOString() };
  // A renewed window that started after the closed reset leaves a gap where further provider windows may
  // have existed; it is declared, never filled.
  const start = Date.parse(after.resetsAt) - WINDOW_MS[name];
  const closed = { reset, base: before.segment.base, high: before.high, consumed: before.high - before.segment.base, lastObservedAt,
    measurement: before.segment.measured ? 'measured' : 'observed', renewedAt: current.capturedAt, unobserved,
    ...(Number.isFinite(start) && start > Date.parse(reset) ? { gap: { from: reset, to: new Date(start).toISOString(), windows: 'possible' } } : {}) };
  return { carried: before.carried + closed.consumed, closed: [...before.closed, closed] };
}

/** Cumulative per-window totals of a segmented accounting state. No consumption is inferred. */
export function segmentedTotals(state) {
  return Object.fromEntries(Object.entries(state).map(([name, w]) => {
    if (!w.segment) throw new Error(`${name}: accounting state is not segmented`);
    const current = w.high - w.segment.base;
    const measured = w.segment.measured && w.closed.every(s => s.measurement === 'measured');
    return [name, { version: SEGMENTED_ACCOUNTING_VERSION, carried: w.carried, current, consumed: w.carried + current, segments: w.closed.length + 1,
      measurement: { source: measured ? 'measured' : 'observed', bound: w.closed.length ? 'lower-bound' : 'exact-at-observation',
        unobserved: w.closed.map(s => ({ ...s.unobserved, ...(s.gap ? { gap: s.gap } : {}) })) } }];
  }));
}

// Raw readings never replace accounting anchors. Positive evidence establishes
// one reset identity and a high-water mark, until an authorized renewal advances it.
export function accountingObservation(state, current, renewed = [], selected = Object.keys(state), continuityVersion = 1, now = Date.parse(current?.capturedAt), { segmented = false } = {}) {
  const next = { ...state }, conflicts = [];
  for (const [name, before] of Object.entries(state)) {
    if (!selected.includes(name)) continue;
    const after = current.windows[name];
    if (!after) { conflicts.push(`${name}: accounting observation missing`); continue; }
    if (segmented && !before.segment) { conflicts.push(`${name}: accounting state is not segmented`); continue; }
    if (renewed.includes(name)) {
      next[name] = { anchor: current, high: after.used, reset: after.used > 0 ? after.resetsAt : null, projection: after.resetsAt,
        ...(segmented ? { ...closeSegment(name, before, current, after), segment: segmentOf(0, current) } : {}) };
      continue;
    }
    const anchor = before.anchor.windows[name];
    const approximate = before.approximate === true || approximateSources(before.anchor, current);
    const incompatible = (before.reset === null && Date.parse(after.resetsAt) < Date.parse(before.projection) - (approximate ? APPROXIMATE_RESET_MS : 0)) ||
      !windowContinuity({ anchor: before.anchor, current, name, before: anchor, after,
        establishedReset: before.reset, establishedApproximate: before.approximate === true, minimumUsed: before.high, continuityVersion, now });
    if (incompatible || after.used < before.high) {
      conflicts.push(`${name}: accounting observation regressed or identity ambiguous`);
      continue;
    }
    const established = before.reset ?? (after.used > 0 ? after.resetsAt : null);
    next[name] = { ...before, high: Math.max(before.high, after.used), reset: established, projection: after.resetsAt,
      ...(before.reset === null && established !== null && current.source === 'manual' ? { approximate: true } : {}),
      ...(segmented ? { segment: { ...before.segment, observedAt: new Date(Math.max(Date.parse(before.segment.observedAt), Date.parse(current.capturedAt))).toISOString(),
        measured: before.segment.measured && current.source === 'native' } } : {}) };
  }
  return { state: next, conflicts };
}

/** Derive effective state in recorded order. No observation or journal is rewritten. */
export function retainedAccounting(mission, decisions, events, readings = [], options = {}) {
  const segmented = options.segmented === true, opts = { segmented };
  const baseline = normalizeSnapshot(mission.baseline);
  let state = Object.fromEntries(Object.keys(mission.policy.windows).map(name => {
    const w = baseline.windows[name];
    if (!w) refuse(`${name}: accounting baseline missing`);
    return [name, { anchor: baseline, high: w.used, reset: w.used > 0 ? w.resetsAt : null, projection: w.resetsAt,
      ...(segmented ? { segment: segmentOf(w.used, baseline), carried: 0, closed: [] } : {}) }];
  }));
  let index = 0, reading = 0;
  for (let i = 0; i <= decisions.length; i++) {
    for (;;) {
      while (readings[reading]?.decisions.count === i && readings[reading].renewals.count === index) {
        const row = readings[reading++];
        const sample = accountingSnapshot(row.snapshot, mission.baseline, mission.policy, Date.parse(row.at));
        const result = accountingObservation(state, sample, [], row.accepted, row.continuityVersion ?? mission.continuityVersion ?? 1, Date.parse(row.at), opts);
        if (result.conflicts.length) refuse('inconsistent observation accounting');
        state = result.state;
      }
      if (events[index]?.decisions.count !== i) break;
      const event = events[index++];
      const result = accountingObservation(state, normalizeSnapshot(event.snapshot), event.renewed, undefined, event.continuityVersion ?? mission.continuityVersion ?? 1, Date.parse(event.at), opts);
      if (result.conflicts.length) refuse('inconsistent retained renewal accounting');
      state = result.state;
    }
    const d = decisions[i]?.decision;
    if (!d || d.reasons.some(r => /source|provider changed|clock|stale|invalid.*snapshot/.test(r))) continue;
    // Existing budget windows retain normalized raw used/reset readings, even
    // for budget refusals. Invalid/ambiguous readings cannot lower effective state.
    const result = accountingObservation(state, { provider: baseline.provider, source: d.source, capturedAt: d.at, windows: d.windows }, [], undefined, decisions[i].continuityVersion ?? mission.continuityVersion ?? 1, Date.parse(d.at), opts);
    if (d.admit && result.conflicts.length) refuse('successful admission contradicts retained accounting');
    state = result.state;
  }
  if (reading !== readings.length) refuse('observation ordering is inconsistent');
  return state;
}

/** Admission and closure check the same effective state as renewal planning. */
export function renewalConflicts(events, snapshot, mission, decisions = [], readings = [], continuityVersion = mission.continuityVersion ?? 1, now = Date.parse(snapshot?.capturedAt)) {
  let current;
  try { current = normalizeSnapshot(snapshot); } catch { return ['invalid current observation after renewal']; }
  const reasons = new Set();
  for (const event of events) {
    const observed = normalizeSnapshot(event.snapshot);
    if (Date.parse(current.capturedAt) < Date.parse(observed.capturedAt)) reasons.add('snapshot predates renewal observation');
    for (const name of Object.keys(event.policy.windows)) {
      const before = observed.windows[name], after = current.windows[name];
      // Only the qualified shared predicate may recognize native contract-2 metadata variation.
      const sameNativeWindow = after && continuityVersion === 2 && before.used > 0 &&
        observed.source === 'native' && current.source === 'native' && windowContinuity({
          anchor: observed, current, name, before, after, establishedReset: before.resetsAt,
          minimumUsed: before.used, continuityVersion, now });
      if (!after || (Date.parse(after.resetsAt) < Date.parse(before.resetsAt) && !sameNativeWindow) ||
          (resetIdentity(after.resetsAt, before.resetsAt, { approximate: approximateSources(observed, current) }) === 'same' && after.used < before.used)) reasons.add(`${name}: observation regressed after renewal`);
    }
  }
  const conservative = conservativeAccounting(mission, decisions, events, readings, continuityVersion);
  for (const reason of conservative.conflicts) reasons.add(reason);
  for (const reason of accountingObservation(conservative.state, current, [], undefined, continuityVersion, now).conflicts) reasons.add(reason);
  return [...reasons];
}

/** Replay and verify append-only history; never infer or repair a missing link. */
export function resolveRenewals(mission, decisions, events, readings = []) {
  let windowBaselines = {}, previous = null, at = Date.parse(mission.startedAt), count = 0;
  const observations = [];
  for (const [i, event] of events.entries()) {
    const { hash, ...body } = event;
    if (event.type !== 'quota-renewal' || event.version !== 1 || event.sequence !== i + 1 || event.previous !== previous ||
        event.mission !== missionIdentity(mission) || hash !== digest(body) || !Array.isArray(event.renewed) || !event.renewed.length ||
        !Number.isInteger(event.decisions?.count) || event.decisions.count < count || event.decisions.count > decisions.length ||
        Date.parse(event.at) < at || !Number.isFinite(Date.parse(event.at))) refuse('invalid renewal chain');
    const prefix = decisions.slice(0, event.decisions.count);
    if (event.decisions.hash !== digest(prefix)) refuse('admission evidence changed since renewal');
    assertPolicyContinuation(event.policy, mission.policy);
    const priorReadings = readings.filter(r => r.decisions.count <= prefix.length && r.renewals.count <= i);
    const plan = planRenewal({ ...mission, policy: event.policy }, prefix, windowBaselines, event.snapshot, Date.parse(event.at), observations, events.slice(0, i), priorReadings);
    if (canonical(plan.renewed) !== canonical(event.renewed)) refuse('renewed windows do not match evidence');
    windowBaselines = plan.windowBaselines;
    previous = hash; at = Date.parse(event.at); count = event.decisions.count;
    observations.push(event.snapshot);
  }
  return { windowBaselines, events };
}

// Shared pure resolver for native operations and read-only canonical advisory checks.
export function resolveAccounting(mission, decisions, events = [], readings = []) {
  if ((mission.renewalVersion !== undefined && mission.renewalVersion !== 1) ||
      (mission.observationVersion !== undefined && mission.observationVersion !== 1)) throw new Error('unsupported accounting schema');
  for (const row of decisions) if (row.continuityVersion !== undefined && ![1, 2].includes(row.continuityVersion)) throw new Error('unsupported decision continuity contract');
  let previous = null, decisionCount = 0, renewalCount = 0;
  for (const [i, row] of readings.entries()) {
    const { hash: fingerprint, ...body } = row;
    if (row.type !== 'quota-observation' || row.version !== 1 || row.sequence !== i + 1 || row.previous !== previous || fingerprint !== digest(body) ||
        row.mission !== digest({ baseline: mission.baseline, startedAt: mission.startedAt }) ||
        !Number.isInteger(row.decisions?.count) || row.decisions.count < decisionCount || row.decisions.count > decisions.length ||
        !Number.isInteger(row.renewals?.count) || row.renewals.count < renewalCount || row.renewals.count > events.length ||
        row.decisions.hash !== digest(decisions.slice(0, row.decisions.count)) || row.renewals.hash !== digest(events.slice(0, row.renewals.count)) ||
        !['admit', 'renew', 'close'].includes(row.transition) || !Array.isArray(row.accepted) || new Set(row.accepted).size !== row.accepted.length ||
        row.accepted.some(n => !Object.hasOwn(mission.policy.windows, n)) || !Number.isFinite(Date.parse(row.at))) throw new Error('invalid observation chain');
    if (row.continuityVersion !== undefined && ![1, 2].includes(row.continuityVersion)) throw new Error('unsupported observation continuity contract');
    const available = accountingSnapshot(row.snapshot, mission.baseline, mission.policy, Date.parse(row.at));
    if (row.accepted.some(name => !available.windows[name])) throw new Error('invalid accepted observation window');
    previous = fingerprint; decisionCount = row.decisions.count; renewalCount = row.renewals.count;
  }
  const resolved = resolveRenewals(mission, decisions, events, readings);
  retainedAccounting(mission, decisions, events, readings);
  resolved.readings = readings;
  for (const [index, row] of decisions.entries()) if (row.renewal !== undefined) {
    const event = resolved.events[row.renewal?.sequence - 1];
    if (!event || event.hash !== row.renewal.hash || event.decisions.count > index) throw new Error('admission renewal reference is missing or inconsistent');
  }
  return resolved;
}

// Rejected observations remain rejected. Their credible raw counters conservatively
// constrain future contract-2 admissions; raw metadata and historical verdicts never change.
export function conservativeAccounting(mission, decisions, events, readings = [], continuityVersion = mission.continuityVersion ?? 1, options = {}) {
  const state = retainedAccounting(mission, decisions, events, readings, options), conflicts = [];
  if (continuityVersion !== 2 || mission.baseline.provider !== 'codex' || !state.fiveHour) return { state, conflicts };
  const before = state.fiveHour, anchor = before.anchor.windows.fiveHour;
  let high = anchor.used, captured = Date.parse(before.anchor.capturedAt);
  for (const row of readings) {
    let sample;
    try { sample = accountingSnapshot(row.snapshot, mission.baseline, mission.policy, Date.parse(row.at)); } catch { continue; }
    const after = sample.windows.fiveHour;
    if (!sample.credible || sample.source !== 'native' || !after || Date.parse(sample.capturedAt) < Date.parse(before.anchor.capturedAt)) continue;
    if (anchor.used === 0 && before.reset !== null && after.used === 0) continue;
    if (Date.parse(sample.capturedAt) < captured || !windowContinuity({ anchor: before.anchor, current: sample,
      name: 'fiveHour', before: anchor, after, establishedReset: before.reset, establishedApproximate: before.approximate === true, minimumUsed: 0,
      continuityVersion, now: Date.parse(row.at) })) {
      conflicts.push('fiveHour: credible historical observation remains regressive or identity ambiguous');
      continue;
    }
    captured = Date.parse(sample.capturedAt); high = Math.max(high, after.used);
  }
  state.fiveHour = { ...before, high: Math.max(before.high, high) };
  return { state, conflicts };
}

export function evaluateAccountingAdmission(mission, decisions, state, current, phase, now, continuityVersion = mission.continuityVersion ?? 1) {
  const correctionsUsed = decisions.filter(r => r.decision.phase === 'correction' && r.decision.admit).length;
  const conservative = conservativeAccounting(mission, decisions, state.events, state.readings, continuityVersion);
  const decision = admitDispatch({ policy: mission.policy, phase, baseline: mission.baseline, current, now,
    correctionsUsed, windowBaselines: state.windowBaselines, continuityVersion, retainedWindows: conservative.state });
  const conflicts = renewalConflicts(state.events, current, mission, decisions, state.readings, continuityVersion, now);
  if (conflicts.length) { decision.admit = false; decision.reasons.push(...conflicts); }
  return decision;
}
