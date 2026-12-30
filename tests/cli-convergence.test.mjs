// INT-09C.6D3 combined C/D integration: workflow run and mission freeze on the INT-09D2.1
// execution contract, project recovery, transaction rollback and snapshot unpin on the
// INT-09D2.2 resource contracts, all backed by the real C services. Isolated fixtures only:
// a local stub `codex` on an isolated PATH (no provider, network or login), a fixture Git
// repository for freeze, and rc.1-installed fixture projects.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { createOrchestrationHandlers } from '../services/orchestration/index.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c6d3-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const iso = ms => new Date(ms).toISOString();
const sha = data => createHash('sha256').update(data).digest('hex');
const handlers = createHandlers({ home: fresh(), env: {} });
const registry = loadRegistry({ handlers });
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const journal = (p, id) => join(p, `.aee/transactions/${id}/journal.json`);
const setState = (p, id, state) => { const j = JSON.parse(readFileSync(journal(p, id), 'utf8')); j.state = state; writeFileSync(journal(p, id), JSON.stringify(j)); };

async function cli(argv, { cwd, table = handlers, reg = registry, signalAfterMs } = {}) {
  let stdout = '';
  const listeners = new Set();
  const timer = signalAfterMs === undefined ? null : setTimeout(() => listeners.forEach(l => l('SIGINT')), signalAfterMs);
  const code = await runCli(['--json', ...argv], { registry: reg, handlers: table, env: {}, cwd, graceMs: 300, killMs: 800,
    onSignal: l => { listeners.add(l); return () => listeners.delete(l); },
    io: { stdout: s => { stdout += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
  if (timer) clearTimeout(timer);
  const lines = stdout.trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `one envelope expected: ${stdout}`);
  return { code, envelope: JSON.parse(lines[0]) };
}
function tree(dir) {
  const out = {};
  const walk = (p, rel) => {
    const s = lstatSync(p);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? sha(readFileSync(p)) : ''];
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}

// Local stub of the native `codex` binary: login status, then a final message naming the
// declared output. No provider contact; PATH is isolated so no real binary can be resolved.
function stubCodex({ sleepSeconds = 0 } = {}) {
  const bin = fresh();
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
if [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi
cat >/dev/null
${sleepSeconds ? `sleep ${sleepSeconds}` : ''}
printf 'done\\n' > out.md
printf '{"status":"completed","summary":"stub","evidence":["out.md"]}' > "$5"
`);
  chmodSync(join(bin, 'codex'), 0o755);
  return bin;
}
async function withPath(bin, fn) {
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  try { return await fn(); } finally { process.env.PATH = saved; }
}
const plan = { concurrency: 1, deadlineMs: 60000, timeoutMs: 30000, missions: [{ id: 'deliver', adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt'], dependsOn: [], inputs: [], outputs: ['out.md'] }] };

test('workflow run: programmatic engine, completed run through the runner lifecycle (C6D3-04)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'plan.json'), JSON.stringify(plan));
  const run = await withPath(stubCodex(), () => cli(['workflow', 'run', 'plan.json'], { cwd }));
  assert.equal(run.envelope.data.engine, 'programmatic');
  assert.equal(run.envelope.data.observed.missions.deliver, 'completed');
  assert.ok(['completed', 'completed-unverified'].includes(run.envelope.data.status), run.envelope.data.status);
  assert.equal(run.code, run.envelope.data.status === 'completed' ? 0 : 1, 'only a verified completion exits 0');
  assert.equal(readFileSync(join(cwd, 'out.md'), 'utf8'), 'done\n');
});

test('workflow run: a dispatcher deadline is journaled as deadline; descendants stay unobserved and reconciliation is required (C6D3-04, C6D3-05, C6D3-06, C6D3-07)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'plan.json'), JSON.stringify(plan));
  const run = await withPath(stubCodex({ sleepSeconds: 20 }), () => cli(['workflow', 'run', 'plan.json', '--timeout', '1s'], { cwd }));
  assert.equal(run.code, 3, 'deadline interruption exit code');
  const c = run.envelope.error.details.cancellation;
  assert.equal(c.descendants.state, 'unobserved');
  assert.equal(c.descendants.boundary, 'programmatic runner native sessions');
  assert.equal(c.descendants.source, 'handler-reported');
  assert.notEqual(c.termination, 'confirmed', 'runner-managed descendants are never promoted to confirmed termination');
  assert.equal(c.reconciliation.required, true);
  assert.match(JSON.stringify(run.envelope.next), /aee session status/);
  // The runner's closure records the dispatcher deadline (accepted D2.1 orchestrator mapping); allow it to settle.
  const closures = () => {
    const found = [];
    const walk = d => { for (const n of existsSync(d) ? readdirSync(d) : []) { const f = join(d, n); if (lstatSync(f).isDirectory()) walk(f); else if (n.endsWith('.json') && d.endsWith('closure')) found.push(JSON.parse(readFileSync(f, 'utf8'))); } };
    walk(join(cwd, '.orchestration'));
    return found;
  };
  const until = Date.now() + 10000;
  while (Date.now() < until && !closures().length) await new Promise(r => setTimeout(r, 100));
  const [closure] = closures();
  assert.ok(closure, 'closure journaled');
  assert.equal(closure.run.stopReason, 'deadline');
});

// Fixture Git repository with a stub structural checker, frozen through the CLI handler with a
// trusted in-process root (the CLI itself never sets it: the kit checkout is the legacy default).
function freezeFixture({ checkSleep = 0 } = {}) {
  const root = fresh();
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.fsmonitor=false', ...args], { cwd: root, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts/check-applicable.py'), `import time, sys\ntime.sleep(${checkSleep})\nprint('PASS: fixture checks')\n`);
  writeFileSync(join(root, 'README.md'), 'fixture\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const store = join(fresh(), 'claude.json');
  writeFileSync(store, JSON.stringify({ provider: 'claude', source: 'native', capturedAt: iso(Date.now() - 2000), windows: { fiveHour: { usedPercent: 10, resetsAt: iso(Date.now() + 3600e3) } } }), { mode: 0o600 });
  // Snapshot command wrapper: leaves a marker each time it runs, then reads the fixture store.
  const marker = join(fresh(), 'acquired');
  const reader = join(fresh(), 'reader.sh');
  writeFileSync(reader, `#!/bin/sh\necho x >> '${marker}'\nexec '${process.execPath}' '${join(ROOT, 'scripts/quota-snapshot.mjs')}' claude --store '${store}'\n`);
  chmodSync(reader, 0o755);
  const budget = join(fresh(), 'budget.json');
  writeFileSync(budget, JSON.stringify({ policy: { deadline: iso(Date.now() + 600e3), maxSnapshotAgeMs: 300000, snapshotSources: ['native'],
    timeReserveMs: { correction: 1000, validation: 1000, closure: 1000 }, correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling: 20, reserve: { correction: 2, validation: 2, closure: 1 } } } },
  snapshotCommand: ['/bin/sh', reader] }));
  const orchestration = createOrchestrationHandlers({ freezeRoot: root });
  const tracked = [];
  // Count the children the freeze handler hands to the dispatcher supervisor.
  const freeze = { ...orchestration['mission.freeze'], run: (request, context) => orchestration['mission.freeze'].run(request, { ...context, track: (child, options) => { tracked.push(child.spawnfile); return context.track(child, options); } }) };
  const table = { ...handlers, ...orchestration, 'mission.freeze': freeze };
  const acquisitions = () => (existsSync(marker) ? readFileSync(marker, 'utf8').trim().split('\n').length : 0);
  return { root, head, budget, table, tracked, acquisitions, reg: loadRegistry({ handlers: table }), dir: join(fresh(), 'mission') };
}

test('mission freeze: tracked children, structural record bound to the commit, validation admission (C6D3-05)', async () => {
  const f = freezeFixture();
  const cwd = fresh();
  assert.equal((await cli(['mission', 'begin', '--dir', f.dir, '--budget', f.budget, '--gates', 'validator'], { cwd, table: f.table, reg: f.reg })).code, 0);
  const before = tree(f.dir);
  const dry = await cli(['mission', 'freeze', '--dir', f.dir, '--dry-run'], { cwd, table: f.table, reg: f.reg });
  assert.deepEqual([dry.code, dry.envelope.data.dryRun], [0, true]);
  assert.equal(tree(f.dir), before, 'dry run records nothing');
  const frozen = await cli(['mission', 'freeze', '--dir', f.dir], { cwd, table: f.table, reg: f.reg });
  assert.deepEqual([frozen.code, frozen.envelope.data.status, frozen.envelope.data.candidate, frozen.envelope.data.admission.admit], [0, 'frozen', f.head, true]);
  assert.ok(f.tracked.includes('git') && f.tracked.includes('python3'), `git and check children tracked: ${f.tracked}`);
  assert.ok(f.tracked.includes('/bin/sh'), 'validation acquisition is a tracked child');
  assert.equal(f.acquisitions(), 2, 'begin and one validation acquisition');
  const record = JSON.parse(readFileSync(join(f.dir, 'candidates.jsonl'), 'utf8').trim());
  assert.deepEqual([record.structural.status, record.provenance.binding.kind, record.provenance.binding.commit], ['pass', 'commit', f.head]);
  assert.ok(Number.isSafeInteger(record.checksMs) && record.checksMs >= 0, 'INT-09Z-Z33a: the candidate records its mandatory check duration');
  const decisions = readFileSync(join(f.dir, 'decisions.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(decisions.at(-1).decision.phase, 'validation');
  // A worktree-content candidate is not offered in tracked mode (its binding spawns untracked children).
  writeFileSync(join(f.root, 'README.md'), 'changed\n');
  const content = await cli(['mission', 'freeze', '--dir', f.dir, '--candidate', 'worktree'], { cwd, table: f.table, reg: f.reg });
  assert.equal(content.code, 3);
  assert.equal(readFileSync(join(f.dir, 'candidates.jsonl'), 'utf8').trim().split('\n').length, 1, 'nothing recorded');
  // Refused freezes (dirty worktree, failing checks) never run the snapshot command.
  assert.equal((await cli(['mission', 'freeze', '--dir', f.dir], { cwd, table: f.table, reg: f.reg })).code, 3, 'dirty worktree refused');
  assert.equal(f.acquisitions(), 2, 'no acquisition for a refused freeze');
  execFileSync('git', ['checkout', '--', 'README.md'], { cwd: f.root });
  writeFileSync(join(f.root, 'scripts/check-applicable.py'), 'import sys\nsys.exit(1)\n');
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qam', 'failing check'], { cwd: f.root });
  const failed = await cli(['mission', 'freeze', '--dir', f.dir], { cwd, table: f.table, reg: f.reg });
  assert.deepEqual([failed.code, failed.envelope.error.details.code], [3, 'freeze-failed']);
  assert.equal(f.acquisitions(), 2, 'no acquisition when the checks fail');
});

test('mission freeze: an interrupted check records no failed candidate and requires reconciliation (C6D3-05, C6D3-06)', async () => {
  const f = freezeFixture({ checkSleep: 20 });
  const cwd = fresh();
  assert.equal((await cli(['mission', 'begin', '--dir', f.dir, '--budget', f.budget, '--gates', 'validator'], { cwd, table: f.table, reg: f.reg })).code, 0);
  const r = await cli(['mission', 'freeze', '--dir', f.dir], { cwd, table: f.table, reg: f.reg, signalAfterMs: 1500 });
  assert.equal(r.code, 130);
  const c = r.envelope.error.details.cancellation;
  assert.equal(c.descendants.state, 'unobserved');
  assert.notEqual(c.termination, 'confirmed');
  assert.equal(c.reconciliation.required, true);
  assert.match(JSON.stringify(r.envelope.next), /aee mission status --dir/);
  await new Promise(done => setTimeout(done, 500));
  assert.equal(existsSync(join(f.dir, 'candidates.jsonl')), false, 'an interrupted check is not a permanent candidate failure');
});

test('project recover: real C recovery service, exact transaction, outcome, confirmation and native consent (C6D3-08, C6D3-12, C6D3-14)', async () => {
  const p = installed();
  const reg = await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  const tx = reg.envelope.data.transaction;
  setState(p, tx, 'applying');
  const before = tree(p);
  const dry = await cli(['project', 'recover', '--transaction', tx, '--action', 'revert', '--harness', 'claude-code', '--scope', 'project', '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.status, dry.envelope.data.dryRun], [0, 'ready', true]);
  assert.equal(tree(p), before, 'dry run invokes no mutation');
  assert.notEqual((await cli(['project', 'recover', '--transaction', tx, '--action', 'revert', '--yes'], { cwd: p })).code, 0, 'native revert needs harness and scope');
  assert.notEqual((await cli(['project', 'recover', '--transaction', tx, '--action', 'revert', '--harness', 'claude-code', '--scope', 'global', '--yes'], { cwd: p })).code, 0, 'broader scope refused');
  assert.equal((await cli(['project', 'recover', '--transaction', tx, '--action', 'revert', '--harness', 'claude-code', '--scope', 'project', '--expected', 'f'.repeat(64), '--yes'], { cwd: p })).code, 4, 'expected-state mismatch');
  assert.equal(tree(p), before, 'refusals change nothing');
  writeFileSync(join(p, '.claude/agents/aee-executor.md'), 'edited by the owner\n');
  const drift = await cli(['project', 'recover', '--transaction', tx, '--action', 'revert', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.equal(drift.code, 4, 'drift fails closed');
  assert.equal(readFileSync(join(p, '.claude/agents/aee-executor.md'), 'utf8'), 'edited by the owner\n');
  rmSync(join(p, '.claude/agents/aee-executor.md'));
  const q = installed();
  const second = (await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: q })).envelope.data.transaction;
  setState(q, second, 'applying');
  const done = await cli(['project', 'recover', '--transaction', second, '--action', 'revert', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: q });
  assert.deepEqual([done.code, done.envelope.data.status], [0, 'recovered']);
  assert.equal(existsSync(join(q, '.claude/agents/aee-executor.md')), false, 'native file reverted');
  assert.equal(JSON.parse(readFileSync(journal(q, second), 'utf8')).state, 'recovered-reverted');
  assert.equal((await cli(['project', 'recover', '--transaction', second, '--action', 'revert', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: q })).envelope.data.status, 'unchanged');
  const corrupt = installed();
  const bad = (await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: corrupt })).envelope.data.transaction;
  writeFileSync(journal(corrupt, bad), '{ truncated');
  assert.notEqual((await cli(['project', 'recover', '--transaction', bad, '--action', 'revert', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: corrupt })).code, 0, 'corrupt journal fails closed');
});

test('config rollback: shared resource authorization on every transaction plan; key rollback unchanged (C6D3-09, C6D3-10, C6D3-12)', async () => {
  const p = installed();
  await cli(['config', 'set', 'rtk', 'true', '--yes'], { cwd: p });
  await cli(['config', 'set', 'mode', 'native', '--yes'], { cwd: p });
  const tx = (await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).envelope.data.transaction;
  const before = tree(p);
  const noTarget = await cli(['config', 'rollback', '--to', tx, '--dry-run'], { cwd: p });
  assert.notEqual(noTarget.code, 0, 'native rollback needs explicit harness and scope, including dry run');
  const dry = await cli(['config', 'rollback', '--to', tx, '--harness', 'claude-code', '--scope', 'project', '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.status, dry.envelope.data.dryRun], [0, 'ready', true]);
  assert.equal((await cli(['config', 'rollback', '--to', tx, '--harness', 'codex', '--scope', 'project', '--yes'], { cwd: p })).code, 3, 'only claude-code project');
  assert.notEqual((await cli(['config', 'rollback', '--to', tx, '--harness', 'claude-code', '--scope', 'local', '--yes'], { cwd: p })).code, 0);
  assert.equal((await cli(['config', 'rollback', '--to', tx, '--harness', 'claude-code', '--scope', 'project', '--expected', 'e'.repeat(64), '--yes'], { cwd: p })).code, 4);
  assert.equal(tree(p), before, 'refusals and dry runs change nothing');
  const done = await cli(['config', 'rollback', '--to', tx, '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.deepEqual([done.code, done.envelope.data.status], [0, 'rolled-back']);
  assert.equal(existsSync(join(p, '.claude/agents/aee-executor.md')), false);
  // AEE-owned transactions stay confirmation-gated; native selection on them conflicts.
  write(p, 'CLAUDE.md', 'one\n');
  const snap = (await cli(['rules', 'backup', '--scope', 'project'], { cwd: p })).envelope.data.snapshot;
  write(p, 'CLAUDE.md', 'two\n');
  const restore = (await cli(['rules', 'restore', snap, '--scope', 'project', '--yes'], { cwd: p })).envelope.data.transaction;
  assert.equal((await cli(['config', 'rollback', '--to', restore, '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).code, 4);
  assert.equal((await cli(['config', 'rollback', '--to', restore, '--yes'], { cwd: p })).envelope.data.status, 'rolled-back');
  // Single-key rollback keeps unrelated keys and refuses any native selection.
  const history = (await cli(['config', 'snapshots', 'list'], { cwd: p })).envelope.data.lifecycleHistory;
  const target = history.find(h => h.hasConfig && JSON.parse(readFileSync(join(p, '.aee/history', h.id, 'config.json'), 'utf8')).rtk === false).id;
  assert.equal((await cli(['config', 'rollback', '--key', 'rtk', '--to', target, '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).code, 2);
  assert.equal((await cli(['config', 'rollback', '--key', 'rtk', '--to', target, '--root', fresh(), '--yes'], { cwd: p })).code, 2);
  const key = await cli(['config', 'rollback', '--key', 'rtk', '--to', target, '--yes'], { cwd: p });
  assert.deepEqual([key.code, key.envelope.data.status], [0, 'applied']);
  const config = JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8'));
  assert.deepEqual([config.rtk, config.mode], [false, 'native']);
});
const write = (dir, rel, data) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data); };

test('config snapshots unpin: one exact resource, read-only dry run, protection kept (C6D3-11, C6D3-12)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  for (const op of ['register', 'remove', 'register']) await cli(['harness', 'hook', op, 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  const ids = (await cli(['config', 'snapshots', 'list'], { cwd: p })).envelope.data.transactions.map(t => t.id);
  await cli(['config', 'snapshots', 'pin', ids[0], '--yes'], { cwd: p });
  await cli(['config', 'snapshots', 'pin', ids[1], '--yes'], { cwd: p });
  setState(p, ids[1], 'applying');
  const before = tree(p);
  const dry = await cli(['config', 'snapshots', 'unpin', ids[0], '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.status, dry.envelope.data.transaction, dry.envelope.data.protectedAfter], [0, 'dry-run', ids[0], false]);
  assert.equal(tree(p), before, 'dry run never calls setPin');
  assert.equal((await cli(['config', 'snapshots', 'unpin', ids[0]], { cwd: p })).code, 3, 'consent required');
  assert.equal((await cli(['config', 'snapshots', 'unpin', 'unknown-1', '--dry-run'], { cwd: p })).code, 2);
  assert.equal((await cli(['config', 'snapshots', 'unpin', '../x', '--yes'], { cwd: p })).code, 2, 'exact identifier only');
  const done = await cli(['config', 'snapshots', 'unpin', ids[0], '--yes'], { cwd: p });
  assert.deepEqual([done.code, done.envelope.data.status], [0, 'unpinned']);
  // Unpinning an incomplete transaction keeps it protected.
  const inc = await cli(['config', 'snapshots', 'unpin', ids[1], '--dry-run'], { cwd: p });
  assert.deepEqual([inc.envelope.data.protectedAfter, inc.envelope.data.reasonsAfter], [true, ['incomplete']]);
  assert.equal((await cli(['config', 'snapshots', 'unpin', ids[1], '--yes'], { cwd: p })).envelope.data.status, 'unpinned');
  const listed = (await cli(['config', 'snapshots', 'list'], { cwd: p })).envelope.data.transactions.find(t => t.id === ids[1]);
  assert.deepEqual([listed.protected, listed.reasons], [true, ['incomplete']]);
});

test('global sidecars: recovery, transaction rollback and unpin are refused before any plan (C6D3-13)', async () => {
  const root = fresh();
  assert.equal((await cli(['harness', 'install', 'codex', '--root', root, '--yes'], { cwd: fresh() })).code, 0);
  assert.ok(existsSync(join(root, '.aee/global-scope.json')));
  const before = tree(root);
  // A nonexistent transaction would otherwise be reported as invalid by planning: the scope refusal comes first.
  const recover = await cli(['project', 'recover', '--transaction', 'nope-1', '--action', 'revert', '--yes'], { cwd: root });
  assert.equal(recover.code, 3);
  assert.equal(recover.envelope.data.errors[0].code, 'global-sidecar');
  const rollback = await cli(['config', 'rollback', '--to', 'nope-1', '--yes'], { cwd: root });
  assert.deepEqual([rollback.code, rollback.envelope.error.details.code], [4, 'global-sidecar']);
  const dryRollback = await cli(['config', 'rollback', '--to', 'nope-1', '--dry-run'], { cwd: root });
  assert.equal(dryRollback.envelope.error.details.code, 'global-sidecar');
  for (const argv of [['config', 'snapshots', 'unpin', 'nope-1', '--yes'], ['config', 'snapshots', 'unpin', 'nope-1', '--dry-run'], ['config', 'snapshots', 'pin', 'nope-1', '--dry-run']]) {
    const r = await cli(argv, { cwd: root });
    assert.match(JSON.stringify(r.envelope.error), /global-sidecar|global harness sidecar/, argv.join(' '));
  }
  assert.equal(tree(root), before, 'global sidecar untouched');
});
