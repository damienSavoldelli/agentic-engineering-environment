// Pure native renewal contract. Observations remain intact; per-window anchors reference them.
import { createHash } from 'node:crypto';
import { CONTINUITY_VERSIONS, QUANTUM_WINDOWS, acceptedSources, accountingSnapshot, admitDispatch, governanceAt, nextActions, phaseCapacity, APPROXIMATE_RESET_MS, approximateSources, assertPolicyContinuation, idleSlide, normalizeSnapshot, quantumApplies, resetIdentity, SLIDE_MARGIN_MS, validateBudgetPolicy, validSegmentedWindow, WINDOW_MS, windowContinuity } from '../../core/budget-gate.mjs';

const canonical = value => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
// Shared by authoritative and advisory readers; presence is supplied by each I/O adapter.
export const requiresDecisionHistory = (mission, renewalJournalPresent) => RENEWAL_VERSIONS.includes(mission.renewalVersion) || renewalJournalPresent;
// INT-09Z-Q.2 renewal contract. v1: renewal only before any successful admission, eligibility through the
// ordinary execution gate, per-anchor consumption. v2: reconciliation (a legitimate reset is recorded as
// evidence) is separate from authorization (admission), so a renewal may be recorded while admission stays
// refused; accounting is segmented (cumulative per window) and each event carries verifiable segments.
export const RENEWAL_VERSIONS = [1, 2];
export const renewalContract = mission => mission.renewalVersion ?? 1;
export const segmentedContract = mission => renewalContract(mission) === 2;
const refuse = message => { throw new Error(`renewal refused: ${message}`); };

// INT-09Z-Q.2 common resolver of the applicable continuity contract (renewal events, admission decisions and
// accounting observations, and the next record a transition writes). The contract of a record is fixed by its
// position in its journal: the mission contract, or the latest owner adoption whose recorded `historyCounts`
// precede it. Dates must agree with positions (no retroactive or ambiguous record), the adoption must still
// bind the exact history it sealed, and a record's declared `continuityVersion` must equal its applicable
// contract. A rewritable journal cannot be made authentic; a rehashed record that contradicts its applicable
// contract is refused. Absent declarations are accepted only for legacy records under contract 1, and for v1
// renewal events, which never carried one.
const CONTINUITY_JOURNALS = ['decisions', 'observations', 'renewals'];
// Owner policy adoptions sharing the same position/date/sealed-history rules (INT-09Z-Q.3 adds renewal-policy).
export const POLICY_ADOPTIONS = ['continuity-policy', 'renewal-policy'];
const recordAt = (kind, row) => Date.parse(kind === 'decisions' ? row.decision?.at : row.at);
export function continuityContract(mission, adoptions = [], history = null) {
  const base = mission.continuityVersion ?? 1;
  if (!CONTINUITY_VERSIONS.includes(base)) throw new Error('unsupported continuity contract');
  let previous = null;
  for (const a of adoptions) {
    const counts = a?.data?.historyCounts;
    if (!POLICY_ADOPTIONS.includes(a?.kind) || !CONTINUITY_VERSIONS.includes(a.data.version) || !Number.isFinite(Date.parse(a.at)) ||
        !CONTINUITY_JOURNALS.every(k => Number.isSafeInteger(counts?.[k]) && counts[k] >= 0) ||
        (previous && (Date.parse(a.at) < Date.parse(previous.at) || CONTINUITY_JOURNALS.some(k => counts[k] < previous.data.historyCounts[k])))) {
      throw new Error('ambiguous continuity adoption history');
    }
    if (history) {
      if (CONTINUITY_JOURNALS.some(k => counts[k] > history[k].length)) throw new Error('continuity adoption history unavailable');
      if (digest(Object.fromEntries(CONTINUITY_JOURNALS.map(k => [k, history[k].slice(0, counts[k])]))) !== a.data.historicalEvidence) {
        throw new Error('continuity adoption historical evidence changed');
      }
    }
    previous = a;
  }
  // Ordering, dates and sealed history apply to every policy adoption; only continuity adoptions set the contract.
  const continuity = adoptions.filter(a => a.kind === 'continuity-policy');
  const applicable = (kind, index) => continuity.filter(a => a.data.historyCounts[kind] <= index).at(-1)?.data.version ?? base;
  // Writers apply the same position/date rule as replay before appending, so no accepted write can make the
  // mission unreadable: a new record follows every adoption, so its date may not precede any of them.
  const writable = at => {
    if (!Number.isFinite(at) || adoptions.some(a => at < Date.parse(a.at))) throw new Error('continuity contract ambiguous or retroactive: transition time precedes an owner adoption');
    return continuity.at(-1)?.data.version ?? base;
  };
  return {
    /** Contract of the next record appended to any journal (adoptions precede it). */
    current: () => continuity.at(-1)?.data.version ?? base,
    writable,
    /** An adoption at `at` must follow every record it seals (requires the history). */
    adoptable(at) {
      if (!history || !Number.isFinite(at)) throw new Error('continuity adoption history unavailable');
      writable(at);
      if (CONTINUITY_JOURNALS.some(kind => history[kind].some(row => !(recordAt(kind, row) <= at)))) throw new Error('continuity adoption precedes recorded evidence');
    },
    applicable,
    /** Refuses a record whose position, date or declaration contradicts the applicable contract. */
    check(kind, index, row, declared, { absentAllowed = false } = {}) {
      const at = recordAt(kind, row);
      for (const a of adoptions) {
        const after = a.data.historyCounts[kind] <= index;
        if (!Number.isFinite(at) || (after ? at < Date.parse(a.at) : at > Date.parse(a.at))) throw new Error(`${kind} continuity contract ambiguous or retroactive`);
      }
      const contract = applicable(kind, index);
      if (declared === undefined ? !(absentAllowed || contract === 1) : declared !== contract) throw new Error(`${kind} continuity contract mismatch`);
      return contract;
    },
  };
}
/**
 * INT-09Z-Q.3 effective renewal contract: the mission's, or 2 after one explicit owner `renewal-policy`
 * adoption of a v1 mission sealed before any renewal event (so no earlier accounting is reinterpreted: a
 * single segment equals the v1 per-anchor accounting). Anything else is refused.
 */
export function effectiveRenewalContract(mission, adoptions = []) {
  const base = renewalContract(mission);
  const renewal = adoptions.filter(a => a.kind === 'renewal-policy');
  if (!renewal.length) return base;
  const [a] = renewal;
  if (renewal.length !== 1 || base !== 1 || a.data?.version !== 2 || a.data.previousVersion !== 1 || a.data.historyCounts?.renewals !== 0) {
    throw new Error('ambiguous or incompatible renewal contract adoption');
  }
  return 2;
}
/** The mission record used for accounting: identical unless an owner adoption made renewal contract v2 effective. */
// Idempotent: an already effective record is returned as is (tracked by identity, no extra record field).
const effectiveRecords = new WeakSet();
export function accountingMission(mission, adoptions = []) {
  if (effectiveRecords.has(mission)) return mission;
  if (effectiveRenewalContract(mission, adoptions) === renewalContract(mission)) return mission;
  // INT-09Z-Q.6 C5: an adoption made while the account registry was active freezes the account in its event.
  const account = adoptions.find(a => a.kind === 'renewal-policy')?.data.account;
  const effective = { ...mission, renewalVersion: 2, ...(account ? { accountRegistryVersion: 1, account } : {}) };
  effectiveRecords.add(effective);
  return effective;
}

/** Verifies every record of the three journals against its applicable continuity contract. */
export function verifyContinuityContracts(mission, decisions, events, readings, adoptions = []) {
  const history = { decisions, observations: readings, renewals: events };
  const contract = continuityContract(mission, adoptions, history);
  decisions.forEach((row, i) => contract.check('decisions', i, row, row.continuityVersion));
  readings.forEach((row, i) => contract.check('observations', i, row, row.continuityVersion));
  events.forEach((row, i) => contract.check('renewals', i, row, row.continuityVersion, { absentAllowed: row.version === 1 }));
  return contract;
}
// A v2 contract is part of the identity its events bind (v1 identities are unchanged).
const missionIdentity = m => digest({ version: m.version, startedAt: m.startedAt, task: m.task, gates: m.gates,
  baseline: m.baseline, snapshotCommand: m.snapshotCommand, requireFreeze: m.requireFreeze, ...(m.renewalVersion === 2 ? { renewalVersion: 2 } : {}) });

export function checkHistory(mission, decisions, now) {
  validateBudgetPolicy(mission.policy);
  normalizeSnapshot(mission.baseline);
  let previous = Date.parse(mission.startedAt);
  const fields = ['version', 'startedAt', 'task', 'gates', 'policy', 'snapshotCommand', 'baseline', 'prerequisites', 'requireFreeze', 'renewalVersion', 'observationVersion', 'mode', 'criteriaHash', 'reliabilityVersion', 'recovery', 'continuityVersion', 'accountRegistryVersion', 'account'];
  if (mission.version !== 1 || !Number.isFinite(previous) || previous > now || !Array.isArray(mission.gates) || (mission.mode === 'analysis' ? mission.gates.length !== 0 : !mission.gates.length) ||
      new Set(mission.gates).size !== mission.gates.length || mission.gates.some(g => !['validator', 'reviewer'].includes(g)) ||
      mission.prerequisites?.budget !== 'ready' || mission.prerequisites?.snapshot !== 'ready' ||
      Object.keys(mission).some(k => !fields.includes(k)) ||
      (mission.renewalVersion !== undefined && !RENEWAL_VERSIONS.includes(mission.renewalVersion))) refuse('invalid or ambiguous mission identity or clock');
  // INT-09Z-Q.5: journal corruption (a structurally invalid row) is distinguished from temporal order (rows
  // recorded out of order by callers with explicit clocks, which the API accepts). v1 refuses both; v2 records
  // evidence despite out-of-order clocks (counted for audit), never rewriting or dropping a row.
  let outOfOrder = 0;
  for (const row of decisions) {
    const d = row.decision;
    const at = Date.parse(d?.at);
    if (row.type !== 'budget' || typeof d?.admit !== 'boolean' || !['execution', 'validation', 'correction', 'closure'].includes(d.phase) ||
        !Array.isArray(d.reasons) || (!d.admit && !d.reasons.length) || !d.windows || Array.isArray(d.windows) ||
        !Number.isFinite(at)) refuse('corrupt admission history');
    if (at < previous) {
      if (!segmentedContract(mission)) refuse('admission history out of order');
      outOfOrder += 1;
    }
    // A decision dated after the transition clock is a clock regression of the caller, not a corrupt history.
    if (at > now) refuse('admission history is later than the transition clock');
    for (const w of Object.values(d.windows)) {
      if (!w || !Number.isSafeInteger(w.used) || w.used < 0 || w.used > 100 || !Number.isFinite(Date.parse(w.resetsAt))) refuse('invalid recorded window evidence');
    }
    if (d.admit && !segmentedContract(mission)) refuse('a historical admission succeeded; renewal is permanently forbidden');
    previous = Math.max(previous, at);
  }
  return { outOfOrder };
}

export function planRenewal(mission, decisions, windowBaselines, snapshot, now, observations = [], events = [], readings = [], continuityVersion = mission.continuityVersion ?? 1) {
  checkHistory(mission, decisions, now);
  const original = normalizeSnapshot(mission.baseline);
  const current = normalizeSnapshot(snapshot);
  if (current.provider !== original.provider) refuse('snapshot provider changed');
  const taken = Date.parse(current.capturedAt);
  if (!Number.isFinite(now) || taken > now || taken < Date.parse(original.capturedAt) || now - taken > mission.policy.maxSnapshotAgeMs) refuse('stale or invalid snapshot clock');
  if (observations.some(s => Date.parse(s.capturedAt) > taken)) refuse('capture regressed against renewal evidence');
  const segmented = segmentedContract(mission);
  if (segmented) {
    // v2 reconciliation validates the evidence only (provenance, freshness, identity); authorization
    // (budget, capacity, reserves, deadline, corrections) remains exclusively the admission's decision.
    const accepted = acceptedSources(mission.policy, now);
    if (accepted && (!accepted.includes(original.source) || !accepted.includes(current.source))) refuse(`snapshot source ${current.source} not accepted`);
  }
  const retained = retainedAccounting(mission, decisions, events, readings, { segmented });
  const next = { ...windowBaselines }, renewed = [];
  for (const name of Object.keys(mission.policy.windows)) {
    const anchor = normalizeSnapshot(windowBaselines[name] ?? mission.baseline);
    const before = anchor.windows[name], after = current.windows[name];
    if (!before || !after || taken < Date.parse(anchor.capturedAt)) refuse(`${name}: missing window or regressing capture`);
    // INT-09Z B9: under the mission's qualified fixed-anchor contract (Codex native provider-second, contracts 2/3)
    // a window whose current reading stays within one second of the FIXED established anchor is the same,
    // continuing window: it is never renewed, its accounting is untouched, and its usage must not regress. The
    // anchor is the retained one (never a tolerated sample), so chained drift cannot move it.
    const fixed = retained[name].reset ?? before.resetsAt;
    const continuityArgs = { anchor, current, name, before, establishedReset: retained[name].reset ?? null,
      establishedApproximate: retained[name].approximate === true, continuityVersion };
    const quantum = quantumApplies(continuityArgs);
    const continuing = quantum && windowContinuity({ ...continuityArgs, after, minimumUsed: retained[name].high ?? before.used, now });
    const recorded = [...decisions.map(row => row.decision.windows[name]), ...observations.map(s => normalizeSnapshot(s).windows[name])];
    for (const observed of recorded) {
      if (!observed) continue;
      const sameWindow = Date.parse(observed.resetsAt) === Date.parse(after.resetsAt) ||
        (continuing && Math.abs(Date.parse(observed.resetsAt) - Date.parse(fixed)) <= 1000);
      if ((!sameWindow && Date.parse(observed.resetsAt) > Date.parse(after.resetsAt)) ||
          (sameWindow && observed.used > after.used)) refuse(`${name}: window or usage regressed against recorded evidence`);
    }
    if (continuing) continue;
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
  if (!segmented) {
    // v1: use the ordinary gate to validate sources, deadline, capacity and all mandatory
    // reserves. This is eligibility only: no admission decision is recorded or granted.
    const decision = admitDispatch({ policy: mission.policy, phase: 'execution', baseline: mission.baseline,
      current: snapshot, windowBaselines: next, now });
    if (!decision.admit) refuse(decision.reasons.join('; '));
  }
  // v2: a renewed segment closes at the highest observed usage admission already counted. Conservative
  // accounting (Codex continuity v2) may raise it from credible native readings of the same window that
  // were not accepted; closing below it would lower counted consumption. Readings of other windows (the
  // renewed one) never raise it, so their identity conflicts are irrelevant to the closing value.
  let closing;
  if (segmented && renewed.length) {
    if (!CONTINUITY_VERSIONS.includes(continuityVersion)) refuse('unsupported continuity contract');
    const conservative = conservativeAccounting(mission, decisions, events, readings, continuityVersion, { segmented }).state;
    closing = Object.fromEntries(renewed.map(name => [name, { high: conservative[name].high, observedAt: conservative[name].segment.observedAt }]));
  }
  const continuity = accountingObservation(retained, current, renewed, undefined, segmented ? continuityVersion : 1, undefined, { segmented, closing });
  if (continuity.conflicts.length) refuse(continuity.conflicts.join('; '));
  if (!segmented) return { renewed, windowBaselines: next };
  // Audit witness of each renewed window (recomputed and compared on replay; never a source of truth).
  const segments = Object.fromEntries(renewed.map(name => {
    const w = continuity.state[name];
    if (!validSegmentedWindow(w)) refuse(`${name}: segmented accounting state invalid`);
    return [name, { carried: w.carried, closed: w.closed.at(-1) }];
  }));
  return { renewed, windowBaselines: next, segments };
}

export function renewalEvent(mission, decisions, events, snapshot, renewed, now, segments, continuityVersion) {
  const v2 = segmentedContract(mission);
  if (v2 !== (segments !== undefined) || v2 !== CONTINUITY_VERSIONS.includes(continuityVersion)) throw new Error('renewal segments must match the mission renewal contract');
  const body = { type: 'quota-renewal', version: renewalContract(mission), sequence: events.length + 1, previous: events.at(-1)?.hash ?? null,
    mission: missionIdentity(mission), decisions: { count: decisions.length, hash: digest(decisions) },
    policy: mission.policy, snapshot, renewed, ...(v2 ? { segments, continuityVersion } : {}), at: new Date(now).toISOString() };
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
  // The unobserved interval ends at the closed reset, bounded by the renewal capture (an approximate reset
  // may lie after it) and never before the last observation.
  const end = Math.min(Date.parse(reset), Date.parse(current.capturedAt));
  // A decision row's time (its admission) may follow the renewal capture: the interval is then empty, at its end
  // (the closed reset, bounded by the capture).
  const unobserved = { from: new Date(Math.min(Date.parse(lastObservedAt), end)).toISOString(), to: new Date(end).toISOString() };
  // A renewed window that started after the closed reset leaves a gap where further provider windows may
  // have existed; it is declared, never filled. Timestamp rounding (or the approximate manual reset
  // allowance) is not a gap.
  const tolerance = before.approximate === true || approximateSources(before.anchor, current) ? APPROXIMATE_RESET_MS : SLIDE_MARGIN_MS;
  const start = Date.parse(after.resetsAt) - WINDOW_MS[name];
  const closed = { reset, base: before.segment.base, high: before.high, consumed: before.high - before.segment.base, lastObservedAt,
    measurement: before.segment.measured ? 'measured' : 'observed', renewedAt: current.capturedAt, unobserved,
    ...(Number.isFinite(start) && start > Date.parse(reset) + tolerance ? { gap: { from: reset, to: new Date(start).toISOString(), windows: 'possible' } } : {}) };
  return { carried: before.carried + closed.consumed, closed: [...before.closed, closed] };
}

// Closing evidence never lowers the retained high-water mark or its last observation.
const closedAt = (before, closing) => !closing ? before : { ...before, high: Math.max(before.high, closing.high),
  segment: { ...before.segment, observedAt: new Date(Math.max(Date.parse(before.segment.observedAt), Date.parse(closing.observedAt))).toISOString() } };

/** Cumulative per-window totals of a segmented accounting state. No consumption is inferred. */
export function segmentedTotals(state) {
  return Object.fromEntries(Object.entries(state).map(([name, w]) => {
    if (!w.segment) throw new Error(`${name}: accounting state is not segmented`);
    if (!validSegmentedWindow(w)) throw new Error(`${name}: segmented accounting state invalid`);
    const current = w.high - w.segment.base;
    const measured = w.segment.measured && w.closed.every(s => s.measurement === 'measured');
    return [name, { version: SEGMENTED_ACCOUNTING_VERSION, carried: w.carried, current, consumed: w.carried + current, segments: w.closed.length + 1,
      measurement: { source: measured ? 'measured' : 'observed', bound: w.closed.length ? 'lower-bound' : 'exact-at-observation',
        unobserved: w.closed.map(s => ({ ...s.unobserved, ...(s.gap ? { gap: s.gap } : {}) })) } }];
  }));
}

// Raw readings never replace accounting anchors. Positive evidence establishes
// one reset identity and a high-water mark, until an authorized renewal advances it.
export function accountingObservation(state, current, renewed = [], selected = Object.keys(state), continuityVersion = 1, now = Date.parse(current?.capturedAt), { segmented = false, closing = {} } = {}) {
  const next = { ...state }, conflicts = [];
  for (const [name, before] of Object.entries(state)) {
    if (!selected.includes(name)) continue;
    const after = current.windows[name];
    if (!after) { conflicts.push(`${name}: accounting observation missing`); continue; }
    if (segmented && !before.segment) { conflicts.push(`${name}: accounting state is not segmented`); continue; }
    if (renewed.includes(name)) {
      next[name] = { anchor: current, high: after.used, reset: after.used > 0 ? after.resetsAt : null, projection: after.resetsAt,
        ...(segmented ? { ...closeSegment(name, closedAt(before, closing[name]), current, after), segment: segmentOf(0, current) } : {}) };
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
      // A v2 event's closing values are part of its witness, verified by resolveRenewals before any use.
      const closing = segmented && event.segments ? Object.fromEntries(Object.entries(event.segments).map(([name, s]) => [name, { high: s.closed.high, observedAt: s.closed.lastObservedAt }])) : {};
      const result = accountingObservation(state, normalizeSnapshot(event.snapshot), event.renewed, undefined, event.continuityVersion ?? mission.continuityVersion ?? 1, Date.parse(event.at), { ...opts, closing });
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
      const sameNativeWindow = after && QUANTUM_WINDOWS[continuityVersion]?.includes(name) && before.used > 0 &&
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
export function resolveRenewals(mission, decisions, events, readings = [], { adoptions = [] } = {}) {
  verifyContinuityContracts(mission, decisions, events, readings, adoptions);
  let windowBaselines = {}, previous = null, at = Date.parse(mission.startedAt), count = 0;
  const observations = [];
  for (const [i, event] of events.entries()) {
    const { hash, ...body } = event;
    if (event.type !== 'quota-renewal' || event.version !== renewalContract(mission) || Object.hasOwn(event, 'segments') !== segmentedContract(mission) ||
        event.sequence !== i + 1 || event.previous !== previous ||
        event.mission !== missionIdentity(mission) || hash !== digest(body) || !Array.isArray(event.renewed) || !event.renewed.length ||
        !Number.isInteger(event.decisions?.count) || event.decisions.count < count || event.decisions.count > decisions.length ||
        Date.parse(event.at) < at || !Number.isFinite(Date.parse(event.at))) refuse('invalid renewal chain');
    const prefix = decisions.slice(0, event.decisions.count);
    if (event.decisions.hash !== digest(prefix)) refuse('admission evidence changed since renewal');
    assertPolicyContinuation(event.policy, mission.policy);
    const priorReadings = readings.filter(r => r.decisions.count <= prefix.length && r.renewals.count <= i);
    if (segmentedContract(mission) && !CONTINUITY_VERSIONS.includes(event.continuityVersion)) refuse('invalid renewal chain');
    const plan = planRenewal({ ...mission, policy: event.policy }, prefix, windowBaselines, event.snapshot, Date.parse(event.at), observations, events.slice(0, i), priorReadings,
      segmentedContract(mission) ? event.continuityVersion : undefined);
    if (canonical(plan.renewed) !== canonical(event.renewed)) refuse('renewed windows do not match evidence');
    if (segmentedContract(mission) && canonical(plan.segments) !== canonical(event.segments)) refuse('renewal segments do not match evidence');
    windowBaselines = plan.windowBaselines;
    previous = hash; at = Date.parse(event.at); count = event.decisions.count;
    observations.push(event.snapshot);
  }
  return { windowBaselines, events };
}

// Shared pure resolver for native operations and read-only canonical advisory checks.
export function resolveAccounting(mission, decisions, events = [], readings = [], { adoptions = [] } = {}) {
  if ((mission.renewalVersion !== undefined && !RENEWAL_VERSIONS.includes(mission.renewalVersion)) ||
      (mission.observationVersion !== undefined && mission.observationVersion !== 1)) throw new Error('unsupported accounting schema');
  for (const row of decisions) if (row.continuityVersion !== undefined && !CONTINUITY_VERSIONS.includes(row.continuityVersion)) throw new Error('unsupported decision continuity contract');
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
    if (row.continuityVersion !== undefined && !CONTINUITY_VERSIONS.includes(row.continuityVersion)) throw new Error('unsupported observation continuity contract');
    const available = accountingSnapshot(row.snapshot, mission.baseline, mission.policy, Date.parse(row.at));
    if (row.accepted.some(name => !available.windows[name])) throw new Error('invalid accepted observation window');
    previous = fingerprint; decisionCount = row.decisions.count; renewalCount = row.renewals.count;
  }
  const resolved = resolveRenewals(mission, decisions, events, readings, { adoptions });
  const retained = retainedAccounting(mission, decisions, events, readings, { segmented: segmentedContract(mission) });
  if (segmentedContract(mission) && !Object.values(retained).every(validSegmentedWindow)) throw new Error('inconsistent segmented accounting');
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
  if (mission.baseline.provider !== 'codex') return { state, conflicts };
  // Contract 2: fiveHour; contract 3 (INT-09Z-Q.7): fiveHour and weekly, with the same rule per window.
  for (const name of QUANTUM_WINDOWS[continuityVersion] ?? []) {
    if (!state[name]) continue;
    const before = state[name], anchor = before.anchor.windows[name];
    let high = anchor.used, captured = Date.parse(before.anchor.capturedAt), observed = false;
    for (const row of readings) {
      let sample;
      try { sample = accountingSnapshot(row.snapshot, mission.baseline, mission.policy, Date.parse(row.at)); } catch { continue; }
      const after = sample.windows[name];
      if (!sample.credible || sample.source !== 'native' || !after || Date.parse(sample.capturedAt) < Date.parse(before.anchor.capturedAt)) continue;
      if (anchor.used === 0 && before.reset !== null && after.used === 0) continue;
      if (Date.parse(sample.capturedAt) < captured || !windowContinuity({ anchor: before.anchor, current: sample,
        name, before: anchor, after, establishedReset: before.reset, establishedApproximate: before.approximate === true, minimumUsed: 0,
        continuityVersion, now: Date.parse(row.at) })) {
        conflicts.push(`${name}: credible historical observation remains regressive or identity ambiguous`);
        continue;
      }
      captured = Date.parse(sample.capturedAt); high = Math.max(high, after.used); observed = true;
    }
    // Segmented (Q.2): a credible native observation also advances the open segment's last observation, so
    // its unobserved interval never starts before evidence that was counted.
    state[name] = { ...before, high: Math.max(before.high, high),
      ...(before.segment && observed ? { segment: { ...before.segment, observedAt: new Date(Math.max(Date.parse(before.segment.observedAt), captured)).toISOString() } } : {}) };
  }
  return { state, conflicts };
}

// INT-09Z-Q.5 per-window ceiling compliance. Nothing is estimated: a closed segment is verified only when an
// observation of that window was *captured* strictly after its last granted admission (work admitted later is
// otherwise unobserved). Observations are the retained, accepted readings dated by their snapshot capture time;
// decision clocks never date an observation (a decision may reuse an older snapshot); `exceeded-at-observation` compares the observed cumulative consumption with the mode's limit;
// `not-applicable` only where no ceiling applies (advisory without a hard ceiling). Windows are independent:
// a verified weekly window is reported as `coveredBy` for an unverifiable five-hour window, never as its proof.
function windowSegments(name, decisions, events, readings, extra = [], now = Infinity) {
  const closing = events.map((e, index) => ({ e, index })).filter(({ e }) => e.renewed.includes(name));
  const bounds = [{ decisions: 0, renewals: 0 }, ...closing.map(({ e, index }) => ({ decisions: e.decisions.count, renewals: index + 1, event: e }))];
  return bounds.map((start, i) => {
    const end = bounds[i + 1];
    const rows = decisions.slice(start.decisions, end ? end.decisions : decisions.length);
    const admissions = rows.filter(r => r.decision.admit).map(r => Date.parse(r.decision.at));
    const lastAdmission = admissions.length ? Math.max(...admissions) : null;
    const inSegment = readings.filter(r => r.renewals.count >= start.renewals && (!end || r.renewals.count < end.renewals));
    const observed = inSegment.filter(r => r.accepted.includes(name)).map(r => Date.parse(r.snapshot.capturedAt));
    // INT-09Z-Q.4: account observations of the same window identity (any mission on the account) close a segment too.
    const identity = end ? end.event.segments?.[name]?.closed.reset : null;
    // Only past captures of that identity taken before its reset count (a later or future capture proves nothing).
    if (identity) for (const o of extra) if (o.resetsAt && Date.parse(o.resetsAt) === Date.parse(identity) &&
      Date.parse(o.capturedAt) <= now && Date.parse(o.capturedAt) < Date.parse(identity)) observed.push(Date.parse(o.capturedAt));
    // The reading that established the closing renewal belongs to the next window, not to this segment's uncertainty.
    // It is identified by position (retained just before the event) and snapshot digest, never by capture time alone.
    const closing = end ? digest(end.event.snapshot) : null;
    const isClosing = r => closing !== null && r.renewals.count === end.renewals - 1 && digest(r.snapshot) === closing;
    const unaccepted = inSegment.filter(r => r.snapshot?.windows?.[name] && !r.accepted.includes(name) && !isClosing(r)).length;
    const lastObservation = observed.length ? Math.max(...observed) : null;
    return { closed: Boolean(end), reset: end ? end.event.segments?.[name]?.closed.reset ?? null : null,
      lastAdmissionAt: lastAdmission === null ? null : new Date(lastAdmission).toISOString(),
      lastObservationAt: lastObservation === null ? null : new Date(lastObservation).toISOString(),
      verified: lastAdmission === null || observed.some(at => at > lastAdmission), unaccepted };
  });
}
export const COMPLIANCE_VERSION = 1;
export function windowCompliance({ mission, decisions, events = [], readings = [], consumed = {}, now, accountObservations = {} }) {
  const governance = governanceAt(mission.policy, now);
  const limits = phaseCapacity(mission.policy, 'closure', now).windows;
  const result = {};
  for (const name of Object.keys(mission.policy.windows)) {
    const limit = limits[name].limit;
    const applicable = governance.budgetMode === 'strict' ? limit.ceiling : limit.hardCeiling ?? null;
    const segments = windowSegments(name, decisions, events, readings, accountObservations[name] ?? [], now);
    const closed = segments.filter(s => s.closed);
    const value = consumed[name];
    const state = applicable === null ? 'not-applicable' : !Number.isSafeInteger(value) ? 'unverifiable'
      : value > applicable ? 'exceeded-at-observation' : closed.every(s => s.verified) ? 'verified' : 'unverifiable';
    result[name] = { version: COMPLIANCE_VERSION, state, mode: governance.budgetMode, limit: applicable, consumed: Number.isSafeInteger(value) ? value : null,
      ...(Number.isSafeInteger(value) ? {} : { reason: 'no counted consumption at this observation' }),
      closedSegments: closed.map(({ closed: _, unaccepted: __, ...s }) => s), open: segments.at(-1),
      unacceptedObservations: segments.reduce((n, s) => n + s.unaccepted, 0) };
  }
  if (result.fiveHour?.state === 'unverifiable' && result.weekly?.state === 'verified' && !result.weekly.closedSegments.length) result.fiveHour.coveredBy = 'weekly';
  return result;
}
/** Account observations recorded by the mission's own decisions (replayable inputs of their compliance). */
export function recordedAccountObservations(decisions) {
  const merged = {};
  for (const row of decisions) for (const [name, list] of Object.entries(row.accountObservations ?? {})) {
    const known = merged[name] ??= [];
    for (const o of list) if (!known.some(k => k.resetsAt === o.resetsAt && k.capturedAt === o.capturedAt)) known.push({ resetsAt: o.resetsAt, capturedAt: o.capturedAt });
  }
  return merged;
}

/** Read-only: windows whose open segment holds a granted admission without a later observation. */
export function segmentClosingHints(compliance, state) {
  return Object.entries(compliance).filter(([, c]) => c.open && !c.open.verified)
    .map(([name, c]) => ({ window: name, before: state[name]?.reset ?? state[name]?.projection ?? null, lastAdmissionAt: c.open.lastAdmissionAt,
      action: 'take a native closing observation of this window before its reset (no extra acquisition is performed automatically)' }));
}

export function evaluateAccountingAdmission(mission, decisions, state, current, phase, now, continuityVersion = mission.continuityVersion ?? 1, { accountObservations = {} } = {}) {
  const correctionsUsed = decisions.filter(r => r.decision.phase === 'correction' && r.decision.admit).length;
  const segmented = segmentedContract(mission);
  const conservative = conservativeAccounting(mission, decisions, state.events, state.readings, continuityVersion, { segmented });
  const decision = admitDispatch({ policy: mission.policy, phase, baseline: mission.baseline, current, now,
    correctionsUsed, windowBaselines: state.windowBaselines, continuityVersion, retainedWindows: conservative.state, segmented });
  const conflicts = renewalConflicts(state.events, current, mission, decisions, state.readings, continuityVersion, now);
  if (conflicts.length) { decision.admit = false; decision.reasons.push(...conflicts); }
  if (segmented) {
    // INT-09Z-Q.5: ceiling compliance per window; with the explicit strict option, an unverifiable window refuses.
    const compliance = windowCompliance({ mission, decisions, events: state.events, readings: state.readings,
      consumed: Object.fromEntries(Object.entries(decision.windows).map(([name, w]) => [name, w.consumed])), now, accountObservations });
    const governance = governanceAt(mission.policy, now);
    for (const [name, c] of Object.entries(compliance)) {
      if (decision.windows[name]) decision.windows[name].ceilingCompliance = c.state;
      if (governance.requireVerifiedCeiling && c.state === 'unverifiable') { decision.admit = false; decision.reasons.push(`${name}: ceiling compliance unverifiable (requireVerifiedCeiling)`); }
    }
    if (decision.reasons.length) decision.next = nextActions(decision.reasons, { segmented });
  }
  return decision;
}
