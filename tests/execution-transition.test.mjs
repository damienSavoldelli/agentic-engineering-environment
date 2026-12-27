// INT-09D2.1-R2: execution-evidence transition invariant, table-driven and in memory (no subprocess).
// Oracle written from the specification, independently of the implementation:
//   once evidence is uncertain (unresolved/unobserved), it may only become resolved through a `confirmed` report
//   with valid, strictly positive, internally consistent, fully confirmed counts covering the same named boundary
//   (and at least the previously tracked count). Everything else keeps the uncertainty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRegistry } from '../cli/registry.mjs';
import { runCli, transitionEvidence, validateExecutionEvidence } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';

const COUNTS = {
  absent: undefined,
  zero: { tracked: 0, confirmed: 0, unresolved: 0 },
  partial: { tracked: 2, confirmed: 1, unresolved: 1 },
  complete: { tracked: 2, confirmed: 2, unresolved: 0 },
  invalid: { tracked: 1, confirmed: 3, unresolved: 0 },
};
const PREVIOUS = {
  none: null,
  'unresolved@B': { state: 'unresolved', boundary: 'B' },
  'unobserved@B': { state: 'unobserved', boundary: 'B' },
  'unresolved@unnamed': { state: 'unresolved' },
  'confirmed@B': { state: 'confirmed', boundary: 'B', runnerManaged: COUNTS.complete },
  'not-applicable': { state: 'not-applicable' },
};
const BOUNDARY = { same: 'B', other: 'C', absent: undefined };
const report = (state, counts, boundary) => validateExecutionEvidence({ descendants: { state, ...(boundary ? { boundary } : {}), ...(counts !== undefined ? { runnerManaged: counts } : {}) } }).descendants;

// Expected single-report validation (first report).
function oracleFirst(state, countsKey, boundaryKey) {
  if (countsKey === 'invalid' || countsKey === 'partial') return 'unresolved'; // malformed or admitting unresolved
  if (state === 'confirmed') return countsKey === 'complete' || boundaryKey !== 'absent' ? 'confirmed' : 'unobserved';
  return state;
}
function oracle(prevKey, state, countsKey, boundaryKey) {
  const first = oracleFirst(state, countsKey, boundaryKey);
  const prev = PREVIOUS[prevKey];
  if (!prev || !['unresolved', 'unobserved'].includes(prev.state)) return first;
  if (['unresolved', 'unobserved'].includes(first)) return prev.state === 'unresolved' || first === 'unresolved' ? 'unresolved' : 'unobserved'; // strongest kept
  const resolves = first === 'confirmed' && countsKey === 'complete' && prev.boundary && BOUNDARY[boundaryKey] === prev.boundary;
  return resolves ? 'confirmed' : prev.state;
}

test('R2 transition matrix: previous × incoming × counts × boundary (360 cases)', () => {
  let cases = 0, forbidden = 0, legitimate = 0;
  for (const prevKey of Object.keys(PREVIOUS)) {
    for (const state of ['confirmed', 'not-applicable', 'unresolved', 'unobserved']) {
      for (const countsKey of Object.keys(COUNTS)) {
        for (const boundaryKey of Object.keys(BOUNDARY)) {
          const prev = PREVIOUS[prevKey] ? report(PREVIOUS[prevKey].state, PREVIOUS[prevKey].runnerManaged, PREVIOUS[prevKey].boundary) : null;
          const got = transitionEvidence(prev, report(state, COUNTS[countsKey], BOUNDARY[boundaryKey])).state;
          const want = oracle(prevKey, state, countsKey, boundaryKey);
          assert.equal(got, want, `${prevKey} + ${state}/${countsKey}/${boundaryKey}`);
          cases++;
          const uncertainBefore = prev && ['unresolved', 'unobserved'].includes(prev.state);
          if (uncertainBefore && ['unresolved', 'unobserved'].includes(got) && ['confirmed', 'not-applicable'].includes(state)) forbidden++;
          if (uncertainBefore && got === 'confirmed') legitimate++;
        }
      }
    }
  }
  assert.equal(cases, 360);
  assert.ok(forbidden > 0 && legitimate > 0, `forbidden ${forbidden}, legitimate ${legitimate}`);
  // Exactly the specified resolutions exist after uncertainty: confirmed + complete counts + same named boundary.
  assert.equal(legitimate, 2); // unresolved@B and unobserved@B
});

test('R2 coverage: positive complete counts must cover the previously tracked boundary size', () => {
  const prev = report('unresolved', { tracked: 3, confirmed: 1, unresolved: 2 }, 'B');
  assert.equal(transitionEvidence(prev, report('confirmed', { tracked: 2, confirmed: 2, unresolved: 0 }, 'B')).state, 'unresolved');
  assert.equal(transitionEvidence(prev, report('confirmed', { tracked: 3, confirmed: 3, unresolved: 0 }, 'B')).state, 'confirmed');
  assert.match(transitionEvidence(prev, report('not-applicable', undefined, undefined)).reason, /resolution rejected/);
});

// End to end through the dispatcher: forbidden promotions keep reconciliation mandatory; legitimate ones do not.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = JSON.parse(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8'));
async function stopWith(reports, { trackChild = false } = {}) {
  const raw = structuredClone(RAW);
  raw.domains.demo = { summary: 'Synthetic', stability: 'stable' };
  raw.commands.push({ path: ['demo', 'run'], summary: 'Run', owner: 'D0', availability: 'implemented', stability: 'stable', effect: 'read', provider: false, handler: 'demo.run' });
  const handlers = { ...HANDLERS, 'demo.run': { run: (_, c) => new Promise((_, reject) => {
    if (trackChild) c.track(Object.assign(new EventEmitter(), { pid: 0, exitCode: 0, signalCode: null, kill() {} }));
    c.signal.addEventListener('abort', () => { for (const r of reports) c.reportExecution(r); reject(new Error('stopped')); });
  }) } };
  const registry = validateRegistry(raw, { handlers });
  let out = '';
  const listeners = new Set();
  const t = setTimeout(() => listeners.forEach(l => l('SIGINT')), 30);
  await runCli(['--json', 'demo', 'run'], { registry, handlers, env: {}, cwd: ROOT, graceMs: 200, killMs: 100,
    onSignal: l => { listeners.add(l); return () => listeners.delete(l); }, io: { stdout: s => { out += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
  clearTimeout(t);
  return JSON.parse(out).error.details.cancellation;
}

test('R2 end to end: zero counts, not-applicable and uncovered boundaries never suppress reconciliation', async () => {
  const u = { descendants: { state: 'unresolved', boundary: 'runner' } };
  for (const incoming of [
    { descendants: { state: 'confirmed', boundary: 'runner', runnerManaged: COUNTS.zero } }, // the R1 residual
    { descendants: { state: 'not-applicable', runnerManaged: COUNTS.zero } },
    { descendants: { state: 'confirmed', boundary: 'other', runnerManaged: COUNTS.complete } },
    { descendants: { state: 'confirmed', boundary: 'runner' } },
  ]) {
    const c = await stopWith([u, incoming], { trackChild: true });
    assert.deepEqual([c.descendants.state, c.termination, c.reconciliation.required], ['unresolved', 'unresolved', true], JSON.stringify(incoming));
  }
  let c = await stopWith([u, { descendants: { state: 'confirmed', boundary: 'runner', runnerManaged: COUNTS.complete } }], { trackChild: true });
  assert.deepEqual([c.descendants.state, c.termination, c.reconciliation.required, c.descendants.source], ['confirmed', 'confirmed', false, 'handler-reported']);
  c = await stopWith([{ descendants: { state: 'not-applicable' } }]); // legitimate initial not-applicable, no boundary
  assert.deepEqual([c.descendants.state, c.termination], ['not-applicable', 'confirmed']);
});

// R2 correction: uncertainty accumulates across sequences of three or more reports.
const seq = reports => reports.reduce((prev, r) => transitionEvidence(prev, report(...r)), null);
test('R2 correction: intermediate uncertain reports never reset carried boundaries or tracked floor', () => {
  const C1 = { tracked: 1, confirmed: 1, unresolved: 0 };
  const cases = {
    'boundary switch': [['unresolved', undefined, 'runner'], ['unobserved', undefined, 'app-server'], ['confirmed', C1, 'app-server']],
    'boundary aliasing with counts': [['unresolved', { tracked: 5, confirmed: 0, unresolved: 5 }, 'A'], ['unresolved', undefined, 'B'], ['confirmed', C1, 'B']],
    'count lowering': [['unresolved', { tracked: 5, confirmed: 0, unresolved: 5 }, 'runner'], ['unresolved', { tracked: 1, confirmed: 0, unresolved: 1 }, 'runner'], ['confirmed', C1, 'runner']],
    'count laundering without counts': [['unresolved', { tracked: 5, confirmed: 0, unresolved: 5 }, 'A'], ['unobserved', undefined, 'A'], ['confirmed', C1, 'A']],
    'null boundary laundering': [['unobserved', undefined, undefined], ['unobserved', undefined, 'x'], ['confirmed', C1, 'x']],
  };
  for (const [name, reports] of Object.entries(cases)) {
    const d = seq(reports);
    assert.ok(['unresolved', 'unobserved'].includes(d.state), `${name}: ${d.state}`);
  }
  // Strongest state is kept; unresolved is never weakened to unobserved by a later report.
  assert.equal(seq([['unresolved', undefined, 'A'], ['unobserved', undefined, 'A']]).state, 'unresolved');
  // Legitimate resolution of the carried boundary at the carried floor.
  const ok5 = seq([['unresolved', { tracked: 5, confirmed: 0, unresolved: 5 }, 'A'], ['unobserved', undefined, 'A'], ['confirmed', { tracked: 5, confirmed: 5, unresolved: 0 }, 'A']]);
  assert.equal(ok5.state, 'confirmed');
});

test('R2 correction: a required reconciliation is never suppressed by a later report', async () => {
  const c = await stopWith([
    { descendants: { state: 'confirmed', boundary: 'A', runnerManaged: { tracked: 1, confirmed: 1, unresolved: 0 } }, reconcile: { required: true, command: 'aee session reconcile PLAN.json --mission m1 --failed', reason: 'recorded side effects' } },
    { descendants: { state: 'confirmed', boundary: 'A', runnerManaged: { tracked: 1, confirmed: 1, unresolved: 0 } } },
  ]);
  assert.deepEqual([c.termination, c.reconciliation.required, c.reconciliation.command], ['confirmed', true, 'aee session reconcile PLAN.json --mission m1 --failed']);
  // End to end: the R2 multi-report bypasses keep reconciliation mandatory.
  const e = await stopWith([{ descendants: { state: 'unresolved', boundary: 'A', runnerManaged: { tracked: 5, confirmed: 0, unresolved: 5 } } },
    { descendants: { state: 'unresolved', boundary: 'B' } }, { descendants: { state: 'confirmed', boundary: 'B', runnerManaged: { tracked: 1, confirmed: 1, unresolved: 0 } } }], { trackChild: true });
  assert.deepEqual([e.descendants.state, e.termination, e.reconciliation.required], ['unresolved', 'unresolved', true]);
});
