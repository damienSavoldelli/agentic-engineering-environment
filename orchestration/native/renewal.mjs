// Pure native renewal contract. Observations remain intact; per-window anchors reference them.
import { createHash } from 'node:crypto';
import { admitDispatch, assertPolicyContinuation, idleSlide, normalizeSnapshot, validateBudgetPolicy } from '../../core/budget-gate.mjs';

const canonical = value => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const refuse = message => { throw new Error(`renewal refused: ${message}`); };
const missionIdentity = m => digest({ version: m.version, startedAt: m.startedAt, task: m.task, gates: m.gates,
  baseline: m.baseline, snapshotCommand: m.snapshotCommand, requireFreeze: m.requireFreeze });

export function checkHistory(mission, decisions, now) {
  validateBudgetPolicy(mission.policy);
  normalizeSnapshot(mission.baseline);
  let previous = Date.parse(mission.startedAt);
  const fields = ['version', 'startedAt', 'task', 'gates', 'policy', 'snapshotCommand', 'baseline', 'prerequisites', 'requireFreeze', 'renewalVersion'];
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

export function planRenewal(mission, decisions, windowBaselines, snapshot, now, observations = []) {
  checkHistory(mission, decisions, now);
  const original = normalizeSnapshot(mission.baseline);
  const current = normalizeSnapshot(snapshot);
  if (current.provider !== original.provider) refuse('snapshot provider changed');
  const taken = Date.parse(current.capturedAt);
  if (!Number.isFinite(now) || taken > now || taken < Date.parse(original.capturedAt) || now - taken > mission.policy.maxSnapshotAgeMs) refuse('stale or invalid snapshot clock');
  if (observations.some(s => Date.parse(s.capturedAt) > taken)) refuse('capture regressed against renewal evidence');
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
    if (before.resetsAt === after.resetsAt) {
      if (after.used < before.used || Date.parse(after.resetsAt) <= now) refuse(`${name}: regressing usage or expired unchanged window`);
      continue;
    }
    if (Date.parse(after.resetsAt) < Date.parse(before.resetsAt)) refuse(`${name}: regressing window identity`);
    // A zero-use Codex reset can be a projection. Its expiry does not prove a
    // reset while the new identity still fits the existing bounded idle slide.
    // Retain the original anchor and all consumption, even after that projection.
    if (idleSlide(anchor, name, before, after)) continue;
    if (Date.parse(before.resetsAt) > taken || Date.parse(after.resetsAt) <= now || Date.parse(after.resetsAt) <= Date.parse(before.resetsAt)) {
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
  return { renewed, windowBaselines: next };
}

export function renewalEvent(mission, decisions, events, snapshot, renewed, now) {
  const body = { type: 'quota-renewal', version: 1, sequence: events.length + 1, previous: events.at(-1)?.hash ?? null,
    mission: missionIdentity(mission), decisions: { count: decisions.length, hash: digest(decisions) },
    policy: mission.policy, snapshot, renewed, at: new Date(now).toISOString() };
  return { ...body, hash: digest(body) };
}

/** A later admission/closure must not erase a higher reading retained at renewal. */
export function renewalConflicts(events, snapshot) {
  if (!events.length) return [];
  let current;
  try { current = normalizeSnapshot(snapshot); } catch { return ['invalid current observation after renewal']; }
  const reasons = new Set();
  for (const event of events) {
    const observed = normalizeSnapshot(event.snapshot);
    if (Date.parse(current.capturedAt) < Date.parse(observed.capturedAt)) reasons.add('snapshot predates renewal observation');
    for (const name of Object.keys(event.policy.windows)) {
      const before = observed.windows[name], after = current.windows[name];
      if (!after || Date.parse(after.resetsAt) < Date.parse(before.resetsAt) ||
          (after.resetsAt === before.resetsAt && after.used < before.used)) reasons.add(`${name}: observation regressed after renewal`);
    }
  }
  return [...reasons];
}

/** Replay and verify append-only history; never infer or repair a missing link. */
export function resolveRenewals(mission, decisions, events) {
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
    const plan = planRenewal({ ...mission, policy: event.policy }, prefix, windowBaselines, event.snapshot, Date.parse(event.at), observations);
    if (canonical(plan.renewed) !== canonical(event.renewed)) refuse('renewed windows do not match evidence');
    windowBaselines = plan.windowBaselines;
    previous = hash; at = Date.parse(event.at); count = event.decisions.count;
    observations.push(event.snapshot);
  }
  return { windowBaselines, events };
}
