// INT-09D2: session lifecycle commands, signals, deadlines, effective interruption and recovery safety.
// Synthetic journals and bounded child processes only; no provider, LLM or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry, validateRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS, createHandlers } from '../cli/handlers.mjs';
import { CliError, ok } from '../cli/result.mjs';
import { createSupervisor, resolveDeadline } from '../services/execution/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = JSON.parse(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8'));
const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-d2-')));
const oneJson = out => { const lines = out.trim().split('\n'); assert.equal(lines.length, 1, out); return JSON.parse(lines[0]); };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function harness(handlers, extraCommands = []) {
  const raw = structuredClone(RAW);
  raw.domains.demo = { summary: 'Synthetic', stability: 'stable' };
  const base = { owner: 'D0', availability: 'implemented', stability: 'stable', provider: false };
  raw.commands.push({ ...base, path: ['demo', 'run'], summary: 'Run', effect: 'read', handler: 'demo.run' },
    { ...base, path: ['demo', 'apply'], summary: 'Confirm', effect: 'write', gate: 'confirmation', handler: 'demo.apply', options: ['dry-run', 'yes'] }, ...extraCommands);
  const all = { ...HANDLERS, 'demo.apply': { run: () => ok({ kind: 'k', version: 1 }) }, ...handlers };
  if (!all['demo.run']) all['demo.run'] = { run: () => ok({ kind: 'k', version: 1 }) };
  return { registry: validateRegistry(raw, { handlers: all }), handlers: all };
}

// Drive runCli with a controllable signal source; `signals` = [[delayMs, name], ...].
async function drive(argv, h, { signals = [], graceMs = 100, killMs = 500, exitOnUnresolved = false, tty = false, confirm, cwd = ROOT, signalProcess, allowGroupTracking = false } = {}) {
  let stdout = '', stderr = '';
  const listeners = new Set();
  let settledInfo = null;
  const timers = signals.map(([ms, name]) => setTimeout(() => listeners.forEach(l => l(name)), ms));
  const started = Date.now();
  const code = await runCli(argv, { registry: h.registry, handlers: h.handlers, env: {}, cwd, graceMs, killMs, exitOnUnresolved, signalProcess, allowGroupTracking,
    onSignal: l => { listeners.add(l); return () => listeners.delete(l); }, onSettled: o => { settledInfo = o; },
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: tty, stderrIsTTY: tty, confirm } });
  timers.forEach(clearTimeout);
  return { code, stdout, stderr, elapsed: Date.now() - started, listeners: listeners.size, settled: settledInfo, fire: name => listeners.forEach(l => l(name)) };
}

const cooperative = { run: (_, c) => new Promise((_, reject) => c.signal.addEventListener('abort', () => reject(new Error('stopped')))) };
const ignoring = { run: () => new Promise(resolve => { const t = setTimeout(() => resolve(ok({ kind: 'late', version: 1 })), 3000); t.unref(); }) };
const childScript = ignoreTerm => `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ''}setInterval(()=>{},1000);process.stdout.write('ready');`;
function childHandler(ignoreTerm, pids) {
  return { run: (_, c) => new Promise(() => {
    const child = spawn(process.execPath, ['-e', childScript(ignoreTerm)], { stdio: ['ignore', 'pipe', 'ignore'] });
    pids.push(child.pid);
    c.track(child);
    // Reported after the stop request: a pending handler cannot confirm through a pre-stop report.
    c.signal.addEventListener('abort', () => c.reportExecution({ descendants: { state: 'confirmed', boundary: 'synthetic leaf child', reason: 'spawns no descendants' } }));
  }) };
}

test('D2.3 deadline resolution: earliest applicable deadline wins and is never extended', () => {
  assert.deepEqual(resolveDeadline({ start: 1000 }), { deadline: null, source: null });
  assert.deepEqual(resolveDeadline({ start: 1000, cliTimeoutMs: 500, missionTimeoutMs: 300 }), { deadline: 1300, source: 'mission-timeout' });
  assert.deepEqual(resolveDeadline({ start: 1000, cliTimeoutMs: 200, workflowDeadline: 5000 }), { deadline: 1200, source: 'cli-timeout' });
  assert.deepEqual(resolveDeadline({ start: 1000, cliTimeoutMs: 9000, inherited: 1500 }), { deadline: 1500, source: 'inherited' });
  assert.throws(() => resolveDeadline({ start: 1000, workflowDeadline: Number.NaN }), /invalid deadline/);
});

test('D2.2 SIGINT/SIGTERM: cooperative cancellation, 130/143, one result, listeners and timers released', async () => {
  for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const h = harness({ 'demo.run': cooperative });
    const before = process.getActiveResourcesInfo().filter(r => r === 'Timeout').length;
    const r = await drive(['--json', 'demo', 'run'], h, { signals: [[30, name]] });
    assert.equal(r.code, code);
    const env = oneJson(r.stdout);
    assert.equal(env.error.code, 'interrupted');
    assert.deepEqual([env.error.details.reason, env.error.details.signal], ['signal', name]);
    const none = { tracked: 0, confirmed: 0, unresolved: 0 };
    assert.deepEqual(env.error.details.cancellation, { requested: true, executionStarted: true, acknowledged: true, handler: 'threw', inProcess: 'stopped',
      children: none, directChildren: none, descendants: { state: 'not-applicable', boundary: null, reason: null, runnerManaged: null, source: 'dispatcher' },
      termination: 'confirmed', reconciliation: { required: false }, retry: 'reconcile recorded side effects before any retry' });
    assert.equal(r.listeners, 0);
    r.fire('SIGINT'); // late signal after completion: no second result
    assert.equal(r.stdout.trim().split('\n').length, 1);
    await sleep(5);
    assert.ok(process.getActiveResourcesInfo().filter(x => x === 'Timeout').length <= before);
  }
  // Normal completion is unaffected and emits exactly one result.
  const done = await drive(['--json', 'demo', 'run'], harness({}));
  assert.equal(done.code, 0);
  assert.equal(oneJson(done.stdout).ok, true);
});

test('D2.4 a handler ignoring cancellation is reported unresolved, or ended by process exit at the entry', async () => {
  const h = harness({ 'demo.run': ignoring });
  let r = await drive(['--json', 'demo', 'run'], h, { signals: [[20, 'SIGINT']], graceMs: 80 });
  assert.equal(r.code, 130);
  let env = oneJson(r.stdout);
  assert.deepEqual([env.error.details.cancellation.acknowledged, env.error.details.cancellation.inProcess, env.error.details.cancellation.termination], [false, 'unresolved', 'unresolved']);
  assert.equal(env.error.details.cancellation.retry, 'blocked until reconciled');
  assert.deepEqual(env.next, [{ command: 'aee session status', reason: 'Execution state unresolved; reconcile before any retry' }]);
  assert.ok(r.elapsed < 1500);
  r = await drive(['--json', 'demo', 'run'], h, { signals: [[20, 'SIGTERM']], graceMs: 80, exitOnUnresolved: true });
  env = oneJson(r.stdout);
  assert.equal(r.code, 143);
  assert.deepEqual([env.error.details.cancellation.inProcess, env.error.details.cancellation.termination, r.settled.forceExit], ['terminated-by-exit', 'confirmed', true]);
});

test('D2.4 tracked child processes: bounded termination confirmed by exit, escalation and second signal', async () => {
  const pids = [];
  // Cooperative child (exits on SIGTERM).
  let r = await drive(['--json', 'demo', 'run'], harness({ 'demo.run': childHandler(false, pids) }), { signals: [[200, 'SIGINT']], graceMs: 1000, exitOnUnresolved: true });
  let c = oneJson(r.stdout).error.details.cancellation;
  assert.deepEqual(c.children, { tracked: 1, confirmed: 1, unresolved: 0 });
  assert.equal(c.termination, 'confirmed');
  assert.ok(!alive(pids[0]));
  // Child ignoring SIGTERM: escalated to SIGKILL after the grace period, confirmed by its exit.
  r = await drive(['--json', 'demo', 'run'], harness({ 'demo.run': childHandler(true, pids) }), { signals: [[200, 'SIGTERM']], graceMs: 200, killMs: 1000, exitOnUnresolved: true });
  c = oneJson(r.stdout).error.details.cancellation;
  assert.equal(r.code, 143);
  assert.deepEqual(c.children, { tracked: 1, confirmed: 1, unresolved: 0 });
  assert.ok(!alive(pids[1]));
  // Second signal during shutdown forces immediate termination; the first signal's exit code is kept.
  r = await drive(['--json', 'demo', 'run'], harness({ 'demo.run': childHandler(true, pids) }), { signals: [[200, 'SIGINT'], [300, 'SIGTERM']], graceMs: 10000, killMs: 1000, exitOnUnresolved: true });
  c = oneJson(r.stdout).error.details.cancellation;
  assert.equal(r.code, 130);
  assert.equal(c.children.confirmed, 1);
  assert.ok(r.elapsed < 3000, `forced shutdown took ${r.elapsed}ms`);
  assert.ok(!alive(pids[2]));
  // Supervisor is idempotent and reports unresolved when no exit is observed.
  const fake = { pid: 0, exitCode: null, signalCode: null, kill() {}, once() {}, removeListener() {} };
  const s = createSupervisor({ graceMs: 20, killMs: 20 });
  s.track(fake);
  const [a, b] = await Promise.all([s.terminate(), s.terminate()]);
  assert.deepEqual(a, { tracked: 1, confirmed: 0, unresolved: 1 });
  assert.equal(a, b);
  s.dispose();
});

test('D2.4 correction: a tracked process group is confirmed only when no member survives', async () => {
  const grand = [];
  const handler = { run: (_, c) => new Promise(() => {
    // Leader exits on SIGTERM; its grandchild ignores SIGTERM and must still be terminated.
    const leader = spawn('/bin/sh', ['-c', `${JSON.stringify(process.execPath)} -e "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)" & echo $!; wait`], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    leader.stdout.once('data', d => grand.push(Number(String(d).trim())));
    c.track(leader, { group: true });
  }) };
  const r = await drive(['--json', 'demo', 'run'], harness({ 'demo.run': handler }), { signals: [[400, 'SIGINT']], graceMs: 300, killMs: 1500, exitOnUnresolved: true, allowGroupTracking: true });
  try {
    const c = oneJson(r.stdout).error.details.cancellation;
    assert.equal(grand.length, 1);
    assert.deepEqual(c.children, { tracked: 1, confirmed: 1, unresolved: 0 });
    assert.equal(c.termination, 'confirmed');
    assert.ok(!alive(grand[0]), 'grandchild survived');
  } finally {
    for (const pid of grand) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  }
});

// Simulated OS for PGID ownership: groups keyed by PGID with an owner label; only injected signals.
function fakeOs() {
  const groups = new Map();
  const destructive = [];
  const signalProcess = (pid, signal) => {
    const g = groups.get(-pid);
    if (pid >= 0 || !g) { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; }
    if (signal === 0) return;
    destructive.push({ pgid: -pid, signal, owner: g.owner });
    if (signal === 'SIGKILL') groups.delete(-pid);
    if (signal === 'SIGTERM') g.onTerm?.();
  };
  return { groups, destructive, signalProcess };
}
function fakeLeader(pid) {
  const child = new EventEmitter();
  Object.assign(child, { pid, exitCode: null, signalCode: null, kill() {} });
  child.die = () => { child.exitCode = 0; child.emit('exit', 0, null); };
  return child;
}

test('D2-R1 process-group ownership: stale PGIDs are never signalled', async () => {
  // 1. Group disappears before completion, then its PGID is reused by an unrelated group.
  let os = fakeOs(); let s = createSupervisor({ graceMs: 30, killMs: 60, signalProcess: os.signalProcess });
  let leader = fakeLeader(4001);
  os.groups.set(4001, { owner: 'ours' });
  s.track(leader, { group: true });
  os.groups.delete(4001); leader.die();
  assert.equal(s.ownership(leader), 'gone');
  os.groups.set(4001, { owner: 'foreign' });
  assert.deepEqual(await s.terminate({ force: true }), { tracked: 1, confirmed: 1, unresolved: 0 });
  assert.deepEqual(os.destructive, []);
  s.dispose();
  // 2/3. Leader exits with surviving descendants: nothing is killed; a later stale PGID stays unresolved.
  os = fakeOs(); s = createSupervisor({ graceMs: 30, killMs: 60, signalProcess: os.signalProcess });
  leader = fakeLeader(4002);
  os.groups.set(4002, { owner: 'ours' });
  s.track(leader, { group: true });
  leader.die();
  assert.equal(s.ownership(leader), 'released');
  assert.deepEqual(os.destructive, []); // survivors not killed merely because the leader exited
  os.groups.set(4002, { owner: 'foreign' }); // survivors gone, PGID reused
  assert.deepEqual(await s.terminate(), { tracked: 1, confirmed: 0, unresolved: 1 });
  assert.deepEqual(await s.terminate({ force: true }), { tracked: 1, confirmed: 0, unresolved: 1 });
  assert.deepEqual(os.destructive, []);
  s.dispose();
  // 6. Already reaped when tracked with a live PGID: ownership never established → probe only, unresolved.
  os = fakeOs(); s = createSupervisor({ graceMs: 30, killMs: 60, signalProcess: os.signalProcess });
  leader = fakeLeader(4003); leader.exitCode = 0;
  os.groups.set(4003, { owner: 'foreign' });
  s.track(leader, { group: true });
  assert.equal(s.ownership(leader), 'released');
  assert.deepEqual(await s.terminate(), { tracked: 1, confirmed: 0, unresolved: 1 });
  assert.deepEqual(os.destructive, []);
  s.dispose();
  // 5. Cancellation while owned: SIGTERM to the owned group; the leader exits leaving a survivor; the exit
  //    checkpoint (termination requested) SIGKILLs the still-owned group once; confirmed by disappearance.
  os = fakeOs(); s = createSupervisor({ graceMs: 200, killMs: 200, signalProcess: os.signalProcess });
  leader = fakeLeader(4004);
  os.groups.set(4004, { owner: 'ours', onTerm: () => setTimeout(() => leader.die(), 5) });
  s.track(leader, { group: true });
  assert.deepEqual(await s.terminate(), { tracked: 1, confirmed: 1, unresolved: 0 });
  assert.deepEqual(os.destructive, [{ pgid: 4004, signal: 'SIGTERM', owner: 'ours' }, { pgid: 4004, signal: 'SIGKILL', owner: 'ours' }]);
  assert.equal(s.ownership(leader), 'gone');
  s.dispose();
  // 4. Normal completion cleanup through the dispatcher: a released group is reported, never signalled.
  os = fakeOs();
  const handler = { run: (_, c) => { const l = fakeLeader(4005); os.groups.set(4005, { owner: 'ours' }); c.track(l, { group: true }); l.die(); os.groups.set(4005, { owner: 'foreign' }); return ok({ kind: 'k', version: 1 }); } };
  const r = await drive(['--json', 'demo', 'run'], harness({ 'demo.run': handler }), { signalProcess: os.signalProcess, killMs: 60, allowGroupTracking: true });
  const env = oneJson(r.stdout);
  assert.equal(r.code, 0);
  assert.match(env.warnings[0], /not confirmed terminated; ownership could not be established, no signal sent/);
  assert.deepEqual(os.destructive, []);
});

test('D2.3 deadlines: interrupted/deadline exit 3 with backstop for handlers that own their deadline', async () => {
  let r = await drive(['--json', 'doctor', '--timeout', '100ms'], harness({ doctor: cooperative }));
  let env = oneJson(r.stdout);
  assert.equal(r.code, 3);
  assert.deepEqual([env.error.code, env.error.details.reason, env.error.details.cancellation.termination], ['interrupted', 'deadline', 'confirmed']);
  // A handler owning its deadline answers first; an ignoring one is stopped by the backstop (deadline + grace).
  r = await drive(['--json', 'session', 'wait', '--timeout', '100ms'], harness({ 'session.wait': { ...ignoring, ownsDeadline: true } }), { graceMs: 100 });
  env = oneJson(r.stdout);
  assert.equal(r.code, 3);
  assert.equal(env.error.details.reason, 'deadline');
  assert.ok(r.elapsed >= 190, `backstop fired early (${r.elapsed}ms)`);
});

test('D2.2 a signal during a TTY prompt or before execution runs nothing', async () => {
  let called = false;
  const h = harness({ 'demo.apply': { run: () => { called = true; return ok({ kind: 'k', version: 1 }); } } });
  let prompted = 0;
  // --json never prompts (contract §4.4), so the prompt path is exercised in human mode.
  const confirm = (_, { signal }) => new Promise(resolve => { prompted++; signal.addEventListener('abort', () => resolve(true)); });
  const r = await drive(['demo', 'apply'], h, { tty: true, confirm, signals: [[30, 'SIGINT']] });
  assert.equal(prompted, 1);
  assert.equal(r.code, 130);
  assert.equal(called, false); // even a "yes" racing the signal does not execute
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /interrupted by SIGINT/);
});

// Synthetic runner journals (format of orchestration/programmatic/src/session.js).
function journal(kind) {
  const dir = temp();
  const j = path.join(dir, '.orchestration');
  mkdirSync(path.join(j, 'lifecycle'), { recursive: true });
  const lock = pid => writeFileSync(path.join(j, 'lock'), JSON.stringify({ pid, host: hostname() }));
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  if (kind === 'active') lock(process.pid);
  if (kind === 'abandoned' || kind === 'abandoned-outstanding') lock(Number(dead));
  if (kind === 'foreign') writeFileSync(path.join(j, 'lock'), JSON.stringify({ pid: 1, host: 'other-host.invalid' }));
  if (kind === 'abandoned-outstanding' || kind === 'unresolved') writeFileSync(path.join(j, 'journal.jsonl'), `${JSON.stringify({ type: 'start', id: 'm1', workspace: dir })}\n`);
  return dir;
}

test('D2.1/D2.5 session status, wait, recover and reconcile over recorded state', async () => {
  const h = { registry: loadRegistry({ handlers: HANDLERS }), handlers: createHandlers({ env: {} }) };
  const dirs = [];
  try {
    const status = async kind => { const d = journal(kind); dirs.push(d); return { d, data: oneJson((await drive(['--json', '-C', d, 'session', 'status'], h)).stdout).data }; };
    const idle = temp(); dirs.push(idle);
    let data = oneJson((await drive(['--json', '-C', idle, 'session', 'status'], h)).stdout).data;
    assert.deepEqual([data.known, data.state, data.execution], [false, 'idle', 'none']);
    assert.deepEqual((await status('active')).data.runtime, { lock: 'alive', confirmed: 'owner process alive on this host' });
    assert.deepEqual([(await status('foreign')).data.execution, (await status('abandoned')).data.execution], ['unresolved', 'interrupted']);
    const unresolved = await status('unresolved');
    assert.deepEqual([unresolved.data.state, unresolved.data.execution], ['reconciliation-required', 'unresolved']);
    // Wait: active owner past the deadline → exit 3 (not an interruption); SIGINT during wait → 130.
    const active = journal('active'); dirs.push(active);
    const idleWait = oneJson((await drive(['--json', '-C', idle, 'session', 'wait', '--timeout', '1s'], h)).stdout);
    assert.deepEqual([idleWait.exitCode, idleWait.error.message], [1, 'no recorded session to wait for']);
    let r = await drive(['--json', '-C', active, 'session', 'wait', '--timeout', '150ms'], h);
    assert.equal(r.code, 3);
    assert.deepEqual([oneJson(r.stdout).data.waited, oneJson(r.stdout).error.code], ['timeout', 'refused']);
    r = await drive(['--json', '-C', active, 'session', 'wait', '--timeout', '5s'], h, { signals: [[100, 'SIGINT']] });
    assert.equal(r.code, 130);
    assert.equal(oneJson(r.stdout).error.details.cancellation.acknowledged, true);
    // Recover: outstanding uncertain execution needs the explicit owner attestation; --yes is not accepted.
    const out = journal('abandoned-outstanding'); dirs.push(out);
    r = await drive(['--json', '-C', out, 'session', 'recover'], h);
    assert.equal(r.code, 3);
    assert.match(oneJson(r.stdout).error.message, /confirm the runner and its child processes stopped/);
    assert.equal((await drive(['-C', out, 'session', 'recover', '--yes'], h)).code, 2);
    r = await drive(['--json', '-C', out, 'session', 'recover', '--stopped-confirmed', '--dry-run'], h);
    assert.equal(r.code, 0);
    assert.deepEqual([oneJson(r.stdout).data.wouldRecover, oneJson(r.stdout).data.recovered], [true, false]);
    assert.ok(existsSync(path.join(out, '.orchestration', 'lock'))); // dry-run changed nothing
    const ab = journal('abandoned'); dirs.push(ab);
    r = await drive(['--json', '-C', ab, 'session', 'recover'], h);
    assert.equal(r.code, 0);
    assert.equal(oneJson(r.stdout).data.recovered, true);
    // Reconcile: argument validation and refusal of anything not recorded; never retried or inferred.
    writeFileSync(path.join(unresolved.d, 'plan.json'), JSON.stringify({ version: 1, missions: [{ id: 'm1', harness: 'codex', prompt: 'x', outputs: [] }] }));
    assert.equal((await drive(['-C', unresolved.d, 'session', 'reconcile', 'plan.json', '--mission', 'm1'], h)).code, 2);
    assert.equal((await drive(['-C', unresolved.d, 'session', 'reconcile', 'plan.json', '--mission', 'm1', '--journaled', '--owner-attested'], h)).code, 2);
    assert.equal((await drive(['-C', unresolved.d, 'session', 'reconcile', 'plan.json', '--mission', 'm1', '--failed', '--generation', '0'.repeat(40)], h)).code, 2);
    r = await drive(['--json', '-C', unresolved.d, 'session', 'reconcile', 'plan.json', '--mission', 'm1', '--failed', '--dry-run'], h);
    assert.ok([0, 1, 3].includes(r.code));
    oneJson(r.stdout);
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
});

test('D2.2 entry point: real SIGINT/SIGTERM and repeated signals yield one envelope and 130/143', async () => {
  const dir = journal('active');
  try {
    for (const [signals, code] of [[['SIGINT'], 130], [['SIGTERM'], 143], [['SIGINT', 'SIGTERM'], 130]]) {
      // Instrument only the fixture handler: readiness follows dispatch; a repeated signal
      // is sent while cancellation is still pending, never after the entry removed listeners.
      const script = `
        import { HANDLERS } from ${JSON.stringify(new URL('../cli/handlers.mjs', import.meta.url).href)};
        const original = HANDLERS['session.wait'].run;
        HANDLERS['session.wait'].run = async (...args) => {
          const pending = original(...args);
          process.send('ready');
          try { return await pending; }
          catch (error) {
            if (${signals.length > 1}) { process.send('stopping'); await new Promise(() => {}); }
            throw error;
          }
        };
        process.channel.unref();
        process.argv = ${JSON.stringify([process.execPath, path.join(ROOT, 'cli/aee.mjs'), '--json', '-C', dir, 'session', 'wait', '--timeout', '10s'])};
        await import(${JSON.stringify(new URL('../cli/aee.mjs', import.meta.url).href)});
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let out = '', err = '';
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { err += d; });
      const exit = new Promise(resolve => child.on('exit', (c, s) => resolve([c, s])));
      const guard = setTimeout(() => child.kill('SIGKILL'), 15000);
      child.on('message', message => {
        if (message === 'ready') child.kill(signals[0]);
        if (message === 'stopping') child.kill(signals[1]);
      });
      try {
        const [c, signal] = await exit;
        assert.equal(c, code, `${out} ${err} signal=${signal}`);
        assert.equal(oneJson(out).error.code, 'interrupted');
      } finally {
        clearTimeout(guard);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('D2 modules stay within their boundaries', () => {
  const exec = readFileSync(path.join(ROOT, 'services/execution/index.mjs'), 'utf8');
  assert.doesNotMatch(exec, /child_process|\bimport\(|writeFile|node:http|node:net|fetch\(/);
  const sess = readFileSync(path.join(ROOT, 'services/session/index.mjs'), 'utf8');
  assert.doesNotMatch(sess, /child_process|process\.(stdout|stderr|exit)|console\./);
  assert.ok(CliError);
});
