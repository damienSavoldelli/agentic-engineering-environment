import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { orchestrate, validatePlan } from '../orchestration/programmatic/src/orchestrator.js';
import * as bridge from '../orchestration/programmatic/src/adapters.js';
import * as harness from '../integrations/harnesses/native-adapters.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const plan = JSON.parse(await readFile(path.join(root, 'examples/component-integration/aidd.json'), 'utf8'));

async function temporary(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'aee-integration-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}

test('relocated harness module retains the runner export bridge and portable plan shape', () => {
  assert.equal(bridge.nativeAdapter, harness.nativeAdapter);
  assert.equal(bridge.processRun, harness.processRun);
  assert.equal(bridge.resultSchema, harness.resultSchema);
  assert.equal(validatePlan(plan), plan);
  assert.deepEqual(plan.correction.checks, ['validator', 'reviewer']);
  assert.equal(plan.concurrency, 2);
  for (const mission of plan.missions) {
    assert(!('model' in mission));
    assert(!('reasoning_effort' in mission));
    for (const file of [...mission.inputs, ...mission.outputs]) assert(!path.isAbsolute(file));
  }
});

test('adapted AIDD template resolves curated inputs, supplies both candidate gates and resumes without native calls', async t => {
  const cwd = await temporary(t);
  await mkdir(path.join(cwd, '.aee/demo'), { recursive: true });
  for (const file of new Set(plan.missions.flatMap(m => m.inputs))) {
    await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
    await writeFile(path.join(cwd, file), await readFile(path.join(root, file)));
  }
  const calls = [];
  const fixture = async ({ mission, prompt }) => {
    const envelope = JSON.parse(prompt);
    calls.push({ id: mission.id, envelope });
    await writeFile(path.join(cwd, mission.outputs[0]), `Synthetic ${mission.id} evidence.\n`);
    return { status: 'completed', summary: 'Synthetic packaging check only', evidence: mission.outputs };
  };
  const report = await orchestrate(plan, { cwd, adapters: { codex: fixture } });
  assert.equal(report.status, 'completed');
  assert.equal(calls.length, 3);
  const validator = calls.find(call => call.id === 'validator').envelope;
  const reviewer = calls.find(call => call.id === 'reviewer').envelope;
  assert.deepEqual(validator.candidateEvidence, reviewer.candidateEvidence);
  assert.equal(validator.candidateEvidence[0].path, '.aee/demo/deliver.md');
  assert.match(validator.candidateEvidence[0].sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(validator.dependencyResults.map(r => r.id), ['deliver']);
  assert.deepEqual(reviewer.dependencyResults.map(r => r.id), ['deliver']);
  const reused = await orchestrate(plan, { cwd, adapters: { codex: fixture } });
  assert.equal(reused.status, 'completed');
  assert.equal(calls.length, 3, 'packaged unchanged plan must reuse private evidence');
});

test('methodology-independent mission envelope no longer mandates AIDD', async t => {
  const cwd = await temporary(t);
  let supplied;
  const minimal = { concurrency: 1, deadlineMs: 2000, timeoutMs: 1000, missions: [{
    id: 'direct', adapter: 'claude', prompt: 'Write a synthetic receipt; no external methodology is required.',
    acceptance: ['Synthetic receipt exists.'], dependsOn: [], inputs: [], outputs: ['receipt.md'],
  }] };
  const report = await orchestrate(minimal, { cwd, adapters: { claude: async ({ prompt }) => {
    supplied = JSON.parse(prompt);
    await writeFile(path.join(cwd, 'receipt.md'), 'Synthetic receipt.\n');
    return { status: 'completed', summary: 'Complete', evidence: ['receipt.md'] };
  } } });
  assert.equal(report.status, 'completed');
  assert(!supplied.instructions.includes('AIDD'));
  assert(supplied.instructions.includes('methodology explicitly required by the mission'));
});
