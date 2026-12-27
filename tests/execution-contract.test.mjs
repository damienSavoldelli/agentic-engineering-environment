// INT-09D2.1: structured interruption evidence, deadline journal mapping, provider contact classification and
// interrupted acquisition with unobserved descendants. Synthetic processes only; every spawned pid is cleaned up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry, validateRegistry } from '../cli/registry.mjs';
import { runCli, validateExecutionEvidence } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { ok } from '../cli/result.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = JSON.parse(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8'));
const oneJson = out => { const lines = out.trim().split('\n'); assert.equal(lines.length, 1, out); return JSON.parse(lines[0]); };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function harness(run) {
  const raw = structuredClone(RAW);
  raw.domains.demo = { summary: 'Synthetic', stability: 'stable' };
  raw.commands.push({ path: ['demo', 'run'], summary: 'Run', owner: 'D0', availability: 'implemented', stability: 'stable', effect: 'read', provider: false, handler: 'demo.run' });
  const handlers = { ...HANDLERS, 'demo.run': { run } };
  return { registry: validateRegistry(raw, { handlers }), handlers };
}
async function drive(h, { signalAfter = 150, name = 'SIGINT', graceMs = 150, exitOnUnresolved = false, argv = ['--json', 'demo', 'run'] } = {}) {
  let stdout = '', stderr = '';
  const listeners = new Set();
  const t = signalAfter === null ? null : setTimeout(() => listeners.forEach(l => l(name)), signalAfter);
  const code = await runCli(argv, { registry: h.registry, handlers: h.handlers, env: {}, cwd: ROOT, graceMs, killMs: 800, exitOnUnresolved,
    onSignal: l => { listeners.add(l); return () => listeners.delete(l); },
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: false, stderrIsTTY: false } });
  clearTimeout(t);
  return { code, stdout, stderr };
}

test('D2.1A interruption keeps structured, bounded execution evidence; unknown is never confirmed', async () => {
  // Cooperative handler reporting runner-managed descendants (two observed stopped, one unresolved).
  let r = await drive(harness((_, c) => new Promise((_, reject) => c.signal.addEventListener('abort', () => {
    c.reportExecution({ descendants: { state: 'confirmed', boundary: 'runner-managed missions', runnerManaged: { tracked: 3, confirmed: 2, unresolved: 1 } },
      reconcile: { required: true, command: 'aee session reconcile PLAN.json --mission m3 --failed', reason: 'one execution unresolved' } });
    reject(new Error('stopped'));
  }))));
  let c = oneJson(r.stdout).error.details.cancellation;
  assert.equal(r.code, 130);
  assert.deepEqual([c.handler, c.descendants.state, c.descendants.runnerManaged, c.termination, c.reconciliation.required], ['threw', 'unresolved', { tracked: 3, confirmed: 2, unresolved: 1 }, 'unresolved', true]);
  assert.deepEqual(oneJson(r.stdout).next, [{ command: 'aee session reconcile PLAN.json --mission m3 --failed', reason: 'one execution unresolved' }]);
  // Confirmed only with sufficient evidence (every runner-managed descendant confirmed).
  r = await drive(harness((_, c2) => new Promise((_, reject) => c2.signal.addEventListener('abort', () => {
    c2.reportExecution({ descendants: { state: 'confirmed', boundary: 'runner-managed missions', runnerManaged: { tracked: 2, confirmed: 2, unresolved: 0 } } });
    reject(new Error('stopped'));
  }))), { name: 'SIGTERM' });
  c = oneJson(r.stdout).error.details.cancellation;
  assert.deepEqual([r.code, c.termination, c.reconciliation.required], [143, 'confirmed', false]);
  // Non-cooperative handler: evidence reported before the stop is preserved; shutdown stays bounded.
  const started = Date.now();
  r = await drive(harness((_, c3) => { c3.reportExecution({ descendants: { state: 'unobserved', boundary: 'remote work', reason: 'no provider cancellation evidence' } }); return new Promise(() => {}); }), { graceMs: 100 });
  c = oneJson(r.stdout).error.details.cancellation;
  assert.ok(Date.now() - started < 2000);
  assert.deepEqual([c.handler, c.acknowledged, c.descendants.state, c.descendants.boundary, c.termination], ['pending', false, 'unobserved', 'remote work', 'unresolved']);
  // Malformed evidence never upgrades a state (fail closed); strings and counts are bounded.
  assert.equal(validateExecutionEvidence({ descendants: { state: 'stopped-for-sure' } }).descendants.state, 'unobserved');
  const bad = validateExecutionEvidence({ descendants: { state: 'confirmed', runnerManaged: { tracked: 1, confirmed: 5, unresolved: 0 } } }).descendants;
  assert.deepEqual([bad.runnerManaged, bad.state], [null, 'unresolved']);
  const long = validateExecutionEvidence({ descendants: { state: 'confirmed', boundary: 'x'.repeat(500) } }).descendants;
  assert.deepEqual([long.boundary, long.state, long.source], [null, 'unobserved', 'handler-reported']); // bare confirmation without boundary or counts
  assert.equal(validateExecutionEvidence({ descendants: { state: 'unresolved' }, reconcile: { required: 'yes' } }).reconcile.required, true);
  // Reviewer regression: a report made before the stop by a handler that never settles cannot confirm.
  for (const state of ['confirmed', 'not-applicable']) {
    r = await drive(harness((_, c6) => { c6.reportExecution({ descendants: { state, boundary: 'runner-managed missions', runnerManaged: state === 'confirmed' ? { tracked: 1, confirmed: 1, unresolved: 0 } : undefined } }); return new Promise(() => {}); }), { graceMs: 100, exitOnUnresolved: true });
    c = oneJson(r.stdout).error.details.cancellation;
    assert.deepEqual([c.handler, c.inProcess, c.descendants.state, c.termination, c.reconciliation.required], ['pending', 'terminated-by-exit', 'unobserved', 'unresolved', true], state);
    assert.ok(oneJson(r.stdout).next.length > 0);
  }
  // Monotonicity: an unresolved report is not upgraded to confirmed without fully confirmed counts.
  r = await drive(harness((_, c7) => new Promise((_, reject) => c7.signal.addEventListener('abort', () => {
    c7.reportExecution({ descendants: { state: 'unresolved', boundary: 'runner' } });
    c7.reportExecution({ descendants: { state: 'confirmed', boundary: 'runner' } });
    reject(new Error('stopped'));
  }))));
  assert.equal(oneJson(r.stdout).error.details.cancellation.descendants.state, 'unresolved');
  // Redaction of interruption diagnostics.
  r = await drive(harness((_, c4) => new Promise((_, reject) => c4.signal.addEventListener('abort', () => {
    c4.reportExecution({ descendants: { state: 'unresolved', reason: 'retry with token=SYNTH-SECRET-VALUE-123' } });
    reject(new Error('stopped'));
  }))));
  assert.doesNotMatch(r.stdout + r.stderr, /SYNTH-SECRET-VALUE-123/);
});

test('D2.1A/D interrupted acquisition: a stopped direct child never implies stopped descendants', async () => {
  const pids = [];
  const handler = (_, c) => new Promise(() => {
    // Synthetic "acquisition" direct child that launches a descendant (stand-in for a Codex app-server).
    // The descendant exits by itself after 3 s, so the test never needs to signal it.
    const child = spawn(process.execPath, ['-e', "require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},3000)'],{stdio:'ignore'});setInterval(()=>{},1000)"], { stdio: 'ignore' });
    pids.push(child.pid);
    c.track(child); // direct child only (process-group mode stays disabled)
  });
  const r = await drive(harness(handler), { signalAfter: 400, graceMs: 300, exitOnUnresolved: true });
  const c = oneJson(r.stdout).error.details.cancellation;
  assert.equal(r.code, 130);
  assert.deepEqual(c.directChildren, { tracked: 1, confirmed: 1, unresolved: 0 });
  assert.deepEqual([c.descendants.state, c.termination, c.reconciliation.required, c.retry], ['unobserved', 'unresolved', true, 'blocked until reconciled']);
  assert.ok(!alive(pids[0]), 'direct child stopped');
  // Process-group tracking stays prohibited through the dispatcher (INT-09D2 restriction, SEC-02): a group
  // request falls back to direct-child tracking (never untracked) and is reported; no group signal is possible.
  const fake = { pid: 999999, exitCode: 0, signalCode: null, once() {}, removeListener() {}, kill() {} };
  const r2 = await drive(harness((_, c) => { c.track(fake, { group: true }); return ok({ kind: 'k', version: 1 }); }), { signalAfter: null });
  assert.equal(r2.code, 0);
  assert.match(oneJson(r2.stdout).warnings.join(' '), /process-group tracking refused \(SEC-02\); only the direct child was tracked/);
});

test('D2.1C provider contact classification: conditional, consistent and never an authorization', () => {
  const reg = loadRegistry({ handlers: HANDLERS });
  for (const id of ['mission.begin', 'mission.admit', 'mission.close']) assert.equal(reg.index.get(id).providerContact, 'conditional', id);
  assert.equal(reg.index.get('quota.read').provider, true);
  const bad = (mutate, re) => { const raw = structuredClone(RAW); mutate(raw); assert.throws(() => validateRegistry(raw, { handlers: HANDLERS }), re); };
  bad(r => { r.commands.find(c => c.path.join('.') === 'mission.begin').providerContact = 'maybe'; }, /providerContact/);
  bad(r => { r.commands.find(c => c.path.join('.') === 'mission.begin').providerContact = 'required'; }, /providerContact/); // provider:false
  bad(r => { r.commands.find(c => c.path.join('.') === 'project.status').providerContact = 'conditional'; }, /read-only verb/);
  // Classification grants nothing: gates and availability are unchanged, and the dispatcher never reads it.
  const begin = reg.index.get('mission.begin');
  assert.deepEqual([begin.effect, begin.gate, begin.provider], ['write', 'none', false]);
  assert.doesNotMatch(readFileSync(path.join(ROOT, 'cli/run.mjs'), 'utf8'), /providerContact/);
});

test('D2.1 dispatcher deadline is mapped end to end into the interruption envelope (exit 3)', async () => {
  const h = { registry: loadRegistry({ handlers: HANDLERS }), handlers: { ...HANDLERS, doctor: { run: (_, c) => new Promise((_, reject) => c.signal.addEventListener('abort', () => { c.reportExecution({ descendants: { state: 'not-applicable' } }); reject(new Error('stopped')); })) } } };
  const r = await drive(h, { argv: ['--json', 'doctor', '--timeout', '100ms'], signalAfter: 600 });
  const env = oneJson(r.stdout);
  assert.deepEqual([r.code, env.error.details.reason, env.error.details.cancellation.termination], [3, 'deadline', 'confirmed']);
  await sleep(0);
});
