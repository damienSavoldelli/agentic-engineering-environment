// INT-09C.6C canonical CLI wiring for agent, workflow and mission. Drives runCli
// in-process with the shipped registry and trusted handlers; native mission files and
// synthetic adapters in isolated fixtures; no provider, network or owner configuration.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { prepareWorkflow, runWorkflow } from '../core/services/workflow.mjs';
import { close as closeNative } from '../orchestration/native/mission.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c6c-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const HOME = fresh();
const handlers = createHandlers({ home: HOME, env: {} });
const registry = loadRegistry({ handlers });
const iso = ms => new Date(ms).toISOString();

async function cli(argv, { cwd, tty = false, signalAfterMs } = {}) {
  let stdout = '', stderr = '';
  const listeners = new Set();
  const timer = signalAfterMs === undefined ? null : setTimeout(() => listeners.forEach(l => l('SIGINT')), signalAfterMs);
  const code = await runCli(['--json', ...argv], { registry, handlers, env: {}, cwd, graceMs: 200, killMs: 500,
    onSignal: l => { listeners.add(l); return () => listeners.delete(l); },
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: tty, stderrIsTTY: tty } });
  if (timer) clearTimeout(timer);
  const lines = stdout.trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `one envelope expected: ${stdout} ${stderr}`);
  return { code, envelope: JSON.parse(lines[0]) };
}
function tree(dir) {
  const out = {};
  const walk = (p, rel) => {
    const s = lstatSync(p);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? createHash('sha256').update(readFileSync(p)).digest('hex') : ''];
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}
const mission = (id, dependsOn = [], inputs = []) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt'], dependsOn, inputs, outputs: [`${id}.md`] });
const chain = () => ({ concurrency: 1, deadlineMs: 20000, timeoutMs: 5000, missions: [mission('a', [], ['input.md']), mission('b', ['a'])] });

function store(usedPercent, capturedAt = Date.now() - 5000) {
  const file = join(fresh(), 'claude.json');
  writeFileSync(file, JSON.stringify({ provider: 'claude', source: 'native', capturedAt: iso(capturedAt), windows: { fiveHour: { usedPercent, resetsAt: iso(Date.now() + 3600e3) } } }), { mode: 0o600 });
  return file;
}
function budgetFile(command, { baseline, ceiling = 20 } = {}) {
  const file = join(fresh(), 'budget.json');
  writeFileSync(file, JSON.stringify({ policy: { deadline: iso(Date.now() + 600e3), maxSnapshotAgeMs: 300000, snapshotSources: ['native'],
    timeReserveMs: { correction: 1000, validation: 1000, closure: 1000 }, correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling, reserve: { correction: 2, validation: 2, closure: 1 } } } }, snapshotCommand: command, ...(baseline ? { baseline } : {}) }));
  return file;
}
const readerFor = file => [process.execPath, join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', file];

test('agent commands inspect and validate profiles read-only (C6C-01, C6C-15)', async () => {
  const p = fresh();
  const before = tree(BASE);
  const listed = await cli(['agent', 'list'], { cwd: p });
  assert.deepEqual([listed.code, listed.envelope.data.agents.length], [0, 4]);
  const shown = await cli(['agent', 'show', 'aee-validator'], { cwd: p });
  assert.equal(shown.envelope.data.role, 'validator');
  assert.match(shown.envelope.data.ownerControlled, /model, reasoning effort and permissions/);
  assert.equal((await cli(['agent', 'validate'], { cwd: p })).code, 0);
  assert.equal((await cli(['agent', 'show', 'deployer'], { cwd: p })).code, 2);
  const profiles = await cli(['agent', 'profile', 'list'], { cwd: p });
  assert.ok(profiles.envelope.data.harnesses[0].profiles.every(e => e.activation === 'unknown'), 'never claims effective activation');
  assert.equal(tree(BASE), before);
});

test('agent profile registration keeps consent, scope and ownership boundaries (C6C-01, C6C-15)', async () => {
  const p = fresh();
  execFileSync('python3', [join(ROOT, 'scripts/aee.py'), 'install', '--project', p], { stdio: 'ignore' });
  assert.equal((await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project'], { cwd: p })).code, 3, 'consent requires --yes');
  const done = await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.deepEqual([done.code, done.envelope.data.status], [0, 'applied']);
  assert.equal((await cli(['agent', 'profile', 'show', 'executor'], { cwd: p })).envelope.data.entry.status, 'owned');
  writeFileSync(join(p, '.claude/agents/aee-validator.md'), 'mine');
  assert.equal((await cli(['agent', 'profile', 'register', 'validator', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).code, 4, 'collision');
  assert.equal(readFileSync(join(p, '.claude/agents/aee-validator.md'), 'utf8'), 'mine');
  assert.equal((await cli(['agent', 'profile', 'register', 'executor', '--harness', 'codex', '--scope', 'project', '--yes'], { cwd: p })).code, 3, 'Codex unsupported');
  assert.equal((await cli(['agent', 'profile', 'remove', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).envelope.data.status, 'applied');
});

test('workflow validate, show and run --dry-run are read-only; no trusted input is a CLI option (C6C-02, C6C-05, C6C-06, C6C-15, C6D3)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'input.md'), 'v1\n');
  writeFileSync(join(cwd, 'plan.json'), JSON.stringify(chain()));
  const before = tree(BASE);
  const valid = await cli(['workflow', 'validate', 'plan.json'], { cwd });
  assert.deepEqual([valid.code, valid.envelope.data.levels], [0, [['a'], ['b']]]);
  const shown = await cli(['workflow', 'show', 'plan.json'], { cwd });
  assert.deepEqual([shown.code, shown.envelope.data.session.state, shown.envelope.data.observed.journal], [0, 'idle', 'absent']);
  assert.equal(tree(BASE), before, 'no writes');
  writeFileSync(join(cwd, 'bad.json'), JSON.stringify({ ...chain(), missions: [mission('a', ['b']), mission('b', ['a'])] }));
  assert.equal((await cli(['workflow', 'validate', 'bad.json'], { cwd })).code, 2);
  assert.equal((await cli(['workflow', 'validate', 'missing.json'], { cwd })).code, 5);
  // INT-09C.6D3: run is wired (tests/cli-convergence.test.mjs); its dry run is the read-only readiness.
  const beforeRun = tree(BASE);
  const run = await cli(['workflow', 'run', 'plan.json', '--dry-run'], { cwd });
  assert.deepEqual([run.code, run.envelope.data.status, run.envelope.data.engine, run.envelope.data.dryRun], [0, 'ready', 'programmatic', true]);
  assert.equal(tree(BASE), beforeRun, 'dry run writes nothing and launches nothing');
  assert.equal(registry.commands.find(c => c.id === 'workflow.run').options?.some?.(o => /engine|adapter|activity|sdk/i.test(String(o.name ?? o))) ?? false, false, 'no trusted input is a CLI option');
});

test('C.5 regression: prepare blocks only for this plan\'s unreconciled executions (C6C-11)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'input.md'), 'v1\n');
  const planFile = join(fresh(), 'plan.json');
  writeFileSync(planFile, JSON.stringify(chain()));
  const otherFile = join(fresh(), 'other.json');
  writeFileSync(otherFile, JSON.stringify({ concurrency: 1, deadlineMs: 20000, timeoutMs: 5000, missions: [mission('z')] }));
  const controller = new AbortController();
  const adapters = { codex: async ({ mission: m }) => { if (m.id === 'a') controller.abort(new Error('stop')); writeFileSync(join(cwd, m.outputs[0]), m.id); return { status: 'completed', summary: 'S', evidence: m.outputs }; } };
  const stopped = await runWorkflow({ planFile, cwd, engine: 'programmatic', signal: controller.signal, adapters });
  assert.equal(stopped.resumable.session, 'reconciliation-required');
  const blocked = await prepareWorkflow({ planFile, cwd, engine: 'programmatic' });
  assert.ok(blocked.blockers.some(b => b.code === 'session-reconciliation-required'), 'own unreconciled execution blocks');
  const other = await prepareWorkflow({ planFile: otherFile, cwd, engine: 'programmatic' });
  assert.ok(!other.blockers.some(b => b.code === 'session-reconciliation-required'), 'another plan is not blocked');
  const shown = await cli(['workflow', 'show', planFile], { cwd });
  assert.equal(shown.envelope.data.session.planOutstanding, true);
});

test('mission lifecycle: tracked acquisition, recorded decisions, mandatory refusals (C6C-03, C6C-08, C6C-09, C6C-12)', async () => {
  const cwd = fresh();
  const dir = join(fresh(), 'mission');
  const low = store(30);
  const budget = budgetFile(readerFor(low));
  assert.equal((await cli(['mission', 'begin', '--dir', dir, '--budget', budget, '--dry-run'], { cwd })).code, 0);
  assert.throws(() => lstatSync(dir), 'dry run writes nothing');
  const begun = await cli(['mission', 'begin', '--dir', dir, '--budget', budget, '--task', 'synthetic', '--gates', 'validator'], { cwd });
  assert.deepEqual([begun.code, begun.envelope.data.status], [0, 'begun']);
  assert.equal(JSON.parse(readFileSync(join(dir, 'mission.json'), 'utf8')).baseline.windows.fiveHour.usedPercent, 30, 'baseline acquired through the tracked child');
  assert.equal((await cli(['mission', 'begin', '--dir', dir, '--budget', budget], { cwd })).code, 3, 'one mission per directory');
  const status = await cli(['mission', 'status', '--dir', dir], { cwd });
  assert.deepEqual([status.code, status.envelope.data.mission.task, status.envelope.data.enforcement.mode], [0, 'synthetic', 'advisory']);
  const admitted = await cli(['mission', 'admit', '--dir', dir, '--phase', 'execution'], { cwd });
  assert.deepEqual([admitted.code, admitted.envelope.data.recorded, admitted.envelope.data.acquisition.status], [0, true, 'acquired']);
  writeFileSync(low, JSON.stringify({ provider: 'claude', source: 'native', capturedAt: iso(Date.now() - 1000), windows: { fiveHour: { usedPercent: 60, resetsAt: iso(Date.now() + 3600e3) } } }), { mode: 0o600 });
  const refused = await cli(['mission', 'admit', '--dir', dir, '--phase', 'execution', '--yes'], { cwd }).catch(e => e);
  assert.equal(refused.code, 2, '--yes is not an option of mission admit');
  const refusal = await cli(['mission', 'admit', '--dir', dir, '--phase', 'execution'], { cwd });
  assert.deepEqual([refusal.code, refusal.envelope.error.details.code], [3, 'admission-refused']);
  assert.equal(refusal.envelope.data.mandatory, true);
  assert.equal(readFileSync(join(dir, 'decisions.jsonl'), 'utf8').trim().split('\n').length, 2, 'every decision recorded');
  const gate = await cli(['mission', 'gate', '--dir', dir, '--role', 'validator', '--verdict', 'pass', '--candidate', 'c1'], { cwd });
  assert.equal(gate.code, 3, 'a pass without freeze evidence is refused');
  const closed = await cli(['mission', 'close', '--dir', dir, '--candidate', 'c1', '--no-quota'], { cwd });
  assert.deepEqual([closed.code, closed.envelope.error.details.code], [3, 'not-closed']);
  const override = await cli(['mission', 'override', '--dir', dir, '--policy', budget], { cwd });
  assert.equal(override.code, 3, 'authorization never satisfied through the CLI');
  assert.equal((await cli(['mission', 'override', '--dir', dir, '--policy', budget, '--yes'], { cwd })).code, 2, '--yes is not even accepted');
  const freeze = await cli(['mission', 'freeze', '--dir', dir, '--candidate', 'worktree-label'], { cwd });
  assert.equal(freeze.code, 3, 'tracked freeze binds commit candidates only (C6D3)');
  assert.match(freeze.envelope.error.message, /commit candidate/);
  assert.doesNotMatch(JSON.stringify([status.envelope, refusal.envelope]), new RegExp(BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.*claude\\.json'), 'snapshot command paths are not echoed');
});

test('acquisition failure is a recorded refusal; a signal interrupts the tracked acquisition child (C6C-09, C6C-12, C6C-13, C6C-14)', async () => {
  const cwd = fresh();
  const dir = join(fresh(), 'mission');
  const reading = store(30);
  const budget = budgetFile(readerFor(reading));
  await cli(['mission', 'begin', '--dir', dir, '--budget', budget], { cwd });
  writeFileSync(reading, '{bad', { mode: 0o600 });
  const missing = await cli(['mission', 'admit', '--dir', dir, '--phase', 'execution'], { cwd });
  assert.equal(missing.code, 3);
  assert.equal(missing.envelope.data.acquisition.status, 'unavailable');
  assert.ok(missing.envelope.data.decision.reasons.some(r => /missing or invalid current snapshot/.test(r)), 'never admitted without a measurement');
  const row = JSON.parse(readFileSync(join(dir, 'decisions.jsonl'), 'utf8').trim().split('\n').at(-1));
  assert.equal(row.observation.acquisition, 'unavailable', 'acquisition error recorded in the decision row');
  // Begin legitimately initializes empty journals; interruption appends nothing.
  const pidFile = join(fresh(), 'pid');
  const slowDir = join(fresh(), 'mission');
  const slowBudget = budgetFile([process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`],
    { baseline: JSON.parse(readFileSync(store(30), 'utf8')) });
  await cli(['mission', 'begin', '--dir', slowDir, '--budget', slowBudget], { cwd });
  const decisionsBefore = readFileSync(join(slowDir, 'decisions.jsonl'), 'utf8');
  const observationsBefore = readFileSync(join(slowDir, 'observations.jsonl'), 'utf8');
  assert.equal(decisionsBefore, '', 'begin initializes history, without recording an admission');
  assert.equal(observationsBefore, '');
  const interrupted = await cli(['mission', 'admit', '--dir', slowDir, '--phase', 'execution'], { cwd, signalAfterMs: 400 });
  assert.deepEqual([interrupted.code, interrupted.envelope.error.code, interrupted.envelope.error.details.reason], [130, 'interrupted', 'signal']);
  assert.equal(interrupted.envelope.error.details.cancellation.children.unresolved, 0, 'tracked acquisition child confirmed terminated');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  assert.throws(() => process.kill(pid, 0), 'acquisition child no longer running');
  assert.equal(readFileSync(join(slowDir, 'decisions.jsonl'), 'utf8'), decisionsBefore, 'no decision appended on interruption');
  assert.equal(readFileSync(join(slowDir, 'observations.jsonl'), 'utf8'), observationsBefore, 'no quota observation fabricated on interruption');
});

test('mission close acquires once through the tracked path; failed acquisition is quota unavailable (C6C-03, C6C-13, C6C-14)', async () => {
  const cwd = fresh();
  const reading = store(30);
  const counter = join(fresh(), 'count');
  writeFileSync(counter, '');
  const fail = join(fresh(), 'fail');
  const script = `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(counter)},'x');if(fs.existsSync(${JSON.stringify(fail)}))process.exit(1);process.stdout.write(fs.readFileSync(${JSON.stringify(reading)},'utf8'));`;
  const budget = budgetFile([process.execPath, '-e', script], { baseline: JSON.parse(readFileSync(reading, 'utf8')) });
  const count = () => readFileSync(counter, 'utf8').length;
  for (const extra of [['--admit'], ['--admit', '--no-quota'], []]) {
    const dir = join(fresh(), 'mission');
    await cli(['mission', 'begin', '--dir', dir, '--budget', budget], { cwd });
    const before = count();
    const r = await cli(['mission', 'close', '--dir', dir, '--candidate', 'c1', ...extra], { cwd });
    assert.equal(r.code, 3, 'not closed without gates');
    assert.equal(count() - before, 1, `exactly one tracked acquisition for close ${extra.join(' ')}; the native helper acquires nothing`);
    if (extra.includes('--admit')) assert.equal(readFileSync(join(dir, 'decisions.jsonl'), 'utf8').trim().split('\n').length, 1, 'closure admission recorded once');
  }
  writeFileSync(fail, '');
  const dir = join(fresh(), 'mission');
  await cli(['mission', 'begin', '--dir', dir, '--budget', budget], { cwd });
  await cli(['mission', 'close', '--dir', dir, '--candidate', 'c1', '--admit'], { cwd });
  const closure = JSON.parse(readFileSync(join(dir, 'closure.json'), 'utf8'));
  assert.equal(closure.quota.status, 'unavailable', 'a failed acquisition is never reported as not-requested');
  const refused = JSON.parse(readFileSync(join(dir, 'decisions.jsonl'), 'utf8').trim());
  assert.equal(refused.observation.acquisition, 'unavailable');
  assert.equal(refused.decision.admit, false, 'unavailable acquisition never grants admission');
  assert.equal(readFileSync(join(dir, 'observations.jsonl'), 'utf8'), '', 'absence is not fabricated as an accounting observation');
  const invalidDir = join(fresh(), 'mission');
  await cli(['mission', 'begin', '--dir', invalidDir, '--budget', budget], { cwd });
  const countBeforeInvalid = count();
  const receivedInvalid = await closeNative(invalidDir, { candidate: 'c1', snapshot: {
    ...JSON.parse(readFileSync(reading, 'utf8')), capturedAt: 'invalid',
  } });
  assert.equal(receivedInvalid.quota.status, 'invalid', 'a received invalid observation is not an acquisition absence');
  assert.equal(count(), countBeforeInvalid, 'explicit invalid evidence never triggers another acquisition');
  assert.equal(readFileSync(join(invalidDir, 'observations.jsonl'), 'utf8'), '', 'invalid evidence never contributes accounting');
  const noQuotaDir = join(fresh(), 'mission');
  await cli(['mission', 'begin', '--dir', noQuotaDir, '--budget', budget], { cwd });
  await cli(['mission', 'close', '--dir', noQuotaDir, '--candidate', 'c1', '--no-quota'], { cwd });
  assert.equal(JSON.parse(readFileSync(join(noQuotaDir, 'closure.json'), 'utf8')).quota.status, 'not-requested');
});

test('legacy mission and run forms remain on the facade (C6C-16)', () => {
  const dir = fresh();
  const legacy = args => spawnSync('python3', [join(ROOT, 'aee'), ...args], { cwd: dir, encoding: 'utf8' });
  const status = legacy(['mission', 'status', '--dir', join(dir, 'none')]);
  assert.notEqual(status.status, 0);
  assert.doesNotMatch(status.stdout + status.stderr, /aee\.cli\/v1/, 'legacy mission output is not the canonical envelope');
  // Legacy freeze (restricted canonically) still runs its own path: refused without a begun mission.
  const freeze = legacy(['mission', 'freeze', '--dir', join(dir, 'none')]);
  assert.equal(freeze.status, 1);
  assert.doesNotMatch(freeze.stdout + freeze.stderr, /aee\.cli\/v1|planned/);
  // Legacy run (restricted canonically) still validates through the runner; an invalid plan dispatches nothing.
  writeFileSync(join(dir, 'bad.json'), JSON.stringify({ concurrency: 1, missions: [] }));
  const run = legacy(['run', 'bad.json']);
  assert.equal(run.status, 1);
  assert.doesNotMatch(run.stdout + run.stderr, /aee\.cli\/v1|planned/);
  assert.deepEqual(readdirSync(dir).sort(), ['bad.json'], 'nothing dispatched or journaled');
});

test('adapters never enable group tracking or map trusted inputs (C6C-07, C6C-13)', () => {
  const source = readFileSync(join(ROOT, 'services/orchestration/index.mjs'), 'utf8');
  assert.doesNotMatch(source, /group\s*:\s*true/);
  assert.doesNotMatch(source, /\b(adapters|activity|sdkRoot|ownerAuthorized)\s*:/);
  assert.doesNotMatch(source, /resumeWorkflow|missionOverride/, 'restricted paths are not reachable from the adapters');
  assert.match(source, /engine: 'programmatic'/, 'workflow run selects the programmatic engine explicitly (C6D3)');
});
