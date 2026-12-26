import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { validateMissionPlan, validateResult, nextCorrection } from '../core/mission-policy.mjs';
import { snapshot, validEvidence, missionKey, validateEvidenceRecord } from '../core/mission-evidence.mjs';
import { orchestrate, validateResult as runnerValidateResult } from '../orchestration/programmatic/src/orchestrator.js';

const mission = (id, dependsOn = []) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt'], dependsOn, inputs: [], outputs: [`${id}.md`] });
const result = (m, status = 'completed') => ({ status, summary: 'Synthetic receipt', evidence: m.outputs });
const plan = () => ({ concurrency: 2, deadlineMs: 10000, timeoutMs: 1000,
  missions: [mission('frame'), mission('deliver'), mission('validator', ['deliver']), mission('reviewer', ['deliver']), mission('after', ['validator', 'reviewer'])],
  correction: { deliver: 'deliver', checks: ['validator', 'reviewer'], maxCycles: 1 } });
async function temporary(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aee-policy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return realpath(directory);
}

test('shared contracts preserve independent gates and strict results through the runner export', () => {
  const p = plan();
  assert.equal(validateMissionPlan(p), p);
  assert.equal(runnerValidateResult, validateResult);
  p.missions[3].dependsOn.push('validator');
  assert.throws(() => validateMissionPlan(p), /independent/);
  const m = mission('deliver');
  for (const invalid of [{ ...result(m), extra: true }, { ...result(m), evidence: [] }, { ...result(m), evidence: ['other.md'] }]) {
    assert.throws(() => validateResult(invalid, m), /invalid structured result/);
  }
  assert.equal(validateResult(result(m), m).status, 'completed');
});

test('corrections wait for all gates, stay bounded and invalidate only Deliver descendants', () => {
  const p = plan();
  const done = new Map(p.missions.slice(0, 3).map(m => [m.id, { id: m.id, result: result(m, m.id === 'validator' ? 'blocked' : 'completed') }]));
  assert.equal(nextCorrection(p, done, 0), null, 'missing peer cannot authorize correction');
  done.set('reviewer', { id: 'reviewer', result: result(p.missions[3]) });
  const before = JSON.stringify([...done]);
  const correction = nextCorrection(p, done, 0);
  assert.deepEqual(correction.invalidate, ['deliver', 'validator', 'reviewer', 'after']);
  assert.deepEqual(correction.feedback.map(f => f.id), ['validator', 'reviewer']);
  assert.equal(correction.cycle, 1);
  assert.equal(JSON.stringify([...done]), before, 'decision must not invalidate engine state');
  assert.equal(nextCorrection(p, done, 1), null);
  p.correction.maxCycles = 0;
  assert.equal(nextCorrection(p, done, 0), null);
  p.correction.maxCycles = 1;
  done.set('frame', { id: 'frame', result: result(p.missions[0], 'blocked') });
  assert.equal(nextCorrection(p, done, 0), null, 'unrelated blockage cannot authorize correction');
});

test('shared evidence keys retain legacy serialization and selectively track declared inputs and identity', async t => {
  const cwd = await temporary(t), m = mission('deliver');
  await writeFile(path.join(cwd, 'input.md'), 'input');
  m.inputs = ['input.md'];
  const inputs = await snapshot(cwd, m.inputs);
  const expected = createHash('sha256').update(JSON.stringify({ mission: m, inputs, dependencies: [] })).digest('hex');
  const key = await missionKey(cwd, m, new Map());
  assert.equal(key, expected);
  await writeFile(path.join(cwd, 'unrelated.md'), 'unrelated');
  assert.equal(await missionKey(cwd, m, new Map()), key);
  assert.notEqual(await missionKey(cwd, m, new Map(), { backend: 'synthetic' }), key);
  await writeFile(path.join(cwd, 'input.md'), 'changed');
  assert.notEqual(await missionKey(cwd, m, new Map()), key);
});

test('evidence rejects escapes, corrupt records and changed dependency candidates', async t => {
  const cwd = await temporary(t), outside = await temporary(t), m = mission('deliver');
  await writeFile(path.join(cwd, 'deliver.md'), 'candidate');
  await writeFile(path.join(outside, 'outside.md'), 'outside');
  await symlink(path.join(outside, 'outside.md'), path.join(cwd, 'escape.md'));
  for (const file of ['../outside.md', './deliver.md', path.join(outside, 'outside.md'), 'escape.md']) {
    await assert.rejects(snapshot(cwd, [file]), /workspace|normalized/);
  }
  const record = { id: m.id, key: 'synthetic', result: result(m), evidence: await snapshot(cwd, m.outputs) };
  assert.equal(validateEvidenceRecord(record, m), record);
  assert.throws(() => validateEvidenceRecord({ ...record, evidence: [] }, m), /invalid journal evidence/);
  assert.throws(() => validateEvidenceRecord({ ...record, evidence: [{ path: 'deliver.md', sha256: 'invalid' }] }, m), /invalid journal evidence/);
  const done = new Map([[m.id, record]]), check = mission('validator', ['deliver']);
  const key = await missionKey(cwd, check, done);
  assert.match(key, /^[a-f0-9]{64}$/);
  record.key = 'different-key';
  assert.notEqual(await missionKey(cwd, check, done), key);
  await writeFile(path.join(cwd, 'deliver.md'), 'tampered');
  assert.equal(await validEvidence(cwd, record.evidence), false);
  await assert.rejects(missionKey(cwd, check, done), /dependency evidence changed/);
});

test('runner persists correction limits across restart while preserving unrelated evidence', async t => {
  const cwd = await temporary(t), p = plan(), calls = [];
  const adapter = async ({ mission: m }) => {
    calls.push(m.id);
    await writeFile(path.join(cwd, m.outputs[0]), `receipt ${calls.length}`);
    return result(m, p.correction.checks.includes(m.id) ? 'blocked' : 'completed');
  };
  const options = { cwd, adapters: { codex: adapter } };
  const first = await orchestrate(p, options);
  assert.equal(first.status, 'blocked');
  assert.equal(first.cycles, 1);
  const second = await orchestrate(p, options);
  assert.equal(second.status, 'blocked');
  assert.equal(second.cycles, 1);
  assert.equal(calls.filter(id => id === 'frame').length, 1);
  assert.equal(calls.filter(id => id === 'deliver').length, 2);
  const corrections = (await readFile(first.journal, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(e => e.type === 'correction');
  assert.equal(corrections.length, 1);
  assert.deepEqual(corrections[0].invalidate, ['deliver', 'validator', 'reviewer', 'after']);
});
