// @ts-check
// Proportionate delegation decisions (INT-09G.2). Pure: no I/O, clock, scheduling or model call.
// Decides direct / sequential / parallel / hybrid execution, shapes targeted role missions, projects
// them onto the existing runner plan (validateMissionPlan) and measures the plan deterministically.
// It never selects or changes models or reasoning effort, never grants permissions and never removes
// a mandatory independent gate. Budget admission (G.4), evidence qualification (G.3) and context
// handoffs (G.1) are consumed as inputs, not reimplemented.
import { validateMissionPlan } from './mission-policy.mjs';

export const DECISION_KIND = 'aee.delegation.decision';
export const DECISION_VERSION = 1;
export const MODES = Object.freeze(['direct', 'sequential', 'parallel', 'hybrid', 'stopped']);
export const GATE_ROLES = Object.freeze(['validator', 'reviewer']);
// Owner-exclusive fields: rejected anywhere in the task rather than silently ignored.
const OWNER_ONLY = ['model', 'effort', 'reasoning_effort', 'reasoningEffort', 'provider', 'routing'];
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SHA = /^[0-9a-f]{64}$/;
export const SIZES = Object.freeze({ small: 1, medium: 3, large: 8 });
const RISKS = ['low', 'elevated', 'high'];
const BUDGET = ['admitted', 'constrained', 'unknown', 'refused'];
// Simulated relative units (not time, tokens or cost): explorer and gate missions, deterministic operations.
export const UNITS = Object.freeze({ explorer: 2, gate: 3, operation: 1 });
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (o, required, optional = []) => isObject(o) && required.every(k => Object.hasOwn(o, k)) && Object.keys(o).every(k => required.includes(k) || optional.includes(k));
const safePath = p => typeof p === 'string' && p.length > 0 && p.length <= 512 && !p.startsWith('/') && !/[\\*?[\]]/.test(p) &&
  p.replace(/\/$/, '').split('/').every(s => s !== '' && s !== '.' && s !== '..');
const paths = v => Array.isArray(v) && v.every(safePath) && new Set(v).size === v.length;
const texts = v => Array.isArray(v) && v.every(s => typeof s === 'string' && s.trim().length > 0);
const ref = r => exact(r, ['path', 'sha256']) && safePath(r.path) && SHA.test(r.sha256);
// Everything an item may touch: its declared scope and its owned outputs.
export const footprint = it => [...new Set([...(it.scope ?? []), ...it.outputs])];
const overlaps = (a, b) => a.some(x => b.some(y => {
  const [p, q] = [x.replace(/\/$/, ''), y.replace(/\/$/, '')];
  return p === q || q.startsWith(`${p}/`) || p.startsWith(`${q}/`);
}));

function rejectOwnerFields(value, where) {
  if (Array.isArray(value)) return value.forEach((v, i) => rejectOwnerFields(v, `${where}[${i}]`));
  if (!isObject(value)) return;
  for (const [k, v] of Object.entries(value)) {
    if (OWNER_ONLY.includes(k)) throw new Error(`${where}.${k}: the owner exclusively selects models, effort and routing`);
    rejectOwnerFields(v, `${where}.${k}`);
  }
}

/** Validates a delegation task; throws on any ambiguity instead of guessing. */
export function validateTask(task) {
  rejectOwnerFields(task, 'task');
  if (!exact(task, ['id', 'items', 'budget'], ['mandatoryControls', 'concurrency', 'verificationPlan', 'gateOutputDir'])) throw new Error('task must be {id, items, budget, mandatoryControls?, concurrency?, verificationPlan?, gateOutputDir?}');
  if (!ID.test(task.id)) throw new Error('invalid task id');
  if (!exact(task.budget, ['admission'], ['reason']) || !BUDGET.includes(task.budget.admission)) throw new Error(`budget.admission must be one of ${BUDGET.join('|')} (from the G.4 admission decision)`);
  if (task.concurrency !== undefined && !(Number.isSafeInteger(task.concurrency) && task.concurrency >= 1 && task.concurrency <= 3)) throw new Error('concurrency must be 1..3');
  if (task.mandatoryControls !== undefined && !(Array.isArray(task.mandatoryControls) && task.mandatoryControls.every(r => GATE_ROLES.includes(r)) &&
      new Set(task.mandatoryControls).size === task.mandatoryControls.length)) throw new Error('mandatoryControls must be a subset of validator|reviewer');
  if (task.verificationPlan !== undefined && !ref(task.verificationPlan)) throw new Error('verificationPlan must be {path, sha256}');
  if (task.gateOutputDir !== undefined && !safePath(task.gateOutputDir)) throw new Error('invalid gateOutputDir');
  if (!Array.isArray(task.items) || !task.items.length) throw new Error('task needs at least one item');
  const ids = new Set();
  for (const [i, it] of task.items.entries()) {
    const at = `items[${i}]`;
    if (!exact(it, ['id', 'objective', 'kind', 'dependsOn', 'outputs'], ['size', 'risk', 'scope', 'inputs', 'acceptance', 'evidence', 'question'])) throw new Error(`${at}: unexpected or missing field`);
    if (!ID.test(it.id) || ids.has(it.id) || GATE_ROLES.includes(it.id) || it.id.startsWith('explore-')) throw new Error(`${at}: invalid or duplicate id`);
    ids.add(it.id);
    if (typeof it.objective !== 'string' || !it.objective.trim()) throw new Error(`${at}: objective required`);
    if (!['reasoning', 'deterministic'].includes(it.kind)) throw new Error(`${at}: kind must be reasoning|deterministic`);
    if (it.size !== undefined && !Object.hasOwn(SIZES, it.size)) throw new Error(`${at}: size must be small|medium|large`);
    if (it.risk !== undefined && !RISKS.includes(it.risk)) throw new Error(`${at}: risk must be low|elevated|high`);
    if (!Array.isArray(it.dependsOn) || !it.dependsOn.every(d => typeof d === 'string') || new Set(it.dependsOn).size !== it.dependsOn.length) throw new Error(`${at}: invalid dependsOn`);
    if (!paths(it.outputs) || !it.outputs.length) throw new Error(`${at}: outputs must be distinct relative paths`);
    if (it.scope !== undefined && !paths(it.scope)) throw new Error(`${at}: invalid scope`);
    if (it.inputs !== undefined && !(Array.isArray(it.inputs) && it.inputs.every(ref))) throw new Error(`${at}: inputs must be [{path, sha256}] evidence references`);
    if (it.acceptance !== undefined && !(texts(it.acceptance) && it.acceptance.length)) throw new Error(`${at}: invalid acceptance`);
    if (it.evidence !== undefined && !['qualified', 'partial', 'missing'].includes(it.evidence)) throw new Error(`${at}: evidence must be qualified|partial|missing (G.3 applicability)`);
    if (it.question !== undefined && (typeof it.question !== 'string' || !it.question.trim())) throw new Error(`${at}: invalid question`);
  }
  for (const it of task.items) for (const d of it.dependsOn) if (!ids.has(d) || d === it.id) throw new Error(`${it.id}: unknown dependency ${d}`);
  const outputs = task.items.flatMap(it => it.outputs);
  if (overlapsWithin(outputs)) throw new Error('items must own distinct, non-nested outputs');
  levels(task.items.map(it => ({ id: it.id, dependsOn: it.dependsOn })));
  return task;
}

function overlapsWithin(list) {
  return list.some((p, i) => list.some((q, j) => i < j && overlaps([p], [q])));
}

/** Topological level of each node; throws on cycles. Deterministic: ties keep declared order. */
function levels(nodes) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const level = new Map(), active = new Set();
  const visit = id => {
    if (level.has(id)) return level.get(id);
    if (active.has(id)) throw new Error(`dependency cycle at ${id}`);
    active.add(id);
    const l = Math.max(-1, ...byId.get(id).dependsOn.map(visit)) + 1;
    active.delete(id); level.set(id, l);
    return l;
  };
  nodes.forEach(n => visit(n.id));
  return level;
}

const reaches = (nodes, from, to) => {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const seen = new Set(), stack = [from];
  while (stack.length) {
    const id = stack.pop();
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id); stack.push(...byId.get(id).dependsOn);
  }
  return false;
};

/**
 * Deterministic delegation decision. `strategy: 'delegate-all'` builds the naive comparator used only by
 * measurement (every item delegated, one explorer per question, no reuse, no overlap serialization).
 */
export function decideDelegation(input, { strategy = 'proportionate' } = {}) {
  const task = validateTask(input);
  if (!['proportionate', 'delegate-all'].includes(strategy)) throw new Error('invalid strategy');
  const naive = strategy === 'delegate-all';
  const reasons = [], fallback = [];
  const budget = task.budget.admission;
  const concurrency = task.concurrency ?? 1;
  const risk = it => it.risk ?? 'low';
  const size = it => it.size ?? 'medium';
  const gates = [...new Set([...(task.mandatoryControls ?? []), ...(task.items.some(it => risk(it) !== 'low') ? GATE_ROLES : [])])]
    .sort((a, b) => GATE_ROLES.indexOf(a) - GATE_ROLES.indexOf(b));
  const modelGovernance = { selectedBy: 'owner', automaticChange: false, recommendations: [] };
  const base = { kind: DECISION_KIND, version: DECISION_VERSION, task: task.id, strategy, budget, concurrency, modelGovernance };

  if (budget === 'refused' && !naive) {
    return { ...base, mode: 'stopped', reasons: [`G.4 admission refused${task.budget.reason ? `: ${task.budget.reason}` : ''}; no new work or delegation`],
      fallback: [], operations: [], direct: [], missions: [], stages: [], gates: gates.map(role => ({ role, status: 'not-started', reason: 'mandatory control retained; closure stays incomplete until it passes' })) };
  }

  const substantial = task.items.filter(it => it.kind === 'reasoning' && size(it) !== 'small');
  const delegated = new Set();
  for (const it of task.items) {
    if (naive) { delegated.add(it.id); continue; }
    if (it.kind === 'deterministic') { reasons.push(`${it.id}: deterministic operation run by the principal; no LLM reasoning or agent needed`); continue; }
    if (size(it) === 'small') { reasons.push(`${it.id}: small task executed directly; coordination would exceed its benefit`); continue; }
    if (budget === 'unknown') { fallback.push(`${it.id}: budget admission unknown; conservative direct execution (no delegation)`); continue; }
    if (size(it) === 'large' || substantial.length > 1) { delegated.add(it.id); reasons.push(`${it.id}: ${size(it)} reasoning task delegated to a bounded Executor mission`); continue; }
    reasons.push(`${it.id}: single medium task executed directly; the principal already holds its context`);
  }

  // Exploration: one Explorer per distinct question of a delegated item whose evidence is missing.
  const explorers = [], explorerOf = new Map(), byQuestion = new Map();
  let merged = 0, avoidedByEvidence = 0;
  for (const it of task.items) {
    if (!it.question) continue;
    if (!delegated.has(it.id)) { reasons.push(`${it.id}: question answered by the principal within direct execution`); continue; }
    if (!naive && it.evidence !== 'missing') {
      if (it.evidence === 'qualified') avoidedByEvidence++;
      reasons.push(`${it.id}: ${it.evidence ?? 'unstated'} evidence; no separate exploration${it.evidence === 'qualified' ? ' (qualified evidence reused)' : ' (the executor reads the referenced evidence)'}`);
      continue;
    }
    const key = it.question.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!naive && byQuestion.has(key)) {
      const e = byQuestion.get(key);
      merged++; explorerOf.set(it.id, e); e.for.push(it.id); e.scope = [...new Set([...e.scope, ...(it.scope ?? [])])];
      continue;
    }
    const e = { id: `explore-${explorers.length + 1}`, question: it.question.trim(), scope: [...(it.scope ?? [])], for: [it.id] };
    explorers.push(e); byQuestion.set(key, e); explorerOf.set(it.id, e);
  }
  if (merged) reasons.push(`${merged} duplicate exploration question(s) merged into existing Explorer missions`);

  // Work graph (items + explorers), then serialize delegated peers that cannot genuinely run in parallel.
  const nodes = [
    ...explorers.map(e => ({ id: e.id, dependsOn: [] })),
    ...task.items.map(it => ({ id: it.id, dependsOn: [...it.dependsOn, ...(explorerOf.has(it.id) ? [explorerOf.get(it.id).id] : [])] })),
  ];
  const node = id => nodes.find(n => n.id === id);
  const serialization = [];
  const forceSerial = !naive && (budget === 'constrained' || concurrency === 1);
  if (!naive && budget === 'constrained') fallback.push('budget constrained: no parallel delegation');
  if (!naive && concurrency === 1 && budget !== 'constrained' && delegated.size > 1) reasons.push('host concurrency 1: delegated work runs sequentially');
  // Every pair involving delegated work: principal-direct work and operations also write files.
  const order = task.items;
  for (let j = 1; j < order.length; j++) for (let i = 0; i < j; i++) {
    const [a, b] = [order[i], order[j]];
    if (!delegated.has(a.id) && !delegated.has(b.id)) continue;
    if (reaches(nodes, a.id, b.id) || reaches(nodes, b.id, a.id)) continue;
    const conflict = !naive && overlaps(footprint(a), footprint(b));
    if (!conflict && !(forceSerial && delegated.has(a.id) && delegated.has(b.id))) continue;
    node(b.id).dependsOn.push(a.id);
    serialization.push({ before: a.id, after: b.id, reason: conflict ? 'overlapping scope: one owner at a time' : budget === 'constrained' ? 'budget constrained' : 'host concurrency 1' });
  }
  if (!naive && budget !== 'admitted') fallback.push(`budget ${budget}: mandatory gates retained; each launch still requires its G.4 phase admission`);

  // Gates depend on every work sink and on nothing that could leak a peer verdict.
  const sinks = task.items.filter(it => !task.items.some(o => o.dependsOn.includes(it.id)) && !serialization.some(s => s.before === it.id)).map(it => it.id);
  for (const role of gates) nodes.push({ id: role, dependsOn: [...sinks] });
  const level = levels(nodes);

  const gateDir = task.gateOutputDir ?? `.aee/${task.id}`;
  const missions = [];
  for (const e of explorers) missions.push({
    id: e.id, role: 'explorer', objective: `Answer only: ${e.question}`, scope: e.scope, inputs: [], dependsOn: [], after: [],
    deliverables: [`${gateDir}/${e.id}.md`], acceptance: ['The scoped question is answered with sourced paths/symbols and explicit unknowns.'],
    stopConditions: ['question answered', 'scope exhausted: report unknowns', 'blocker requiring authority'], serves: e.for,
  });
  for (const it of task.items.filter(it => delegated.has(it.id))) {
    const deps = node(it.id).dependsOn;
    missions.push({
      id: it.id, role: 'executor', objective: it.objective, scope: it.scope ?? it.outputs, inputs: it.inputs ?? [],
      dependsOn: deps.filter(d => delegated.has(d) || d.startsWith('explore-')), after: deps.filter(d => !delegated.has(d) && !d.startsWith('explore-')),
      deliverables: it.outputs, acceptance: it.acceptance ?? [`${it.objective} is delivered within ${it.outputs.join(', ')}.`],
      stopConditions: ['acceptance met', 'scope or dependency change required: escalate', 'blocker requiring authority'],
    });
  }
  for (const role of gates) missions.push({
    id: role, role, objective: `Independent ${role} gate on the frozen candidate`, scope: task.items.flatMap(it => it.outputs),
    inputs: task.verificationPlan ? [task.verificationPlan] : [], dependsOn: sinks.filter(s => delegated.has(s)), after: sinks.filter(s => !delegated.has(s)),
    deliverables: [`${gateDir}/${role}.md`], acceptance: [`Explicit ${role} verdict on the frozen candidate with evidence references.`],
    stopConditions: ['verdict recorded', 'missing proof: blocked'], independent: true, peerReports: 'none',
  });
  for (const m of missions) Object.assign(m, {
    stage: level.get(m.id),
    context: m.role === 'validator' || m.role === 'reviewer' || m.role === 'explorer' ? 'fresh' : 'fresh-bounded',
    instructions: 'harness-loaded project instructions; referenced, not embedded',
    permissions: 'inherited-native; no expansion',
    admission: m.role === 'validator' || m.role === 'reviewer' ? 'validation' : 'execution',
  });

  const operations = task.items.filter(it => !delegated.has(it.id) && it.kind === 'deterministic').map(it => ({ id: it.id, stage: level.get(it.id), objective: it.objective, dependsOn: node(it.id).dependsOn }));
  const direct = task.items.filter(it => !delegated.has(it.id) && it.kind === 'reasoning').map(it => ({ id: it.id, stage: level.get(it.id), objective: it.objective, size: size(it), dependsOn: node(it.id).dependsOn }));
  const stageCount = Math.max(...level.values()) + 1;
  const stages = Array.from({ length: stageCount }, (_, s) => ({
    stage: s, missions: missions.filter(m => m.stage === s).map(m => m.id), direct: direct.filter(d => d.stage === s).map(d => d.id),
    operations: operations.filter(o => o.stage === s).map(o => o.id),
  }));

  // Mode from the work graph alone: exploration prerequisites and gates do not change its shape.
  const workLevel = levels(task.items.map(it => ({ id: it.id, dependsOn: node(it.id).dependsOn.filter(d => !d.startsWith('explore-')) })));
  const work = missions.filter(m => m.role === 'executor').map(m => workLevel.get(m.id));
  const width = Math.max(0, ...work.map(l => work.filter(x => x === l).length));
  const mode = !work.length ? 'direct' : direct.length || operations.length ? 'hybrid' : width <= 1 ? 'sequential' : new Set(work).size === 1 ? 'parallel' : 'hybrid';

  for (const it of task.items) if (risk(it) === 'high' && delegated.has(it.id)) modelGovernance.recommendations.push(`${it.id}: high risk; the owner may consider a higher reasoning effort for its gates (advisory, not applied)`);
  if (operations.length) modelGovernance.recommendations.push(`${operations.length} deterministic operation(s) need no model call`);

  return {
    ...base, mode, reasons, fallback, operations, direct, missions, stages, serialization,
    gates: gates.map(role => ({ role, independent: true, context: 'fresh', candidate: 'frozen', verificationPlan: task.verificationPlan ?? null })),
    coordination: { waits: 'event-driven', polling: false, aggregation: 'once per stage with agent missions', engine: 'existing native or programmatic runner' },
    avoided: naive ? null : {
      deterministicNotDelegated: operations.length,
      directNotDelegated: direct.length,
      duplicateExplorationsMerged: merged,
      explorationsAvoidedByEvidence: avoidedByEvidence,
    },
  };
}

/**
 * Deterministic measurement of one decision (simulated: relative units, not time, tokens or cost).
 * Mirrors the runner loop: event-driven dispatch in declared order as soon as dependencies complete and a
 * concurrency slot is free; principal-direct work and operations run on the principal's own lane.
 */
export function measureDecision(decision, task) {
  const items = new Map(task.items.map(it => [it.id, it]));
  const sized = id => SIZES[items.get(id).size ?? 'medium'];
  const agents = decision.missions;
  const jobs = [
    ...agents.map(m => ({ id: m.id, lane: 'agent', deps: [...m.dependsOn, ...m.after], units: m.role === 'explorer' ? UNITS.explorer : GATE_ROLES.includes(m.role) ? UNITS.gate : sized(m.id) })),
    ...[...decision.direct, ...decision.operations].sort((a, b) => a.stage - b.stage)
      .map(x => ({ id: x.id, lane: 'principal', deps: x.dependsOn, units: items.get(x.id).kind === 'deterministic' ? UNITS.operation : sized(x.id) })),
  ];
  const end = new Map(), start = new Map();
  let now = 0, principalFree = 0, principalBusy = 0, waits = 0;
  const running = new Set();
  while (end.size < jobs.length) {
    const done = id => end.has(id) && end.get(id) <= now;
    for (const j of jobs) {
      if (start.has(j.id) || !j.deps.every(done)) continue;
      if (j.lane === 'agent' && running.size >= decision.concurrency) continue;
      if (j.lane === 'principal' && principalFree > now) continue;
      start.set(j.id, now); end.set(j.id, now + j.units);
      if (j.lane === 'agent') running.add(j.id); else { principalFree = now + j.units; principalBusy += j.units; }
    }
    const next = Math.min(...[...end.values()].filter(t => t > now));
    if (!Number.isFinite(next)) break;
    if ([...running].some(id => end.get(id) === next) && principalFree <= now) waits++;
    now = next;
    for (const id of [...running]) if (end.get(id) <= now) running.delete(id);
  }
  const makespan = Math.max(0, ...end.values());
  const order = id => start.get(id);
  const dependencyCorrect = !jobs.length ? null : end.size === jobs.length && jobs.every(j => j.deps.every(d => end.get(d) <= order(j.id))) &&
    task.items.every(it => it.dependsOn.every(d => end.get(d) <= order(it.id)));
  const concurrent = (a, b) => start.get(a) < end.get(b) && start.get(b) < end.get(a);
  // Item work on both lanes (agents and the principal) that runs concurrently over overlapping footprints.
  const work = jobs.filter(j => items.has(j.id)).map(j => items.get(j.id));
  const parallelScopeConflicts = work.reduce((k, a, i) => k + work.slice(i + 1).filter(b => concurrent(a.id, b.id) && overlaps(footprint(a), footprint(b))).length, 0);
  const required = decision.gates.map(g => g.role);
  return {
    basis: 'simulated',
    mode: decision.mode,
    delegatedMissions: agents.length,
    byRole: Object.fromEntries(['explorer', 'executor', ...GATE_ROLES].map(r => [r, agents.filter(m => m.role === r).length])),
    // launch + result consumption per agent mission, plus one final consolidation when any agent ran.
    coordinationOperations: 2 * agents.length + (agents.length ? 1 : 0),
    principalEventWaits: waits,
    redundantActivitiesAvoided: decision.avoided,
    dependencyCorrect,
    parallelScopeConflicts,
    simulatedDurationUnits: makespan,
    simulatedPrincipalIdleUnits: agents.length ? makespan - principalBusy : 0,
    mandatoryControls: { required, preserved: decision.mode === 'stopped' ? decision.gates.every(g => g.status === 'not-started') : required.every(r => agents.some(m => m.role === r)) },
    note: 'Relative simulated units from declared sizes; no token, quota, time or financial saving is inferred.',
  };
}

/** Proportionate decision, naive comparator and their measured differences for one task. */
export function compareDelegation(task) {
  const proportionate = measureDecision(decideDelegation(task), task);
  const naive = measureDecision(decideDelegation(task, { strategy: 'delegate-all' }), task);
  const delta = Object.fromEntries(['delegatedMissions', 'coordinationOperations', 'principalEventWaits', 'simulatedDurationUnits', 'simulatedPrincipalIdleUnits', 'parallelScopeConflicts']
    .map(k => [k, naive[k] - proportionate[k]]));
  return { basis: 'simulated', task: task.id, proportionate, naive, reductionVersusNaive: delta };
}

/**
 * Projects a fully delegated decision onto the existing runner plan (validated by validateMissionPlan).
 * Principal-direct work and deterministic operations are not runner missions, and gates need exactly one
 * integrating deliver mission as their frozen candidate; otherwise this refuses with the reason.
 */
export function toRunnerPlan(decision, { adapter, deadlineMs = 3600000, timeoutMs = 1800000, maxCycles = 1 } = {}) {
  if (!['codex', 'claude'].includes(adapter)) throw new Error('adapter must be codex|claude (owner-selected harness; no model or effort)');
  if (decision.kind !== DECISION_KIND || decision.mode === 'stopped' || decision.mode === 'direct') throw new Error(`mode ${decision.mode}: nothing to dispatch through the runner`);
  if (decision.direct.length || decision.operations.length) throw new Error('principal-direct work and deterministic operations run natively, not as runner missions');
  const gates = decision.missions.filter(m => GATE_ROLES.includes(m.role));
  const delivers = [...new Set(gates.flatMap(g => g.dependsOn))];
  if (gates.length && delivers.length !== 1) throw new Error('gated runner plan needs one integrating deliver mission as the frozen candidate; declare an integration item');
  if (gates.length) {
    // Correction is routed to the deliver mission, so it must integrate every executor through declared
    // dependencies; serialization edges order work but do not make one executor own another's outputs.
    const serial = new Set(decision.serialization.map(s => `${s.after}<${s.before}`));
    const declared = new Map(decision.missions.map(m => [m.id, m.dependsOn.filter(d => !serial.has(`${m.id}<${d}`))]));
    const reach = (from, to) => from === to || declared.get(from).some(d => reach(d, to));
    const missing = decision.missions.filter(m => m.role === 'executor' && !reach(delivers[0], m.id)).map(m => m.id);
    if (missing.length) throw new Error(`deliver ${delivers[0]} does not integrate ${missing.join(', ')} through declared dependencies; declare an integration item`);
  }
  const plan = {
    concurrency: decision.concurrency, deadlineMs, timeoutMs,
    missions: decision.missions.map(m => ({
      id: m.id, adapter,
      prompt: [`Role: ${m.role}.`, m.objective, m.scope.length ? `Scope: ${m.scope.join(', ')}.` : '', `Stop: ${m.stopConditions.join('; ')}.`].filter(Boolean).join(' '),
      acceptance: m.acceptance, dependsOn: m.dependsOn, inputs: m.inputs.map(i => i.path), outputs: m.deliverables,
    })),
    ...(gates.length ? { correction: { deliver: delivers[0], checks: gates.map(g => g.id), maxCycles } } : {}),
    // INT-09G.6: feeds the runner's existing check-mission verificationPlan envelope field (re-fingerprinted at dispatch).
    ...(gates.length && decision.gates[0]?.verificationPlan ? { verificationPlan: decision.gates[0].verificationPlan } : {}),
  };
  return validateMissionPlan(plan);
}
