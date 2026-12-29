import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideDelegation, measureDecision, compareDelegation, toRunnerPlan, validateTask, GATE_ROLES } from '../core/delegation-plan.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtures = JSON.parse(await readFile(path.join(root, 'tests/fixtures/delegation/scenarios.json'), 'utf8'));
const scenario = (id, patch = {}) => {
  const { id: sid, budget, concurrency, items, mandatoryControls, verificationPlan } = structuredClone(fixtures.scenarios.find(s => s.id === id));
  return { id: sid, budget, concurrency, items, ...(mandatoryControls ? { mandatoryControls } : {}), ...(verificationPlan ? { verificationPlan } : {}), ...patch };
};
const ids = (decision, role) => decision.missions.filter(m => !role || m.role === role).map(m => m.id);

test('simple task: direct execution, deterministic operation not delegated, no agent', () => {
  const d = decideDelegation(scenario('simple'));
  assert.equal(d.mode, 'direct');
  assert.deepEqual(d.missions, []);
  assert.deepEqual(d.direct.map(x => x.id), ['fix-typo']);
  assert.deepEqual(d.operations.map(x => x.id), ['check-links']);
  assert.deepEqual(d.gates, []);
  assert.throws(() => toRunnerPlan(d, { adapter: 'claude' }), /nothing to dispatch/);
});

test('dependent task: sequential delegation, exploration before its executor, gates after the single sink', () => {
  const d = decideDelegation(scenario('dependent'));
  assert.equal(d.mode, 'sequential');
  assert.deepEqual(ids(d), ['explore-1', 'parser', 'wire-cli', 'validator', 'reviewer']);
  const by = Object.fromEntries(d.missions.map(m => [m.id, m]));
  assert.deepEqual(by.parser.dependsOn, ['explore-1']);
  assert.deepEqual(by['wire-cli'].dependsOn, ['parser']);
  for (const g of GATE_ROLES) {
    assert.deepEqual(by[g].dependsOn, ['wire-cli']);
    assert.equal(by[g].context, 'fresh');
    assert.equal(by[g].peerReports, 'none');
    assert.equal(by[g].admission, 'validation');
  }
  assert.equal(by.validator.stage, by.reviewer.stage, 'independent gates are peers, neither waits for the other');
  for (const m of d.missions) {
    assert.ok(m.objective && m.scope && m.inputs && m.deliverables.length && m.acceptance.length && m.stopConditions.length);
    assert.equal(m.permissions, 'inherited-native; no expansion');
    assert.match(m.instructions, /referenced, not embedded/);
  }
  const plan = toRunnerPlan(d, { adapter: 'claude' });
  assert.deepEqual(plan.correction, { deliver: 'wire-cli', checks: ['validator', 'reviewer'], maxCycles: 1 });
  assert.ok(plan.missions.every(m => !('model' in m) && !('reasoning_effort' in m)));
});

test('independent tasks: parallel delegation, duplicate questions merged, qualified evidence reused', () => {
  const d = decideDelegation(scenario('independent'));
  assert.equal(d.mode, 'parallel');
  assert.deepEqual(ids(d, 'explorer'), ['explore-1']);
  assert.deepEqual(d.missions.find(m => m.id === 'explore-1').serves, ['docs', 'tests']);
  assert.deepEqual(d.avoided, { deterministicNotDelegated: 0, directNotDelegated: 0, duplicateExplorationsMerged: 1, explorationsAvoidedByEvidence: 1 });
  assert.deepEqual(d.missions.find(m => m.id === 'types').dependsOn, []);
  assert.deepEqual(d.serialization, []);
});

test('higher-risk task: gates added without being declared, G.3 plan referenced, model advice never applied', () => {
  const task = scenario('higher-risk');
  assert.equal(task.mandatoryControls, undefined);
  const d = decideDelegation(task);
  assert.deepEqual(d.gates.map(g => g.role), ['validator', 'reviewer']);
  for (const g of ['validator', 'reviewer']) assert.deepEqual(d.missions.find(m => m.id === g).inputs, [task.verificationPlan]);
  assert.equal(d.modelGovernance.selectedBy, 'owner');
  assert.equal(d.modelGovernance.automaticChange, false);
  assert.match(d.modelGovernance.recommendations[0], /advisory, not applied/);
  assert.ok(d.missions.every(m => !('model' in m) && !('effort' in m)));
});

test('hybrid task: overlapping scopes serialized, small work direct, operations native, runner projection refused', () => {
  const d = decideDelegation(scenario('hybrid'));
  assert.equal(d.mode, 'hybrid');
  assert.deepEqual(d.serialization, [{ before: 'engine', after: 'engine-io', reason: 'overlapping scope: one owner at a time' }]);
  assert.deepEqual(d.direct.map(x => x.id), ['changelog']);
  assert.deepEqual(d.operations.map(x => x.id), ['inventory']);
  assert.equal(measureDecision(d, scenario('hybrid')).parallelScopeConflicts, 0);
  assert.throws(() => toRunnerPlan(d, { adapter: 'codex' }), /run natively/);
});

test('conservative fallback never removes mandatory gates', () => {
  const unknown = decideDelegation(scenario('dependent', { budget: { admission: 'unknown' } }));
  assert.equal(unknown.mode, 'direct');
  assert.deepEqual(ids(unknown), ['validator', 'reviewer']);
  assert.ok(unknown.fallback.some(f => /conservative direct execution/.test(f)));

  const constrained = decideDelegation(scenario('independent', { budget: { admission: 'constrained' } }));
  assert.equal(constrained.mode, 'sequential');
  assert.deepEqual(constrained.serialization.map(s => s.reason), ['budget constrained', 'budget constrained', 'budget constrained']);

  const single = decideDelegation(scenario('independent', { concurrency: 1 }));
  assert.equal(single.mode, 'sequential');

  const refused = decideDelegation(scenario('higher-risk', { budget: { admission: 'refused', reason: 'weekly reserve' } }));
  assert.equal(refused.mode, 'stopped');
  assert.deepEqual(refused.missions, []);
  assert.deepEqual(refused.gates.map(g => [g.role, g.status]), [['validator', 'not-started'], ['reviewer', 'not-started']]);
  assert.equal(measureDecision(refused, scenario('higher-risk')).mandatoryControls.preserved, true);

  for (const s of fixtures.scenarios) for (const admission of ['admitted', 'constrained', 'unknown']) {
    const task = scenario(s.id, { budget: { admission } });
    const needs = new Set([...(task.mandatoryControls ?? []), ...(task.items.some(it => (it.risk ?? 'low') !== 'low') ? GATE_ROLES : [])]);
    const d = decideDelegation(task);
    assert.deepEqual(ids(d).filter(id => GATE_ROLES.includes(id)).sort(), [...needs].sort(), `${s.id}/${admission}`);
    assert.equal(measureDecision(d, task).dependencyCorrect, true, `${s.id}/${admission}`);
  }
});

test('owner-exclusive model/effort fields and ambiguous tasks are rejected', () => {
  assert.throws(() => decideDelegation(scenario('simple', { model: 'x' })), /owner exclusively selects/);
  const nested = scenario('simple');
  nested.items[0].reasoning_effort = 'high';
  assert.throws(() => decideDelegation(nested), /owner exclusively selects/);
  const cycle = scenario('dependent');
  cycle.items[0].dependsOn = ['wire-cli'];
  assert.throws(() => validateTask(cycle), /dependency cycle/);
  const unknownDep = scenario('simple');
  unknownDep.items[0].dependsOn = ['missing'];
  assert.throws(() => validateTask(unknownDep), /unknown dependency/);
  const shared = scenario('independent');
  shared.items[1].outputs = ['docs/quota/'];
  assert.throws(() => validateTask(shared), /distinct, non-nested outputs/);
  assert.throws(() => validateTask(scenario('simple', { budget: { admission: 'maybe' } })), /budget.admission/);
});

test('decisions and measurements are deterministic and never claim savings without measurement', () => {
  for (const s of fixtures.scenarios) {
    const a = compareDelegation(scenario(s.id));
    assert.deepEqual(a, compareDelegation(scenario(s.id)));
    assert.equal(a.basis, 'simulated');
    assert.match(a.proportionate.note, /no token, quota, time or financial saving/);
    assert.ok(a.proportionate.delegatedMissions <= a.naive.delegatedMissions);
    assert.ok(a.proportionate.coordinationOperations <= a.naive.coordinationOperations);
    assert.equal(a.proportionate.parallelScopeConflicts, 0);
  }
});

async function runReal(t, task, strategy) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'aee-delegation-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const decision = decideDelegation(task, { strategy });
  const plan = toRunnerPlan(decision, { adapter: 'claude', deadlineMs: 20000, timeoutMs: 10000 });
  for (const file of new Set(plan.missions.flatMap(m => m.inputs))) {
    await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
    await writeFile(path.join(cwd, file), '{}\n');
  }
  // INT-09G.6: the runner now delivers and binds the verification plan at check dispatch, so the fixture's
  // placeholder fingerprint is rebound to the placeholder file written here (drift refusal: final-convergence).
  if (plan.verificationPlan) plan.verificationPlan = { ...plan.verificationPlan, sha256: createHash('sha256').update('{}\n').digest('hex') };
  const events = [];
  let active = 0, peak = 0;
  const stub = async ({ mission, prompt }) => {
    const envelope = JSON.parse(prompt);
    active++; peak = Math.max(peak, active);
    events.push({ id: mission.id, at: 'start', t: events.length, envelope });
    await new Promise(resolve => setTimeout(resolve, 5));
    for (const out of mission.outputs) {
      await mkdir(path.dirname(path.join(cwd, out)), { recursive: true });
      await writeFile(path.join(cwd, out), `Synthetic ${mission.id}.\n`);
    }
    events.push({ id: mission.id, at: 'end', t: events.length });
    active--;
    return { status: 'completed', summary: 'Synthetic stub result', evidence: mission.outputs };
  };
  const report = await orchestrate(plan, { cwd, adapters: { claude: stub }, requireGates: GATE_ROLES.some(g => plan.missions.some(m => m.id === g)) });
  return { decision, plan, report, events, peak };
}

test('real runner execution (stub adapters): dispatch count, dependency order and gate independence', async t => {
  for (const id of ['dependent', 'independent', 'higher-risk']) {
    const { plan, report, events, peak } = await runReal(t, scenario(id));
    assert.equal(report.status, 'completed', id);
    const starts = events.filter(e => e.at === 'start');
    assert.equal(starts.length, plan.missions.length, `${id}: one dispatch per mission, no duplicate execution`);
    const index = (mid, at) => events.find(e => e.id === mid && e.at === at).t;
    for (const m of plan.missions) for (const dep of m.dependsOn) assert.ok(index(dep, 'end') < index(m.id, 'start'), `${id}: ${dep} before ${m.id}`);
    assert.ok(peak <= plan.concurrency);
    const gates = starts.filter(e => GATE_ROLES.includes(e.id)).map(e => e.envelope);
    if (gates.length) {
      assert.deepEqual(gates[0].candidateEvidence, gates[1].candidateEvidence);
      for (const g of gates) assert.ok(!JSON.stringify(g.dependencyResults).includes('validator') && !JSON.stringify(g.dependencyResults).includes('reviewer'));
    }
  }
  const lean = await runReal(t, scenario('independent'));
  const naive = await runReal(t, scenario('independent'), 'delegate-all');
  assert.equal(lean.events.filter(e => e.at === 'start').length, 4);
  assert.equal(naive.events.filter(e => e.at === 'start').length, 6);
});

// Correction cycle 1: regressions for independent gate findings on freeze int09g2-c1.
const item = (id, patch = {}) => ({ id, objective: `Work ${id}`, kind: 'reasoning', size: 'large', dependsOn: [], outputs: [`${id}/out.md`], ...patch });
const bare = (items, patch = {}) => ({ id: 'probe', budget: { admission: 'admitted' }, concurrency: 3, items, ...patch });

test('overlap with principal-direct work or operations is serialized and measured', () => {
  for (const kind of ['reasoning', 'deterministic']) {
    const task = bare([item('a', { scope: ['core/engine/'], outputs: ['core/engine/index.mjs'] }),
      item('b', { kind, size: 'small', outputs: ['core/engine/README.md'] })]);
    const d = decideDelegation(task);
    assert.deepEqual(d.serialization, [{ before: 'a', after: 'b', reason: 'overlapping scope: one owner at a time' }], kind);
    const m = measureDecision(d, task);
    assert.equal(m.parallelScopeConflicts, 0);
    assert.equal(m.dependencyCorrect, true);
    assert.equal(measureDecision(decideDelegation(task, { strategy: 'delegate-all' }), task).parallelScopeConflicts, 1, 'comparator still reveals the conflict');
  }
});

test('outputs outside a declared scope count for overlap', () => {
  const task = bare([item('a', { scope: ['core/a/'], outputs: ['core/b/x.mjs'] }), item('b', { scope: ['core/b/'], outputs: ['core/b/y.mjs'] })]);
  const d = decideDelegation(task);
  assert.equal(d.mode, 'sequential');
  assert.deepEqual(d.serialization.map(s => [s.before, s.after]), [['a', 'b']]);
});

test('runner correction is routed only to a deliver that integrates every executor', () => {
  const unrelated = decideDelegation(bare([item('a'), item('b')], { concurrency: 1, mandatoryControls: ['validator'] }));
  assert.throws(() => toRunnerPlan(unrelated, { adapter: 'claude' }), /does not integrate a/);
  const integrated = decideDelegation(bare([item('a'), item('b'), item('join', { dependsOn: ['a', 'b'] })], { mandatoryControls: ['validator'] }));
  assert.equal(toRunnerPlan(integrated, { adapter: 'claude' }).correction.deliver, 'join');
});

test('mode, accounting and measurement edge cases', () => {
  const ops = decideDelegation(bare([item('a'), item('b'), item('gen', { kind: 'deterministic', size: 'small' })]));
  assert.equal(ops.mode, 'hybrid', 'delegated work plus native operations');
  const stopped = scenario('dependent', { budget: { admission: 'refused' } });
  assert.equal(measureDecision(decideDelegation(stopped), stopped).dependencyCorrect, null);
  const partial = decideDelegation(bare([item('a', { question: 'Where?', evidence: 'partial' }), item('b', { size: 'small', question: 'Why?', evidence: 'qualified' })]));
  assert.equal(partial.avoided.explorationsAvoidedByEvidence, 0, 'partial evidence and direct items are not counted as avoided exploration');
  const merged = decideDelegation(bare([item('a', { scope: ['x/'], outputs: ['x/o.md'], question: 'Q?', evidence: 'missing' }),
    item('b', { scope: ['y/'], outputs: ['y/o.md'], question: 'q?', evidence: 'missing' })]));
  assert.deepEqual(merged.missions.find(m => m.id === 'explore-1').scope, ['x/', 'y/']);
});
