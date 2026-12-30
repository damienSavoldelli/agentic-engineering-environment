// INT-09Z-Q.7: native window identity and temporal consistency (continuity contract 3). Values copied from the Codex
// B9 evidence (.aee/int09z/q7-evidence): both resetsAt moved back exactly one second after the baseline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, adoptContinuity, status } from '../orchestration/native/mission.mjs';
import { windowContinuity } from '../core/budget-gate.mjs';

const baseline = { provider: 'codex', source: 'native', capturedAt: '2026-12-30T07:33:09.764Z', limitReached: false,
  windows: { fiveHour: { usedPercent: 9, resetsAt: '2026-12-30T12:27:45.000Z' }, weekly: { usedPercent: 1, resetsAt: '2027-01-06T07:27:45.000Z' } } };
const observed = (capturedAt, five, week, fiveReset = '2026-12-30T12:27:44.000Z', weekReset = '2027-01-06T07:27:44.000Z') =>
  ({ provider: 'codex', source: 'native', capturedAt, limitReached: false, windows: { fiveHour: { usedPercent: five, resetsAt: fiveReset }, weekly: { usedPercent: week, resetsAt: weekReset } } });
const policy = { schemaVersion: 2, budgetMode: 'advisory', deadline: null, maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 2 }, userReserve: { fiveHour: 1, weekly: 1 }, phaseDeadlines: {}, timeTargetsMs: {},
  windows: { fiveHour: { ceiling: 28, reserve: { correction: 5, validation: 6, closure: 2 }, hardCeiling: 28 }, weekly: { ceiling: 7, reserve: { correction: 1, validation: 2, closure: 1 }, hardCeiling: 7 } } };
const T0 = Date.parse('2026-12-30T07:33:09.000Z');

async function mission(t, continuityVersion) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q7-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'm');
  await begin(dir, { policy, baseline, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T0, task: 'synthetic B9', continuityVersion });
  return dir;
}

test('Q.7 reproduction: contract 2 refuses the weekly provider-second; contract 3 admits the same evidence', async t => {
  const v2 = await mission(t, 2);
  const refused = await admit(v2, 'execution', { snapshot: observed('2026-12-30T07:33:10.659Z', 9, 1), now: Date.parse('2026-12-30T07:33:10.685Z') });
  assert.equal(refused.admit, false);
  assert.ok(refused.reasons.some(r => /^weekly: /.test(r)), refused.reasons.join('; '));
  const v3 = await mission(t, 3);
  const granted = await admit(v3, 'execution', { snapshot: observed('2026-12-30T07:33:10.659Z', 9, 1), now: Date.parse('2026-12-30T07:33:10.685Z') });
  assert.equal(granted.admit, true, granted.reasons.join('; '));
  assert.deepEqual([granted.windows.weekly.used, granted.windows.fiveHour.used], [1, 9]);
});

test('Q.7: same window, real renewal, regression, drift and invalid observations stay distinguished under contract 3', () => {
  const anchor = baseline, before = { used: 1, resetsAt: baseline.windows.weekly.resetsAt };
  const at = (capturedAt, used, resetsAt) => ({ current: { ...observed(capturedAt, 9, used, undefined, resetsAt) }, after: { used, resetsAt } });
  const check = (capturedAt, used, resetsAt, version = 3, b = before) => {
    const { current, after } = at(capturedAt, used, resetsAt);
    return windowContinuity({ anchor, current, name: 'weekly', before: b, after, continuityVersion: version, now: Date.parse(capturedAt) + 100 });
  };
  assert.equal(check('2026-12-30T07:35:23.126Z', 2, '2027-01-06T07:27:44.000Z'), true, 'one provider-second earlier: same window');
  assert.equal(check('2026-12-30T07:35:23.126Z', 2, '2027-01-06T07:27:46.000Z'), true, 'one provider-second later: same window');
  assert.equal(check('2026-12-30T07:35:23.126Z', 2, '2027-01-06T07:27:44.000Z', 2), false, 'contract 2 unchanged for weekly');
  assert.equal(check('2026-12-30T07:35:23.126Z', 2, '2027-01-06T07:27:43.000Z'), false, 'two seconds: not the same window (drift)');
  assert.equal(check('2026-12-30T07:35:23.126Z', 0, '2027-01-06T07:27:44.000Z'), false, 'usage regression');
  assert.equal(check('2027-01-06T07:30:00.000Z', 1, '2027-01-13T07:27:44.000Z'), false, 'a real renewal is never the same window');
  // Without a positive-use anchor the quantum does not apply: the existing rules (exact identity, Codex idle slide)
  // decide, identically under contracts 2 and 3.
  const idle = { used: 0, resetsAt: baseline.windows.weekly.resetsAt };
  for (const reset of ['2027-01-06T07:27:44.000Z', '2027-01-06T07:27:46.000Z', '2027-01-06T07:27:45.000Z']) {
    assert.equal(check('2026-12-30T07:35:23.126Z', 2, reset, 3, idle), check('2026-12-30T07:35:23.126Z', 2, reset, 2, idle), `zero-use anchor unchanged (${reset})`);
  }
  const manual = { ...observed('2026-12-30T07:35:23.126Z', 9, 2), source: 'manual' };
  assert.equal(windowContinuity({ anchor, current: manual, name: 'weekly', before, after: { used: 2, resetsAt: '2027-01-06T07:27:44.000Z' }, continuityVersion: 3, now: Date.parse(manual.capturedAt) }), true,
    'manual sources keep their existing approximate rule (unchanged)');
});

test('Q.7: a never-admitted contract-2 mission (B9) adopts contract 3 without new baseline, reset or lost history', async t => {
  // The B9 evidence shifted to the present (adoption events use the real clock); every one-second relation is kept.
  const shift = Date.now() - 10 * 60000 - Date.parse('2026-12-30T07:33:09.764Z');
  const move = iso => new Date(Date.parse(iso) + shift).toISOString();
  const moved = s => ({ ...s, capturedAt: move(s.capturedAt), windows: Object.fromEntries(Object.entries(s.windows).map(([n, w]) => [n, { ...w, resetsAt: move(w.resetsAt) }])) });
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q7-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'm');
  await begin(dir, { policy, baseline: moved(baseline), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: Date.parse(move('2026-12-30T07:33:09.800Z')), task: 'synthetic B9', continuityVersion: 2 });
  for (const [captured, five, week, decided] of [['2026-12-30T07:33:10.659Z', 9, 1, '2026-12-30T07:33:10.685Z'], ['2026-12-30T07:35:23.126Z', 11, 2, '2026-12-30T07:35:23.155Z']]) {
    const d = await admit(dir, 'execution', { snapshot: moved(observed(captured, five, week)), now: Date.parse(move(decided)) });
    assert.equal(d.admit, false, 'contract 2 refuses, as in B9');
  }
  const before = await readFile(path.join(dir, 'decisions.jsonl'), 'utf8');
  const missionBefore = await readFile(path.join(dir, 'mission.json'), 'utf8');
  await assert.rejects(adoptContinuity(dir, { version: 3, reason: 'x', authorizedBy: 'agent' }), /explicit owner continuity adoption/);
  const adopted = await adoptContinuity(dir, { version: 3, reason: 'Codex provider-second on the weekly window (Q.7)', authorizedBy: 'owner' });
  assert.equal(adopted.status, 'adopted');
  await assert.rejects(adoptContinuity(dir, { version: 2, reason: 'downgrade', authorizedBy: 'owner' }), /never downgraded/);
  assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), missionBefore, 'baseline and budget unchanged');
  assert.ok((await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).startsWith(before), 'refusals preserved');
  const now = Date.now();
  const fresh = moved(observed('2026-12-30T07:35:23.126Z', 11, 2));
  const granted = await admit(dir, 'execution', { snapshot: { ...fresh, capturedAt: new Date(now - 50).toISOString() }, now });
  assert.equal(granted.admit, true, granted.reasons.join('; '));
  assert.equal((await status(dir, { now: now + 1000 })).contracts.continuity, 3);
});
