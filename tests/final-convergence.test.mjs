// INT-09G.6 final convergence: G.1 context handoffs, G.3 verification plans and G.4 recorded admission
// as INT-09G.2 delegation inputs, the `workflow plan` CLI and the runner verificationPlan contract.
// Deterministic fixtures: real G.3 planner output, real G.1 packets/handoffs, real native G.4 begin/admit
// journals over a synthetic Claude store, and the real programmatic runner with in-process stub adapters.
// No model, provider, network or quota contact.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planVerification } from '../core/verification-plan.mjs';
import { admissionFromDecisions, bindRunnerContext, deriveDelegationTask, evidenceFromPlan, inputsFromContext, isGateViewPlan } from '../core/delegation-inputs.mjs';
import { runEffectWorkflow } from '../orchestration/effect/workflow.mjs';
import { decideDelegation, toRunnerPlan } from '../core/delegation-plan.mjs';
import { validateMissionPlan } from '../core/mission-policy.mjs';
import { buildContextHandoff, buildRoleContext, inventoryContext, verifyContextHandoff } from '../core/services/context.mjs';
import { planDelegation } from '../core/services/workflow.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { runCli } from '../cli/run.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { HANDLERS } from '../cli/handlers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sha = text => createHash('sha256').update(text).digest('hex');
const ENV = { node: process.versions.node, platform: process.platform, arch: process.arch };
const NOW = Date.parse('2026-12-28T12:00:00Z');
const iso = t => new Date(t).toISOString();
const REGISTRY = loadRegistry({ handlers: HANDLERS });

function workspace(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-g6-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const put = (dir, file, text) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text); return { path: file, sha256: sha(text) }; };
const item = (id, patch = {}) => ({ id, objective: `Work ${id}`, kind: 'reasoning', size: 'large', dependsOn: [], outputs: [`${id}/out.md`], ...patch });

// Real G.3 planner: AC-A reusable, AC-B affected (lib/b.js changed), AC-C uncovered; structural evidence is mandatory.
function verification({ gateView = true, executed } = {}) {
  const files = new Map([['lib/a.js', sha('a')], ['lib/b.js', sha('b2')]]);
  const manifest = { kind: 'aee.verification.manifest', version: 1, candidate: 'cand-1',
    criteria: [{ id: 'AC-A', class: 'mandatory' }, { id: 'AC-B', class: 'mandatory' }, { id: 'AC-C', class: 'mandatory' }],
    evidence: [
      { id: 'e-a', kind: 'test', covers: ['AC-A'], result: 'pass', inputs: [{ path: 'lib/a.js', sha256: sha('a') }] },
      { id: 'e-b', kind: 'test', covers: ['AC-B'], result: 'pass', inputs: [{ path: 'lib/b.js', sha256: sha('b1') }] },
      { id: 'e-s', kind: 'structural', covers: ['AC-A'], result: 'pass', inputs: [{ path: 'lib/a.js', sha256: sha('a') }] },
    ], ...(executed ? { executed } : {}) };
  return planVerification(manifest, { files, changes: new Map(), environment: ENV, now: NOW }, { gateView });
}

test('G.3 → G.2: evidence derives from planner criterion states; reuse never removes gates', () => {
  const plan = verification();
  assert.ok(isGateViewPlan(plan));
  assert.equal(evidenceFromPlan(plan, ['AC-A']), 'qualified');
  assert.equal(evidenceFromPlan(plan, ['AC-A', 'AC-B']), 'partial', 'affected evidence is not reusable');
  assert.equal(evidenceFromPlan(plan, ['AC-C']), 'missing');
  assert.equal(evidenceFromPlan(plan, ['AC-A', 'AC-C']), 'missing', 'weakest state wins');
  assert.ok(plan.activities.required.some(a => a.reasons.includes('mandatory control: never satisfied by reuse')), 'structural check still required');
  assert.throws(() => evidenceFromPlan(plan, ['AC-X']), /not in the verification plan/);
  assert.throws(() => evidenceFromPlan(verification({ executed: [{ activity: 'e-a', result: 'pass' }], gateView: false }), ['AC-A']), /gate-view/);
  const ref = { path: '.aee/plan.json', sha256: sha('plan') };
  const { task, derivation } = deriveDelegationTask({ id: 't', mandatoryControls: ['validator', 'reviewer'], concurrency: 2, items: [
    item('a', { criteria: ['AC-A'], question: 'Where is a?' }), item('b', { criteria: ['AC-B'], question: 'Where is b?' })] },
  { plan, planRef: ref, admission: { admission: 'admitted', reason: 'execution admitted' } });
  assert.deepEqual(derivation.evidence, { a: { criteria: ['AC-A'], evidence: 'qualified' }, b: { criteria: ['AC-B'], evidence: 'partial' } });
  const d = decideDelegation(task);
  assert.deepEqual(d.gates.map(g => [g.role, g.verificationPlan]), [['validator', ref], ['reviewer', ref]]);
  assert.equal(d.missions.filter(m => m.role === 'explorer').length, 0, 'qualified/partial evidence: no separate exploration');
  assert.throws(() => deriveDelegationTask({ id: 't', items: [item('a', { criteria: ['AC-A'], evidence: 'qualified' })] }, { plan, planRef: ref, admission: { admission: 'admitted', reason: '' } }), /derived/);
});

const decision = (phase, admit, patch = {}) => ({ decision: { admit, phase, reasons: admit ? [] : ['fiveHour: execution hard budget exhausted (9/9)'], source: 'native',
  windows: { fiveHour: { thresholdMode: 'estimate', hardThreshold: 9, consumed: 1, threshold: 4 } }, governance: { schemaVersion: 2, budgetMode: 'advisory' },
  warnings: [], at: iso(NOW - 1000), ...patch } });

test('G.4 → G.2: recorded decisions map to admitted, constrained, unknown and refused without re-evaluation', () => {
  const at = { phase: 'execution', now: NOW, maxAgeMs: 900000 };
  assert.equal(admissionFromDecisions([], at).admission, 'unknown');
  assert.equal(admissionFromDecisions([decision('execution', true)], at).admission, 'admitted');
  assert.equal(admissionFromDecisions([decision('execution', true, { at: iso(NOW - 900001) })], at).admission, 'unknown', 'stale decision');
  assert.equal(admissionFromDecisions([decision('validation', true)], at).admission, 'unknown', 'other phase only');
  const later = admissionFromDecisions([decision('execution', true), decision('validation', false)], at);
  assert.equal(later.admission, 'refused', 'a newer refusal stops dependent work');
  assert.equal(admissionFromDecisions([decision('execution', true, { warnings: ['weekly: execution budget exhausted (1/1)'] })], at).admission, 'constrained', 'advisory warning');
  const strict = w => decision('execution', true, { governance: undefined, windows: { weekly: { threshold: 4, consumed: w } } });
  assert.equal(admissionFromDecisions([strict(3)], at).admission, 'constrained', 'strict: next whole point refuses');
  assert.equal(admissionFromDecisions([strict(2)], at).admission, 'admitted');
  assert.equal(admissionFromDecisions([strict(2)], at).budgetMode, 'strict');
  assert.equal(admissionFromDecisions([decision('execution', true, { windows: { fiveHour: { thresholdMode: 'estimate', hardThreshold: 9, consumed: 8, threshold: 4 } } })], at).admission,
    'constrained', 'hard ceiling headroom exhausted');
  assert.equal(admissionFromDecisions([decision('execution', true, { windows: { fiveHour: { thresholdMode: 'estimate', hardThreshold: 9, consumed: 1, used: 86, providerUsedExclusiveLimit: 87 } } })], at).admission,
    'constrained', 'provider-capacity reserve headroom exhausted');
  const stopped = decideDelegation({ id: 's', mandatoryControls: ['validator'], budget: { admission: later.admission, reason: later.reason }, items: [item('a')] });
  assert.equal(stopped.mode, 'stopped');
  assert.deepEqual(stopped.missions, []);
  assert.equal(stopped.gates[0].status, 'not-started');
});

async function context(t, dir, { expiresAt = iso(NOW + 3600e3), role = 'Executor' } = {}) {
  put(dir, 'AGENTS.md', '# Rules\nNever bypass approvals.\n');
  put(dir, 'SECURITY.md', '# Security\nNo secrets.\n');
  const input = put(dir, 'lib/a.js', 'a');
  const candidate = put(dir, 'cand/manifest.json', '{}\n');
  const inventory = await inventoryContext({ directory: dir, sources: [
    { id: 'project', path: 'AGENTS.md', authority: 'project', scope: 'repository', applicability: 'mission', roles: ['Executor', 'Validator'], kind: 'instruction', origin: 'owner' },
    { id: 'security', path: 'SECURITY.md', authority: 'project', scope: 'repository', applicability: 'mission', roles: ['Executor', 'Validator'], kind: 'security', origin: 'owner' },
    { id: 'input-a', path: 'lib/a.js', authority: 'mission', scope: 'lib', applicability: 'mission', roles: ['Executor', 'Validator'], kind: 'input', origin: 'owner' }] });
  const packet = buildRoleContext({ inventory, role, session: 'synthetic-session' });
  const handoff = buildContextHandoff({ packet, mission: { id: 'a', prompt: 'Work a', acceptance: ['Done'], outputs: ['a/out.md'] },
    candidate: { id: 'cand', evidence: [candidate] }, remainingWork: ['Work a'], stoppingConditions: ['acceptance met'], createdAt: iso(NOW - 1000), expiresAt });
  return { packet, handoff, input, packetRef: put(dir, '.aee/ctx/packet.json', JSON.stringify(packet)), handoffRef: put(dir, '.aee/ctx/handoff.json', JSON.stringify(handoff)) };
}

test('G.1 → G.2: verified handoffs become bounded references; drift, expiry and wrong role refuse', async t => {
  const dir = workspace(t);
  const c = await context(t, dir);
  assert.equal(c.packet.entries.find(e => e.id === 'security').representation, 'inline', 'mandatory security content stays inline');
  const verified = await verifyContextHandoff({ directory: dir, packet: c.packet, handoff: c.handoff, now: iso(NOW) });
  assert.equal(verified, true);
  const r = inputsFromContext({ verified, ...c, inputs: [c.input, { path: 'lib/extra.js', sha256: sha('x') }] });
  assert.deepEqual(r.inputs.map(i => i.path), ['.aee/ctx/packet.json', '.aee/ctx/handoff.json', 'AGENTS.md', 'SECURITY.md', 'lib/a.js', 'cand/manifest.json', 'lib/extra.js'],
    'carried evidence stays a runner input (dispatch and reuse fingerprints)');
  assert.equal(r.duplicates, 1, 'an exact duplicate reference is merged once');
  assert.throws(() => inputsFromContext({ verified, ...c, inputs: [{ path: 'lib/a.js', sha256: sha('other') }] }), /conflicts/);
  assert.throws(() => inputsFromContext({ verified: false, ...c }), /failed verification/);
  assert.equal(await verifyContextHandoff({ directory: dir, packet: c.packet, handoff: c.handoff, now: iso(NOW + 3600e3) }), false, 'expired');
  put(dir, 'lib/a.js', 'changed');
  assert.equal(await verifyContextHandoff({ directory: dir, packet: c.packet, handoff: c.handoff, now: iso(NOW) }), false, 'input drift');
  const v = await context(t, workspace(t), { role: 'Validator' });
  assert.throws(() => inputsFromContext({ verified: true, ...v }), /Executor/);
});

test('runner verificationPlan: fed to independent checks only, bound at dispatch, drift refuses the checks', async t => {
  const dir = workspace(t);
  const planRef = put(dir, '.aee/verification.json', JSON.stringify(verification()));
  const task = { id: 'gated', mandatoryControls: ['validator', 'reviewer'], concurrency: 2, budget: { admission: 'admitted' }, verificationPlan: planRef,
    items: [item('a'), item('b'), item('integrate', { dependsOn: ['a', 'b'] })] };
  const runnerPlan = toRunnerPlan(decideDelegation(task), { adapter: 'claude', deadlineMs: 20000, timeoutMs: 10000 });
  assert.deepEqual(runnerPlan.verificationPlan, planRef);
  const { verificationPlan, ...withoutCorrection } = runnerPlan;
  assert.throws(() => validateMissionPlan({ ...withoutCorrection, correction: undefined, verificationPlan }), /verification plan/);
  assert.throws(() => validateMissionPlan({ ...runnerPlan, missions: runnerPlan.missions.map(m => m.id === 'validator' ? { ...m, inputs: [] } : m) }), /verification plan/);
  const run = async () => {
    const envelopes = new Map();
    const stub = async ({ mission, prompt }) => {
      envelopes.set(mission.id, JSON.parse(prompt));
      for (const out of mission.outputs) put(dir, out, `Synthetic ${mission.id}.\n`);
      return { status: 'completed', summary: 'Synthetic stub result', evidence: mission.outputs };
    };
    const report = await orchestrate(runnerPlan, { cwd: dir, journalDir: `.orchestration-${envelopes.size}-${Date.now()}`, adapters: { claude: stub }, requireGates: true });
    return { report, envelopes };
  };
  const ok = await run();
  assert.equal(ok.report.status, 'completed');
  for (const id of ['validator', 'reviewer']) assert.deepEqual(ok.envelopes.get(id).verificationPlan, planRef, `${id} receives the reference`);
  for (const id of ['a', 'b', 'integrate']) assert.equal(ok.envelopes.get(id).verificationPlan, undefined, `${id} does not`);
  put(dir, '.aee/verification.json', JSON.stringify({ ...verification(), candidate: 'tampered' }));
  const drift = await run();
  assert.notEqual(drift.report.status, 'completed', 'changed verification plan never reaches a check');
  assert.ok(!drift.envelopes.has('validator') && !drift.envelopes.has('reviewer'));
});

// Native G.4 mission over a synthetic Claude store: real begin/admit journals, no provider contact.
function nativeMission(t, dir, { mode = 'advisory' } = {}) {
  const store = path.join(dir, '.aee/store/claude.json');
  const resetsAt = iso(Date.now() + 3600e3);
  const write = used => { mkdirSync(path.dirname(store), { recursive: true, mode: 0o700 }); writeFileSync(store, JSON.stringify({ provider: 'claude', source: 'native', capturedAt: iso(Date.now() - 1000),
    windows: { fiveHour: { usedPercent: used, resetsAt } } }), { mode: 0o600 }); };
  write(10);
  const budget = path.join(dir, '.aee/budget.json');
  writeFileSync(budget, JSON.stringify({ policy: { schemaVersion: 2, budgetMode: mode, deadline: null, timeReserveMs: { correction: 0, validation: 0, closure: 0 },
    maxSnapshotAgeMs: 900000, snapshotSources: ['native'], correction: { maxCycles: 2 },
    windows: { fiveHour: { ceiling: 6, hardCeiling: 9, reserve: { correction: 1, validation: 1, closure: 1 }, basis: 'consumed-since-baseline' } } },
  snapshotCommand: [process.execPath, path.join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', store] }));
  const state = path.join(dir, '.aee/state');
  const native = (...args) => { try { execFileSync(process.execPath, [path.join(ROOT, "orchestration/native/mission.mjs"), ...args, "--dir", state], { stdio: "pipe" }); return 0; } catch (e) { if (process.env.G6_DEBUG) console.error(String(e.stdout), String(e.stderr)); return e.status; } };
  assert.equal(native('begin', '--budget', budget, '--task', 'synthetic'), 0);
  return { state, admit: used => { write(used); return native('admit', '--phase', 'execution'); } };
}

async function aee(argv, cwd) {
  let stdout = '';
  const code = await runCli(argv, { registry: REGISTRY, handlers: HANDLERS, env: {}, cwd,
    io: { stdout: s => { stdout += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
  return { code, data: (() => { try { return JSON.parse(stdout).data; } catch { return null; } })() };
}

test('workflow plan CLI: integrated scenarios over recorded admission, G.3 plan and G.1 handoff', async t => {
  const dir = workspace(t);
  const m = nativeMission(t, dir);
  const spec = (name, body) => { const f = path.join(dir, `.aee/${name}.json`); writeFileSync(f, JSON.stringify(body)); return f; };
  put(dir, '.aee/verification.json', JSON.stringify(verification()));
  const plan = argv => aee(['workflow', 'plan', ...argv, '--dir', '.aee/state', '--json'], dir);

  const simple = spec('simple', { id: 'simple', items: [item('fix', { size: 'small' }), item('fmt', { kind: 'deterministic', dependsOn: ['fix'], outputs: ['fmt.log'] })] });
  assert.equal((await plan([simple])).data.decision.budget, 'unknown', 'no execution admission recorded yet');
  assert.equal(m.admit(10), 0);
  let r = await plan([simple, '--harness', 'claude-code']);
  assert.equal(r.code, 0);
  assert.equal(r.data.decision.mode, 'direct');
  assert.equal(r.data.decision.budget, 'admitted');
  assert.equal(r.data.runner.projectable, false);
  assert.match(r.data.execution, /^planned only/);

  const dependent = spec('dependent', { id: 'dependent', concurrency: 2, mandatoryControls: ['validator', 'reviewer'],
    items: [item('a', { criteria: ['AC-B'] }), item('b', { dependsOn: ['a'] })] });
  r = await plan([dependent, '--verification-plan', '.aee/verification.json', '--harness', 'claude-code']);
  assert.equal(r.data.decision.mode, 'sequential');
  assert.equal(r.data.derivation.evidence.a.evidence, 'partial');
  assert.equal(r.data.runner.projectable, true);
  assert.deepEqual(r.data.runner.plan.verificationPlan, r.data.derivation.verificationPlan);
  assert.equal(r.data.runner.plan.correction.deliver, 'b');

  const parallel = spec('parallel', { id: 'parallel', concurrency: 2, items: [item('a'), item('b')] });
  r = await plan([parallel, '--harness', 'codex']);
  assert.equal(r.data.decision.mode, 'parallel');
  assert.equal(r.data.runner.plan.missions[0].adapter, 'codex');

  const c = await context(t, dir, { expiresAt: iso(Date.now() + 3600e3) });
  const hybrid = spec('hybrid', { id: 'hybrid', concurrency: 2, items: [
    item('a', { context: { packet: c.packetRef.path, handoff: c.handoffRef.path }, inputs: [c.input], risk: 'high' }),
    item('b'), item('lint', { kind: 'deterministic', dependsOn: ['a', 'b'], outputs: ['lint.log'] })] });
  r = await plan([hybrid, '--harness', 'claude-code']);
  assert.equal(r.code, 0, JSON.stringify(r.data?.errors));
  assert.equal(r.data.decision.mode, 'hybrid');
  assert.deepEqual(r.data.decision.gates.map(g => g.role), ['validator', 'reviewer'], 'higher risk adds both gates');
  assert.deepEqual(r.data.decision.missions.find(x => x.id === 'a').inputs.map(i => i.path).slice(0, 2), ['.aee/ctx/packet.json', '.aee/ctx/handoff.json']);
  assert.ok(r.data.decision.missions.find(x => x.id === 'a').inputs.some(i => i.path === 'lib/a.js'), 'carried input retained');
  assert.equal(r.data.derivation.context.a.duplicates, 1);
  assert.match(r.data.runner.reason, /run natively/);
  assert.ok(r.data.decision.modelGovernance.recommendations.length && r.data.decision.modelGovernance.automaticChange === false);
  put(dir, '.aee/ctx/handoff.json', JSON.stringify({ ...c.handoff, expiresAt: iso(Date.now() + 7200e3) }));
  assert.equal((await plan([hybrid])).code, 2, 'tampered handoff refuses planning');

  assert.equal(m.admit(14), 0, 'advisory: estimated threshold exceeded is a warning');
  r = await plan([parallel]);
  assert.equal(r.data.decision.budget, 'constrained');
  assert.equal(r.data.decision.mode, 'sequential', 'constrained budget serializes');
  assert.equal(m.admit(17), 3, 'hard ceiling refuses in advisory mode too');
  r = await plan([dependent, '--verification-plan', '.aee/verification.json']);
  assert.equal(r.code, 3);
  assert.equal(r.data.decision.mode, 'stopped');
  assert.deepEqual(r.data.decision.gates.map(g => g.status), ['not-started', 'not-started']);
  assert.equal(r.data.measurement, null);
});

test('planDelegation refuses owner-only fields and declared budget alongside a recorded admission', async t => {
  const dir = workspace(t);
  const m = nativeMission(t, dir);
  assert.equal(m.admit(10), 0);
  const f = path.join(dir, '.aee/s.json');
  writeFileSync(f, JSON.stringify({ id: 'x', items: [item('a', { model: 'any' })] }));
  assert.match((await planDelegation({ specFile: f, cwd: dir, missionDir: '.aee/state' })).errors[0].message, /owner exclusively/);
  writeFileSync(f, JSON.stringify({ id: 'x', budget: { admission: 'admitted' }, items: [item('a')] }));
  assert.match((await planDelegation({ specFile: f, cwd: dir, missionDir: '.aee/state' })).errors[0].message, /derived from the recorded G.4 admission/);
  assert.equal((await planDelegation({ specFile: f, cwd: dir })).budgetSource, 'declared in spec');
  writeFileSync(f, JSON.stringify({ id: 'x', items: [item('a')] }));
  const missing = await planDelegation({ specFile: f, cwd: dir, missionDir: '.aee/missing' });
  assert.equal(missing.status, 'refused', 'unreadable mission evidence fails closed');
  assert.match(missing.derivation.budget.reason, /mission evidence unavailable/);
  assert.equal(JSON.parse(readFileSync(path.join(dir, '.aee/state/mission.json'), 'utf8')).task, 'synthetic', 'read-only');
});

test('G.1 handoff in a projected runner plan: a changed carried file re-dispatches instead of reusing a stale result', async t => {
  const dir = workspace(t);
  const c = await context(t, dir);
  const verified = await verifyContextHandoff({ directory: dir, packet: c.packet, handoff: c.handoff, now: iso(NOW) });
  const { task } = deriveDelegationTask({ id: 'ctx', concurrency: 2, items: [item('a', { context: {}, inputs: [c.input] }), item('b')] },
    { admission: { admission: 'admitted', reason: 'execution admitted' }, contexts: { a: { verified, ...c } } });
  const plan = toRunnerPlan(decideDelegation(task), { adapter: 'claude', deadlineMs: 20000, timeoutMs: 10000 });
  assert.ok(plan.missions.find(m => m.id === 'a').inputs.includes('lib/a.js'));
  const dispatched = [];
  const stub = async ({ mission }) => {
    dispatched.push(mission.id);
    for (const out of mission.outputs) put(dir, out, `Synthetic ${mission.id}.\n`);
    return { status: 'completed', summary: 'Synthetic stub result', evidence: mission.outputs };
  };
  assert.equal((await orchestrate(plan, { cwd: dir, adapters: { claude: stub } })).status, 'completed');
  assert.deepEqual(dispatched.sort(), ['a', 'b']);
  put(dir, 'lib/a.js', 'changed');
  dispatched.length = 0;
  assert.equal((await orchestrate(plan, { cwd: dir, adapters: { claude: stub } })).status, 'completed');
  assert.deepEqual(dispatched, ['a'], 'only the mission bound to the changed carried evidence re-runs');
});

// INT-09G.6.1: runtime context integrity at actual consumption (runner dispatch and reuse).
async function boundRun(t, { expiresIn = 3600e3, role = 'Executor', bindTo = 'a' } = {}) {
  const dir = workspace(t);
  const c = await context(t, dir, { expiresAt: iso(Date.now() + expiresIn), role });
  const resolved = { verified: role === 'Executor', ...c };
  const items = [item('a', bindTo === 'a' ? { context: {}, inputs: [c.input] } : {}), item('b', bindTo === 'b' ? { context: {} } : {})];
  const spec = { id: 'bound', concurrency: 2, items };
  const derived = role === 'Executor' ? deriveDelegationTask(spec, { admission: { admission: 'admitted', reason: 'execution admitted' }, contexts: { [bindTo]: resolved } }) : null;
  let plan = derived ? bindRunnerContext(toRunnerPlan(decideDelegation(derived.task), { adapter: 'claude', deadlineMs: 20000, timeoutMs: 10000 }), derived.derivation) : null;
  const dispatched = [];
  const stub = async ({ mission }) => {
    dispatched.push(mission.id);
    for (const out of mission.outputs) put(dir, out, `Synthetic ${mission.id}.\n`);
    return { status: 'completed', summary: 'Synthetic stub result', evidence: mission.outputs };
  };
  const run = async (p = plan) => { dispatched.length = 0; const report = await orchestrate(p, { cwd: dir, adapters: { claude: stub } }); return { status: report.status, dispatched: [...dispatched].sort(), error: report.error?.message ?? '' }; };
  return { dir, c, plan, run, setPlan: p => { plan = p; } };
}

test('G.6.1: a valid binding is verified at dispatch and at reuse; unrelated missions are unchanged', async t => {
  const b = await boundRun(t);
  assert.deepEqual(b.plan.missions.find(m => m.id === 'a').context, { packet: b.c.packetRef, handoff: b.c.handoffRef });
  assert.equal(b.plan.missions.find(m => m.id === 'b').context, undefined);
  const first = await b.run();
  assert.equal(first.status, 'completed');
  assert.deepEqual(first.dispatched, ['a', 'b']);
  const again = await b.run();
  assert.equal(again.status, 'completed');
  assert.deepEqual(again.dispatched, [], 'valid binding and unchanged evidence: verified reuse');
});

test('G.6.1: packet, handoff or carried input changed between planning and execution refuses before dispatch', async t => {
  for (const change of ['handoff', 'packet', 'input']) {
    const b = await boundRun(t);
    if (change === 'handoff') put(b.dir, b.c.handoffRef.path, JSON.stringify({ ...b.c.handoff, expiresAt: iso(Date.now() + 7200e3) }));
    if (change === 'packet') put(b.dir, b.c.packetRef.path, JSON.stringify({ ...b.c.packet, role: 'Executor', bodies: [] }));
    if (change === 'input') put(b.dir, 'lib/a.js', 'changed');
    const r = await b.run();
    assert.notEqual(r.status, 'completed', change);
    assert.ok(!r.dispatched.includes('a'), `${change}: never consumed through re-fingerprinting`);
    assert.match(r.error, /context binding refused/, change);
  }
});

test('G.6.1: expiry is checked at actual execution time, including later consumption of a completed mission', async t => {
  const late = await boundRun(t, { expiresIn: 600 });
  await new Promise(resolve => setTimeout(resolve, 700));
  const r = await late.run();
  assert.ok(!r.dispatched.includes('a'));
  assert.match(r.error, /handoff expired at execution time/);
  const reuse = await boundRun(t, { expiresIn: 1500 });
  assert.equal((await reuse.run()).status, 'completed');
  await new Promise(resolve => setTimeout(resolve, 1600));
  const after = await reuse.run();
  assert.notEqual(after.status, 'completed', 'an expired binding cannot justify reuse of the earlier result');
  assert.match(after.error, /handoff expired/);
});

test('G.6.1: wrong role, foreign mission, invalid binding contract and Effect engine refuse', async t => {
  const b = await boundRun(t);
  const v = await context(t, b.dir, { role: 'Validator' });
  const wrongRole = { ...b.plan, missions: b.plan.missions.map(m => m.id === 'a' ? { ...m, context: { packet: v.packetRef, handoff: v.handoffRef } } : m) };
  const r1 = await b.run(validateMissionPlan(wrongRole));
  assert.ok(!r1.dispatched.includes('a'));
  assert.match(r1.error, /not an Executor/);
  assert.throws(() => deriveDelegationTask({ id: 'f', items: [item('a'), item('b', { context: {} })] },
    { admission: { admission: 'admitted', reason: '' }, contexts: { b: { verified: true, ...b.c } } }), /addressed to another mission/, 'refused at planning');
  const f = await boundRun(t);
  const foreign = { ...f.plan, missions: f.plan.missions.map(m => m.id === 'b' ? { ...m, inputs: [...m.inputs, f.c.packetRef.path, f.c.handoffRef.path], context: { packet: f.c.packetRef, handoff: f.c.handoffRef } } : m) };
  const r2 = await f.run(validateMissionPlan(foreign));
  assert.ok(!r2.dispatched.includes('b'));
  assert.match(r2.error, /addressed to another mission/, 'hand-written plan refused at runtime');
  const a = b.plan.missions.find(m => m.id === 'a');
  assert.throws(() => validateMissionPlan({ ...b.plan, missions: b.plan.missions.map(m => m.id === 'a' ? { ...m, inputs: [] } : m) }), /context binding/);
  assert.throws(() => validateMissionPlan({ ...b.plan, missions: b.plan.missions.map(m => m.id === 'b' ? { ...m, outputs: [...m.outputs, a.context.handoff.path] } : m) }), /context binding/);
  await assert.rejects(runEffectWorkflow({ ...b.plan, concurrency: 1, missions: [a] }, { cwd: b.dir, activity: async () => ({}) }), /programmatic runner/);
});

test('G.6.1: workflow plan projects the binding for delegated context consumers', async t => {
  const dir = workspace(t);
  const m = nativeMission(t, dir);
  assert.equal(m.admit(10), 0);
  const c = await context(t, dir, { expiresAt: iso(Date.now() + 3600e3) });
  const f = path.join(dir, '.aee/p.json');
  writeFileSync(f, JSON.stringify({ id: 'p', concurrency: 2, items: [item('a', { context: { packet: c.packetRef.path, handoff: c.handoffRef.path } }), item('b')] }));
  const r = await planDelegation({ specFile: f, cwd: dir, missionDir: '.aee/state', harness: 'claude-code' });
  assert.equal(r.runner.projectable, true);
  assert.deepEqual(r.runner.plan.missions.find(x => x.id === 'a').context, { packet: c.packetRef, handoff: c.handoffRef });
  assert.match(r.derivation.context.a.freshness, /each runner consumption/);
});

test('G.6.1 correction 1: a bound mission may not overwrite evidence its handoff carries; bound correction re-dispatch works', async t => {
  const dir = workspace(t);
  const c = await context(t, dir, { expiresAt: iso(Date.now() + 3600e3) });
  const resolved = { verified: true, ...c };
  const admitted = { admission: 'admitted', reason: 'execution admitted' };
  const project = (items, extra = {}) => {
    const d = deriveDelegationTask({ id: 'c1', concurrency: 2, ...extra, items }, { admission: admitted, contexts: { a: resolved } });
    return bindRunnerContext(toRunnerPlan(decideDelegation(d.task), { adapter: 'claude', deadlineMs: 20000, timeoutMs: 10000 }), d.derivation);
  };
  assert.throws(() => project([item('a', { context: {}, outputs: ['lib/a.js'] }), item('b')]), /separate outputs/, 'edit-in-place of carried input refused at planning');
  assert.throws(() => project([item('a', { context: {}, outputs: ['cand/manifest.json'] }), item('b')]), /separate outputs/, 'carried candidate refused at planning');
  const good = project([item('a', { context: {} }), item('b')]);
  const selfWriting = validateMissionPlan({ ...good, missions: good.missions.map(m => m.id === 'a' ? { ...m, outputs: [...m.outputs, 'lib/a.js'] } : m) });
  let calls = [];
  const stub = verdicts => async ({ mission }) => {
    calls.push(mission.id);
    for (const out of mission.outputs) put(dir, out, `Synthetic ${mission.id} ${calls.length}.\n`);
    const status = mission.id === 'validator' ? verdicts.shift() ?? 'completed' : 'completed';
    return { status, summary: 'Synthetic stub result', evidence: mission.outputs };
  };
  const r = await orchestrate(selfWriting, { cwd: dir, journalDir: '.orch-self', adapters: { claude: stub([]) } });
  assert.notEqual(r.status, 'completed');
  assert.match(r.error?.message ?? '', /overwrite evidence its handoff carries.*rebuild the handoff/, 'hand-written plan refused at first consumption with the actionable path');
  assert.ok(!calls.includes('a'));
  calls = [];
  const gated = project([item('a', { context: {} })], { mandatoryControls: ['validator'] });
  assert.ok(gated.correction && gated.missions.find(m => m.id === 'a').context);
  const g = await orchestrate(gated, { cwd: dir, journalDir: '.orch-gated', adapters: { claude: stub(['blocked']) }, requireGates: true });
  assert.equal(g.status, 'completed', JSON.stringify({ e: g.error?.message, s: g.stopReason, calls }));
  assert.deepEqual(calls, ['a', 'validator', 'a', 'validator'], 'bound deliver re-verified and re-dispatched by the correction cycle');
});


test('G.6.1: context drift during execution refuses result acceptance', async t => {
  const b = await boundRun(t);
  const adapter = async ({ mission }) => {
    for (const out of mission.outputs) put(b.dir, out, 'synthetic result');
    if (mission.context) put(b.dir, b.c.handoffRef.path, JSON.stringify({ ...b.c.handoff, expiresAt: iso(Date.now() + 7200e3) }));
    return { status: 'completed', summary: 'Synthetic drift', evidence: mission.outputs };
  };
  const report = await orchestrate(b.plan, { cwd: b.dir, adapters: { claude: adapter } });
  assert.notEqual(report.status, 'completed');
  assert.match(report.error?.message ?? '', /context binding refused/);
});
