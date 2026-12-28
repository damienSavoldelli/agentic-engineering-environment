// INT-09C.5 agent, workflow and mission service checks. Synthetic adapters and native
// mission files in an isolated temporary root; no provider session, network or owner
// configuration. The runner, session and mission helpers are the existing mechanisms.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listAgents, showAgent, validateAgents } from '../core/services/agent.mjs';
import { missionAdmit, missionBegin, missionClose, missionGate, missionOverride, missionStatus } from '../core/services/mission.mjs';
import { prepareWorkflow, resumeWorkflow, runWorkflow, showWorkflow, validateWorkflow } from '../core/services/workflow.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c5-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const iso = ms => new Date(ms).toISOString();
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function tree(dir) {
  const out = {};
  const walk = (path, rel) => {
    const s = lstatSync(path);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : ''];
    if (s.isDirectory()) for (const n of readdirSync(path).sort()) walk(join(path, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}
async function readOnly(fn) {
  const before = tree(BASE);
  const result = await fn();
  assert.equal(tree(BASE), before, 'read-only service changed the filesystem');
  return result;
}

const mission = (id, dependsOn = [], inputs = []) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt'], dependsOn, inputs, outputs: [`${id}.md`] });
function planFile(plan) {
  const file = join(fresh(), 'plan.json');
  writeFileSync(file, JSON.stringify(plan));
  return file;
}
const chain = () => ({ concurrency: 1, deadlineMs: 20000, timeoutMs: 5000, missions: [mission('a', [], ['input.md']), mission('b', ['a'])] });
function synthetic(cwd, calls, onCall = () => {}) {
  return { codex: async ({ mission: m }) => {
    calls.push(m.id);
    onCall(m);
    writeFileSync(join(cwd, m.outputs[0]), `${m.id}\n`);
    return { status: 'completed', summary: 'Synthetic', evidence: m.outputs };
  } };
}

test('agent services list, show and validate AEE roles read-only (C5-02, C5-11)', async () => {
  const listed = await readOnly(() => listAgents());
  assert.deepEqual(listed.agents.map(a => [a.role, a.valid]), [['explorer', true], ['executor', true], ['validator', true], ['reviewer', true]]);
  assert.ok(listed.agents.every(a => a.variants.generic.present && a.variants['claude-code'].present && a.variants.codex.present));
  const shown = showAgent({ role: 'validator' });
  assert.match(shown.contract, /# Validator/);
  assert.deepEqual([shown.variants['claude-code'].name, shown.variants.codex.name], ['aee-validator', 'aee-validator']);
  assert.equal(showAgent({ role: 'deployer' }).status, 'invalid');
  assert.equal(validateAgents().status, 'ok');
});

test('workflow validation reuses the runner rules and reports structure (C5-01, C5-03, C5-11, C5-12)', async () => {
  const file = planFile({ ...chain(), correction: { deliver: 'a', checks: ['b'], maxCycles: 1 } });
  const valid = await readOnly(() => validateWorkflow({ planFile: file }));
  assert.deepEqual([valid.status, valid.levels, valid.gates], ['valid', [['a'], ['b']], { deliver: 'a', checks: ['b'], maxCycles: 1 }]);
  const cyclic = { ...chain(), missions: [mission('a', ['b']), mission('b', ['a'])] };
  assert.equal(validateWorkflow({ planFile: planFile(cyclic) }).status, 'invalid');
  assert.equal(validateWorkflow({ planFile: planFile({ ...chain(), extra: true }) }).status, 'invalid');
  const paseo = { ...chain(), missions: [{ ...mission('a'), executionBackend: 'paseo', executionConfig: { url: 'ws://127.0.0.1:6767/ws', agentId: 'agent-1' } }] };
  assert.match(validateWorkflow({ planFile: planFile(paseo) }).capabilities.paseo.status, /fail-closed/);
  assert.equal(validateWorkflow({ planFile: 'plan.json' }).errors[0].code, 'plan-path-invalid');
  const link = join(fresh(), 'link.json');
  symlinkSync(file, link);
  assert.equal(validateWorkflow({ planFile: link }).errors[0].code, 'plan-unsafe');
  assert.doesNotMatch(JSON.stringify(validateWorkflow({ planFile: planFile(cyclic) })), new RegExp(escape(BASE)), 'no paths in errors');
});

test('show and prepare are read-only, require an explicit engine and expose blockers (C5-04, C5-06, C5-11)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'input.md'), 'v1\n');
  const file = planFile(chain());
  const shown = await readOnly(() => showWorkflow({ planFile: file, cwd }));
  assert.deepEqual([shown.session.state, shown.observed.journal, shown.engine], ['idle', 'absent', null]);
  const noEngine = await readOnly(() => prepareWorkflow({ planFile: file, cwd }));
  assert.equal(noEngine.status, 'blocked');
  assert.ok(noEngine.blockers.some(b => b.code === 'engine-required'));
  const ready = await readOnly(() => prepareWorkflow({ planFile: file, cwd, engine: 'programmatic' }));
  assert.deepEqual([ready.status, ready.run.providerContact], ['ready', true]);
  const effect = await prepareWorkflow({ planFile: file, cwd, engine: 'effect' });
  assert.ok(effect.blockers.some(b => b.code === 'experimental-required'));
  assert.ok((await prepareWorkflow({ planFile: file, cwd, engine: 'programmatic', requireGates: true })).blockers.some(b => b.code === 'gates-required'));
  const owned = fresh();
  mkdirSync(join(owned, '.orchestration'), { mode: 0o700 });
  writeFileSync(join(owned, '.orchestration/engine.json'), JSON.stringify({ engine: 'effect' }));
  assert.ok((await prepareWorkflow({ planFile: file, cwd: owned, engine: 'programmatic' })).blockers.some(b => b.code === 'engine-mismatch'));
  assert.equal((await runWorkflow({ planFile: file, cwd: owned, engine: 'programmatic', adapters: synthetic(owned, []) })).errors[0].code, 'engine-mismatch', 'no engine switch');
});

test('run verifies completion; resume reuses verified work and re-runs invalidated work (C5-02, C5-05, C5-09)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'input.md'), 'v1\n');
  const file = planFile(chain());
  const calls = [];
  assert.equal((await runWorkflow({ planFile: file, cwd, adapters: synthetic(cwd, calls) })).errors[0].code, 'engine-required');
  const first = await runWorkflow({ planFile: file, cwd, engine: 'programmatic', adapters: synthetic(cwd, calls) });
  assert.deepEqual([first.status, first.verified.completion, first.verified.closure.status, first.dispatched], ['completed', true, 'closed', true]);
  assert.deepEqual(calls, ['a', 'b']);
  const observed = await showWorkflow({ planFile: file, cwd });
  assert.deepEqual(observed.observed.missions, { a: 'journaled-result:completed', b: 'journaled-result:completed' });
  assert.equal(observed.engine, 'programmatic');
  const again = await resumeWorkflow({ planFile: file, cwd, engine: 'programmatic', adapters: synthetic(cwd, calls) });
  assert.equal(again.status, 'completed');
  assert.deepEqual(calls, ['a', 'b'], 'verified results reused, nothing repeated');
  writeFileSync(join(cwd, 'input.md'), 'v2\n');
  const changed = await resumeWorkflow({ planFile: file, cwd, engine: 'programmatic', adapters: synthetic(cwd, calls) });
  assert.equal(changed.status, 'completed');
  assert.deepEqual(calls, ['a', 'b', 'a', 'b'], 'changed input invalidates the mission and its dependant');
  assert.equal((await resumeWorkflow({ planFile: planFile(chain()), cwd: fresh(), engine: 'programmatic' })).errors[0].code, 'nothing-to-resume');
});

test('requested cancellation, effective interruption and resumability are distinct (C5-10)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'input.md'), 'v1\n');
  const file = planFile(chain());
  const calls = [];
  const controller = new AbortController();
  const stopped = await runWorkflow({ planFile: file, cwd, engine: 'programmatic', signal: controller.signal,
    adapters: synthetic(cwd, calls, m => { if (m.id === 'a') controller.abort(new Error('owner cancel')); }) });
  assert.deepEqual([stopped.status, stopped.cancellation.requested, stopped.cancellation.effectiveInterruption], ['interrupted', true, true]);
  assert.equal(stopped.verified.completion, false);
  assert.ok(stopped.resumable.session);
  assert.ok(!calls.includes('b'), 'no dispatch after cancellation');
  // An execution interrupted mid-flight is never assumed finished: resume is refused until
  // the session is reconciled (technical recovery belongs to the session domain, INT-09D2).
  assert.deepEqual([stopped.resumable.session, stopped.resumable.next], ['reconciliation-required', 'reconcile']);
  const resumed = await resumeWorkflow({ planFile: file, cwd, engine: 'programmatic', adapters: synthetic(cwd, calls) });
  assert.deepEqual([resumed.status, resumed.refusal, resumed.dispatched], ['refused', 'unreconciled execution of a plan mission', false]);
  assert.equal(resumed.cancellation.requested, false);
  assert.deepEqual(calls, ['a'], 'nothing repeated or dispatched while unreconciled');
});

function claudeStore(usedPercent, capturedAt) {
  const dir = fresh();
  mkdirSync(join(dir, 'aee-quota'), { mode: 0o700 });
  const snapshot = { provider: 'claude', source: 'native', capturedAt: iso(capturedAt), windows: { fiveHour: { usedPercent, resetsAt: iso(Date.now() + 3600e3) } } };
  writeFileSync(join(dir, 'aee-quota/claude.json'), JSON.stringify(snapshot), { mode: 0o600 });
  return { dir, store: join(dir, 'aee-quota/claude.json'), snapshot };
}
function budgetFile({ store, baseline, deadline = Date.now() + 600e3, ceiling = 20 }) {
  const file = join(fresh(), 'budget.json');
  writeFileSync(file, JSON.stringify({ policy: { deadline: iso(deadline), maxSnapshotAgeMs: 300000, snapshotSources: ['native'],
    timeReserveMs: { correction: 1000, validation: 1000, closure: 1000 }, correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling, reserve: { correction: 2, validation: 2, closure: 1 } } } },
    snapshotCommand: [process.execPath, join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', store], ...(baseline ? { baseline } : {}) }));
  return file;
}

test('budget admission is respected; refusals stop dispatch and cannot be bypassed (C5-06, C5-07)', async () => {
  const cwd = fresh();
  writeFileSync(join(cwd, 'input.md'), 'v1\n');
  const file = planFile(chain());
  const quota = claudeStore(95, Date.now() - 5e3);
  const budget = budgetFile({ store: quota.store, baseline: { ...quota.snapshot, windows: { fiveHour: { ...quota.snapshot.windows.fiveHour, usedPercent: 90 } } } });
  const prepared = await prepareWorkflow({ planFile: file, cwd, engine: 'programmatic', budgetFile: budget, claudeDir: quota.dir });
  assert.equal(prepared.status, 'blocked');
  assert.ok(prepared.blockers.some(b => b.code === 'budget-refused'));
  const calls = [];
  const refused = await runWorkflow({ planFile: file, cwd, engine: 'programmatic', budgetFile: budget, adapters: synthetic(cwd, calls) });
  assert.notEqual(refused.status, 'completed');
  assert.deepEqual(calls, [], 'refused admission never dispatches');
  assert.equal(refused.verified.completion, false);
  const okQuota = claudeStore(30, Date.now() - 5e3);
  const okBudget = budgetFile({ store: okQuota.store, baseline: { ...okQuota.snapshot, windows: { fiveHour: { ...okQuota.snapshot.windows.fiveHour, usedPercent: 25 } } } });
  const cwd2 = fresh();
  writeFileSync(join(cwd2, 'input.md'), 'v1\n');
  const admitted = await runWorkflow({ planFile: planFile(chain()), cwd: cwd2, engine: 'programmatic', budgetFile: okBudget, adapters: synthetic(cwd2, []) });
  assert.equal(admitted.status, 'completed');
});

test('Effect stays experimental and programmatic-only; unsupported paths are structured (C5-04, C5-12)', async () => {
  const cwd = fresh();
  const file = planFile({ concurrency: 1, deadlineMs: 10000, timeoutMs: 5000, missions: [mission('a')] });
  assert.equal((await runWorkflow({ planFile: file, cwd, engine: 'effect' })).errors[0].code, 'experimental-required');
  assert.equal((await runWorkflow({ planFile: file, cwd, engine: 'effect', experimental: true })).errors[0].code, 'effect-programmatic-only');
  assert.equal((await runWorkflow({ planFile: file, cwd, engine: 'paseo' })).errors[0].code, 'engine-required');
  assert.equal(lstatSync(join(cwd, '.orchestration'), { throwIfNoEntry: false }), undefined, 'refusals write nothing');
});

test('mission services preserve lifecycle semantics, mandatory refusals and authorization (C5-05, C5-07, C5-08, C5-13)', async () => {
  const quota = claudeStore(30, Date.now() - 5e3);
  const budget = budgetFile({ store: quota.store, baseline: quota.snapshot });
  const dir = join(fresh(), 'mission');
  const begun = await missionBegin({ dir, budgetFile: budget, task: 'synthetic', gates: ['validator'] });
  assert.deepEqual([begun.status, begun.task, begun.gates], ['begun', 'synthetic', ['validator']]);
  assert.equal((await missionBegin({ dir, budgetFile: budget })).status, 'refused', 'one mission per directory');
  const status = await readOnly(() => missionStatus({ dir }));
  assert.deepEqual([status.status, status.mission.task, status.mission.admissions, status.enforcement.mode], ['ok', 'synthetic', 0, 'unknown']);
  const admitted = await missionAdmit({ dir, phase: 'execution', snapshot: { ...quota.snapshot, capturedAt: iso(Date.now() - 1e3), windows: { fiveHour: { ...quota.snapshot.windows.fiveHour, usedPercent: 31 } } } });
  assert.deepEqual([admitted.status, admitted.recorded, admitted.mandatory], ['admitted', true, false]);
  const refused = await missionAdmit({ dir, phase: 'execution', snapshot: { ...quota.snapshot, capturedAt: iso(Date.now() - 1e3), limitReached: true } });
  assert.deepEqual([refused.status, refused.recorded, refused.mandatory], ['refused', true, true]);
  assert.ok(refused.decision.reasons.some(r => /limit reached/.test(r)));
  assert.equal((await missionStatus({ dir })).mission.admissions, 2, 'every decision recorded');
  assert.equal((await missionOverride({ dir, policy: {} })).errors[0].code, 'authorization-required');
  const gate = await missionGate({ dir, role: 'validator', verdict: 'pass', candidate: 'cand-1' });
  assert.equal(gate.status, 'refused', 'a pass without freeze evidence is refused');
  const closed = await missionClose({ dir, candidate: 'cand-1' });
  assert.equal(closed.status, 'blocked');
  const bad = await missionStatus({ dir: join(BASE, 'missing') });
  assert.notEqual(bad.status, 'ok');
  assert.doesNotMatch(JSON.stringify([bad, gate, refused]), new RegExp(escape(BASE)), 'no paths in results');
});

test('correction regressions: unverified completion, Effect resume, sanitization (C5-02, C5-12, C5-13)', async () => {
  const { outcome, sanitize } = await import('../core/services/workflow.mjs');
  assert.equal(sanitize(new Error("open '/Users/John Doe/secret/x.json' failed")), "open '<path>' failed");
  assert.equal(sanitize(new Error('bad path:/Users/x/y and =/tmp/z')), 'bad path:<path> and =<path>');
  assert.equal((await resumeWorkflow({ planFile: planFile(chain()), cwd: fresh(), engine: 'effect', experimental: true })).errors[0].code, 'engine-unsupported');
  // A completed run whose closure is not closed is never reported as completed.
  const unverified = outcome({ status: 'completed', missions: {}, pending: [], closure: { status: 'blocked', reasons: ['x'] } }, undefined);
  assert.deepEqual([unverified.status, unverified.verified.completion], ['completed-unverified', false]);
  const errored = outcome({ status: 'completed', missions: {}, pending: [], closure: { status: 'error' } }, undefined);
  assert.equal(errored.status, 'completed-unverified');
  assert.equal(outcome({ status: 'completed', missions: {}, pending: [], closure: { status: 'closed' } }, undefined).status, 'completed');
});

test('services add no engine, model or effort control (C5-01, C5-14)', () => {
  for (const name of ['agent.mjs', 'workflow.mjs', 'mission.mjs']) {
    const source = readFileSync(join(ROOT, 'core/services', name), 'utf8');
    assert.doesNotMatch(source, /setTimeout|setInterval|new Worker|\bmodel\s*:|reasoning_effort\s*:|effort\s*:/, name);
  }
});
