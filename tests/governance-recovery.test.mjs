// INT-09Z-A1: owner-adjustable correction allowance (Z-32) and one audited manual recovery operation (Z-31).
// Isolated private journals, synthetic observations and deterministic clocks; no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, open } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, override, manualRecovery, effectiveSnapshotCommand, readMission } from '../orchestration/native/mission.mjs';
import { correctionAllowance, validateBudgetPolicy } from '../core/budget-gate.mjs';
import { planGovernanceChange } from '../core/services/governance.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const snap = (minute, five) => ({ provider: 'claude', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(300) }, weekly: { usedPercent: 3, resetsAt: at(10080) } } });
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'], timeReserveMs: { correction: 0, validation: 0, closure: 0 },
  correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };
const SCRIPT = new URL('../scripts/quota-snapshot.mjs', import.meta.url).pathname;

async function mission(t, snapshotCommand = [process.execPath, '-e', 'process.exit(1)']) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-a1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand }, { now: T, task: 'synthetic' });
  return dir;
}
const rows = async (dir, name) => (await readFile(path.join(dir, name), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);

test('Z-32: a dated owner record raises the correction allowance; history and used corrections stay', async t => {
  const dir = await mission(t);
  await admit(dir, 'execution', { snapshot: snap(10, 12), now: T + 11 * MIN });
  assert.equal((await admit(dir, 'correction', { snapshot: snap(20, 14), now: T + 21 * MIN })).admit, true);
  const refused = await admit(dir, 'correction', { snapshot: snap(30, 15), now: T + 31 * MIN });
  assert.deepEqual(refused.reasons, ['correction allowance exhausted']);
  assert.match(refused.next.join(), /correctionMaxCycles/);
  const record = await readMission(dir);
  const plan = planGovernanceChange({ policy: record.policy, changes: { correctionMaxCycles: 2 }, reason: 'owner allows one more correction', now: T + 32 * MIN });
  // (A schema-1 policy is also raised to governance schema 2 by the existing planner; the correction record is last.)
  assert.deepEqual(plan.overrides.at(-1), { at: at(32), correction: { maxCycles: 2 }, reason: 'owner allows one more correction', authorizedBy: 'owner' });
  await override(dir, { ...record.policy, overrides: [...(record.policy.overrides ?? []), ...plan.overrides] });
  assert.equal((await admit(dir, 'correction', { snapshot: snap(40, 16), now: T + 41 * MIN })).admit, true);
  assert.deepEqual((await admit(dir, 'correction', { snapshot: snap(50, 17), now: T + 51 * MIN })).reasons, ['correction allowance exhausted'], 'the new allowance is a bound, not an unlimited extension');
  const decisions = await rows(dir, 'decisions.jsonl');
  assert.deepEqual(decisions.map(r => [r.decision.phase, r.decision.admit]), [['execution', true], ['correction', true], ['correction', false], ['correction', true], ['correction', false]], 'the earlier refusal is preserved');
});

test('Z-32: the adjustment applies only from its date and requires an owner reason', () => {
  const adjusted = { ...policy, overrides: [{ at: at(100), correction: { maxCycles: 3 }, reason: 'owner', authorizedBy: 'owner' }] };
  validateBudgetPolicy(adjusted);
  assert.deepEqual([correctionAllowance(adjusted, T + 99 * MIN), correctionAllowance(adjusted, T + 100 * MIN)], [1, 3]);
  for (const o of [{ at: at(1), correction: { maxCycles: -1 }, reason: 'x', authorizedBy: 'owner' }, { at: at(1), correction: { maxCycles: 2 }, reason: 'x', authorizedBy: 'agent' },
    { at: at(1), correction: { maxCycles: 2 }, reason: ' ', authorizedBy: 'owner' }, { at: at(1), correction: { maxCycles: 2, extra: 1 }, reason: 'x', authorizedBy: 'owner' }]) {
    assert.throws(() => validateBudgetPolicy({ ...policy, overrides: [o] }), /invalid owner correction allowance override/);
  }
  assert.throws(() => planGovernanceChange({ policy, changes: { correctionMaxCycles: 1.5 }, reason: 'x', now: T }), /invalid correction allowance/);
});

test('Z-31: one audited owner operation accepts manual and selects prefer-manual; idempotent; guarded', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-a1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const nativeCommand = [process.execPath, SCRIPT, 'claude', '--store', path.join(dir, 'store.json')];
  const m = path.join(dir, 'm');
  await begin(m, { policy, baseline: snap(0, 10), snapshotCommand: nativeCommand }, { now: T, task: 'synthetic' });
  const manualFile = path.join(dir, 'manual.json');
  await assert.rejects(manualRecovery(m, { manualFile, reason: 'statusline stale' }), /explicit owner authorization/);
  await assert.rejects(manualRecovery(m, { manualFile: 'relative.json', reason: 'x', authorizedBy: 'owner' }), /absolute/);
  const result = await manualRecovery(m, { manualFile, reason: 'statusline stale', authorizedBy: 'owner', now: T + 5 * MIN });
  assert.deepEqual([result.status, result.source, result.strategy.status, result.strategy.to, result.admission], ['recovered', 'manual-accepted', 'changed', 'prefer-manual', false]);
  const record = await readMission(m);
  assert.deepEqual(record.policy.overrides.at(-1).snapshotSources, ['native', 'manual']);
  assert.deepEqual(record.snapshotCommand, nativeCommand, 'the begun command is never rewritten');
  assert.deepEqual((await effectiveSnapshotCommand(m, record)).slice(2, 5), ['prefer-manual', '--file', manualFile]);
  const again = await manualRecovery(m, { manualFile, reason: 'again', authorizedBy: 'owner', now: T + 6 * MIN });
  assert.equal(again.status, 'unchanged');
  const closure = await open(path.join(m, 'closure.json'), 'wx', 0o600); await closure.writeFile('{}\n'); await closure.close();
  await assert.rejects(manualRecovery(m, { manualFile, reason: 'late', authorizedBy: 'owner' }), /already closed/);
});

test('Z-31: a refused recovery changes nothing (non-delivered snapshot command, corrupt strategy journal)', async t => {
  const dir = await mission(t);   // begun with a non-delivered snapshot command
  const before = await readFile(path.join(dir, 'mission.json'), 'utf8');
  await assert.rejects(manualRecovery(dir, { manualFile: '/abs/manual.json', reason: 'x', authorizedBy: 'owner', now: T + MIN }), /manual recovery refused: .*nothing changed/);
  assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), before, 'policy unchanged');
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-a1-')); t.after(() => rm(root, { recursive: true, force: true }));
  const m = path.join(root, 'm');
  await begin(m, { policy, baseline: snap(0, 10), snapshotCommand: [process.execPath, SCRIPT, 'claude', '--store', path.join(root, 'store.json')] }, { now: T, task: 'synthetic' });
  const record = await readFile(path.join(m, 'mission.json'), 'utf8');
  await writeFile(path.join(m, 'strategies.jsonl'), '{"type":"acquisition-strategy","broken":true}\n', { mode: 0o600 });
  await assert.rejects(manualRecovery(m, { manualFile: '/abs/manual.json', reason: 'x', authorizedBy: 'owner', now: T + MIN }), /manual recovery refused/);
  assert.equal(await readFile(path.join(m, 'mission.json'), 'utf8'), record, 'policy unchanged');
});
