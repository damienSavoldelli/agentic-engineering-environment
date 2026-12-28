// Targeted C/D convergence; isolated fixtures, no provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, renew } from '../orchestration/native/mission.mjs';
import { checkBudget } from '../core/services/budget.mjs';
import { missionAdmit, missionClose } from '../core/services/mission.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const at = n => new Date(T + n * 60000).toISOString();
const snapshot = (n, five = 0, week = 0, reset = 300, weeklyReset = 10080) => ({ provider: 'codex', source: 'native', capturedAt: at(n),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(reset) }, weekly: { usedPercent: week, resetsAt: at(weeklyReset) } } });
const policy = { deadline: at(500), maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 900000, validation: 600000, closure: 300000 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 12, reserve: { correction: 1, validation: 2, closure: 1 } } } };
async function fixture(t, baseline = snapshot(0)) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-cd-accounting-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'mission'), file = path.join(root, 'snapshot.json');
  const command = [process.execPath, '-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1]))', file];
  await begin(dir, { policy, baseline, snapshotCommand: command }, { now: T });
  let children = 0;
  return { dir, set: s => writeFile(file, JSON.stringify(s)), exec: { onSpawn: () => { children++; }, timeoutMs: 3000 }, count: () => children };
}
const evidence = dir => Promise.all(['mission.json', 'decisions.jsonl', 'renewals.jsonl', 'observations.jsonl'].map(n => readFile(path.join(dir, n), 'utf8')));

test('C/D advisory uses native renewed anchors, is read-only and matches authoritative admission', async t => {
  const f = await fixture(t, snapshot(0, 80, 20, 60, 120));
  await renew(f.dir, { snapshot: snapshot(61, 2, 23, 360, 120), now: T + 61 * 60000 });
  const current = snapshot(62, 3, 24, 360, 120), before = await evidence(f.dir);
  const advisory = checkBudget({ missionDir: f.dir, phase: 'execution', current, now: T + 62 * 60000 });
  assert.equal(advisory.status, 'admissible');
  assert.equal(advisory.recorded, false);
  assert.equal(advisory.decision.windows.fiveHour.consumed, 1);
  assert.equal(advisory.decision.windows.weekly.consumed, 4);
  assert.deepEqual(await evidence(f.dir), before);
  const authoritative = await admit(f.dir, 'execution', { snapshot: current, now: T + 62 * 60000 });
  assert.equal(authoritative.admit, advisory.decision.admit);
  assert.deepEqual(authoritative.windows, advisory.decision.windows);
});

test('C/D tracked canonical acquisition retains valid windows beside missing or invalid peers', async t => {
  for (const invalid of [false, true]) await t.test(invalid ? 'invalid peer' : 'missing peer', async t => {
    const f = await fixture(t), partial = snapshot(1, 20, 0);
    if (invalid) partial.windows.weekly = { usedPercent: 'unknown', resetsAt: 'invalid' };
    else delete partial.windows.weekly;
    await f.set(partial);
    assert.equal((await missionClose({ dir: f.dir, candidate: 'unfrozen', exec: f.exec, now: T + 60000 })).status, 'blocked');
    assert.equal(f.count(), 1);
    const low = snapshot(2, 15, 0), before = await evidence(f.dir);
    const advisory = checkBudget({ missionDir: f.dir, phase: 'execution', current: low, now: T + 120000 });
    assert.equal(advisory.status, 'refused');
    assert.match(advisory.decision.reasons.join('; '), /accounting observation/);
    assert.deepEqual(await evidence(f.dir), before);
    await f.set(low);
    assert.equal((await missionAdmit({ dir: f.dir, phase: 'execution', exec: f.exec, now: T + 120000 })).status, 'refused');
    await f.set(snapshot(3, 21, 0));
    assert.equal((await missionAdmit({ dir: f.dir, phase: 'execution', exec: f.exec, now: T + 180000 })).status, 'admitted');
    assert.equal(f.count(), 3);
    await writeFile(path.join(f.dir, 'observations.jsonl'), '{');
    assert.equal(checkBudget({ missionDir: f.dir, phase: 'execution', current: snapshot(4, 22, 0), now: T + 240000 }).status, 'invalid');
  });
});
