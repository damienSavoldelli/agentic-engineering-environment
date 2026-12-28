// Pure native renewal contract. Observations remain intact; per-window anchors reference them.
import { createHash } from 'node:crypto';
import { accountingSnapshot, admitDispatch, APPROXIMATE_RESET_MS, approximateSources, assertPolicyContinuation, idleSlide, normalizeSnapshot, resetIdentity, validateBudgetPolicy } from '../../core/budget-gate.mjs';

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
  const fields = ['version', 'startedAt', 'task', 'gates', 'policy', 'snapshotCommand', 'baseline', 'prerequisites', 'requireFreeze', 'renewalVersion', 'observationVersion', 'mode', 'criteriaHash', 'reliabilityVersion', 'recovery'];
  if (mission.version !== 1 || !Number.isFinite(previous) || previous > now || !Array.isArray(mission.gates) || !mission.gates.length ||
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

// Raw readings never replace accounting anchors. Positive evidence establishes
// one reset identity and a high-water mark, until an authorized renewal advances it.
export function accountingObservation(state, current, renewed = [], selected = Object.keys(state)) {
  const next = { ...state }, conflicts = [];
  for (const [name, before] of Object.entries(state)) {
    if (!selected.includes(name)) continue;
    const after = current.windows[name];
    if (!after) { conflicts.push(`${name}: accounting observation missing`); continue; }
    if (renewed.includes(name)) {
      next[name] = { anchor: current, high: after.used, reset: after.used > 0 ? after.resetsAt : null, projection: after.resetsAt };
      continue;
    }
    const anchor = before.anchor.windows[name];
    const approximate = before.approximate === true || approximateSources(before.anchor, current);
    const incompatible = before.reset !== null ? resetIdentity(after.resetsAt, before.reset, { approximate }) !== 'same' :
      Date.parse(after.resetsAt) < Date.parse(before.projection) - (approximate ? APPROXIMATE_RESET_MS : 0) ||
      (resetIdentity(after.resetsAt, anchor.resetsAt, { approximate }) !== 'same' && !idleSlide(before.anchor, name, anchor, after));
    if (incompatible || after.used < before.high) {
      conflicts.push(`${name}: accounting observation regressed or identity ambiguous`);
      continue;
    }
    const established = before.reset ?? (after.used > 0 ? after.resetsAt : null);
    next[name] = { ...before, high: Math.max(before.high, after.used), reset: established, projection: after.resetsAt,
      ...(before.reset === null && established !== null && current.source === 'manual' ? { approximate: true } : {}) };
  }
  return { state: next, conflicts };
}

/** Derive effective state in recorded order. No observation or journal is rewritten. */
export function retainedAccounting(mission, decisions, events, readings = []) {
  const baseline = normalizeSnapshot(mission.baseline);
  let state = Object.fromEntries(Object.keys(mission.policy.windows).map(name => {
    const w = baseline.windows[name];
    if (!w) refuse(`${name}: accounting baseline missing`);
    return [name, { anchor: baseline, high: w.used, reset: w.used > 0 ? w.resetsAt : null, projection: w.resetsAt }];
  }));
  let index = 0, reading = 0;
  for (let i = 0; i <= decisions.length; i++) {
    for (;;) {
      while (readings[reading]?.decisions.count === i && readings[reading].renewals.count === index) {
        const row = readings[reading++];
        const sample = accountingSnapshot(row.snapshot, mission.baseline, mission.policy, Date.parse(row.at));
        const result = accountingObservation(state, sample, [], row.accepted);
        if (result.conflicts.length) refuse('inconsistent observation accounting');
        state = result.state;
      }
      if (events[index]?.decisions.count !== i) break;
      const event = events[index++];
      const result = accountingObservation(state, normalizeSnapshot(event.snapshot), event.renewed);
      if (result.conflicts.length) refuse('inconsistent retained renewal accounting');
      state = result.state;
    }
    const d = decisions[i]?.decision;
    if (!d || d.reasons.some(r => /source|provider changed|clock|stale|invalid.*snapshot/.test(r))) continue;
    // Existing budget windows retain normalized raw used/reset readings, even
    // for budget refusals. Invalid/ambiguous readings cannot lower effective state.
    const result = accountingObservation(state, { windows: d.windows });
    if (d.admit && result.conflicts.length) refuse('successful admission contradicts retained accounting');
    state = result.state;
  }
  if (reading !== readings.length) refuse('observation ordering is inconsistent');
  return state;
}

/** Admission and closure check the same effective state as renewal planning. */
export function renewalConflicts(events, snapshot, mission, decisions = [], readings = []) {
  let current;
  try { current = normalizeSnapshot(snapshot); } catch { return ['invalid current observation after renewal']; }
  const reasons = new Set();
  for (const event of events) {
    const observed = normalizeSnapshot(event.snapshot);
    if (Date.parse(current.capturedAt) < Date.parse(observed.capturedAt)) reasons.add('snapshot predates renewal observation');
    for (const name of Object.keys(event.policy.windows)) {
      const before = observed.windows[name], after = current.windows[name];
      if (!after || Date.parse(after.resetsAt) < Date.parse(before.resetsAt) ||
          (resetIdentity(after.resetsAt, before.resetsAt, { approximate: approximateSources(observed, current) }) === 'same' && after.used < before.used)) reasons.add(`${name}: observation regressed after renewal`);
    }
  }
  for (const reason of accountingObservation(retainedAccounting(mission, decisions, events, readings), current).conflicts) reasons.add(reason);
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

export function evaluateAccountingAdmission(mission, decisions, state, current, phase, now) {
  const correctionsUsed = decisions.filter(r => r.decision.phase === 'correction' && r.decision.admit).length;
  const decision = admitDispatch({ policy: mission.policy, phase, baseline: mission.baseline, current, now,
    correctionsUsed, windowBaselines: state.windowBaselines });
  const conflicts = renewalConflicts(state.events, current, mission, decisions, state.readings);
  if (conflicts.length) { decision.admit = false; decision.reasons.push(...conflicts); }
  return decision;
}
