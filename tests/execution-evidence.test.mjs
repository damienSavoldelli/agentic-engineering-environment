// INT-09D2.1-R1: descendant evidence monotonicity and tracked-boundary coherence, in memory only
// (fake already-exited children, no subprocess, provider or LLM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = JSON.parse(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8'));
const exitedChild = () => Object.assign(new EventEmitter(), { pid: 0, exitCode: 0, signalCode: null, kill() {} });

function harness(run) {
  const raw = structuredClone(RAW);
  raw.domains.demo = { summary: 'Synthetic', stability: 'stable' };
  raw.commands.push({ path: ['demo', 'run'], summary: 'Run', owner: 'D0', availability: 'implemented', stability: 'stable', effect: 'read', provider: false, handler: 'demo.run' });
  const handlers = { ...HANDLERS, 'demo.run': { run } };
  return { registry: validateRegistry(raw, { handlers }), handlers };
}
async function stopWith(reports, { trackChild = false } = {}) {
  const h = harness((_, c) => new Promise((_, reject) => {
    if (trackChild) c.track(exitedChild());
    c.signal.addEventListener('abort', () => { for (const r of reports) c.reportExecution(r); reject(new Error('stopped')); });
  }));
  let out = '';
  const listeners = new Set();
  const t = setTimeout(() => listeners.forEach(l => l('SIGINT')), 30);
  const code = await runCli(['--json', 'demo', 'run'], { registry: h.registry, handlers: h.handlers, env: {}, cwd: ROOT, graceMs: 200, killMs: 100,
    onSignal: l => { listeners.add(l); return () => listeners.delete(l); }, io: { stdout: s => { out += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
  clearTimeout(t);
  const env = JSON.parse(out);
  return { code, c: env.error.details.cancellation, next: env.next };
}

test('R1: unresolved or unobserved evidence is never upgraded to not-applicable (or confirmed without counts)', async () => {
  for (const first of ['unresolved', 'unobserved']) {
    const { code, c, next } = await stopWith([{ descendants: { state: first, boundary: 'runner' } }, { descendants: { state: 'not-applicable' } }]);
    assert.equal(code, 130);
    assert.deepEqual([c.descendants.state, c.termination, c.reconciliation.required, c.retry], [first, 'unresolved', true, 'blocked until reconciled'], first);
    assert.ok(next.length > 0);
    const conf = await stopWith([{ descendants: { state: first, boundary: 'runner' } }, { descendants: { state: 'confirmed', boundary: 'runner' } }]);
    assert.equal(conf.c.descendants.state, first);
  }
});

test('R1: not-applicable is incoherent while a direct child was tracked', async () => {
  const { c } = await stopWith([{ descendants: { state: 'not-applicable' } }], { trackChild: true });
  assert.deepEqual([c.directChildren.tracked, c.descendants.state, c.termination, c.reconciliation.required], [1, 'unobserved', 'unresolved', true]);
});

test('R1: legitimate not-applicable without an execution boundary, and valid confirmation, are preserved', async () => {
  let r = await stopWith([{ descendants: { state: 'not-applicable', reason: 'in-process only' } }]);
  assert.deepEqual([r.c.directChildren.tracked, r.c.descendants.state, r.c.termination, r.c.reconciliation.required], [0, 'not-applicable', 'confirmed', false]);
  // Fully confirmed counts may legitimately follow an unresolved report; with a tracked child and a boundary.
  r = await stopWith([{ descendants: { state: 'unresolved', boundary: 'runner' } },
    { descendants: { state: 'confirmed', boundary: 'runner', runnerManaged: { tracked: 2, confirmed: 2, unresolved: 0 } } }], { trackChild: true });
  assert.deepEqual([r.c.descendants.state, r.c.termination, r.c.reconciliation.required], ['confirmed', 'confirmed', false]);
  // A reported reconcile requirement is kept even when termination is confirmed.
  r = await stopWith([{ descendants: { state: 'not-applicable' }, reconcile: { required: true, command: 'aee session status', reason: 'side effects recorded' } }]);
  assert.deepEqual([r.c.termination, r.c.reconciliation.required, r.next[0].command], ['confirmed', true, 'aee session status']);
});

test('R1 correction: counts admitting unresolved descendants never yield confirmed termination', async () => {
  // Single report: not-applicable (or unobserved/confirmed) with unresolved or incomplete counts → unresolved.
  for (const runnerManaged of [{ tracked: 1, confirmed: 0, unresolved: 1 }, { tracked: 2, confirmed: 1, unresolved: 0 }]) {
    const { c } = await stopWith([{ descendants: { state: 'not-applicable', runnerManaged } }]);
    assert.deepEqual([c.descendants.state, c.termination, c.reconciliation.required], ['unresolved', 'unresolved', true], JSON.stringify(runnerManaged));
  }
  // After an unresolved report, counts that are present but not fully confirmed do not pass the guard.
  const r = await stopWith([{ descendants: { state: 'unresolved', boundary: 'runner' } },
    { descendants: { state: 'not-applicable', runnerManaged: { tracked: 1, confirmed: 0, unresolved: 1 } } }]);
  assert.deepEqual([r.c.descendants.state, r.c.termination], ['unresolved', 'unresolved']);
  const partial = await stopWith([{ descendants: { state: 'unobserved', boundary: 'runner' } },
    { descendants: { state: 'confirmed', boundary: 'runner', runnerManaged: { tracked: 3, confirmed: 2, unresolved: 0 } } }]);
  assert.equal(partial.c.termination, 'unresolved');
});
