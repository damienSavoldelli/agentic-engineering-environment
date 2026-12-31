// INT-09Z-Q.1: pure segmented quota accounting. Synthetic observations and deterministic clocks;
// no provider calls, no journals, no reset waits. The segmented mode is opt-in and v1 stays unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { admitDispatch, CEILING_BASIS, SEGMENTED_CEILING_BASIS } from '../core/budget-gate.mjs';
import { accountingObservation, retainedAccounting, segmentedTotals, SEGMENTED_ACCOUNTING_VERSION } from '../orchestration/native/renewal.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const at = n => new Date(T + n * 60000).toISOString();
const snap = (minute, fiveReset, weekReset, five, week, source = 'native') => ({
  provider: 'claude', source, capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(fiveReset) }, weekly: { usedPercent: week, resetsAt: at(weekReset) } },
});
// Strict (schema 1) policy: execution threshold = ceiling - later reserves (fiveHour 45 - 17 = 28, weekly 12 - 4 = 8).
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native', 'manual'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } },
    weekly: { ceiling: 12, reserve: { correction: 1, validation: 2, closure: 1 } } } };
const WEEK = 10080;
const baseline = snap(0, 300, WEEK, 10, 3);
const mission = { baseline, policy };
const windows = (five, fiveReset, week, weekReset = WEEK) => ({ fiveHour: { used: five, resetsAt: at(fiveReset) }, weekly: { used: week, resetsAt: at(weekReset) } });
const decision = (minute, admit, w, { source = 'native', reasons = admit ? [] : ['fiveHour: execution budget exhausted (99/28)'] } = {}) =>
  ({ type: 'budget', decision: { admit, phase: 'execution', reasons, source, at: at(minute), windows: w } });
const renewal = (count, snapshot, renewed) => ({ decisions: { count }, snapshot, renewed, at: snapshot.capturedAt });

// One admitted execution in the first five-hour window, a renewal, then an observation in the new window.
const history = () => {
  const renewed = snap(310, 600, WEEK, 4, 6);
  return { renewed, decisions: [decision(60, true, windows(30, 300, 5)), decision(320, true, windows(9, 600, 6))],
    events: [renewal(1, renewed, ['fiveHour'])] };
};

test('Q.1 cumulative per-window consumption carries closed segments; the renewed segment counts from 0', () => {
  const { decisions, events } = history();
  const state = retainedAccounting(mission, decisions, events, [], { segmented: true });
  const totals = segmentedTotals(state);
  assert.equal(SEGMENTED_ACCOUNTING_VERSION, 1);
  assert.deepEqual({ ...totals.fiveHour, measurement: undefined }, { version: 1, carried: 20, current: 9, consumed: 29, segments: 2, measurement: undefined });
  assert.deepEqual(totals.fiveHour.measurement, { source: 'measured', bound: 'lower-bound', unobserved: [{ from: at(60), to: at(300) }] });
  assert.deepEqual(state.fiveHour.closed.map(s => [s.reset, s.base, s.high, s.consumed, s.lastObservedAt, s.renewedAt]),
    [[at(300), 10, 30, 20, at(60), at(310)]]);
  // The weekly window never renewed: one segment, exact at observation, counted from its baseline.
  assert.deepEqual({ ...totals.weekly, measurement: undefined }, { version: 1, carried: 0, current: 3, consumed: 3, segments: 1, measurement: undefined });
  assert.deepEqual(totals.weekly.measurement, { source: 'measured', bound: 'exact-at-observation', unobserved: [] });
});

test('Q.1 v1 contract intact: the default replay keeps the exact v1 state shape and values', () => {
  const { decisions, events } = history();
  const v1 = retainedAccounting(mission, decisions, events);
  const segmented = retainedAccounting(mission, decisions, events, [], { segmented: true });
  for (const name of ['fiveHour', 'weekly']) {
    assert.deepEqual(Object.keys(v1[name]).sort(), ['anchor', 'high', 'reset', 'projection'].sort());
    for (const key of ['anchor', 'high', 'reset', 'projection']) assert.deepEqual(segmented[name][key], v1[name][key], `${name}.${key}`);
  }
  assert.throws(() => segmentedTotals(v1), /not segmented/);
  // A segmented observation never silently upgrades a v1 state.
  assert.deepEqual(accountingObservation(v1, snap(330, 600, WEEK, 9, 6), [], undefined, 1, undefined, { segmented: true }).conflicts,
    ['fiveHour: accounting state is not segmented', 'weekly: accounting state is not segmented']);
});

test('Q.1 consumption is monotone across three segments and equals the sum of observed segment highs', () => {
  const steps = [
    [decision(30, true, windows(18, 300, 4))],
    [renewal(1, snap(301, 600, WEEK, 2, 5), ['fiveHour']), decision(320, true, windows(7, 600, 6))],
    [decision(400, false, windows(15, 600, 7))],
    [renewal(3, snap(601, 900, WEEK, 1, 8), ['fiveHour']), decision(650, true, windows(5, 900, 9))],
  ];
  const decisions = [], events = [];
  let previous = -1;
  for (const step of steps) {
    for (const row of step) (row.renewed ? events : decisions).push(row);
    const total = segmentedTotals(retainedAccounting(mission, decisions, events, [], { segmented: true })).fiveHour;
    assert.ok(total.consumed >= previous, JSON.stringify(total));
    previous = total.consumed;
  }
  const final = segmentedTotals(retainedAccounting(mission, decisions, events, [], { segmented: true }));
  // (18 - 10) + (15 - 0) + (5 - 0): the refused reading of 15 is retained evidence, never discarded.
  assert.equal(final.fiveHour.consumed, 8 + 15 + 5);
  assert.equal(final.fiveHour.segments, 3);
  assert.equal(final.weekly.consumed, 9 - 3);
});

test('Q.1 windows are segmented independently: weekly alone, then both in one renewal', () => {
  const weeklyOnly = retainedAccounting(mission, [decision(60, true, windows(20, 300, 6))],
    [renewal(1, snap(70, 300, 2 * WEEK, 21, 1), ['weekly'])], [], { segmented: true });
  assert.deepEqual([weeklyOnly.fiveHour.closed.length, weeklyOnly.fiveHour.segment.base, weeklyOnly.weekly.carried, weeklyOnly.weekly.segment.base], [0, 10, 3, 0]);
  const both = retainedAccounting(mission, [decision(60, true, windows(20, 300, 6))],
    [renewal(1, snap(WEEK + 5, WEEK + 280, 2 * WEEK, 2, 1), ['fiveHour', 'weekly'])], [], { segmented: true });
  const totals = segmentedTotals(both);
  assert.deepEqual([totals.fiveHour.carried, totals.fiveHour.consumed, totals.weekly.carried, totals.weekly.consumed], [10, 12, 3, 4]);
});

test('Q.1 refused evidence is retained without regression; a contradicting successful admission still refuses', () => {
  const renewed = snap(310, 600, WEEK, 4, 6);
  const kept = retainedAccounting(mission, [decision(60, false, windows(35, 300, 5)), decision(70, false, windows(33, 300, 5))],
    [renewal(2, renewed, ['fiveHour'])], [], { segmented: true });
  assert.equal(kept.fiveHour.closed[0].high, 35, 'a lower later reading never lowers the retained high');
  assert.equal(segmentedTotals(kept).fiveHour.carried, 25);
  assert.throws(() => retainedAccounting(mission, [decision(60, false, windows(35, 300, 5)), decision(70, true, windows(33, 300, 5))], [], [], { segmented: true }),
    /successful admission contradicts retained accounting/);
});

test('Q.1 measurement quality: manual readings are observed, never measured; skipped windows are declared as a gap', () => {
  const manual = retainedAccounting(mission, [decision(60, true, windows(30, 300, 5), { source: 'manual' })],
    [renewal(1, snap(310, 600, WEEK, 4, 6), ['fiveHour'])], [], { segmented: true });
  const totals = segmentedTotals(manual);
  assert.equal(totals.fiveHour.measurement.source, 'observed');
  assert.equal(totals.weekly.measurement.source, 'observed');
  // The new five-hour window started at minute 700, after the closed reset at minute 300: windows may have
  // existed in between; nothing is inferred about them.
  const late = retainedAccounting(mission, [decision(60, true, windows(30, 300, 5))],
    [renewal(1, snap(800, 1000, WEEK, 4, 6), ['fiveHour'])], [], { segmented: true });
  assert.deepEqual(segmentedTotals(late).fiveHour.measurement.unobserved, [{ from: at(60), to: at(300), gap: { from: at(300), to: at(700), windows: 'possible' } }]);
});

test('Q.1 admission formula: cumulative consumption is gated by the unchanged threshold; no reset to zero and no ceiling extension', () => {
  const { renewed, decisions, events } = history();
  const retained = retainedAccounting(mission, decisions, events, [], { segmented: true });
  const current = snap(330, 600, WEEK, 9, 6);
  const request = { policy, phase: 'execution', baseline, current, now: T + 331 * 60000, windowBaselines: { fiveHour: renewed }, retainedWindows: retained };
  const v1 = admitDispatch(request);
  const segmented = admitDispatch({ ...request, segmented: true });
  // v1 measures from the renewal anchor (9 - 4 = 5): the mission's earlier consumption disappears.
  assert.equal(v1.admit, true);
  assert.deepEqual([v1.windows.fiveHour.consumed, v1.windows.fiveHour.basis, 'carried' in v1.windows.fiveHour], [5, CEILING_BASIS, false]);
  // Segmented: 20 carried + 9 in the new segment = 29 >= 28, so execution is refused under the same threshold.
  assert.equal(segmented.admit, false);
  assert.deepEqual(segmented.reasons, ['fiveHour: execution budget exhausted (29/28)']);
  const w = segmented.windows.fiveHour;
  assert.deepEqual([w.consumed, w.carried, w.baselineUsed, w.threshold, w.ceiling, w.segments, w.measurementBound, w.basis, w.stopAtUsed],
    [29, 20, 0, v1.windows.fiveHour.threshold, 45, 2, 'lower-bound', SEGMENTED_CEILING_BASIS, 8]);
  // The provider-capacity and owner checks stay absolute on the current window, unchanged.
  assert.equal(segmented.windows.weekly.consumed, 3);
});

test('Q.1 a single segment is exactly the v1 formula; missing segmented state fails closed', () => {
  const retained = retainedAccounting(mission, [decision(60, true, windows(20, 300, 5))], [], [], { segmented: true });
  const request = { policy, phase: 'execution', baseline, current: snap(90, 300, WEEK, 22, 5), now: T + 91 * 60000, retainedWindows: retained };
  const v1 = admitDispatch(request), segmented = admitDispatch({ ...request, segmented: true });
  assert.equal(segmented.admit, v1.admit);
  for (const name of ['fiveHour', 'weekly']) {
    assert.equal(segmented.windows[name].consumed, v1.windows[name].consumed);
    assert.equal(segmented.windows[name].stopAtUsed, v1.windows[name].stopAtUsed);
    assert.equal(segmented.windows[name].measurementBound, 'exact-at-observation');
  }
  const missing = admitDispatch({ ...request, segmented: true, retainedWindows: retainedAccounting(mission, [], []) });
  assert.equal(missing.admit, false);
  assert.deepEqual(missing.reasons, ['fiveHour: segmented accounting state missing or invalid', 'weekly: segmented accounting state missing or invalid']);
  assert.throws(() => admitDispatch({ ...request, segmented: 'yes' }), /invalid admission request/);
});
