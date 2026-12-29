// INT-09Z-Q.2: renewal contract v2 (reconciliation separated from authorization) and the four Q.1
// reserves. Isolated private journals, synthetic observations and deterministic clocks: no provider
// call, no real reset, no wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, open } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, renew, override, adoptContinuity } from '../orchestration/native/mission.mjs';
import { admitDispatch, normalizeSnapshot, validSegmentedWindow } from '../core/budget-gate.mjs';
import { accountingObservation, conservativeAccounting, continuityContract, digest, planRenewal, renewalEvent, resolveRenewals, retainedAccounting, segmentedTotals, verifyContinuityContracts } from '../orchestration/native/renewal.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const WEEK = 10080;
// Manual Codex readings follow the display (remaining percentage); everything else reports used percentage.
const snap = (minute, fiveReset, five, week = 3, { weekReset = WEEK, source = 'native', provider = 'codex' } = {}) => {
  const reading = used => (source === 'manual' && provider === 'codex' ? { remainingPercent: 100 - used } : { usedPercent: used });
  return { provider, source, capturedAt: at(minute),
    windows: { fiveHour: { ...reading(five), resetsAt: at(fiveReset) }, weekly: { ...reading(week), resetsAt: at(weekReset) } } };
};
// Strict schema-1 policy: fiveHour execution threshold 45 - 17 = 28, validation 45 - 3 = 42.
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } },
    weekly: { ceiling: 12, reserve: { correction: 1, validation: 2, closure: 1 } } } };

async function mission(t, { renewalVersion = 2, baseline = snap(0, 300, 10) } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-renewal-v2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await begin(dir, { policy, baseline, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic', renewalVersion });
  return dir;
}
const rows = async (dir, name) => (await readFile(path.join(dir, name), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const json = async (dir, name) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
const exec = (dir, minute, five, phase = 'execution', week = 3, reset = 600) => admit(dir, phase, { snapshot: snap(minute, reset, five, week), now: T + (minute + 1) * MIN });

test('Q.2 v2: an admitted mission reconciles a legitimate reset and keeps its cumulative consumption', async t => {
  const dir = await mission(t);
  assert.equal((await json(dir, 'mission.json')).renewalVersion, 2);
  assert.equal((await exec(dir, 60, 20, 'execution', 3, 300)).admit, true);
  const renewed = await renew(dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN });
  assert.deepEqual([renewed.status, renewed.renewed, renewed.admission], ['renewed', ['fiveHour'], false]);
  const [event] = await rows(dir, 'renewals.jsonl');
  assert.equal(event.version, 2);
  assert.equal(event.segments.fiveHour.carried, 10);
  assert.deepEqual([event.segments.fiveHour.closed.base, event.segments.fiveHour.closed.high, event.segments.fiveHour.closed.reset], [10, 20, at(300)]);
  // The renewal granted nothing: the decision ledger is unchanged.
  assert.equal((await rows(dir, 'decisions.jsonl')).length, 1);
  const validation = await exec(dir, 320, 9, 'validation');
  assert.equal(validation.admit, true);
  const w = validation.windows.fiveHour;
  assert.deepEqual([w.consumed, w.carried, w.segments, w.basis, w.threshold, w.ceiling], [19, 10, 2, 'consumed-since-baseline-segmented', 42, 45]);
  const last = (await rows(dir, 'decisions.jsonl')).at(-1);
  assert.deepEqual(last.renewal, { sequence: 1, hash: event.hash });
});

test('Q.2 separation: a legitimate reset is recorded while admission stays refused; only a dated owner override authorizes more', async t => {
  const dir = await mission(t);
  assert.equal((await exec(dir, 60, 30, 'execution', 3, 300)).admit, true);
  assert.equal((await renew(dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN })).status, 'renewed');
  const refused = await exec(dir, 320, 9);
  assert.equal(refused.admit, false);
  assert.deepEqual(refused.reasons, ['fiveHour: execution budget exhausted (29/28)']);
  // Budget exhausted: v1 eligibility would refuse this renewal; v2 still records the evidence.
  const second = await renew(dir, { snapshot: snap(610, 900, 2), now: T + 611 * MIN });
  assert.deepEqual([second.status, second.admission], ['renewed', false]);
  assert.equal((await rows(dir, 'renewals.jsonl'))[1].segments.fiveHour.carried, 20 + 9, 'refused evidence is carried, never discarded');
  const still = await exec(dir, 615, 2, 'execution', 3, 900);
  assert.deepEqual([still.admit, still.reasons], [false, ['fiveHour: execution budget exhausted (31/28)']]);
  await override(dir, { ...policy, overrides: [{ at: at(616), window: 'fiveHour', ceiling: 60, reason: 'owner extension' }] });
  const extended = await exec(dir, 620, 2, 'execution', 3, 900);
  assert.equal(extended.admit, true);
  assert.deepEqual([extended.windows.fiveHour.consumed, extended.windows.fiveHour.ceiling, extended.windows.fiveHour.originalCeiling], [31, 60, 45]);
});

test('Q.2 v2 reconciliation validates evidence only: source, freshness, identity and regressions still refuse without an event', async t => {
  const dir = await mission(t);
  await exec(dir, 60, 20, 'execution', 3, 300);
  const cases = [
    [snap(310, 600, 4, 3, { source: 'manual' }), T + 311 * MIN, /source manual not accepted/],
    [snap(310, 600, 4), T + 310 * MIN + 900001, /stale or invalid snapshot clock/],
    [snap(250, 600, 4), T + 251 * MIN, /reset is ambiguous, premature or regressing/],
    [snap(310, 290, 4), T + 311 * MIN, /regress/],
    [snap(310, 600, 4, 3, { provider: 'claude' }), T + 311 * MIN, /provider changed/],
  ];
  for (const [snapshot, now, pattern] of cases) await assert.rejects(renew(dir, { snapshot, now }), pattern);
  assert.deepEqual(await rows(dir, 'renewals.jsonl'), []);
});

test('Q.2 v2 preserves candidates, gates and claims; a closure or unknown evidence still refuses', async t => {
  const dir = await mission(t);
  await exec(dir, 60, 20, 'execution', 3, 300);
  const evidence = { 'candidates.jsonl': '{"type":"candidate"}\n', 'gates.jsonl': '{"type":"gate"}\n', [`validation-claim-validator-${'a'.repeat(32)}`]: '{}\n' };
  for (const [name, text] of Object.entries(evidence)) { const h = await open(path.join(dir, name), 'wx', 0o600); await h.writeFile(text); await h.close(); }
  assert.equal((await renew(dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN })).status, 'renewed');
  for (const [name, text] of Object.entries(evidence)) assert.equal(await readFile(path.join(dir, name), 'utf8'), text, `${name} preserved`);
  const unknown = await open(path.join(dir, 'stray.json'), 'wx', 0o600); await unknown.close();
  await assert.rejects(renew(dir, { snapshot: snap(610, 900, 2), now: T + 611 * MIN }), /active or unknown mission evidence/);
  await rm(path.join(dir, 'stray.json'));
  const closure = await open(path.join(dir, 'closure.json'), 'wx', 0o600); await closure.writeFile('{}\n'); await closure.close();
  await assert.rejects(renew(dir, { snapshot: snap(610, 900, 2), now: T + 611 * MIN }), /closed, frozen or ambiguous/);
});

test('Q.2 v1 compatibility and safe refusal of unknown or inconsistent contracts', async t => {
  const v1 = await mission(t, { renewalVersion: 1 });
  assert.equal((await json(v1, 'mission.json')).renewalVersion, 1);
  await exec(v1, 60, 20, 'execution', 3, 300);
  await assert.rejects(renew(v1, { snapshot: snap(310, 600, 4), now: T + 311 * MIN }), /historical admission succeeded/);
  await assert.rejects(mission(t, { renewalVersion: 3 }), /unsupported renewal contract/);
  // An unknown contract written into an existing mission is refused by every reader.
  const tampered = await mission(t);
  const record = await json(tampered, 'mission.json');
  await writeFile(path.join(tampered, 'mission.json'), JSON.stringify({ ...record, renewalVersion: 3 }));
  await assert.rejects(exec(tampered, 60, 20), /unsupported native renewal schema/);
});

test('Q.2 v2 events are verified on replay: version, segments witness and chain hash', async t => {
  const dir = await mission(t);
  await exec(dir, 60, 20, 'execution', 3, 300);
  await renew(dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN });
  const file = path.join(dir, 'renewals.jsonl');
  const [event] = await rows(dir, 'renewals.jsonl');
  const rehash = body => { const { hash, ...rest } = body; return { ...rest, hash: digest(rest) }; };
  const variants = [
    [rehash({ ...event, segments: { fiveHour: { ...event.segments.fiveHour, carried: 0 } } }), /renewal segments do not match evidence/],
    [rehash({ ...event, version: 1 }), /invalid renewal chain/],
    [rehash((({ segments, ...rest }) => rest)(event)), /invalid renewal chain/],
    [{ ...event, segments: { fiveHour: { ...event.segments.fiveHour, carried: 99 } } }, /invalid renewal chain/],
  ];
  for (const [forged, pattern] of variants) {
    await writeFile(file, `${JSON.stringify(forged)}\n`);
    await assert.rejects(exec(dir, 320, 9, 'validation'), pattern);
  }
  await writeFile(file, `${JSON.stringify(event)}\n`);
  assert.equal((await exec(dir, 320, 9, 'validation')).admit, true);
});

test('Q.2 deterministic resumption: repeated renewal is idempotent; a renewal left without admission is counted once by the next admission; a residual lock refuses', async t => {
  const dir = await mission(t);
  await exec(dir, 60, 20, 'execution', 3, 300);
  assert.equal((await renew(dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN })).status, 'renewed');
  // Interruption after the renewal event and before any admission: replaying the same evidence changes nothing.
  assert.deepEqual(await renew(dir, { snapshot: snap(312, 600, 4), now: T + 313 * MIN }), { status: 'unchanged', renewed: [], admission: false });
  assert.equal((await rows(dir, 'renewals.jsonl')).length, 1);
  const decision = await exec(dir, 320, 9, 'validation');
  assert.deepEqual([decision.windows.fiveHour.carried, decision.windows.fiveHour.consumed], [10, 19]);
  const record = await json(dir, 'mission.json');
  const decisions = await rows(dir, 'decisions.jsonl'), events = await rows(dir, 'renewals.jsonl'), readings = await rows(dir, 'observations.jsonl');
  // Replaying the journals reconstructs the same anchor and the same single closed segment.
  assert.deepEqual(resolveRenewals(record, decisions, events, readings).windowBaselines, { fiveHour: events[0].snapshot });
  const replayed = retainedAccounting(record, decisions, events, readings, { segmented: true }).fiveHour;
  assert.deepEqual([replayed.carried, replayed.closed.length], [10, 1]);
  const lock = await open(path.join(dir, 'transition.lock'), 'wx', 0o600); await lock.close();
  await assert.rejects(exec(dir, 330, 9, 'validation'), /busy or interrupted/);
});

// ---- The four Q.1 reserves ----

const state0 = () => retainedAccounting({ baseline: snap(0, 300, 10), policy }, [], [], [], { segmented: true });

test('Q.1 reserve 1: gap tolerance absorbs timestamp rounding and the approximate manual allowance', () => {
  const close = (startOffsetMs, source = 'native') => {
    const resetsAt = new Date(T + 300 * MIN + startOffsetMs + 300 * MIN).toISOString();
    const current = { ...normalizeSnapshot(snap(310, 600, 4, 3, { source })), windows: { fiveHour: { used: 4, resetsAt }, weekly: { used: 3, resetsAt: at(WEEK) } } };
    return accountingObservation(state0(), current, ['fiveHour'], undefined, 1, undefined, { segmented: true }).state.fiveHour.closed[0];
  };
  assert.equal(close(30000).gap, undefined, 'rounding within the slide margin is not a gap');
  assert.deepEqual(close(2 * MIN).gap, { from: at(300), to: at(302), windows: 'possible' });
  assert.equal(close(4 * MIN, 'manual').gap, undefined, 'manual readings use the approximate reset allowance');
  assert.ok(close(6 * MIN, 'manual').gap);
});

test('Q.1 reserve 2: the unobserved interval is bounded by the renewal capture', () => {
  // An approximate (manual) established reset may lie after the renewal capture.
  const current = normalizeSnapshot(snap(298, 600, 4, 3, { source: 'manual' }));
  const closed = accountingObservation(state0(), current, ['fiveHour'], undefined, 1, undefined, { segmented: true }).state.fiveHour.closed[0];
  assert.deepEqual(closed.unobserved, { from: at(0), to: at(298) });
  assert.ok(Date.parse(closed.unobserved.to) <= Date.parse(closed.renewedAt));
});

test('Q.1 reserve 3: segmented conservative accounting advances the open segment observation coherently', () => {
  const baseline = snap(0, 300, 10);
  const record = { baseline, policy, continuityVersion: 2 };
  const reading = { decisions: { count: 0 }, renewals: { count: 0 }, snapshot: snap(30, 300, 25), at: at(30), accepted: [] };
  const segmented = conservativeAccounting(record, [], [], [reading], 2, { segmented: true });
  assert.deepEqual(segmented.conflicts, []);
  assert.deepEqual([segmented.state.fiveHour.high, segmented.state.fiveHour.segment.observedAt, segmented.state.fiveHour.segment.base], [25, at(30), 10]);
  assert.equal(validSegmentedWindow(segmented.state.fiveHour), true);
  assert.equal(segmentedTotals(segmented.state).fiveHour.consumed, 15);
  const v1 = conservativeAccounting(record, [], [], [reading], 2);
  assert.equal(v1.state.fiveHour.high, 25);
  assert.equal('segment' in v1.state.fiveHour, false, 'v1 shape unchanged');
});

test('Q.1 reserve 4 (P0): carried must equal the exact sum of well-formed closed segments; anything else is refused', () => {
  const valid = retainedAccounting({ baseline: snap(0, 300, 10), policy },
    [{ type: 'budget', decision: { admit: true, phase: 'execution', reasons: [], source: 'native', at: at(60), windows: { fiveHour: { used: 30, resetsAt: at(300) }, weekly: { used: 3, resetsAt: at(WEEK) } } } }],
    [{ decisions: { count: 1 }, snapshot: snap(310, 600, 4), renewed: ['fiveHour'], at: at(310) }], [], { segmented: true });
  assert.equal(validSegmentedWindow(valid.fiveHour), true);
  const segment = valid.fiveHour.closed[0];
  const forged = {
    'carried above the closed sum': { ...valid.fiveHour, carried: 21 },
    'carried below the closed sum': { ...valid.fiveHour, carried: 0 },
    'segment consumption inconsistent': { ...valid.fiveHour, closed: [{ ...segment, consumed: 25 }] },
    'segment high below base': { ...valid.fiveHour, carried: 0, closed: [{ ...segment, high: 5, consumed: -5 }] },
    'unordered resets': { ...valid.fiveHour, carried: 40, closed: [segment, { ...segment }] },
    'unobserved interval after the renewal': { ...valid.fiveHour, closed: [{ ...segment, unobserved: { ...segment.unobserved, to: at(400) } }] },
    'open segment base above high': { ...valid.fiveHour, segment: { ...valid.fiveHour.segment, base: 50 } },
    'malformed closed entry': { ...valid.fiveHour, closed: [{ ...segment, measurement: 'estimated' }] },
  };
  const request = { policy, phase: 'execution', baseline: snap(0, 300, 10), current: snap(320, 600, 9), now: T + 321 * MIN,
    windowBaselines: { fiveHour: snap(310, 600, 4) }, segmented: true };
  for (const [label, window] of Object.entries(forged)) {
    assert.equal(validSegmentedWindow(window), false, label);
    const decision = admitDispatch({ ...request, retainedWindows: { ...valid, fiveHour: window } });
    assert.equal(decision.admit, false, label);
    assert.ok(decision.reasons.includes('fiveHour: segmented accounting state missing or invalid'), label);
    assert.throws(() => segmentedTotals({ fiveHour: window }), /segmented accounting state invalid/, label);
  }
  assert.equal(admitDispatch({ ...request, retainedWindows: valid }).windows.fiveHour.consumed, 20 + 9);
});

test('Q.2 correction: a v2 renewal closes at the conservative high admission already counted (Codex continuity v2), and replay agrees', () => {
  const baseline = snap(0, 300, 10);
  const record = { version: 1, mode: 'implementation', criteriaHash: null, continuityVersion: 2, reliabilityVersion: 1, startedAt: at(0), task: 'synthetic',
    gates: ['validator', 'reviewer'], policy, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'], baseline,
    prerequisites: { budget: 'ready', snapshot: 'ready', telemetry: { status: 'unknown', reason: 'not supplied' } }, requireFreeze: true, renewalVersion: 2, observationVersion: 1 };
  // A credible native reading of the same window that accounting did not accept: admission counts it conservatively.
  const reading = { decisions: { count: 0 }, renewals: { count: 0 }, snapshot: snap(30, 300, 25), at: at(30), accepted: [], continuityVersion: 2 };
  const before = conservativeAccounting(record, [], [], [reading], 2, { segmented: true });
  assert.equal(segmentedTotals(before.state).fiveHour.consumed, 15);
  const renewal = snap(310, 600, 4);
  const plan = planRenewal(record, [], {}, renewal, T + 311 * MIN, [], [], [reading], 2);
  assert.deepEqual([plan.segments.fiveHour.carried, plan.segments.fiveHour.closed.high, plan.segments.fiveHour.closed.lastObservedAt], [15, 25, at(30)]);
  const event = renewalEvent(record, [], [], renewal, plan.renewed, T + 311 * MIN, plan.segments, 2);
  assert.equal(event.continuityVersion, 2);
  assert.deepEqual(resolveRenewals(record, [], [event], [reading]).windowBaselines, { fiveHour: renewal });
  const after = conservativeAccounting(record, [], [event], [reading], 2, { segmented: true });
  assert.deepEqual([segmentedTotals(after.state).fiveHour.carried, segmentedTotals(after.state).fiveHour.consumed], [15, 15 + 4], 'counted consumption never decreases');
  // A forged lower closing value is refused on replay.
  const { hash, ...body } = event;
  const forgedBody = { ...body, segments: { fiveHour: { carried: 0, closed: { ...event.segments.fiveHour.closed, high: 10, consumed: 0 } } } };
  assert.throws(() => resolveRenewals(record, [], [{ ...forgedBody, hash: digest(forgedBody) }], [reading]), /renewal segments do not match evidence/);
  assert.throws(() => renewalEvent(record, [], [], renewal, plan.renewed, T + 311 * MIN, plan.segments), /must match the mission renewal contract/);
});

test('Q.2 correction: a decision recorded after the renewal capture yields an empty unobserved interval at its end (the closed reset, bounded by the capture), not a refusal', () => {
  const state = retainedAccounting({ baseline: snap(0, 300, 10), policy },
    [{ type: 'budget', decision: { admit: true, phase: 'execution', reasons: [], source: 'native', at: at(312), windows: { fiveHour: { used: 20, resetsAt: at(300) }, weekly: { used: 3, resetsAt: at(WEEK) } } } }],
    [{ decisions: { count: 1 }, snapshot: snap(310, 600, 4), renewed: ['fiveHour'], at: at(313) }], [], { segmented: true });
  assert.deepEqual(state.fiveHour.closed[0].unobserved, { from: at(300), to: at(300) });
  assert.equal(segmentedTotals(state).fiveHour.carried, 10);
});

// ---- Episode 2: declared continuity contracts are bound to the applicable contract ----

const missionRecord = (continuityVersion = 2) => ({ version: 1, mode: 'implementation', criteriaHash: null, continuityVersion, reliabilityVersion: 1, startedAt: at(0), task: 'synthetic',
  gates: ['validator', 'reviewer'], policy, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'], baseline: snap(0, 300, 10),
  prerequisites: { budget: 'ready', snapshot: 'ready', telemetry: { status: 'unknown', reason: 'not supplied' } }, requireFreeze: true, renewalVersion: 2, observationVersion: 1 });
const rehash = body => { const { hash, ...rest } = body; return { ...rest, hash: digest(rest) }; };

test('Q.2 episode 2: the validator scenario (rehashed v2 renewal declaring continuity 1, counted 15 -> 4) is refused', () => {
  const record = missionRecord(2);
  const reading = { decisions: { count: 0 }, renewals: { count: 0 }, snapshot: snap(30, 300, 25), at: at(30), accepted: [], continuityVersion: 2 };
  const renewal = snap(310, 600, 4);
  // The forger replans under continuity 1 (no conservative raise): closing at 10, carried 0.
  const forgedPlan = planRenewal(record, [], {}, renewal, T + 311 * MIN, [], [], [reading], 1);
  assert.equal(forgedPlan.segments.fiveHour.carried, 0);
  const forged = renewalEvent(record, [], [], renewal, forgedPlan.renewed, T + 311 * MIN, forgedPlan.segments, 1);
  assert.throws(() => resolveRenewals(record, [], [forged], [reading]), /renewals continuity contract mismatch/);
  const honest = planRenewal(record, [], {}, renewal, T + 311 * MIN, [], [], [reading], 2);
  assert.equal(resolveRenewals(record, [], [renewalEvent(record, [], [], renewal, honest.renewed, T + 311 * MIN, honest.segments, 2)], [reading]).events.length, 1);
});

test('Q.2 episode 2: integrated replay of a rehashed forged renewal journal is refused by admission', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-renewal-v2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await begin(dir, { policy, baseline: snap(0, 300, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic', renewalVersion: 2, continuityVersion: 2 });
  assert.equal((await exec(dir, 60, 20, 'execution', 3, 300)).admit, true);
  assert.equal((await renew(dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN })).status, 'renewed');
  const file = path.join(dir, 'renewals.jsonl');
  const [event] = await rows(dir, 'renewals.jsonl');
  assert.equal(event.continuityVersion, 2);
  await writeFile(file, `${JSON.stringify(rehash({ ...event, continuityVersion: 1 }))}\n`);
  await assert.rejects(exec(dir, 320, 9, 'validation'), /renewals continuity contract mismatch/);
  await assert.rejects(renew(dir, { snapshot: snap(610, 900, 2), now: T + 611 * MIN }), /renewals continuity contract mismatch/);
  await writeFile(file, `${JSON.stringify(event)}\n`);
  const restored = await exec(dir, 320, 9, 'validation');
  assert.deepEqual([restored.admit, restored.windows.fiveHour.consumed], [true, 19]);
});

test('Q.2 episode 2: equivalent falsifications of decisions and observations are refused; legacy contract-1 records stay valid', () => {
  const decision = (minute, cv) => ({ type: 'budget', ...(cv === undefined ? {} : { continuityVersion: cv }),
    decision: { admit: true, phase: 'execution', reasons: [], source: 'native', at: at(minute), windows: {} } });
  const observation = (minute, cv) => ({ at: at(minute), ...(cv === undefined ? {} : { continuityVersion: cv }) });
  assert.throws(() => verifyContinuityContracts(missionRecord(2), [decision(60, 1)], [], []), /decisions continuity contract mismatch/);
  assert.throws(() => verifyContinuityContracts(missionRecord(2), [], [], [observation(60, 1)]), /observations continuity contract mismatch/);
  assert.throws(() => verifyContinuityContracts(missionRecord(1), [decision(60, 2)], [], []), /decisions continuity contract mismatch/);
  assert.throws(() => verifyContinuityContracts(missionRecord(2), [decision(60)], [], []), /decisions continuity contract mismatch/, 'no implicit declaration under contract 2');
  assert.throws(() => verifyContinuityContracts(missionRecord(2), [], [{ version: 2, at: at(60) }], []), /renewals continuity contract mismatch/);
  // Legacy contract-1 records without a declaration, and v1 renewal events, remain valid.
  verifyContinuityContracts(missionRecord(1), [decision(60)], [{ version: 1, at: at(70) }], [observation(65)]);
  verifyContinuityContracts(missionRecord(2), [], [{ version: 1, at: at(70) }], []);
});

test('Q.2 episode 2: an authorized adoption applies prospectively only; retroactive, ambiguous or altered adoption histories are refused', () => {
  const record = missionRecord(1);
  const d0 = { type: 'budget', continuityVersion: 1, decision: { admit: false, phase: 'execution', reasons: ['x'], source: 'native', at: at(10), windows: {} } };
  const o0 = { at: at(10), continuityVersion: 1 };
  const adoption = (counts, minute = 20, history = { decisions: [d0], observations: [o0], renewals: [] }) => ({ kind: 'continuity-policy', at: at(minute),
    data: { version: 2, historyCounts: counts, historicalEvidence: digest(Object.fromEntries(Object.entries(history).map(([k, v]) => [k, v.slice(0, counts[k])]))) } });
  const a = adoption({ decisions: 1, observations: 1, renewals: 0 });
  const d1 = { ...d0, continuityVersion: 2, decision: { ...d0.decision, at: at(30) } };
  const contract = verifyContinuityContracts(record, [d0, d1], [], [o0], [a]);
  assert.deepEqual([contract.applicable('decisions', 0), contract.applicable('decisions', 1), contract.current()], [1, 2, 2]);
  // An earlier record rewritten to the adopted contract is retroactive: refused.
  assert.throws(() => verifyContinuityContracts(record, [{ ...d0, continuityVersion: 2 }, d1], [], [o0], [a]), /historical evidence changed|continuity contract mismatch/);
  // A later record dated before the adoption is ambiguous.
  assert.throws(() => verifyContinuityContracts(record, [d0, { ...d1, decision: { ...d1.decision, at: at(15) } }], [], [o0], [a]), /ambiguous or retroactive/);
  // A later record keeping the old contract after the adoption is refused.
  assert.throws(() => verifyContinuityContracts(record, [d0, { ...d1, continuityVersion: 1 }], [], [o0], [a]), /decisions continuity contract mismatch/);
  // Adoption bound to history that is no longer present, or out of order, is refused.
  assert.throws(() => verifyContinuityContracts(record, [], [], [o0], [a]), /history unavailable/);
  assert.throws(() => continuityContract(record, [a, adoption({ decisions: 0, observations: 1, renewals: 0 }, 25)]), /ambiguous continuity adoption history/);
});

test('Q.2 episode 2: an adoption earlier than a sealed record is refused and the mission stays readable', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-renewal-v2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const R = Date.now(), m = n => new Date(R + n * MIN).toISOString();
  const real = (minute, five) => ({ provider: 'codex', source: 'native', capturedAt: m(minute),
    windows: { fiveHour: { usedPercent: five, resetsAt: m(300) }, weekly: { usedPercent: 3, resetsAt: m(WEEK) } } });
  await begin(dir, { policy: { ...policy, deadline: m(50000) }, baseline: real(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] },
    { now: R, task: 'synthetic', renewalVersion: 2, continuityVersion: 1 });
  // A renewal attempt dated in the future retains its observation (same window: unchanged).
  assert.equal((await renew(dir, { snapshot: real(2, 10), now: R + 2 * MIN + 1000 })).status, 'unchanged');
  await assert.rejects(adoptContinuity(dir, { version: 2, authorizedBy: 'owner', reason: 'would precede recorded evidence' }), /precedes recorded evidence/);
  assert.equal((await readFile(path.join(dir, 'events.jsonl'), 'utf8')), '');
  const later = await admit(dir, 'execution', { snapshot: real(3, 11), now: R + 3 * MIN + 1000 });
  assert.equal(later.admit, true, 'the mission remains readable and admissible');
});
