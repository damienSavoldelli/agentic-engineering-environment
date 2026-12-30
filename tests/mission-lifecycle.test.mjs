import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { runMission } from '../orchestration/programmatic/src/lifecycle.js';
import { openSessionLifecycle } from '../core/session-lifecycle.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const cli = fileURLToPath(new URL('../orchestration/programmatic/src/cli.js', import.meta.url));
const mission = (id, outputs, dependsOn = []) => ({ id, adapter: 'claude', prompt: 'Synthetic only', acceptance: ['Receipt exists'], dependsOn, inputs: [], outputs });
const gated = () => ({ concurrency: 1, deadlineMs: 5000, timeoutMs: 2000,
  missions: [mission('deliver', ['candidate.md']), mission('review', ['review.md'], ['deliver'])],
  correction: { deliver: 'deliver', checks: ['review'], maxCycles: 1 } });
const recorder = calls => async ({ cwd, mission: m }) => {
  calls.push(m.id);
  for (const file of m.outputs) await writeFile(path.join(cwd, file), `${m.id}\n`);
  return { status: 'completed', summary: `${m.id} synthetic`, evidence: m.outputs };
};
const refuseDispatch = () => assert.fail('must not dispatch');
async function workspace(t) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-lifecycle-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}
async function deadPid() {
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
  return Number(stdout);
}
const journal = async cwd => (await readFile(path.join(cwd, '.orchestration/journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
// Native Claude snapshot semantics (usedPercent) with a live clock.
const budgetFor = readings => {
  const now = Date.now();
  const iso = ms => new Date(ms).toISOString();
  const zero = { correction: 0, validation: 0, closure: 0 };
  const snap = used => ({ provider: 'claude', source: 'native', capturedAt: iso(Date.now()),
    windows: { fiveHour: { usedPercent: used, resetsAt: iso(now + 3600000) }, weekly: { usedPercent: used, resetsAt: iso(now + 86400000) } } });
  const calls = [];
  return { calls, budget: {
    policy: { deadline: iso(now + 600000), timeReserveMs: zero, maxSnapshotAgeMs: 60000, correction: { maxCycles: 1 }, snapshotSources: ['native'],
      windows: { fiveHour: { ceiling: 10, reserve: zero }, weekly: { ceiling: 10, reserve: zero } } },
    snapshot: async () => { const next = readings.shift(); calls.push(next); if (next instanceof Error) throw next; return snap(next); } } };
};

test('one launch admits, acquires the budget baseline, passes gates, closes and reports an actionable final status', async t => {
  const cwd = await workspace(t);
  const calls = [];
  const { budget, calls: snapshots } = budgetFor([20, 21]);
  const report = await runMission(gated(), { cwd, requireGates: true, budget, adapters: { claude: recorder(calls) } });
  assert.equal(report.status, 'completed');
  assert.deepEqual(calls, ['deliver', 'review']);
  assert.deepEqual([report.admission.admitted, report.admission.session.state], [true, 'idle']);
  assert.deepEqual([report.closure.status, report.session.state, report.session.next], ['closed', 'closed', 'stop']);
  // Baseline acquired prospectively once, from the first admission snapshot; no manual capture.
  const rows = await journal(cwd);
  const baselines = rows.filter(r => r.type === 'budget-baseline');
  assert.equal(baselines.length, 1);
  assert.equal(baselines[0].acquired, true);
  assert.equal(baselines[0].baseline.windows.fiveHour.usedPercent, 20);
  assert.deepEqual(rows.filter(r => r.type === 'budget').map(r => [r.id, r.decision.admit, r.decision.windows.fiveHour?.consumed]), [['deliver', true, 0], ['review', true, 1]]);
  assert.equal(snapshots.length, 2, 'one snapshot per admission, no extra acquisition call');
  // Measurement availability is explicit, never zero-filled, and requires no model call.
  assert.deepEqual(report.measurement.journalUsage, { execution: 'unavailable', validation: 'unavailable', coordination: 'unavailable', unattributed: 'unavailable' });
  assert.equal(report.measurement.nativeLedger.state, 'not-run');
  assert.ok(Date.parse(report.measurement.nativeLedger.window.from) <= Date.parse(report.measurement.nativeLedger.window.until));
  // Rerun reuses evidence: no dispatch, no admission, identical closure.
  const rerun = await runMission(gated(), { cwd, requireGates: true, budget: { ...budget, snapshot: () => assert.fail('reuse needs no admission') }, adapters: { claude: refuseDispatch } });
  assert.deepEqual([rerun.status, rerun.closure.fingerprint, rerun.session.state], ['completed', report.closure.fingerprint, 'closed']);
});

test('an unavailable baseline snapshot refuses admission explicitly and dispatches nothing', async t => {
  const cwd = await workspace(t);
  const { budget } = budgetFor([new Error('quota interface unavailable')]);
  const report = await runMission(gated(), { cwd, budget, adapters: { claude: refuseDispatch } });
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /budget refused execution: .*missing or invalid baseline snapshot/);
  const rows = await journal(cwd);
  assert.equal(rows.filter(r => r.type === 'budget-baseline').length, 0, 'no fabricated baseline');
  assert.equal(rows.filter(r => r.type === 'start').length, 0);
  assert.deepEqual([report.closure.status, report.session.state, report.session.next], ['blocked', 'blocked', 'owner-review']);
});

test('concurrent first admissions share one acquired baseline and out-of-order snapshots are not refused', async t => {
  const cwd = await workspace(t);
  const plan = { concurrency: 2, deadlineMs: 5000, timeoutMs: 2000, missions: [mission('a', ['a.md']), mission('b', ['b.md'])] };
  const { budget, calls: snapshots } = budgetFor([20, 20, 21]);
  const take = budget.snapshot;
  let first = true;
  // The baseline snapshot resolves late; no other admission may snapshot before it settles.
  budget.snapshot = async args => { const value = await take(args); if (first) { first = false; await new Promise(r => setTimeout(r, 50)); } return value; };
  const calls = [];
  const report = await runMission(plan, { cwd, budget, adapters: { claude: recorder(calls) } });
  assert.equal(report.status, 'completed', report.error?.message);
  assert.deepEqual(calls.sort(), ['a', 'b']);
  assert.equal(snapshots.length, 2);
  assert.equal((await journal(cwd)).filter(r => r.type === 'budget-baseline').length, 1);
});

test('a snapshot that admission itself refuses is never journaled as the baseline', async t => {
  const cwd = await workspace(t);
  const { budget } = budgetFor([20, 20, 21]);
  const take = budget.snapshot;
  let first = true;
  budget.snapshot = async args => { const value = await take(args); if (first) { first = false; delete value.windows.weekly; } return value; };
  const report = await runMission(gated(), { cwd, budget, adapters: { claude: refuseDispatch } });
  assert.match(report.error.message, /budget refused execution/);
  assert.equal((await journal(cwd)).filter(r => r.type === 'budget-baseline').length, 0);
  // The next launch acquires a complete baseline and proceeds.
  const calls = [];
  const retry = await runMission(gated(), { cwd, budget, adapters: { claude: recorder(calls) } });
  assert.equal(retry.closure.status, 'closed');
});

test('invalid budget options refuse before any abandoned-lock recovery', async t => {
  const cwd = await workspace(t);
  await mkdir(path.join(cwd, '.orchestration'));
  const owner = JSON.stringify({ pid: await deadPid(), host: os.hostname() });
  await writeFile(path.join(cwd, '.orchestration/lock'), owner);
  await assert.rejects(runMission(gated(), { cwd, recoverAbandoned: true, budget: { policy: {}, snapshot: async () => ({}) }, adapters: { claude: refuseDispatch } }));
  assert.equal(await readFile(path.join(cwd, '.orchestration/lock'), 'utf8'), owner);
});

test('lock states refuse before dispatch; abandoned recovery is opt-in and never attests stopped children', async t => {
  const cwd = await workspace(t);
  const directory = path.join(cwd, '.orchestration');
  await mkdir(directory);
  const foreign = JSON.stringify({ pid: await deadPid(), host: `${os.hostname()}-other` });
  await writeFile(path.join(directory, 'lock'), foreign);
  const unverified = await runMission(gated(), { cwd, recoverAbandoned: true, adapters: { claude: refuseDispatch } });
  assert.deepEqual([unverified.status, unverified.dispatched, unverified.admission.session.next], ['refused', false, 'verify-owner']);
  assert.equal(await readFile(path.join(directory, 'lock'), 'utf8'), foreign);

  await writeFile(path.join(directory, 'lock'), JSON.stringify({ pid: await deadPid(), host: os.hostname() }));
  const withoutOptIn = await runMission(gated(), { cwd, adapters: { claude: refuseDispatch } });
  assert.deepEqual([withoutOptIn.status, withoutOptIn.admission.session.state, withoutOptIn.admission.session.next], ['refused', 'abandoned', 'recover']);
  const calls = [];
  const recovered = await runMission(gated(), { cwd, recoverAbandoned: true, adapters: { claude: recorder(calls) } });
  assert.deepEqual([recovered.admission.recovery.recovered, recovered.closure.status, recovered.session.next], [true, 'closed', 'stop']);
  assert.deepEqual(calls, ['deliver', 'review']);
});

test('outstanding executions keep the launch refused until exact reconciliation', async t => {
  const cwd = await workspace(t);
  const directory = path.join(cwd, '.orchestration');
  const lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
  await lifecycle.reserve({ missionId: hash(JSON.stringify({ cwd, id: 'deliver' })), executionKey: hash('synthetic'), providerSessionId: null });
  await lifecycle.close();
  const owner = JSON.stringify({ pid: await deadPid(), host: os.hostname() });
  await writeFile(path.join(directory, 'lock'), owner);
  await writeFile(path.join(directory, 'lifecycle', 'lock'), owner);
  const abandoned = await runMission(gated(), { cwd, recoverAbandoned: true, adapters: { claude: refuseDispatch } });
  assert.deepEqual([abandoned.status, abandoned.admission.recovery.recovered, abandoned.admission.session.state], ['refused', false, 'abandoned']);
  assert.match(abandoned.admission.recovery.reason, /confirm/);
  // Only an owner attestation (separate recover command) clears the lock; work stays uncertain.
  await promisify(execFile)(process.execPath, [cli, 'recover', '--stopped-confirmed'], { cwd });
  const unreconciled = await runMission(gated(), { cwd, adapters: { claude: refuseDispatch } });
  assert.deepEqual([unreconciled.status, unreconciled.admission.reason, unreconciled.admission.session.next],
    ['refused', 'unreconciled execution of a plan mission', 'reconcile']);
  // An unrelated plan in the same workspace is not blocked by another mission's execution.
  const other = { ...gated(), missions: [mission('other', ['other.md'])] };
  delete other.correction;
  const calls = [];
  const independent = await runMission(other, { cwd, adapters: { claude: recorder(calls) } });
  assert.deepEqual([independent.status, calls], ['completed', ['other']]);
});

test('an interrupted run reports an explicit non-closed state and next action', async t => {
  const cwd = await workspace(t);
  const controller = new AbortController();
  const adapter = async ({ signal }) => { controller.abort(new Error('owner stop')); await new Promise((_, reject) => signal.aborted ? reject(signal.reason) : signal.addEventListener('abort', () => reject(signal.reason), { once: true })); };
  const report = await runMission(gated(), { cwd, signal: controller.signal, adapters: { claude: adapter } });
  assert.equal(report.status, 'interrupted');
  assert.notEqual(report.closure.status, 'closed');
  assert.deepEqual([report.session.state, report.session.next], ['reconciliation-required', 'reconcile']);
});

test('CLI launch refuses an unverified lock before dispatch with an actionable message', async t => {
  const cwd = await workspace(t);
  await mkdir(path.join(cwd, '.orchestration'));
  await writeFile(path.join(cwd, '.orchestration/lock'), '');
  await writeFile(path.join(cwd, 'plan.json'), JSON.stringify(gated()));
  const result = await promisify(execFile)(process.execPath, [cli, 'plan.json', '--require-gates', '--recover-abandoned'], { cwd }).catch(error => error);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).status, 'refused');
  assert.match(result.stderr, /Session: locked-unverified; next: verify-owner \(refused before dispatch/);
  const usage = await promisify(execFile)(process.execPath, [cli, 'plan.json', '--recover-abandoned', '--recover-abandoned'], { cwd }).catch(error => error);
  assert.match(usage.stderr, /usage:/);
});

test('INT-09Z-B3 (Z-38): a sandboxed plan without the authorized adapter is refused before admission (runMission and low-level CLI)', async t => {
  const cwd = await workspace(t);
  const plan = { concurrency: 1, deadlineMs: 5000, timeoutMs: 2000,
    missions: [{ id: 'm', adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt exists'], dependsOn: [], inputs: [], outputs: ['out.md'], executionConfig: { sandbox: 'workspace-write' } }] };
  await assert.rejects(runMission(plan, { cwd, adapters: { codex: refuseDispatch } }), /cannot authorize.*--authorize-codex-sandbox.*nothing launched/);
  await assert.rejects(readFile(path.join(cwd, '.orchestration/journal.jsonl')), { code: 'ENOENT' }, 'no journal, no start event');
  const planFile = path.join(cwd, 'plan.json'); await writeFile(planFile, JSON.stringify(plan));
  const result = await promisify(execFile)(process.execPath, [cli, planFile], { cwd }).then(() => null, error => error);
  assert.ok(result && result.code === 1);
  assert.match(result.stderr, /nothing launched/);
  await assert.rejects(readFile(path.join(cwd, '.orchestration/journal.jsonl')), { code: 'ENOENT' });
  // An inherited adapter is not the one the runner resolves (own properties only): refused as well.
  const inherited = Object.create({ codex: Object.assign(async () => assert.fail('not reached'), { identity: async () => ({}) }) });
  await assert.rejects(runMission(plan, { cwd, adapters: inherited }), /nothing launched/);
  await assert.rejects(readFile(path.join(cwd, '.orchestration/journal.jsonl')), { code: 'ENOENT' });
  // Mission fields read as the runner reads them: an inherited executionBackend does not hide a native sandbox,
  // and an inherited sandbox declaration is still refused (fail-safe).
  const base = plan.missions[0];
  const inheritedBackend = Object.assign(Object.create({ executionBackend: 'paseo' }), base);
  const { executionConfig, ...rest } = base;
  const inheritedConfig = Object.assign(Object.create({ executionConfig }), rest);
  for (const m of [inheritedBackend, inheritedConfig]) {
    await assert.rejects(runMission({ ...plan, missions: [m] }, { cwd }), /nothing launched/);
    await assert.rejects(readFile(path.join(cwd, '.orchestration/journal.jsonl')), { code: 'ENOENT' });
  }
  // An adapter carrying the authorized identity hook passes this gate (its own checks then apply before start).
  const authorized = Object.assign(async () => assert.fail('not reached'), { identity: async () => { throw new Error('identity refused; nothing launched'); } });
  const report = await runMission(plan, { cwd, adapters: { codex: authorized } });
  assert.notEqual(report.status, 'completed');
  assert.equal((await journal(cwd)).filter(row => row.type === 'start').length, 0, 'identity refusal precedes the start event');
});
