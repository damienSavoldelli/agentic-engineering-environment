// INT-09Z-Q.5: uncertainty and governance modes (compliance states, requireVerifiedCeiling, four closure axes,
// temporal order vs corruption, unaccepted readings, freeze validation admission). Isolated private journals,
// synthetic observations and deterministic clocks: no provider call, no real reset, no wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { begin, admit, renew, close, status, freeze } from '../orchestration/native/mission.mjs';
import { validateBudgetPolicy } from '../core/budget-gate.mjs';
import { windowCompliance } from '../orchestration/native/renewal.mjs';
import { planGovernanceChange } from '../core/services/governance.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const WEEK = 10080;
const snap = (minute, fiveReset, five, week = 3, weekReset = WEEK) => ({ provider: 'codex', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(fiveReset) }, weekly: { usedPercent: week, resetsAt: at(weekReset) } } });
const base = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } },
    weekly: { ceiling: 12, reserve: { correction: 1, validation: 2, closure: 1 } } } };
const governed = (mode, extra = {}, windows = base.windows) => ({ ...base, deadline: null, schemaVersion: 2, budgetMode: mode, windows, ...extra });

async function mission(t, policy = base, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q5-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'mission');
  await begin(dir, { policy, baseline: snap(0, 300, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic', ...options });
  return dir;
}
const step = (dir, phase, minute, reset, five, week, weekReset) => admit(dir, phase, { snapshot: snap(minute, reset, five, week, weekReset), now: T + (minute + 1) * MIN });
const rows = async (dir, name) => (await readFile(path.join(dir, name), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);

test('Q.5 T26: compliance limits and states follow the governance mode, per window', () => {
  const hard = { fiveHour: { ...base.windows.fiveHour, hardCeiling: 50 }, weekly: { ...base.windows.weekly, hardCeiling: 14 } };
  const of = (policy, consumed) => windowCompliance({ mission: { policy }, decisions: [], consumed, now: T });
  const strict = of(base, { fiveHour: 20, weekly: 13 });
  assert.deepEqual([strict.fiveHour.state, strict.fiveHour.limit, strict.weekly.state, strict.weekly.limit], ['verified', 45, 'exceeded-at-observation', 12]);
  const adaptive = of(governed('adaptive', {}, hard), { fiveHour: 49, weekly: 15 });
  assert.deepEqual([adaptive.fiveHour.state, adaptive.fiveHour.limit, adaptive.weekly.state], ['verified', 50, 'exceeded-at-observation']);
  const advisory = of(governed('advisory'), { fiveHour: 90, weekly: 90 });
  assert.deepEqual([advisory.fiveHour.state, advisory.fiveHour.limit], ['not-applicable', null]);
  assert.equal(of(governed('advisory', {}, hard), { fiveHour: 51 }).fiveHour.state, 'exceeded-at-observation');
  // Unavailable consumption is never zero: unverifiable, with a reason.
  const missing = of(base, {});
  assert.deepEqual([missing.fiveHour.state, missing.fiveHour.consumed, missing.fiveHour.reason], ['unverifiable', null, 'no counted consumption at this observation']);
});

test('Q.5 T43: a closed segment is verified only by an observation after its last admission; weekly never certifies five-hour', async t => {
  // Without a later observation in the first window: unverifiable, weekly verified and only reported as coveredBy.
  const open = await mission(t);
  await step(open, 'execution', 60, 300, 20);
  const after = await step(open, 'validation', 320, 600, 9);
  assert.deepEqual([after.admit, after.windows.fiveHour.ceilingCompliance, after.windows.weekly.ceilingCompliance], [true, 'unverifiable', 'verified']);
  const view = await status(open, { now: T + 322 * MIN });
  assert.deepEqual(view.compliance, { fiveHour: 'unverifiable', weekly: 'verified' });
  const closure = await close(open, { candidate: 'unfrozen', snapshot: snap(330, 600, 9), now: T + 331 * MIN });
  assert.deepEqual([closure.budgetCompliance.fiveHour.state, closure.budgetCompliance.fiveHour.coveredBy, closure.budgetCompliance.weekly.state], ['unverifiable', 'weekly', 'verified']);
  // Observations are dated by their capture (minute 60), never by the decision clock (minute 61).
  assert.deepEqual(closure.budgetCompliance.fiveHour.closedSegments.map(s => [s.lastAdmissionAt, s.lastObservationAt, s.verified]), [[at(61), at(60), false]]);
  assert.equal(closure.measurementQuality.windows.fiveHour.unacceptedObservations, 0, 'the reading that established the renewal is not counted as uncertainty');
  // With a later closing observation of the first window (an explicit renew in the same window retains it): verified.
  const observed = await mission(t);
  await step(observed, 'execution', 60, 300, 20);
  assert.equal((await renew(observed, { snapshot: snap(200, 300, 25), now: T + 201 * MIN })).status, 'unchanged');
  const verified = await step(observed, 'validation', 320, 600, 9);
  assert.equal(verified.windows.fiveHour.ceilingCompliance, 'verified');
  // A weekly renewal closes a weekly segment independently.
  const weekly = await mission(t);
  await step(weekly, 'execution', 60, 300, 20, 5);
  const both = await step(weekly, 'validation', WEEK + 5, WEEK + 280, 2, 1, 2 * WEEK);
  assert.deepEqual([both.windows.fiveHour.ceilingCompliance, both.windows.weekly.ceilingCompliance], ['unverifiable', 'unverifiable']);
});

test('Q.5 T27: requireVerifiedCeiling (strict, schema 3) refuses an unverifiable window; default off only reports it', async t => {
  const option = { ...base, deadline: null, schemaVersion: 3, budgetMode: 'strict', requireVerifiedCeiling: true };
  const dir = await mission(t, option);
  await step(dir, 'execution', 60, 300, 20);
  const refused = await step(dir, 'validation', 320, 600, 9);
  assert.equal(refused.admit, false);
  assert.deepEqual(refused.reasons, ['fiveHour: ceiling compliance unverifiable (requireVerifiedCeiling)']);
  assert.match(refused.next.join(), /requireVerifiedCeiling/);
  assert.equal(refused.reconciliation.status, 'renewed', 'the renewal is still recorded; only authorization is refused');
  assert.equal(refused.governance.requireVerifiedCeiling, true);
  // The same history with an observation after the last admission is verified and admitted.
  const ok = await mission(t, option);
  await step(ok, 'execution', 60, 300, 20);
  await renew(ok, { snapshot: snap(200, 300, 25), now: T + 201 * MIN });
  assert.equal((await step(ok, 'validation', 320, 600, 9)).admit, true);
});

test('Q.5 T53: governance schema 3 is explicit and versioned; invalid or unknown governance is refused', () => {
  validateBudgetPolicy({ ...base, deadline: null, schemaVersion: 3, budgetMode: 'strict', requireVerifiedCeiling: true });
  validateBudgetPolicy({ ...base, deadline: null, schemaVersion: 3, budgetMode: 'advisory' });
  const invalid = [
    [{ ...base, deadline: null, schemaVersion: 2, budgetMode: 'strict', requireVerifiedCeiling: true }, /invalid governance policy/],
    [{ ...base, deadline: null, schemaVersion: 3, budgetMode: 'strict', requireVerifiedCeiling: 'yes' }, /invalid governance policy/],
    [{ ...base, deadline: null, schemaVersion: 3, budgetMode: 'advisory', requireVerifiedCeiling: true }, /requires the strict budget mode/],
    [{ ...base, deadline: null, schemaVersion: 4, budgetMode: 'strict' }, /invalid/],
    [{ ...base, deadline: null, schemaVersion: 3, budgetMode: 'strict', overrides: [{ at: at(1), governance: { schemaVersion: 2, budgetMode: 'advisory' }, authorizedBy: 'owner', reason: 'lower' }] }, /invalid owner governance override/],
  ];
  for (const [policy, pattern] of invalid) assert.throws(() => validateBudgetPolicy(policy), pattern);
});

test('Q.5 T51/T52: four independent closure axes; uncertainty or excess never changes the technical result or lifecycle', async t => {
  const verified = await mission(t), exceeded = await mission(t);
  await step(verified, 'execution', 60, 300, 20); await step(exceeded, 'execution', 60, 300, 20);
  const a = await close(verified, { candidate: 'unfrozen', snapshot: snap(90, 300, 30), now: T + 91 * MIN });
  const b = await close(exceeded, { candidate: 'unfrozen', snapshot: snap(90, 300, 70), now: T + 91 * MIN });
  assert.deepEqual([a.status, b.status], ['incomplete', 'incomplete'], 'lifecycle identical');
  assert.deepEqual(a.reasons, b.reasons, 'technical findings identical');
  assert.deepEqual([a.budgetCompliance.fiveHour.state, b.budgetCompliance.fiveHour.state, b.budgetCompliance.fiveHour.consumed], ['verified', 'exceeded-at-observation', 60]);
  assert.deepEqual(a.measurementQuality.windows.fiveHour, { bound: 'exact-at-observation', unobserved: [], unacceptedObservations: 0 });
  assert.equal(a.measurementQuality.missionAttribution, 'not-inferred');
});

test('Q.5 T44: unavailable observation is reported as unavailable, never as zero or compliance', async t => {
  const dir = await mission(t);
  await step(dir, 'execution', 60, 300, 20);
  const refused = await admit(dir, 'validation', { now: T + 120 * MIN });   // native acquisition fails (exit 1)
  assert.equal(refused.admit, false);
  assert.ok(refused.reasons.some(r => /missing or invalid current snapshot/.test(r)));
  const closure = await close(dir, { candidate: 'unfrozen', now: T + 121 * MIN });
  assert.equal(closure.quota.status, 'unavailable');
  assert.deepEqual(closure.budgetCompliance, { status: 'unavailable', reason: 'quota unavailable' });
});

test('Q.5 reserves: unaccepted native readings are declared as measurement uncertainty; the lower bound is unchanged', async t => {
  const dir = await mission(t);
  await step(dir, 'execution', 60, 300, 20);
  // A reading whose identity is ambiguous (reset 30 s away, premature) is retained raw but not accepted.
  const ambiguous = { ...snap(100, 300, 26), windows: { fiveHour: { usedPercent: 26, resetsAt: new Date(T + 300 * MIN + 30000).toISOString() }, weekly: { usedPercent: 3, resetsAt: at(WEEK) } } };
  const refused = await admit(dir, 'correction', { snapshot: ambiguous, now: T + 101 * MIN });
  assert.equal(refused.admit, false);
  const closure = await close(dir, { candidate: 'unfrozen', snapshot: snap(110, 300, 22), now: T + 111 * MIN });
  assert.equal(closure.measurementQuality.windows.fiveHour.unacceptedObservations, 1);
  assert.equal(closure.budgetCompliance.fiveHour.consumed, 12, 'counted consumption stays the accepted lower bound (22 - 10)');
});

test('Q.5 reserves: journal corruption aborts; v1 still refuses out-of-order history with a distinct message', async t => {
  const dir = await mission(t);
  await step(dir, 'execution', 60, 300, 20);
  const file = path.join(dir, 'decisions.jsonl');
  const [row] = await rows(dir, 'decisions.jsonl');
  await writeFile(file, `${JSON.stringify({ ...row, decision: { ...row.decision, phase: 'bogus' } })}\n`);
  await assert.rejects(step(dir, 'validation', 320, 600, 9), /corrupt admission history/);
  assert.equal((await rows(dir, 'decisions.jsonl')).length, 1);
  const v1 = await mission(t, base, { renewalVersion: 1 });
  await admit(v1, 'execution', { snapshot: snap(60, 300, 20), now: T + 61 * MIN });
  const lines = await rows(v1, 'decisions.jsonl');
  await writeFile(path.join(v1, 'decisions.jsonl'), `${JSON.stringify({ ...lines[0], decision: { ...lines[0].decision, admit: false, reasons: ['x'] } })}\n${JSON.stringify({ ...lines[0], decision: { ...lines[0].decision, admit: false, reasons: ['x'], at: at(30) } })}\n`);
  await assert.rejects(renew(v1, { snapshot: snap(310, 600, 4), now: T + 311 * MIN }), /admission history out of order/);
});

test('Q.5: status reports read-only closing-observation hints for open segments with unobserved admitted work', async t => {
  const dir = await mission(t);
  await step(dir, 'execution', 60, 300, 20);
  const view = await status(dir, { now: T + 62 * MIN });
  assert.deepEqual(view.segmentClosing.map(h => [h.window, h.before, h.lastAdmissionAt]), [['fiveHour', at(300), at(61)], ['weekly', at(WEEK), at(61)]]);
  await step(dir, 'correction', 200, 300, 25);
  assert.deepEqual((await status(dir, { now: T + 202 * MIN })).segmentClosing.map(h => h.window), ['fiveHour', 'weekly'], 'the correction admission is itself new admitted work');
});

test('Q.5: the freeze validation admission reconciles a reset and reports ceiling compliance (integrated git fixture)', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q5-freeze-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => promisify(execFile)('git', ['-C', root, '-c', 'user.email=s@example.invalid', '-c', 'user.name=s', ...args]);
  await git('init', '-q', '-b', 'main'); await writeFile(path.join(root, 'a.md'), 'base\n');
  await writeFile(path.join(root, '.gitignore'), '.aee/\n');
  await git('add', '.'); await git('commit', '-q', '-m', 'base'); await git('checkout', '-q', '-b', 'feature');
  const dir = path.join(root, '.aee', 'm');
  await begin(dir, { policy: base, baseline: snap(0, 300, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, gates: ['reviewer'] });
  await admit(dir, 'execution', { snapshot: snap(60, 300, 20), now: T + 61 * MIN });
  await writeFile(path.join(root, 'a.md'), 'candidate\n'); await git('commit', '-q', '-am', 'candidate');
  const frozen = await freeze(dir, { root, check: [process.execPath, '-e', 'console.log("PASS")'], snapshot: snap(320, 600, 9), now: T + 321 * MIN });
  assert.equal(frozen.ready, true);
  const decision = (await rows(dir, 'decisions.jsonl')).at(-1);
  assert.deepEqual([decision.decision.phase, decision.decision.admit, decision.reconciliation.status, decision.decision.windows.fiveHour.consumed,
    decision.decision.windows.fiveHour.ceilingCompliance], ['validation', true, 'renewed', 19, 'unverifiable']);
  assert.equal((await rows(dir, 'renewals.jsonl')).length, 1);
});

test('Q.5 correction: a decision reusing an older snapshot never verifies a segment; requireVerifiedCeiling still refuses', async t => {
  const option = { ...base, deadline: null, schemaVersion: 3, budgetMode: 'strict', requireVerifiedCeiling: true,
    correction: { maxCycles: 1 } };
  // Validator reproduction: admitted at 61 and 62, then refused at 63 — all with the snapshot captured at 60.
  const reused = await mission(t, option);
  const s60 = snap(60, 300, 20);
  assert.equal((await admit(reused, 'execution', { snapshot: s60, now: T + 61 * MIN })).admit, true);
  assert.equal((await admit(reused, 'correction', { snapshot: s60, now: T + 62 * MIN })).admit, true);
  assert.equal((await admit(reused, 'correction', { snapshot: s60, now: T + 63 * MIN })).admit, false);
  assert.ok((await status(reused, { now: T + 64 * MIN })).segmentClosing.some(h => h.window === 'fiveHour'));
  const refused = await step(reused, 'validation', 320, 600, 9);
  assert.deepEqual([refused.admit, refused.windows.fiveHour.ceilingCompliance], [false, 'unverifiable']);
  // Reviewer reproduction: a refused decision at 70 carrying a snapshot captured at 59.
  const older = await mission(t, option);
  await admit(older, 'execution', { snapshot: snap(60, 300, 20), now: T + 61 * MIN });
  await admit(older, 'correction', { snapshot: snap(61, 300, 21), now: T + 62 * MIN });
  assert.equal((await admit(older, 'correction', { snapshot: snap(59, 300, 21), now: T + 70 * MIN })).admit, false);
  assert.equal((await step(older, 'validation', 320, 600, 9)).admit, false);
  assert.equal((await status(older, { now: T + 322 * MIN })).compliance.fiveHour, 'unverifiable');
});

test('Q.5 correction: the owner can disable requireVerifiedCeiling by a dated governance override (schema 3 only)', () => {
  const option = { ...base, deadline: null, schemaVersion: 3, budgetMode: 'strict', requireVerifiedCeiling: true };
  const plan = planGovernanceChange({ policy: option, changes: { requireVerifiedCeiling: false }, reason: 'owner accepts unverifiable windows', now: T + MIN });
  const policy = { ...option, overrides: plan.overrides };
  validateBudgetPolicy(policy);
  assert.equal((policy.overrides ?? []).at(-1).governance.schemaVersion, 3);
  assert.equal((policy.overrides ?? []).at(-1).governance.requireVerifiedCeiling, false);
  assert.throws(() => planGovernanceChange({ policy: { ...base, deadline: null, schemaVersion: 2, budgetMode: 'strict' }, changes: { requireVerifiedCeiling: true }, reason: 'needs schema 3', now: T + MIN }), /invalid/);
});
