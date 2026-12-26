import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { openSessionLifecycle } from '../core/session-lifecycle.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { nativeAdapter } from '../integrations/harnesses/native-adapters.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const identity = { missionId: hash('synthetic-mission'), executionKey: hash('synthetic-inputs'), providerSessionId: hash('synthetic-session') };
const observed = (record, state) => ({ executionId: record.executionId, providerSessionId: record.providerSessionId, state });
async function temporary(t, cleanup = async () => {}) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-lifecycle-')));
  t.after(async () => { await cleanup(); await rm(directory, { recursive: true, force: true }); });
  return directory;
}
async function ledger(t) {
  let lifecycle;
  const directory = await temporary(t, () => lifecycle?.close());
  lifecycle = await openSessionLifecycle(directory);
  return { directory, lifecycle };
}

test('identities persist, successful transitions are terminal and duplicates reserve only once', async t => {
  let lifecycle;
  const directory = await temporary(t, () => lifecycle?.close());
  lifecycle = await openSessionLifecycle(directory);
  const attempts = await Promise.allSettled([lifecycle.reserve(identity), lifecycle.reserve(identity)]);
  assert.deepEqual(attempts.map(item => item.status), ['fulfilled', 'rejected']);
  const record = attempts[0].value;
  assert.equal(record.state, 'running');
  assert(Object.isFrozen(record));
  await assert.rejects(lifecycle.reserve({ ...identity, missionId: hash('other-mission') }), /provider session already reserved/);
  await assert.rejects(openSessionLifecycle(directory), /locked/);
  await lifecycle.complete(record.executionId);
  await assert.rejects(lifecycle.interrupt(record.executionId), /transition/);
  await assert.rejects(lifecycle.reserve(identity), /transition/);
  await lifecycle.close();
  lifecycle = await openSessionLifecycle(directory);
  assert.deepEqual(lifecycle.get(identity.missionId), { ...record, state: 'succeeded' });
  assert.equal((await stat(path.join(directory, 'sessions.jsonl'))).mode & 0o777, 0o600);
  const next = await lifecycle.reserve({ ...identity, executionKey: hash('changed-inputs') });
  assert.notEqual(next.executionId, record.executionId);
  assert.equal(next.missionId, record.missionId);
  assert.equal(next.providerSessionId, record.providerSessionId);
});

test('interruption survives restart and requires exact reconciliation before explicit retry', async t => {
  let lifecycle;
  const directory = await temporary(t, () => lifecycle?.close());
  lifecycle = await openSessionLifecycle(directory);
  const record = await lifecycle.reserve(identity);
  await lifecycle.close(); // Simulates persisted submission without a completion receipt.
  lifecycle = await openSessionLifecycle(directory);
  assert.deepEqual(lifecycle.get(identity.missionId), record);
  await assert.rejects(lifecycle.reserve({ ...identity, executionKey: hash('new-key') }), /reconciliation/);
  await lifecycle.interrupt(record.executionId);
  await assert.rejects(lifecycle.complete(record.executionId), /current execution/);
  await assert.rejects(lifecycle.reserve(identity), /reconciliation/);
  assert.equal((await lifecycle.reconcile(record.executionId, r => observed(r, 'running'))).state, 'running');
  await assert.rejects(lifecycle.reserve(identity), /reconciliation/);
  assert.equal((await lifecycle.reconcile(record.executionId, r => observed(r, 'failed'))).state, 'failed');
  // Reconciliation does not execute or retry anything itself.
  assert.equal(lifecycle.get(identity.missionId).executionId, record.executionId);
  assert.notEqual((await lifecycle.reserve(identity)).executionId, record.executionId);
});

test('missing, inconsistent and unrecognized observations cannot authorize retry', async t => {
  const { lifecycle, directory } = await ledger(t);
  const record = await lifecycle.reserve(identity);
  for (const observe of [() => undefined, () => { throw new Error('private-error-marker'); },
    r => ({ ...observed(r, 'failed'), executionId: 'other' }),
    r => ({ ...observed(r, 'failed'), providerSessionId: hash('replaced-session') }),
    r => observed(r, 'idle'), r => observed(r, 'disconnected'), r => observed(r, 'cancelled'),
    r => ({ ...observed(r, 'failed'), raw: 'private-error-marker' })]) {
    assert.equal((await lifecycle.reconcile(record.executionId, observe)).state, 'unknown');
    await assert.rejects(lifecycle.reserve(identity), /reconciliation/);
  }
  assert(!(await readFile(path.join(directory, 'sessions.jsonl'), 'utf8')).includes('private-error-marker'));
  await assert.rejects(lifecycle.reserve({ ...identity, missionId: '/private/path', providerSessionId: null }), /transition/);
});

test('cancellation intent survives uncertainty and needs a matching termination observation', async t => {
  let lifecycle;
  const directory = await temporary(t, () => lifecycle?.close());
  lifecycle = await openSessionLifecycle(directory);
  const record = await lifecycle.reserve(identity);
  assert.equal((await lifecycle.requestCancellation(record.executionId)).state, 'cancel-requested');
  assert.equal((await lifecycle.reconcile(record.executionId, r => observed(r, 'running'))).state, 'cancel-requested');
  const missing = await lifecycle.reconcile(record.executionId, () => null);
  assert.equal(missing.state, 'unknown');
  assert.equal(missing.cancellationRequested, true);
  await lifecycle.close();
  lifecycle = await openSessionLifecycle(directory);
  assert.deepEqual(lifecycle.get(identity.missionId), missing);
  await assert.rejects(lifecycle.reserve(identity), /reconciliation/);
  assert.equal((await lifecycle.reconcile(record.executionId, r => observed(r, 'cancelled'))).state, 'cancelled');
  await assert.rejects(lifecycle.complete(record.executionId), /current execution/);
});

test('corrupt and impossible persisted transitions fail closed', async t => {
  for (const suffix of ['{', '\n', 'invalid-transition']) {
    const directory = await temporary(t), lifecycle = await openSessionLifecycle(directory);
    const record = await lifecycle.reserve(identity);
    await lifecycle.close();
    const file = path.join(directory, 'sessions.jsonl'), history = await readFile(file, 'utf8');
    await writeFile(file, suffix === 'invalid-transition'
      ? history + JSON.stringify({ ...record, providerSessionId: hash('replacement'), state: 'succeeded' }) + '\n'
      : history + (suffix === '\n' ? 'bad-json\n' : suffix));
    await assert.rejects(openSessionLifecycle(directory));
  }
});

const plan = { concurrency: 1, deadlineMs: 2000, timeoutMs: 1000, missions: [{
  id: 'synthetic', adapter: 'claude', prompt: 'Synthetic only', acceptance: ['Receipt exists'],
  dependsOn: [], inputs: [], outputs: ['receipt.md'],
}] };

test('runner blocks uncertain executions across restart and contract changes before adapter preflight', async t => {
  const cwd = await temporary(t);
  let calls = 0, preflights = 0;
  const adapter = async () => { calls++; throw new Error('synthetic disconnect'); };
  adapter.identity = async () => { preflights++; return { synthetic: true }; };
  const options = { cwd, adapters: { claude: adapter } };
  assert.equal((await orchestrate(plan, options)).status, 'failed');
  for (const changed of [plan, { ...plan, missions: [{ ...plan.missions[0], prompt: 'Changed prompt' }] }]) {
    const report = await orchestrate(changed, options);
    assert.equal(report.status, 'failed');
    assert.match(report.error.message, /reconciliation/);
  }
  assert.equal(calls, 1);
  assert.equal(preflights, 1);
});

test('runner blocks legacy unfinished starts and interrupted work without claiming termination', async t => {
  const cwd = await temporary(t), controller = new AbortController();
  const report = await orchestrate(plan, { cwd, signal: controller.signal, adapters: { claude: async () => {
    controller.abort(); throw new Error('synthetic interruption');
  } } });
  assert.equal(report.status, 'interrupted');
  const records = (await readFile(path.join(cwd, '.orchestration/lifecycle/sessions.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(records.at(-1).state, 'unknown');
  assert.equal(records.at(-1).cancellationRequested, true);
  assert(!records.some(r => r.state === 'cancelled'));
  const legacy = await temporary(t);
  await mkdir(path.join(legacy, '.orchestration'));
  await writeFile(path.join(legacy, '.orchestration/journal.jsonl'), JSON.stringify({
    type: 'start', id: 'synthetic', workspace: legacy,
  }) + '\n');
  const blocked = await orchestrate(plan, { cwd: legacy, adapters: { claude: () => assert.fail('must not execute') } });
  assert.match(blocked.error.message, /reconciliation/);
});

test('lifecycle preserves native auth and permission arguments without Paseo dependencies', async t => {
  const { lifecycle } = await ledger(t), calls = [];
  const adapter = nativeAdapter('claude', { run: async (_command, args) => {
    calls.push(args);
    return { stdout: JSON.stringify(args[0] === 'auth' ? { loggedIn: true, authMethod: 'claude.ai' }
      : { subtype: 'success', structured_output: { status: 'completed', summary: 'Synthetic', evidence: [] } }), stderr: '' };
  } });
  const record = await lifecycle.reserve({ ...identity, providerSessionId: null });
  const result = await adapter({ prompt: 'synthetic', cwd: '/synthetic/workspace', timeoutMs: 1000 });
  assert.equal(result.status, 'completed');
  await lifecycle.complete(record.executionId);
  assert.deepEqual(calls[0], ['auth', 'status', '--json']);
  assert.equal(calls[1][0], '-p');
  assert(!calls.flat().some(arg => /dangerously|bypass|permission-mode|model|effort/.test(arg)));
  const rejected = nativeAdapter('claude', { run: async () => ({ stdout: '{}', stderr: '' }) });
  await assert.rejects(rejected({ timeoutMs: 1000 }), /subscription authentication/);
});
