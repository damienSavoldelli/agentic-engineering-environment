import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { admitDispatch, normalizeSnapshot, validateBudgetPolicy } from '../core/budget-gate.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';

const T0 = Date.parse('2026-12-26T20:00:00Z');
const at = minutes => new Date(T0 + minutes * 60000).toISOString();
const RESET = { fiveHour: at(300), weekly: at(10000) };
const zero = { correction: 0, validation: 0, closure: 0 };
const policy = (extra = {}) => ({ deadline: at(35), timeReserveMs: { correction: 0, validation: 0, closure: 0 }, maxSnapshotAgeMs: 120000,
  correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 8, reserve: zero }, weekly: { ceiling: 8, reserve: zero } }, ...extra });
const codex = (minute, fiveHourLeft, weeklyLeft = 90, resets = RESET) => ({ provider: 'codex', capturedAt: at(minute), windows: {
  fiveHour: { remainingPercent: fiveHourLeft, resetsAt: resets.fiveHour }, weekly: { remainingPercent: weeklyLeft, resetsAt: resets.weekly } } });
const claude = (minute, used) => ({ provider: 'claude', capturedAt: at(minute), windows: { fiveHour: { usedPercent: used, resetsAt: RESET.fiveHour } } });
const decide = (request) => admitDispatch({ policy: policy(), baseline: codex(0, 60), now: T0 + 20 * 60000, ...request });

test('provider semantics normalize explicitly to used points', () => {
  assert.equal(normalizeSnapshot(codex(0, 92)).windows.fiveHour.used, 8);
  assert.equal(normalizeSnapshot(claude(0, 8)).windows.fiveHour.used, 8);
  for (const invalid of [{ ...claude(0, 8), provider: 'codex' }, { ...codex(0, 92), provider: 'claude' }, codex(0, 101), codex(0, 7.5),
    { provider: 'other', capturedAt: at(0), windows: {} }, { ...codex(0, 9), capturedAt: 'later' }]) {
    assert.throws(() => normalizeSnapshot(invalid), /invalid quota snapshot/);
  }
});

test('observed B overrun: the final gate is refused once 8 of 8 points are visible', () => {
  const refused = decide({ phase: 'validation', current: codex(19, 52) });
  assert.equal(refused.admit, false);
  assert.deepEqual(refused.reasons, ['fiveHour: validation budget exhausted (8/8)']);
  assert.equal(decide({ phase: 'validation', current: codex(19, 53) }).admit, true);
});

test('phase thresholds preserve correction, mandatory validation and closure capacity', () => {
  const reserved = policy({ windows: { fiveHour: { ceiling: 8, reserve: { correction: 1, validation: 2, closure: 1 } } },
    timeReserveMs: { correction: 60000, validation: 120000, closure: 60000 } });
  const thresholds = Object.fromEntries(['execution', 'correction', 'validation', 'closure'].map(phase =>
    [phase, admitDispatch({ policy: reserved, phase, baseline: codex(0, 60), current: codex(19, 57), now: T0 + 20 * 60000 }).windows.fiveHour.threshold]));
  assert.deepEqual(thresholds, { execution: 4, correction: 5, validation: 7, closure: 8 });
  const run = (phase, left, minute = 20) => admitDispatch({ policy: reserved, phase, baseline: codex(0, 60), current: codex(minute - 1, left), now: T0 + minute * 60000 });
  assert.equal(run('execution', 56).admit, false, 'execution cannot consume gate reserves');
  assert.equal(run('validation', 56).admit, true);
  assert.equal(run('closure', 53).admit, true);
  assert.equal(run('closure', 52).admit, false, 'exhausted ceiling refuses closure dispatch too');
  assert.match(run('execution', 59, 32).reasons.join(), /execution deadline expired/, 'time reserve for later phases');
  assert.equal(run('closure', 59, 34).admit, true);
  assert.match(run('closure', 59, 35).reasons.join(), /closure deadline expired/);
});

test('missing, invalid, stale and reset snapshots and exhausted corrections are refused', () => {
  const cases = [
    [{ current: undefined }, /missing or invalid current snapshot/],
    [{ baseline: undefined, current: codex(19, 59) }, /missing or invalid baseline snapshot/],
    [{ current: codex(10, 59) }, /stale snapshot/],
    [{ current: codex(21, 59) }, /snapshot clock invalid/],
    [{ current: claude(19, 41) }, /provider changed/],
    [{ current: codex(19, 70) }, /fiveHour: unexpected reset/],
    [{ current: codex(19, 59, 90, { ...RESET, weekly: at(20000) }) }, /weekly: unexpected reset/],
    [{ current: { ...codex(19, 59), windows: { fiveHour: codex(19, 59).windows.fiveHour } } }, /weekly: window missing/],
    [{ phase: 'correction', correctionsUsed: 1, current: codex(19, 59) }, /correction allowance exhausted/],
  ];
  for (const [request, reason] of cases) {
    const decision = decide({ phase: 'execution', ...request });
    assert.equal(decision.admit, false);
    assert.match(decision.reasons.join('; '), reason);
  }
  assert.equal(decide({ phase: 'correction', correctionsUsed: 0, current: codex(19, 59) }).admit, true);
});

test('idle Codex window: a sliding resetsAt at 0% is admitted without an activation call', () => {
  const idle = (minute, left = 100) => codex(minute, left, 90, { ...RESET, fiveHour: at(minute + 300) });
  const run = (current, extra = {}) => admitDispatch({ policy: policy(), phase: 'execution', baseline: idle(0), current, now: T0 + 20 * 60000, ...extra });
  const still = run(idle(19));
  assert.equal(still.admit, true, still.reasons.join());
  assert.equal(still.windows.fiveHour.consumed, 0);
  assert.equal(still.windows.fiveHour.baselineWindow, 'idle-slid');
  const active = run(codex(19, 97, 90, { ...RESET, fiveHour: at(305) }));
  assert.equal(active.admit, true, 'idle to active: usage counted from 0');
  assert.equal(active.windows.fiveHour.consumed, 3);
  assert.deepEqual(run(codex(19, 90, 90, { ...RESET, fiveHour: at(305) })).reasons, ['fiveHour: execution budget exhausted (10/8)']);
  assert.match(run(idle(10)).reasons.join(), /stale snapshot/);
  assert.match(run({ ...idle(19), limitReached: true }).reasons.join(), /usage limit reached/);
  assert.equal(run(idle(19, 99)).admit, true);
});

test('genuine resets stay refused: active baseline, successor window, non-Codex provider', () => {
  const long = policy({ deadline: at(2000), maxSnapshotAgeMs: 120000 });
  const decideAt = (baseline, current, minute) => admitDispatch({ policy: long, phase: 'execution', baseline, current, now: T0 + minute * 60000 });
  // Active baseline window (40% used) expired: the new window shows 0% and a later reset.
  assert.match(decideAt(codex(0, 60), codex(19, 100, 90, { ...RESET, fiveHour: at(319) }), 20).reasons.join(), /fiveHour: unexpected reset/);
  // 0% baseline inside a real window (reset at 100): a successor window resets at >= 400.
  assert.match(decideAt(codex(0, 100, 90, { ...RESET, fiveHour: at(100) }), codex(130, 99, 90, { ...RESET, fiveHour: at(400) }), 131).reasons.join(), /fiveHour: unexpected reset/);
  // Idle baseline; a window started at 10 ended at 310 and a successor started at 600.
  const idle0 = codex(0, 100, 90, { ...RESET, fiveHour: at(300) });
  assert.match(decideAt(idle0, codex(620, 99, 90, { ...RESET, fiveHour: at(900) }), 621).reasons.join(), /fiveHour: unexpected reset/);
  // The slide bound: a window started 5 hours after the baseline is not accepted.
  assert.match(decideAt(idle0, codex(299, 100, 90, { ...RESET, fiveHour: at(599) }), 299.5).reasons.join(), /fiveHour: unexpected reset/);
  const claudeIdle = (minute, reset) => ({ provider: 'claude', capturedAt: at(minute), windows: { fiveHour: { usedPercent: 0, resetsAt: at(reset) } } });
  assert.match(admitDispatch({ policy: policy({ windows: { fiveHour: { ceiling: 8, reserve: zero } } }), phase: 'execution', baseline: claudeIdle(0, 300),
    current: claudeIdle(19, 319), now: T0 + 20 * 60000 }).reasons.join(), /fiveHour: unexpected reset/, 'slide accepted for Codex only');
});

test('budget semantics: ceilings are points since the baseline; output separates absolute usage', () => {
  const decision = admitDispatch({ policy: policy({ windows: { fiveHour: { basis: 'consumed-since-baseline', ceiling: 8, reserve: { correction: 1, validation: 2, closure: 1 } } } }),
    phase: 'execution', baseline: codex(0, 60), current: codex(19, 58), now: T0 + 20 * 60000 });
  assert.equal(decision.admit, true);
  assert.deepEqual((({ basis, baselineUsed, used, consumed, threshold, stopAtUsed }) => ({ basis, baselineUsed, used, consumed, threshold, stopAtUsed }))(decision.windows.fiveHour),
    { basis: 'consumed-since-baseline', baselineUsed: 40, used: 42, consumed: 2, threshold: 4, stopAtUsed: 44 });
  assert.throws(() => validateBudgetPolicy(policy({ windows: { fiveHour: { basis: 'absolute', ceiling: 50, reserve: zero } } })), /basis must be consumed-since-baseline/);
});

test('owner overrides keep historical ceilings and require dated reasons', () => {
  const amended = policy({ overrides: [{ at: at(10), window: 'fiveHour', ceiling: 10, reason: 'Owner: one targeted correction' }] });
  const decision = admitDispatch({ policy: amended, phase: 'correction', baseline: codex(0, 60), current: codex(19, 52), now: T0 + 20 * 60000 });
  assert.equal(decision.admit, true);
  assert.equal(decision.windows.fiveHour.originalCeiling, 8);
  assert.equal(decision.windows.fiveHour.ceiling, 10);
  assert.equal(decision.windows.fiveHour.overrides[0].reason, 'Owner: one targeted correction');
  const before = admitDispatch({ policy: amended, phase: 'correction', baseline: codex(0, 60), current: codex(9, 52), now: T0 + 9.5 * 60000 });
  assert.equal(before.admit, false, 'an override applies only from its recorded time');
  for (const invalid of [{ at: at(10), window: 'fiveHour', ceiling: 10, reason: ' ' }, { at: at(10), window: 'monthly', ceiling: 10, reason: 'x' },
    { at: at(10), window: 'fiveHour', ceiling: 1, reason: 'x', reserve: { correction: 0, validation: 1, closure: 0 } }]) {
    assert.throws(() => validateBudgetPolicy(policy({ overrides: [invalid] })), /invalid budget override/);
  }
  // Later overrides are checked against the reserve in effect, not the base reserve.
  for (const invalid of [[{ at: at(10), window: 'fiveHour', ceiling: 10, reason: 'x', reserve: { correction: 3, validation: 3, closure: 3 } },
    { at: at(11), window: 'fiveHour', ceiling: 8, reason: 'y' }]]) {
    assert.throws(() => validateBudgetPolicy(policy({ overrides: invalid })), /invalid budget override/);
  }
  assert.throws(() => validateBudgetPolicy(policy({ correction: { maxCycles: 0 }, timeReserveMs: { correction: 1, validation: 0, closure: 0 } })), /correction reserve/);
});

const mission = (id, dependsOn = []) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt'], dependsOn, inputs: [], outputs: [`${id}.md`] });
const plan = () => ({ concurrency: 1, deadlineMs: 10000, timeoutMs: 5000,
  missions: [mission('deliver'), mission('validator', ['deliver'])], correction: { deliver: 'deliver', checks: ['validator'], maxCycles: 1 } });

test('runner enforces admission before reservation and dispatch, and journals decisions and the baseline', async t => {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-budget-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const now = Date.now();
  const live = policy({ deadline: new Date(now + 600000).toISOString() });
  // Reset times follow the live clock so the fixture does not expire.
  const liveResets = { fiveHour: new Date(now + 3600000).toISOString(), weekly: new Date(now + 86400000).toISOString() };
  const snap = left => ({ ...codex(0, left, 90, liveResets), capturedAt: new Date(now).toISOString() });
  const dispatched = [];
  const codexAdapter = async ({ mission: m }) => {
    dispatched.push(m.id);
    await writeFile(path.join(cwd, m.outputs[0]), `${m.id}\n`);
    return { status: 'completed', summary: 'Synthetic', evidence: m.outputs };
  };
  const readings = [snap(55), snap(52)];
  const report = await orchestrate(plan(), { cwd, adapters: { codex: codexAdapter },
    budget: { policy: live, baseline: snap(60), snapshot: async () => readings.shift() } });
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /budget refused validation: fiveHour: validation budget exhausted \(8\/8\)/);
  assert.deepEqual(dispatched, ['deliver'], 'the refused gate is never dispatched');
  const closure = JSON.parse(await readFile(report.closure.record, 'utf8'));
  assert.equal(closure.status, 'blocked');
  assert.deepEqual([closure.budget.refused, closure.budget.lastRefusal.mission, closure.run.stopReason], [1, 'validator', 'budget']);
  const journal = (await readFile(path.join(cwd, '.orchestration/journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(journal.filter(e => e.type === 'budget').map(e => [e.id, e.decision.admit]), [['deliver', true], ['validator', false]]);
  assert.equal(journal.filter(e => e.type === 'start' && e.id === 'validator').length, 0, 'no execution reserved for a refused dispatch');
  assert.equal(journal.find(e => e.type === 'failure').telemetry.reason, 'budget');

  // Resume: reused evidence needs no admission; plan edits cannot reset the journaled baseline or policy.
  const edited = { ...plan(), deadlineMs: 10001 };
  await assert.rejects(orchestrate(edited, { cwd, adapters: { codex: codexAdapter },
    budget: { policy: live, baseline: snap(52), snapshot: async () => snap(52) } }), /baseline differs/);
  const raised = { ...live, windows: { ...live.windows, fiveHour: { ceiling: 10, reserve: zero } } };
  await assert.rejects(orchestrate(edited, { cwd, adapters: { codex: codexAdapter },
    budget: { policy: raised, snapshot: async () => snap(52) } }), /append.*override/);
  const resumed = await orchestrate(edited, { cwd, adapters: { codex: codexAdapter },
    budget: { policy: live, snapshot: async () => snap(52) } });
  assert.equal(resumed.status, 'failed');
  assert.deepEqual(dispatched, ['deliver']);
  const after = (await readFile(path.join(cwd, '.orchestration/journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(after.filter(e => e.type === 'budget-baseline').length, 1);
  assert.equal(after.filter(e => e.type === 'reuse' && e.id === 'deliver').length, 1);

  // An explicit owner override is required to continue; the original ceiling stays recorded.
  const amended = { ...live, overrides: [{ at: new Date(now - 1000).toISOString(), window: 'fiveHour', ceiling: 10, reason: 'Owner exception for gate' }] };
  const completed = await orchestrate(plan(), { cwd, adapters: { codex: codexAdapter },
    budget: { policy: amended, snapshot: async () => snap(52) } });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(dispatched, ['deliver', 'validator']);
  await assert.rejects(orchestrate(plan(), { cwd, budget: { policy: live } }), /invalid budget options/);
  await assert.rejects(orchestrate(plan(), { cwd, budget: { policy: live, baseline: codex(0, 101), snapshot: async () => snap(52) } }), /invalid quota snapshot/);
  await assert.rejects(orchestrate(plan(), { cwd, adapters: { codex: codexAdapter }, budget: { policy: live, snapshot: async () => snap(52) } }), /append.*override/,
    'dropping a recorded override is not an append');
});
