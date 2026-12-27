// INT-08B runner reliability and safe recovery regressions. Synthetic adapters and temporary
// workspaces only: no native CLI, LLM session or historical qualification run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { inspectSession, reconcileExecution } from '../orchestration/programmatic/src/session.js';
import { nativeAdapter, missionResultSchema, resultSchema } from '../integrations/harnesses/native-adapters.js';
import { resultViolations } from '../core/mission-policy.mjs';

const fp = c => c.repeat(64);
// Q3 shape (INT-07G differential qualification): an edit-in-place Deliver with two declared outputs
// that are also inputs, and a gate. Paths are synthetic; the recorded provider text is not copied.
const deliver = { id: 'deliver', adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Edits applied'], dependsOn: [],
  inputs: ['record.md', 'notes.md'], outputs: ['record.md', 'notes.md'] };
const review = { id: 'review', adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Verdict'], dependsOn: ['deliver'], inputs: [], outputs: ['review.md'] };
const plan = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000, missions: [deliver, review],
  correction: { deliver: 'deliver', checks: ['review'], maxCycles: 1 } };
const valid = m => ({ status: 'completed', summary: `${m.id} synthetic`, evidence: m.outputs });
// Free-text evidence: path plus hash, and check claims, as in the recorded rejection.
const q3Message = m => ({ status: 'completed', summary: 'Edits made.', evidence: [`${m.outputs[0]} SHA-256: ${fp('5')}`,
  `${m.outputs[1]} SHA-256: ${fp('a')}`, 'python3 scripts/check.py: passed.', 'git diff --check: passed.'] });
const q3Violations = ['evidence[0] is not a declared output', 'evidence[1] is not a declared output', 'evidence[2] is not a declared output',
  'evidence[3] is not a declared output', 'completed evidence omits 2 declared output(s)'];

async function workspace(t, files = { 'record.md': 'original record\n', 'notes.md': 'original notes\n' }) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-recovery-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(cwd, file), content);
  return cwd;
}
const journal = async cwd => (await readFile(path.join(cwd, '.orchestration', 'journal.jsonl'), 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
const edits = (finalFor, calls = []) => async ({ cwd, mission: m, retain }) => {
  calls.push(m.id);
  for (const file of m.outputs) await writeFile(path.join(cwd, file), `${m.id} edited ${file}\n`);
  const message = finalFor(m);
  await retain({ exitCode: 0, finalMessage: JSON.stringify(message), providerSession: null });
  return message;
};
const passes = calls => edits(valid, calls);
const q3 = calls => edits(m => m.id === 'deliver' ? q3Message(m) : valid(m), calls);

test('DET15: the recorded Q3 result mismatch is rejected precisely, and native transport now forbids it', async t => {
  // Strict validation is unchanged: the exact recorded violation set.
  assert.deepEqual(resultViolations(q3Message(deliver), deliver), q3Violations);
  const cwd = await workspace(t);
  const schemas = new Map();
  const capture = inner => async args => { schemas.set(args.mission.id, JSON.parse(await readFile(args.schemaPath, 'utf8'))); return inner(args); };
  const report = await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: capture(q3([])) } });
  assert.equal(report.status, 'failed');
  const rejected = (await journal(cwd)).find(r => r.type === 'result-rejected');
  assert.deepEqual(rejected.violations, q3Violations);
  // Cause corrected: the per-mission schema handed to the native CLI admits only declared output paths.
  assert.deepEqual(schemas.get('deliver').properties.evidence.items, { type: 'string', enum: ['record.md', 'notes.md'] });
  assert.deepEqual(missionResultSchema(deliver).required, resultSchema.required);
  assert.equal(missionResultSchema(deliver).additionalProperties, false);
  assert.throws(() => missionResultSchema({ outputs: [] }), /no outputs/);
});

test('native adapters transport the mission schema: Codex by file, Claude inline', async () => {
  const seen = [];
  const claude = nativeAdapter('claude', { run: async (cmd, args) => {
    seen.push(args);
    if (args[0] === 'auth') return { stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }), stderr: '' };
    return { stdout: JSON.stringify({ subtype: 'success', is_error: false, structured_output: valid(deliver) }), stderr: '' };
  } });
  const m = { ...deliver, adapter: 'claude' };
  assert.deepEqual(await claude({ prompt: 'p', cwd: '/', timeoutMs: 1000, mission: m, retain: () => {} }), valid(deliver));
  const exec = seen.find(a => a[0] === '-p');
  assert.deepEqual(JSON.parse(exec[exec.indexOf('--json-schema') + 1]), missionResultSchema(m));
});

test('G-01: legitimate edit-in-place outputs complete, are reused, and keep original input provenance', async t => {
  const cwd = await workspace(t);
  const calls = [];
  const report = await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: passes(calls) } });
  assert.equal(report.status, 'completed');
  assert.equal(report.closure.status, 'closed');
  const rows = await journal(cwd);
  const start = rows.find(r => r.type === 'start' && r.id === 'deliver');
  const result = rows.find(r => r.type === 'result' && r.id === 'deliver');
  // The original input fingerprints (pre-edit) are recorded, not regenerated from the edited files.
  assert.deepEqual(start.inputs, result.inputs);
  assert.notDeepEqual(start.inputs.map(i => i.sha256), result.evidence.map(e => e.sha256));
  assert.ok(!rows.find(r => r.type === 'start' && r.id === 'review').inputs, 'no field added without edit-in-place');
  const again = [];
  assert.equal((await orchestrate(plan, { cwd, adapters: { codex: passes(again) } })).status, 'completed');
  assert.deepEqual(again, []);
  // A later change to an edited output invalidates reuse; nothing is accepted from a drifted state.
  await writeFile(path.join(cwd, 'notes.md'), 'owner change\n');
  const third = [];
  assert.equal((await orchestrate(plan, { cwd, adapters: { codex: passes(third) } })).status, 'completed');
  assert.deepEqual(third, ['deliver', 'review']);
});

test('G-01: unexpected input drift during execution is still refused', async t => {
  const cwd = await workspace(t, { 'record.md': 'r\n', 'ref.md': 'reference\n' });
  const m = { ...deliver, inputs: ['record.md', 'ref.md'], outputs: ['record.md'] };
  const single = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000, missions: [m] };
  const drifts = async args => { await writeFile(path.join(args.cwd, 'ref.md'), 'unauthorized\n'); return passes([])(args); };
  const report = await orchestrate(single, { cwd, adapters: { codex: drifts } });
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /mission inputs changed during execution/);
  assert.ok(!(await journal(cwd)).some(r => r.type === 'result'));
});

async function rejectedQ3(t) {
  const cwd = await workspace(t);
  await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: q3([]) } });
  return cwd;
}

test('G-01: a rejected edit-in-place execution reconciles from recorded provenance and proceeds to gates', async t => {
  const cwd = await rejectedQ3(t);
  const status = await inspectSession({ cwd });
  assert.equal(status.state, 'reconciliation-required');
  assert.deepEqual(status.executions[0].options.map(o => o.split(' (')[0]),
    ['reconcile <plan.json> --mission deliver --result <result.json>', 'reconcile <plan.json> --mission deliver --failed']);
  // Fabricated evidence stays rejected.
  const fabricated = await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: q3Message(deliver) });
  assert.equal(fabricated.reconciled, false);
  assert.match(fabricated.reason, /invalid structured result/);
  const done = await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(deliver) });
  assert.equal(done.reconciled, true);
  const accepted = (await journal(cwd)).find(r => r.type === 'result' && r.id === 'deliver');
  assert.deepEqual(accepted.inputs, (await journal(cwd)).find(r => r.type === 'start' && r.id === 'deliver').inputs);
  const calls = [];
  const report = await orchestrate(plan, { cwd, requireGates: true, adapters: { codex: passes(calls) } });
  assert.deepEqual(calls, ['review'], 'Deliver reused; the independent gate still runs');
  assert.equal(report.closure.status, 'closed');
});

test('G-01: drift, legacy identity and ambiguous identity keep the execution unknown', async t => {
  // Unauthorized change to an input that is not a declared output.
  const m = { ...deliver, inputs: ['record.md', 'ref.md'], outputs: ['record.md', 'notes.md'] };
  const p = { ...plan, missions: [m, review] };
  const cwd = await workspace(t, { 'record.md': 'r\n', 'notes.md': 'n\n', 'ref.md': 'reference\n' });
  await orchestrate(p, { cwd, adapters: { codex: q3([]) } });
  await writeFile(path.join(cwd, 'ref.md'), 'unauthorized\n');
  const drift = await reconcileExecution({ cwd, plan: p, missionId: 'deliver', outcome: 'succeeded', result: valid(m) });
  assert.match(drift.reason, /unexpected input drift/);

  // A start without recorded provenance (pre-INT-08B) cannot be reconciled from a mutated workspace.
  const legacy = await rejectedQ3(t);
  const file = path.join(legacy, '.orchestration', 'journal.jsonl');
  const rows = await journal(legacy);
  await writeFile(file, rows.map(r => JSON.stringify(r.type === 'start' ? (({ inputs, ...rest }) => rest)(r) : r)).join('\n') + '\n');
  const refused = await reconcileExecution({ cwd: legacy, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(deliver) });
  assert.match(refused.reason, /mission inputs or dependencies changed since execution/);

  // Duplicate start rows for one execution are ambiguous.
  const start = rows.find(r => r.type === 'start');
  await writeFile(file, [...rows, start].map(r => JSON.stringify(r)).join('\n') + '\n');
  const ambiguous = await reconcileExecution({ cwd: legacy, plan, missionId: 'deliver', outcome: 'failed' });
  assert.match(ambiguous.reason, /ambiguous execution identity/);
  assert.equal((await inspectSession({ cwd: legacy })).state, 'reconciliation-required');
});

test('DET19: partial artifacts are rejected with diagnostics and never accepted', async t => {
  // Completed result whose declared outputs were never written.
  const cwd = await workspace(t);
  const claims = async ({ mission: m, retain }) => { await retain({ exitCode: 0, finalMessage: JSON.stringify(valid(m)), providerSession: null }); return valid(m); };
  const single = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000, missions: [{ ...deliver, inputs: [], outputs: ['missing.md'] }] };
  const report = await orchestrate(single, { cwd, adapters: { codex: claims } });
  assert.equal(report.status, 'failed');
  const rows = await journal(cwd);
  assert.deepEqual(rows.find(r => r.type === 'result-rejected').violations, ['declared evidence missing or unreadable']);
  assert.ok(!rows.some(r => r.type === 'result'));
  assert.deepEqual((await inspectSession({ cwd })).executions[0].recorded, { start: 1, processExit: 1, resultRejected: 1, journaledResult: false, reconciliation: null });
});

test('DET19: Codex exit 0 without a final message, and a non-zero exit, become recorded completions', async t => {
  const single = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000, missions: [{ ...deliver, inputs: [], outputs: ['out.md'] }] };
  const codex = execResult => nativeAdapter('codex', { run: async (cmd, args) => args[0] === 'login' ? { stdout: 'Logged in using ChatGPT', stderr: '' } : execResult() });
  const missing = await workspace(t, {});
  await orchestrate(single, { cwd: missing, adapters: { codex: codex(() => ({ stdout: '', stderr: '' })) } });
  assert.deepEqual((await journal(missing)).find(r => r.type === 'result-rejected').violations, ['final message missing']);
  const exited = await workspace(t, {});
  await orchestrate(single, { cwd: exited, adapters: { codex: codex(() => { throw Object.assign(new Error('CLI exited with code 2'), { exitCode: 2 }); }) } });
  assert.equal((await journal(exited)).find(r => r.type === 'process-exit').exitCode, 2);
  assert.deepEqual((await inspectSession({ cwd: exited })).executions[0].options, ['reconcile <plan.json> --mission deliver --failed']);
  assert.equal((await reconcileExecution({ cwd: exited, plan: single, missionId: 'deliver', outcome: 'succeeded', result: { status: 'completed', summary: 'x', evidence: ['out.md'] } })).reconciled, false);
  assert.equal((await reconcileExecution({ cwd: exited, plan: single, missionId: 'deliver', outcome: 'failed' })).reconciled, true);
});

test('G-06: a result journaled before lifecycle completion is completed explicitly and idempotently', async t => {
  const cwd = await workspace(t);
  const single = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000, missions: [deliver] };
  assert.equal((await orchestrate(single, { cwd, adapters: { codex: passes([]) } })).status, 'completed');
  const ledger = path.join(cwd, '.orchestration', 'lifecycle', 'sessions.jsonl');
  const lines = (await readFile(ledger, 'utf8')).trim().split('\n');
  const last = JSON.parse(lines.pop());
  lines.push(JSON.stringify({ ...last, state: 'unknown', telemetry: { ...last.telemetry, operation: 'interrupt' } }));
  const interrupted = lines.join('\n') + '\n';
  await writeFile(ledger, interrupted);
  const status = await inspectSession({ cwd });
  assert.deepEqual(status.executions[0].options, ['reconcile <plan.json> --mission deliver --journaled']);
  assert.match((await reconcileExecution({ cwd, plan: single, missionId: 'deliver', outcome: 'failed' })).reason, /reconcile with --journaled/);
  assert.deepEqual(await reconcileExecution({ cwd, plan: single, missionId: 'deliver', outcome: 'journaled' }),
    { reconciled: true, outcome: 'succeeded', state: 'closed', next: 'stop' });
  // Interrupted after the journal append: rerunning only completes the lifecycle write.
  await writeFile(ledger, interrupted);
  assert.match((await inspectSession({ cwd })).executions[0].options[0], /--journaled \(completes an interrupted reconciliation\)/);
  assert.equal((await reconcileExecution({ cwd, plan: single, missionId: 'deliver', outcome: 'journaled' })).reconciled, true);
  assert.deepEqual((await journal(cwd)).filter(r => r.type === 'reconciliation').map(r => r.basis), [['process-exit', 'journaled-result']]);
  assert.equal((await reconcileExecution({ cwd, plan: single, missionId: 'deliver', outcome: 'journaled' })).reconciled, false);
  const calls = [];
  await orchestrate(single, { cwd, adapters: { codex: passes(calls) } });
  assert.deepEqual(calls, [], 'the journaled result is reused, not re-dispatched');
});

test('G-06: unknown termination never relaunches; only an explicit owner attestation records failure', async t => {
  const cwd = await workspace(t);
  const lost = async () => { throw new Error('transport lost'); };
  await orchestrate(plan, { cwd, adapters: { codex: lost } });
  const status = await inspectSession({ cwd });
  assert.equal(status.state, 'reconciliation-required');
  assert.match(status.executions[0].options[0], /^reconcile <plan.json> --mission deliver --failed --owner-attested/);
  const blocked = await orchestrate(plan, { cwd, adapters: { codex: () => assert.fail('no dispatch') } });
  assert.match(blocked.error.message, /requires reconciliation/);
  assert.match((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed' })).reason, /no single recorded process completion/);
  await assert.rejects(reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'succeeded', result: valid(deliver), ownerAttested: true }), /--owner-attested applies only to --failed/);
  assert.equal((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed', ownerAttested: true })).reconciled, true);
  assert.deepEqual((await journal(cwd)).find(r => r.type === 'reconciliation').basis, ['owner-attested-stopped']);
  // A later launch is an explicit owner action and is journaled as a retry.
  const calls = [];
  await orchestrate(plan, { cwd, adapters: { codex: passes(calls) } });
  assert.deepEqual(calls, ['deliver', 'review']);
  assert.ok((await journal(cwd)).some(r => r.type === 'retry'));
});

test('G-06: attestation is refused when a process completion exists, and unverified locks stay in place', async t => {
  const cwd = await rejectedQ3(t);
  assert.match((await reconcileExecution({ cwd, plan, missionId: 'deliver', outcome: 'failed', ownerAttested: true })).reason, /reconcile without --owner-attested/);
  const other = await workspace(t);
  await orchestrate(plan, { cwd: other, adapters: { codex: passes([]) } });
  const lock = path.join(other, '.orchestration', 'lock');
  await writeFile(lock, '');
  const status = await inspectSession({ cwd: other });
  assert.equal(status.state, 'locked-unverified');
  assert.match(status.reason, /not provable/);
  assert.equal(await readFile(lock, 'utf8'), '');
});
