// INT-09Z-B6 (Z-07): processRun signals its process group only while it owns it (leader not reaped). Synthetic
// processes only; process.kill is observed, never replaced by a no-op.
import test from 'node:test';
import assert from 'node:assert/strict';
import { processRun } from '../integrations/harnesses/native-adapters.js';

function observeKills(t) {
  const calls = [], original = process.kill;
  process.kill = function (pid, signal) { calls.push({ pid, signal, at: Date.now() }); return original.call(process, pid, signal); };
  t.after(() => { process.kill = original; });
  return calls;
}

test('Z-07: no group signal after the leader is reaped, even when a descendant in another group holds stdout', { skip: process.platform === 'win32' }, async t => {
  const calls = observeKills(t);
  // The leader starts a descendant in its own new group that inherits stdout for 1.2 s, then exits at once: its
  // group is empty and its PGID could be reallocated while 'close' is still pending.
  const leader = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }); c.unref(); process.stdout.write(String(process.pid));`;
  const started = Date.now();
  await assert.rejects(processRun(process.execPath, ['-e', leader], { timeoutMs: 400 }), { code: 'AEE_TIMEOUT' });
  // Margins sized for loaded machines (Z-42): the holder lives 4 s; a bounded timeout settles far earlier.
  assert.ok(Date.now() - started < 3000, 'the timeout still bounds the run without waiting for the descendant holding stdout');
  assert.deepEqual(calls.filter(c => c.pid < 0), [], 'no signal to a process group the run no longer owns');
});

test('Z-07: timeout and interruption stay bounded when an in-group descendant holds stdio after the leader exits', { skip: process.platform === 'win32' }, async t => {
  const calls = observeKills(t);
  const leader = `require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 6000)'], { stdio: ['ignore', 'inherit', 'inherit'] }).unref();`;
  let started = Date.now();
  await assert.rejects(processRun(process.execPath, ['-e', leader], { timeoutMs: 600 }), { code: 'AEE_TIMEOUT' });
  assert.ok(Date.now() - started < 4500, `bounded timeout (${Date.now() - started} ms)`);
  const controller = new AbortController();
  started = Date.now();
  setTimeout(() => controller.abort(), 600);
  await assert.rejects(processRun(process.execPath, ['-e', leader], { timeoutMs: 10000, signal: controller.signal }), /interrupted/);
  assert.ok(Date.now() - started < 4500, 'bounded interruption');
  const late = calls.filter(c => c.pid < 0);
  assert.equal(late.length, 0, 'leader exited before the stop: no group signal');
});

test('Z-07: an owned group is still terminated on timeout (leader alive)', { skip: process.platform === 'win32' }, async t => {
  const calls = observeKills(t);
  await assert.rejects(processRun(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 200 }), { code: 'AEE_TIMEOUT' });
  const group = calls.filter(c => c.pid < 0);
  assert.ok(group.some(c => c.signal === 'SIGTERM'), JSON.stringify(group));
  assert.ok(group.length <= 3, 'bounded signals');
});

test('Z-07: a normal exit sends no group signal; output and exit codes unchanged', { skip: process.platform === 'win32' }, async t => {
  const calls = observeKills(t);
  assert.deepEqual(await processRun(process.execPath, ['-e', 'process.stdout.write("ok")'], { timeoutMs: 5000 }), { stdout: 'ok', stderr: '' });
  await assert.rejects(processRun(process.execPath, ['-e', 'process.exit(3)'], { timeoutMs: 5000 }), { exitCode: 3 });
  assert.deepEqual(calls.filter(c => c.pid < 0), []);
});
