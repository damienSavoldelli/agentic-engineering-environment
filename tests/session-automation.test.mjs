import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath, readFile, access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { inspectSession, waitForSession, recoverSession } from '../orchestration/programmatic/src/session.js';
import { openSessionLifecycle } from '../core/session-lifecycle.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const mission = (id, outputs, dependsOn = []) => ({ id, adapter: 'claude', prompt: 'Synthetic only', acceptance: ['Receipt exists'], dependsOn, inputs: [], outputs });
const gated = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000,
  missions: [mission('deliver', ['candidate.md']), mission('review', ['review.md'], ['deliver'])],
  correction: { deliver: 'deliver', checks: ['review'], maxCycles: 1 } };
const synthetic = (gate = Promise.resolve()) => async ({ cwd, mission: m }) => {
  await gate;
  for (const file of m.outputs) await writeFile(path.join(cwd, file), `${m.id}\n`);
  return { status: 'completed', summary: `${m.id} synthetic`, evidence: m.outputs };
};
async function workspace(t) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-session-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}
// A pid observed to exit on this host: liveness is provable, unlike a foreign or unparsable lock.
async function deadPid() {
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
  return Number(stdout);
}

test('explicit states progress from idle through mandatory gates to a deterministic closed stop', async t => {
  const cwd = await workspace(t);
  assert.deepEqual(await inspectSession({ cwd }), { state: 'idle', next: 'launch', lock: 'absent' });
  const calls = [];
  const adapter = async args => { calls.push(args.mission.id); return synthetic()(args); };
  const report = await orchestrate(gated, { cwd, requireGates: true, adapters: { claude: adapter } });
  assert.equal(report.closure.status, 'closed');
  assert.deepEqual(calls, ['deliver', 'review']);
  const status = await inspectSession({ cwd });
  assert.equal(status.state, 'closed');
  assert.equal(status.next, 'stop');
  assert.equal(status.closure.fingerprint, report.closure.fingerprint);
  // Rerun reuses existing evidence without dispatch and keeps the same closure.
  const rerun = await orchestrate(gated, { cwd, requireGates: true, adapters: { claude: () => assert.fail('must reuse') } });
  assert.equal(rerun.closure.fingerprint, report.closure.fingerprint);
});

test('required gates refuse an ungated plan before any lock or dispatch', async t => {
  const cwd = await workspace(t);
  const plan = { ...gated, missions: [gated.missions[0]] };
  delete plan.correction;
  await assert.rejects(orchestrate(plan, { cwd, requireGates: true, adapters: { claude: () => assert.fail('no dispatch') } }), /no mandatory independent gates/);
  await assert.rejects(orchestrate(gated, { cwd, requireGates: 'yes', adapters: {} }), /invalid requireGates/);
  await assert.rejects(access(path.join(cwd, '.orchestration')), /ENOENT/);
});

test('event-driven wait returns when the active run stops, and times out deterministically', async t => {
  const cwd = await workspace(t);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const run = orchestrate(gated, { cwd, adapters: { claude: synthetic(gate) } });
  while ((await inspectSession({ cwd })).state !== 'active') await new Promise(r => setImmediate(r));
  const pending = await waitForSession({ cwd, timeoutMs: 100, livenessMs: 60000 });
  assert.equal(pending.waited, 'timeout');
  assert.equal(pending.state, 'active');
  // Heartbeat far exceeds the test: only filesystem events can wake this waiter.
  const waiting = waitForSession({ cwd, timeoutMs: 20000, livenessMs: 60000 });
  release();
  const [report, waited] = await Promise.all([run, waiting]);
  assert.equal(report.closure.status, 'closed');
  assert.equal(waited.waited, 'stopped');
  assert.equal(waited.state, 'closed');
  // A deadline reached after the run stopped reports the stop, not a timeout.
  const late = await waitForSession({ cwd, timeoutMs: 1, livenessMs: 60000 });
  assert.deepEqual([late.waited, late.state], ['stopped', 'closed']);
  const controller = new AbortController();
  controller.abort(new Error('owner stop'));
  await assert.rejects(waitForSession({ cwd, signal: controller.signal }), /owner stop/);
});

test('live, foreign and unparsable locks are never recovered', async t => {
  const cwd = await workspace(t);
  const directory = path.join(cwd, '.orchestration');
  await mkdir(directory);
  for (const [content, state] of [[JSON.stringify({ pid: process.pid, host: os.hostname() }), 'active'],
    [JSON.stringify({ pid: await deadPid(), host: `${os.hostname()}-other` }), 'locked-unverified'], ['', 'locked-unverified']]) {
    await writeFile(path.join(directory, 'lock'), content);
    assert.equal((await inspectSession({ cwd })).state, state);
    const result = await recoverSession({ cwd, stoppedConfirmed: true });
    assert.equal(result.recovered, false);
    assert.equal(await readFile(path.join(directory, 'lock'), 'utf8'), content);
  }
});

test('abandoned locks of a dead owner are recovered; outstanding work needs attestation and stays unreconciled', async t => {
  const cwd = await workspace(t);
  const directory = path.join(cwd, '.orchestration');
  const plan = { ...gated, missions: [gated.missions[0]] };
  delete plan.correction;
  const lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
  await lifecycle.reserve({ missionId: hash(JSON.stringify({ cwd, id: 'deliver' })), executionKey: hash('synthetic'), providerSessionId: null });
  await lifecycle.close();
  const owner = JSON.stringify({ pid: await deadPid(), host: os.hostname() });
  await writeFile(path.join(directory, 'lock'), owner);
  await writeFile(path.join(directory, 'lifecycle', 'lock'), JSON.stringify({ pid: await deadPid(), host: os.hostname() }));
  const mismatch = await recoverSession({ cwd, stoppedConfirmed: true });
  assert.match(mismatch.reason, /same dead owner/);
  await access(path.join(directory, 'lock'));
  await writeFile(path.join(directory, 'lifecycle', 'lock'), owner);
  const abandoned = await inspectSession({ cwd });
  assert.equal(abandoned.state, 'abandoned');
  assert.equal(abandoned.outstanding.length, 1);
  const refused = await recoverSession({ cwd });
  assert.equal(refused.recovered, false);
  assert.match(refused.reason, /confirm/);
  await access(path.join(directory, 'lock'));
  const recovered = await recoverSession({ cwd, stoppedConfirmed: true });
  assert.deepEqual([recovered.recovered, recovered.markedUnknown, recovered.state, recovered.next], [true, 1, 'reconciliation-required', 'reconcile']);
  await assert.rejects(access(path.join(directory, 'lock')), /ENOENT/);
  await assert.rejects(access(path.join(directory, 'lifecycle', 'lock')), /ENOENT/);
  // Recovery never resumes or retries: the runner still blocks the uncertain execution.
  const report = await orchestrate(plan, { cwd, adapters: { claude: () => assert.fail('must not execute') } });
  assert.match(report.error.message, /reconciliation/);
  assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
});

test('a crashed owner without outstanding work recovers to a relaunchable state', async t => {
  const cwd = await workspace(t);
  const directory = path.join(cwd, '.orchestration');
  await mkdir(directory);
  await writeFile(path.join(directory, 'lock'), JSON.stringify({ pid: await deadPid(), host: os.hostname() }));
  const recovered = await recoverSession({ cwd });
  assert.deepEqual([recovered.recovered, recovered.state, recovered.next], [true, 'idle', 'launch']);
  const report = await orchestrate(gated, { cwd, requireGates: true, adapters: { claude: synthetic() } });
  assert.equal(report.closure.status, 'closed');
});
