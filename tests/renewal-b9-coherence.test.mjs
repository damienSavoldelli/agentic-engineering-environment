// INT-09Z B9 (common temporal coherence): a genuine fiveHour renewal must not be aborted by a weekly window that the
// mission's qualified fixed-anchor contract 3 accepts as the same window (provider-second). Values copied from the
// Codex B9 evidence: baseline 07:33:09, weekly anchor 07:27:45 reported as 07:27:44, real fiveHour reset
// 12:27:45 -> 17:29:54 observed at 12:32:26.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, adoptContinuity } from '../orchestration/native/mission.mjs';
import { planRenewal } from '../orchestration/native/renewal.mjs';

const baseline = { provider: 'codex', source: 'native', capturedAt: '2026-12-30T07:33:09.764Z', limitReached: false,
  windows: { fiveHour: { usedPercent: 9, resetsAt: '2026-12-30T12:27:45.000Z' }, weekly: { usedPercent: 1, resetsAt: '2027-01-06T07:27:45.000Z' } } };
const observedRaw = (capturedAt, five, week, fiveReset = '2026-12-30T12:27:44.000Z', weekReset = '2027-01-06T07:27:44.000Z') =>
  ({ provider: 'codex', source: 'native', capturedAt, limitReached: false,
    windows: { fiveHour: { usedPercent: five, resetsAt: fiveReset }, weekly: { usedPercent: week, resetsAt: weekReset } } });
const observed = (...args) => shifted(observedRaw(...args));
const policy = (weekly = 10) => ({ schemaVersion: 2, budgetMode: 'advisory', deadline: null, maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 2 }, userReserve: { fiveHour: 1, weekly: 1 }, phaseDeadlines: {}, timeTargetsMs: {},
  windows: { fiveHour: { ceiling: 32, reserve: { correction: 5, validation: 6, closure: 2 }, hardCeiling: 32 },
    weekly: { ceiling: weekly, reserve: { correction: 1, validation: 2, closure: 1 }, hardCeiling: weekly } } });
// Every instant is shifted so that the owner adoption (wall clock) falls between the second and third admissions,
// as in B9; offsets between all captures and resets are preserved exactly.
const SHIFT = Date.now() + 5000 - Date.parse('2026-12-30T12:32:26.327Z');
const S = iso => new Date(Date.parse(iso) + SHIFT).toISOString();
const shifted = snap => ({ ...snap, capturedAt: S(snap.capturedAt),
  windows: Object.fromEntries(Object.entries(snap.windows).map(([k, w]) => [k, { ...w, resetsAt: S(w.resetsAt) }])) });
const T0 = Date.parse(S('2026-12-30T07:33:09.000Z'));
const RESET5 = '2026-12-30T17:29:54.000Z';
const at = iso => Date.parse(S(iso)) + 30;

// The B9 history: begin under contract 2, two contract-2 admissions refused on the weekly second, owner adoption of 3.
async function b9(t, { weekly = 10 } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-b9-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'm');
  await begin(dir, { policy: policy(weekly), baseline: shifted(baseline), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T0, task: 'synthetic B9', continuityVersion: 2 });
  for (const [iso, five, week] of [['2026-12-30T07:33:10.659Z', 9, 1], ['2026-12-30T07:35:23.126Z', 11, 2]]) {
    const refused = await admit(dir, 'execution', { snapshot: observed(iso, five, week), now: at(iso) });
    assert.equal(refused.admit, false);
  }
  await adoptContinuity(dir, { version: 3, reason: 'synthetic owner adoption', authorizedBy: 'owner' });
  return dir;
}
async function freshMission(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-b9p-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'm');
  await begin(dir, { policy: policy(24), baseline: shifted(baseline), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T0, task: 'synthetic B9 plan', continuityVersion: 2 });
  return JSON.parse(await readFile(path.join(dir, 'mission.json'), 'utf8'));
}
const lines = async file => (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(l => JSON.parse(l));

test('B9: real fiveHour renewal with a tolerated weekly provider-second renews fiveHour only; the remaining refusal is the budget', async t => {
  const dir = await b9(t);
  const iso = '2026-12-30T12:32:26.327Z';
  const third = await admit(dir, 'execution', { snapshot: observed(iso, 7, 15, RESET5), now: at(iso) });
  assert.equal(third.admit, false);
  const reasons = third.reasons.join('; ');
  assert.doesNotMatch(reasons, /unexpected reset|regressing window identity|ambiguous|regressed/, reasons);
  assert.match(reasons, /weekly: execution hard budget exhausted \(14\/6\)/);
  assert.equal(third.windows.weekly.consumed, 14, 'weekly cumulative consumption kept (never zeroed)');
  assert.equal(third.windows.fiveHour.used, 7);
  const renewals = await lines(path.join(dir, 'renewals.jsonl'));
  assert.deepEqual(renewals.map(e => e.renewed), [['fiveHour']], 'weekly is never renewed');
  const decisions = await lines(path.join(dir, 'decisions.jsonl'));
  assert.equal(decisions.length, 3, 'earlier refusals preserved');
  assert.deepEqual(decisions.slice(0, 2).map(d => d.decision.admit), [false, false]);
});

test('B9: with an owner allocation covering the cumulative weekly use, the same evidence is admitted', async t => {
  const dir = await b9(t, { weekly: 24 });
  const iso = '2026-12-30T12:32:26.327Z';
  const granted = await admit(dir, 'execution', { snapshot: observed(iso, 7, 15, RESET5), now: at(iso) });
  assert.equal(granted.admit, true, granted.reasons.join('; '));
  assert.equal(granted.windows.weekly.consumed, 14);
});

test('B9: weekly drift beyond one second, usage regression and expiry still refuse the renewal', async t => {
  const cases = [
    ['two seconds earlier is not the same window', observed('2026-12-30T12:32:26.327Z', 7, 15, RESET5, '2027-01-06T07:27:43.000Z')],
    ['weekly usage regression', observed('2026-12-30T12:32:26.327Z', 7, 1, RESET5)],
  ];
  for (const [label, snapshot] of cases) {
    const dir = await b9(t, { weekly: 24 });
    const decision = await admit(dir, 'execution', { snapshot, now: Date.parse(snapshot.capturedAt) + 30 });
    assert.equal(decision.admit, false, label);
    assert.match(decision.reasons.join('; '), /weekly:/, label);
  }
});

test('B9 planRenewal: tolerated window kept, fixed anchor never re-anchored, contract 2 unchanged for weekly', async t => {
  const mission = await freshMission(t);
  const iso = '2026-12-30T12:32:26.327Z', now = at(iso);
  // Contract 3: renews fiveHour only.
  const plan = planRenewal(mission, [], {}, observed(iso, 7, 15, RESET5), now, [], [], [], 3);
  assert.deepEqual(plan.renewed, ['fiveHour']);
  // Contract 2 (weekly not covered by the quantum): unchanged behaviour, refused.
  assert.throws(() => planRenewal(mission, [], {}, observed(iso, 7, 15, RESET5), now, [], [], [], 2), /weekly: regressing window identity/);
  // A recorded tolerated sample (07:27:44) does not become the anchor: 07:27:43 is two seconds from the fixed 07:27:45.
  const prior = [observed('2026-12-30T07:35:23.126Z', 11, 2)];
  assert.throws(() => planRenewal(mission, [], {}, observed(iso, 7, 15, RESET5, '2027-01-06T07:27:43.000Z'), now, prior, [], [], 3), /weekly:/);
  // A recorded tolerated reading with higher usage than the current same-window reading is a regression.
  const higher = [observed('2026-12-30T12:00:00.000Z', 30, 16, '2026-12-30T12:27:45.000Z', '2027-01-06T07:27:46.000Z')];
  assert.throws(() => planRenewal(mission, [], {}, observed(iso, 7, 15, RESET5), now, higher, [], [], 3), /weekly: window or usage regressed against recorded evidence/);
  // Expired earliest boundary: a reading of the same weekly identity after its expiry never continues it.
  const late = '2027-01-06T07:30:00.000Z';
  assert.throws(() => planRenewal(mission, [], {}, observed(late, 7, 15, '2027-01-06T11:00:00.000Z', '2027-01-06T07:27:44.000Z'), at(late), [], [], [], 3), /weekly:/);
});
