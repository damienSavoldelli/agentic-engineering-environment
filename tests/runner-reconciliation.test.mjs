import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, realpath, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { runMission } from '../orchestration/programmatic/src/lifecycle.js';
import { inspectSession, reconcileExecution } from '../orchestration/programmatic/src/session.js';
import { nativeAdapter, claudePermissionArgs } from '../integrations/harnesses/native-adapters.js';
import { resultViolations, validateResult } from '../core/mission-policy.mjs';

const mission = (id, outputs, dependsOn = []) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt exists'], dependsOn, inputs: [], outputs });
const plan = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000,
  missions: [mission('deliver', ['candidate.md']), mission('review', ['review.md'], ['deliver'])],
  correction: { deliver: 'deliver', checks: ['review'], maxCycles: 1 } };
const valid = m => ({ status: 'completed', summary: `${m.id} synthetic`, evidence: m.outputs });
// Writes outputs, then returns a final message that violates the contract (extra property).
const writesThenRejects = calls => async ({ cwd, mission: m, retain }) => {
  calls.push(m.id);
  for (const file of m.outputs) await writeFile(path.join(cwd, file), `${m.id}\n`);
  if (m.id !== 'deliver') return valid(m);
  const finalMessage = JSON.stringify({ ...valid(m), note: 'provider extra' });
  await retain({ exitCode: 0, finalMessage, providerSession: null });
  return JSON.parse(finalMessage);
};
const passes = calls => async ({ cwd, mission: m }) => {
  calls.push(m.id);
  for (const file of m.outputs) await writeFile(path.join(cwd, file), `${m.id}\n`);
  return valid(m);
};
async function workspace(t) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-reconcile-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}
const journal = async cwd => (await readFile(path.join(cwd, '.orchestration', 'journal.jsonl'), 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
async function rejectedRun(t) {
  const cwd = await workspace(t);
  const calls = [];
  const report = await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: writesThenRejects(calls) } });
  return { cwd, calls, report };
}

test('result violations are precise and content-free without weakening the contract', () => {
  const m = mission('deliver', ['a.md', 'b.md']);
  assert.deepEqual(resultViolations({ status: 'completed', summary: 'x', evidence: ['a.md', 'b.md'] }, m), []);
  assert.deepEqual(resultViolations({ status: 'done', summary: ' ', evidence: ['a.md', 'secret/x', 'a.md'], extra: 1 }, m),
    ['unexpected property (3)', 'status must be completed or blocked', 'summary must be a non-empty string',
      'evidence[1] is not a declared output', 'evidence[2] duplicates an earlier entry']);
  assert.deepEqual(resultViolations({ status: 'completed', summary: 'x', evidence: ['a.md'] }, m), ['completed evidence omits 1 declared output(s)']);
  assert.deepEqual(resultViolations(null, m), ['result is null, expected an object']);
  assert.doesNotThrow(() => validateResult({ status: 'blocked', summary: 'x', evidence: [] }, m));
  assert.throws(() => validateResult({ status: 'completed', summary: 'x', evidence: ['a.md'] }, m),
    e => e.code === 'AEE_INVALID_RESULT' && /^invalid structured result: completed evidence omits/.test(e.message));
});

test('a rejected result keeps a private diagnostic, distinct lifecycle events and fails closed on relaunch', async t => {
  const { cwd, calls, report } = await rejectedRun(t);
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /invalid structured result: unexpected property \(3\)/);
  assert.deepEqual(calls, ['deliver']);
  const rows = await journal(cwd);
  const types = rows.filter(r => r.id === 'deliver').map(r => r.type);
  assert.deepEqual(types, ['start', 'process-exit', 'result-rejected', 'failure']);
  const rejected = rows.find(r => r.type === 'result-rejected');
  assert.deepEqual(rejected.violations, ['unexpected property (3)']);
  assert.equal(rejected.outputs[0].path, 'candidate.md');
  const file = path.join(cwd, '.orchestration', rejected.diagnostic);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const diagnostic = JSON.parse(await readFile(file, 'utf8'));
  assert.match(diagnostic.finalMessage.text, /provider extra/);
  assert.equal(diagnostic.completion, 'process-exit');
  assert.equal(diagnostic.executionId, rejected.executionId);
  assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
  // No automatic retry: the launch refuses before dispatch, the runner refuses as a duplicate.
  const relaunch = await runMission(plan, { cwd, requireGates: true, adapters: { codex: () => assert.fail('no dispatch') } });
  assert.equal(relaunch.status, 'refused');
  assert.equal(relaunch.dispatched, false);
  const direct = await orchestrate(plan, { cwd, adapters: { codex: () => assert.fail('no dispatch') } });
  assert.match(direct.error.message, /requires reconciliation/);
  assert.ok((await journal(cwd)).some(r => r.type === 'duplicate-prevented'));
});

test('verified evidence reconciles a rejected execution as succeeded and the relaunch proceeds to gates', async t => {
  const { cwd } = await rejectedRun(t);
  const deliver = plan.missions[0];
  const result = await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(deliver) });
  assert.deepEqual(result, { reconciled: true, outcome: 'succeeded', state: 'blocked', next: 'owner-review' });
  // Duplicate reconciliation is refused: the execution is no longer outstanding.
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed' })).reconciled, false);
  const calls = [];
  const report = await runMission(plan, { cwd, requireGates: true, adapters: { codex: passes(calls) } });
  assert.deepEqual(calls, ['review']);
  assert.equal(report.status, 'completed');
  assert.equal(report.closure.status, 'closed');
  assert.ok((await journal(cwd)).some(r => r.type === 'reuse' && r.id === 'deliver'));
});

test('recorded adapter identity survives reconciliation without redispatching the execution', async t => {
  const cwd = await workspace(t), calls = [];
  const adapter = writesThenRejects(calls);
  adapter.identity = async () => ({ backend: 'native', adapter: 'codex', sandbox: 'native-settings', privateConfig: 'synthetic-not-for-journal' });
  const failed = await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: adapter } });
  assert.equal(failed.status, 'failed');
  const recorded = await journal(cwd);
  assert.match(recorded.find(r => r.type === 'start').reconciliationKey, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(recorded), /synthetic-not-for-journal|privateConfig/);
  const reconciled = await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(plan.missions[0]) });
  assert.equal(reconciled.reconciled, true, JSON.stringify(reconciled));
  const next = passes(calls);
  next.identity = adapter.identity;
  const resumed = await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: next } });
  assert.equal(resumed.status, 'completed', JSON.stringify(resumed));
  assert.deepEqual(calls, ['deliver', 'review']);
});

test('identity-bearing reconciliation refuses changed inputs and malformed recorded binding', async t => {
  for (const change of ['input', 'binding']) {
    const cwd = await workspace(t), p = structuredClone(plan);
    p.missions[0].inputs = ['seed.txt'];
    await writeFile(path.join(cwd, 'seed.txt'), 'original\n');
    const adapter = writesThenRejects([]);
    adapter.identity = async () => ({ backend: 'native', adapter: 'codex', sandbox: 'native-settings' });
    const failed = await orchestrate(p, { cwd, adapters: { codex: adapter } });
    assert.equal(failed.status, 'failed');
    if (change === 'input') await writeFile(path.join(cwd, 'seed.txt'), 'changed\n');
    else {
      const records = await journal(cwd);
      records.find(r => r.type === 'start').reconciliationKey = 'not-a-fingerprint';
      await writeFile(path.join(cwd, '.orchestration/journal.jsonl'), records.map(r => JSON.stringify(r)).join('\n') + '\n');
    }
    const r = await reconcileExecution({ cwd, plan: p, missionId: 'deliver', outcome: 'succeeded', result: valid(p.missions[0]) });
    assert.equal(r.reconciled, false);
    assert.match(r.reason, change === 'input' ? /inputs or dependencies changed/ : /invalid recorded reconciliation key/);
    assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
  }
});

test('a manual result alone cannot accept an isolated execution without publication proof', async t => {
  const cwd = await workspace(t), p = structuredClone(plan);
  p.missions[0].executionConfig = { sandbox: 'workspace-write' };
  const adapter = writesThenRejects([]);
  adapter.identity = async () => ({ backend: 'native', adapter: 'codex', sandbox: 'workspace-write' });
  const failed = await orchestrate(p, { cwd, adapters: { codex: adapter } });
  assert.equal(failed.status, 'failed');
  const r = await reconcileExecution({ cwd, plan: p, missionId: 'deliver', outcome: 'succeeded', result: valid(p.missions[0]) });
  assert.equal(r.reconciled, false);
  assert.match(r.reason, /requires published generation evidence/);
  assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
  assert.equal((await journal(cwd)).filter(r => r.type === 'result').length, 0);
});

test('missing, changed or ambiguous evidence keeps the execution unknown', async t => {
  const { cwd } = await rejectedRun(t);
  const deliver = plan.missions[0];
  const refused = async args => {
    const r = await reconcileExecution({ cwd, plan, missionId: 'deliver', ...args });
    assert.equal(r.reconciled, false);
    assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
    return r.reason;
  };
  assert.match(await refused({ outcome: 'succeeded', result: { ...valid(deliver), note: 'x' } }), /invalid structured result/);
  assert.match(await refused({ outcome: 'succeeded', result: { status: 'blocked', summary: 'x', evidence: [] } }), /only a completed result/);
  assert.match(await refused({ outcome: 'succeeded', result: valid(deliver), missionId: 'review' }), /no outstanding execution/);
  const changed = { ...plan, missions: [{ ...deliver, prompt: 'Changed' }, plan.missions[1]] };
  assert.match(await refused({ plan: changed, outcome: 'succeeded', result: valid(deliver) }), /no outstanding execution|contract changed/);
  await writeFile(path.join(cwd, 'candidate.md'), 'tampered\n');
  assert.match(await refused({ outcome: 'succeeded', result: valid(deliver) }), /outputs missing or changed/);
  await assert.rejects(reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded' }), /--failed.*--result.*--generation/);
  // Observed process completion is enough to record failure; a relaunch is then an explicit, journaled retry.
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed' })).reconciled, true);
  const calls = [];
  const report = await orchestrate(plan, { cwd, adapters: { codex: passes(calls) } });
  assert.deepEqual(calls, ['deliver', 'review']);
  assert.equal(report.status, 'completed');
  assert.ok((await journal(cwd)).some(r => r.type === 'retry' && r.id === 'deliver'));
});

test('an execution without a recorded process completion cannot be reconciled', async t => {
  const cwd = await workspace(t);
  const report = await orchestrate(plan, { cwd, adapters: { codex: async () => { throw new Error('transport lost'); } } });
  assert.equal(report.status, 'failed');
  assert.ok(!(await journal(cwd)).some(r => r.type === 'process-exit'));
  for (const args of [{ outcome: 'failed' }, { outcome: 'succeeded', result: valid(plan.missions[0]) }]) {
    const r = await reconcileExecution({ cwd, plan, missionId: 'deliver', ...args });
    assert.equal(r.reconciled, false);
    assert.match(r.reason, /no single recorded process completion/);
  }
  assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
});

test('native adapters retain the final message, hash supported session identity and scope Claude edits', async () => {
  const m = { ...mission('deliver', ['docs/out.md']), adapter: 'claude' };
  assert.deepEqual(claudePermissionArgs(m.outputs), ['--allowedTools', 'Edit(./docs/out.md)']);
  assert.throws(() => claudePermissionArgs(['a b.md']), /least-privilege/);
  assert.throws(() => claudePermissionArgs(['../x']), /least-privilege/);
  const seen = [];
  const claudeRun = async (cmd, args) => {
    seen.push([cmd, ...args]);
    if (args[0] === 'auth') return { stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }), stderr: '' };
    return { stdout: JSON.stringify({ subtype: 'success', is_error: false, session_id: 'provider-session', result: 'done', structured_output: valid(m) }), stderr: '' };
  };
  const retained = [];
  const out = await nativeAdapter('claude', { run: claudeRun })({ prompt: 'p', cwd: '/', timeoutMs: 1000, mission: m, retain: v => retained.push(v) });
  assert.deepEqual(out, valid(m));
  const exec = seen.find(a => a[1] === '-p');
  assert.deepEqual(exec.slice(-2), ['--allowedTools', 'Edit(./docs/out.md)']);
  assert.ok(!exec.some(a => /dangerously|bypass|permission-mode/.test(a)));
  assert.equal(retained[0].providerSession.source, 'claude-json-session_id');
  assert.match(retained[0].providerSession.ref, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(retained).includes('provider-session'));
  // Missing provider identity stays null; nothing is invented.
  const anonymous = async (cmd, args) => args[0] === 'auth' ? claudeRun(cmd, args)
    : { stdout: JSON.stringify({ subtype: 'success', is_error: false, structured_output: valid(m) }), stderr: '' };
  const kept = [];
  await nativeAdapter('claude', { run: anonymous })({ prompt: 'p', cwd: '/', timeoutMs: 1000, mission: m, retain: v => kept.push(v) });
  assert.equal(kept[0].providerSession, null);
  // Codex: a non-JSON final message is retained before the precise rejection.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-codex-'));
  try {
    const outputPath = path.join(dir, 'last.json');
    const codexRun = async (cmd, args) => {
      if (args[0] === 'login') return { stdout: 'Logged in using ChatGPT', stderr: '' };
      await writeFile(outputPath, 'Done. Files written.');
      return { stdout: '', stderr: '' };
    };
    const codexKept = [];
    await assert.rejects(nativeAdapter('codex', { run: codexRun })({ prompt: 'p', cwd: '/', timeoutMs: 1000, outputPath, schemaPath: 's', mission: m, retain: v => codexKept.push(v) }),
      e => e.code === 'AEE_INVALID_RESULT' && /final message is not JSON/.test(e.message));
    assert.deepEqual(codexKept, [{ exitCode: 0, finalMessage: 'Done. Files written.', providerSession: null }]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// Crash between the journal append and the lifecycle write: restore the lifecycle ledger as it was.
const ledger = cwd => path.join(cwd, '.orchestration', 'lifecycle', 'sessions.jsonl');
const count = async (cwd, type) => (await journal(cwd)).filter(r => r.type === type && r.id === 'deliver').length;

test('an interrupted succeeded reconciliation completes idempotently and refuses a conflicting outcome', async t => {
  const { cwd } = await rejectedRun(t);
  const before = await readFile(ledger(cwd), 'utf8');
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(plan.missions[0]) })).reconciled, true);
  await writeFile(ledger(cwd), before);
  assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
  const conflict = await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed' });
  assert.equal(conflict.reconciled, false);
  assert.match(conflict.reason, /already reconciled as succeeded/);
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(plan.missions[0]) })).reconciled, true);
  assert.equal(await count(cwd, 'result'), 1);
  assert.equal(await count(cwd, 'reconciliation'), 1);
  const calls = [];
  const report = await orchestrate(plan, { cwd, adapters: { codex: passes(calls) } });
  assert.deepEqual(calls, ['review']);
  assert.equal(report.status, 'completed');
});

test('an interrupted failed reconciliation completes idempotently and refuses succeeded', async t => {
  const { cwd } = await rejectedRun(t);
  const before = await readFile(ledger(cwd), 'utf8');
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed' })).reconciled, true);
  await writeFile(ledger(cwd), before);
  const conflict = await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(plan.missions[0]) });
  assert.match(conflict.reason, /already reconciled as failed/);
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed' })).reconciled, true);
  assert.equal(await count(cwd, 'reconciliation'), 1);
  assert.equal(await count(cwd, 'result'), 0);
  assert.notEqual((await inspectSession({ cwd })).state, 'reconciliation-required');
});

test('failed is refused when an accepted result was journaled before lifecycle completion', async t => {
  const cwd = await workspace(t);
  const single = { ...plan, missions: [plan.missions[0]] };
  delete single.correction;
  assert.equal((await orchestrate(single, { cwd, adapters: { codex: passes([]) } })).status, 'completed');
  // Simulate a crash after the result row but before `complete`, later marked unknown by recovery.
  const lines = (await readFile(ledger(cwd), 'utf8')).trim().split('\n');
  const last = JSON.parse(lines.pop());
  assert.equal(last.state, 'succeeded');
  lines.push(JSON.stringify({ ...last, state: 'unknown', telemetry: { ...last.telemetry, operation: 'interrupt' } }));
  await writeFile(ledger(cwd), lines.join('\n') + '\n');
  assert.equal((await inspectSession({ cwd })).state, 'reconciliation-required');
  for (const args of [{ outcome: 'failed' }, { outcome: 'succeeded', result: valid(plan.missions[0]) }]) {
    const r = await reconcileExecution({ cwd, plan: single, missionId: 'deliver', ...args });
    assert.equal(r.reconciled, false);
    assert.match(r.reason, /accepted result is already journaled|no single recorded result rejection/);
  }
  assert.equal(await count(cwd, 'reconciliation'), 0);
});
