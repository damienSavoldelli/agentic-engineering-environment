// @ts-check
// Delegation inputs from qualified G.1/G.3/G.4 outputs (INT-09G.6). Pure: no I/O, clock or model call.
// It maps already-computed results onto the INT-09G.2 task contract and never re-evaluates them:
// - G.3: item evidence from the existing verification planner's criterion states;
// - G.4: budget admission from recorded native admission decisions (no new evaluator or threshold);
// - G.1: verified context packet/handoff files as {path, sha256} inputs (no embedded context).
// Nothing here grants admission, satisfies a mandatory control, selects a model or changes permissions.
import { strictHeadroom } from './budget-gate.mjs';
import { validateTask } from './delegation-plan.mjs';
import { validateMissionPlan } from './mission-policy.mjs';

const SHA = /^[0-9a-f]{64}$/;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const ref = r => isObject(r) && Object.keys(r).length === 2 && typeof r.path === 'string' && r.path.length > 0 && SHA.test(r.sha256 ?? '');
const fail = message => { throw new Error(message); };

/**
 * A plan is a gate view when it carries no acceptance decision and no executed result: an independent gate
 * may then receive it without any peer verdict (`aee evidence plan --gate-view`).
 */
export function isGateViewPlan(plan) {
  return isObject(plan) && plan.kind === 'aee.verification.plan' && plan.version === 1 && !Object.hasOwn(plan, 'acceptance') &&
    Array.isArray(plan.criteria) && Array.isArray(plan.execution?.executed) && plan.execution.executed.every(x => !Object.hasOwn(x, 'result'));
}

/**
 * G.3 → G.2: the weakest criterion state wins. `reusable` → qualified (exploration may be skipped),
 * `requires-verification` (affected, unknown or partial evidence) → partial, `missing` → missing.
 * Mandatory evidence never covers a criterion in the planner, so it can never make an item qualified;
 * gates remain governed by mandatory controls and risk in `decideDelegation`, never by evidence.
 */
export function evidenceFromPlan(plan, criteria) {
  if (!isGateViewPlan(plan)) fail('verification plan must be a G.3 gate-view plan (aee evidence plan --gate-view)');
  if (!Array.isArray(criteria) || !criteria.length || new Set(criteria).size !== criteria.length) fail('item criteria must be distinct criterion ids');
  const states = criteria.map(id => plan.criteria.find(c => c.id === id)?.state ?? fail(`criterion ${id} is not in the verification plan`));
  return states.includes('missing') ? 'missing' : states.every(s => s === 'reusable') ? 'qualified' : 'partial';
}

/**
 * G.4 → G.2 from recorded native admission decision rows (`decisions.jsonl`), newest last.
 * - refused: the most recent recorded decision (any phase) or the latest for `phase` refused;
 * - unknown: no decision for `phase`, or the decision is older than the policy's snapshot freshness;
 * - constrained: admitted, but the decision recorded an exhausted estimated phase budget
 *   (advisory/adaptive warning) or no integer headroom remains before its effective refusal limit
 *   (strict threshold, explicit hard ceiling or provider-capacity limit, all net of protected reserves);
 * - admitted otherwise. Strict, adaptive and advisory semantics are the recorded ones; nothing is recomputed.
 * The result is advisory: each launch still requires its own native phase admission.
 */
export function admissionFromDecisions(rows, { phase, now, maxAgeMs }) {
  if (!Array.isArray(rows) || !Number.isFinite(now) || !(Number.isFinite(maxAgeMs) && maxAgeMs > 0) || typeof phase !== 'string') fail('invalid admission derivation request');
  const decisions = rows.map(r => r?.decision).filter(d => isObject(d) && typeof d.admit === 'boolean');
  const view = (admission, reason, d = null) => ({ admission, reason, phase, budgetMode: d?.governance?.budgetMode ?? (d ? 'strict' : null),
    decisionAt: d?.at ?? null, basis: 'recorded G.4 admission decision', authority: 'advisory; each launch requires its own native phase admission' });
  const last = decisions.at(-1);
  if (last && !last.admit) return view('refused', `latest ${last.phase} admission refused: ${(last.reasons ?? []).join('; ') || 'no reason recorded'}`, last);
  const d = decisions.filter(x => x.phase === phase).at(-1);
  if (!d) return view('unknown', `no recorded ${phase} admission`);
  if (!d.admit) return view('refused', `${phase} admission refused: ${(d.reasons ?? []).join('; ') || 'no reason recorded'}`, d);
  const at = Date.parse(d.at);
  if (!Number.isFinite(at) || at > now || now - at > maxAgeMs) return view('unknown', `${phase} admission decision is not fresh (policy maxSnapshotAgeMs ${maxAgeMs})`, d);
  const exhausted = (d.warnings ?? []).filter(w => typeof w === 'string' && /budget exhausted/.test(w));
  if (exhausted.length) return view('constrained', `estimated ${phase} budget reached; only protected reserves or hard-ceiling margin remain (${exhausted.join('; ')})`, d);
  for (const [name, w] of Object.entries(d.windows ?? {})) {
    // Recorded refusal limits, each net of protected reserves: the strict threshold (a hard ceiling is never lower)
    // or the estimate modes' explicit hard ceiling, in consumed points; and the provider-capacity limit in used percent.
    const limits = [[w.thresholdMode === 'estimate' ? w.hardThreshold : w.threshold, w.consumed, 'consumed'],
      [w.providerUsedExclusiveLimit, w.used, 'provider used']];
    for (const [limit, value, basis] of limits) {
      if (limit === null || limit === undefined || value === undefined) continue;
      const h = strictHeadroom(limit, value);
      if (h.status === 'derived' && h.additionalWholePointsBeforeRefusal === 0) return view('constrained', `${name}: no whole point of headroom before the ${phase} refusal limit (${basis} ${value}/${limit})`, d);
    }
  }
  return view('admitted', `${phase} admitted`, d);
}

/**
 * G.1 → G.2: a context handoff verified on receipt (`verifyContextHandoff`) becomes the packet and handoff
 * references plus every evidence reference the handoff carries (input and candidate evidence), so the
 * runner's dispatch and reuse fingerprints cover all of it: a later change re-dispatches the mission.
 * Only exact `{path, sha256}` duplicates are merged (references, never context bodies); a conflicting
 * fingerprint for the same path refuses. Instruction and security content stays inside the packet, so
 * authority, applicability and mandatory constraints are kept. Freshness (`expiresAt`) is checked when
 * the handoff is verified at planning; the runner re-fingerprints the referenced files at dispatch.
 */
export function inputsFromContext({ verified, packet, handoff, packetRef, handoffRef, inputs = [] }) {
  if (verified !== true) fail('context handoff failed verification (fingerprint, freshness or evidence); rebuild it for this recipient');
  if (!ref(packetRef) || !ref(handoffRef) || packetRef.path === handoffRef.path) fail('context packet and handoff need distinct {path, sha256} references');
  if (packet?.role !== 'Executor' || handoff?.role !== packet.role) fail('delegated work needs an Executor context packet and matching handoff');
  const carried = [...(handoff.envelope?.inputEvidence ?? []), ...(handoff.envelope?.candidateEvidence ?? [])];
  const out = [];
  let duplicates = 0;
  for (const i of [packetRef, handoffRef, ...carried, ...inputs]) {
    if (!ref(i)) fail('context and item inputs must be {path, sha256} references');
    const same = out.find(c => c.path === i.path);
    if (same && same.sha256 !== i.sha256) fail(`input ${i.path} conflicts with the fingerprint carried by the context handoff`);
    if (same) { duplicates++; continue; }
    out.push({ path: i.path, sha256: i.sha256 });
  }
  return { inputs: out, carried: carried.length, duplicates, expiresAt: handoff.expiresAt, handoffFingerprint: handoff.fingerprint };
}

/**
 * Builds a validated INT-09G.2 task from a delegation spec: items may declare `criteria` (G.3) and a
 * resolved `context` (G.1); `budget` comes from the recorded G.4 admission. Declared evidence or budget
 * cannot be combined with a derived one, so a caller cannot override the qualified source.
 */
export function deriveDelegationTask(spec, { plan, planRef, admission, contexts = {} } = {}) {
  if (!isObject(spec) || !Array.isArray(spec.items)) fail('delegation spec must be an object with items');
  if (spec.budget !== undefined && admission !== undefined) fail('budget is derived from the recorded G.4 admission; omit it from the spec');
  if (plan !== undefined && !ref(planRef)) fail('verification plan needs a {path, sha256} reference');
  if (plan !== undefined && !isGateViewPlan(plan)) fail('verification plan must be a G.3 gate-view plan (aee evidence plan --gate-view)');
  const derivation = { evidence: {}, context: {}, budget: admission ?? null, verificationPlan: plan === undefined ? null : planRef };
  const items = spec.items.map(raw => {
    if (!isObject(raw)) fail('items must be objects');
    const { criteria, context, ...item } = raw;
    if (criteria !== undefined) {
      if (plan === undefined) fail(`${item.id}: criteria require a verification plan`);
      if (item.evidence !== undefined) fail(`${item.id}: evidence is derived from the verification plan; omit it`);
      item.evidence = evidenceFromPlan(plan, criteria);
      derivation.evidence[item.id] = { criteria, evidence: item.evidence };
    }
    if (context !== undefined) {
      const resolved = contexts[item.id] ?? fail(`${item.id}: context handoff not resolved`);
      if (resolved.handoff?.envelope?.mission?.id !== item.id) fail(`${item.id}: context handoff is addressed to another mission`);
      const c = inputsFromContext({ ...resolved, inputs: item.inputs ?? [] });
      item.inputs = c.inputs;
      derivation.context[item.id] = { inputs: c.inputs.length, carried: c.carried, duplicates: c.duplicates, expiresAt: c.expiresAt,
        freshness: 'verified at planning and again at each runner consumption', handoffFingerprint: c.handoffFingerprint,
        binding: { packet: resolved.packetRef, handoff: resolved.handoffRef },
        carriedPaths: [...(resolved.handoff.envelope?.inputEvidence ?? []), ...(resolved.handoff.envelope?.candidateEvidence ?? [])].map(e => e.path) };
    }
    return item;
  });
  const task = { ...spec, items, ...(admission ? { budget: { admission: admission.admission, reason: admission.reason } } : {}),
    ...(plan !== undefined ? { verificationPlan: planRef } : {}) };
  if (plan !== undefined && spec.verificationPlan !== undefined) fail('verificationPlan is derived; omit it from the spec');
  return { task: validateTask(task), derivation };
}

/**
 * Attaches each verified G.1 binding to the projected runner mission that consumes it (INT-09G.6.1), so the
 * runner re-verifies the handoff at every consumption instead of relying on input re-fingerprinting.
 */
export function bindRunnerContext(plan, derivation) {
  const nested = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  for (const m of plan.missions) {
    const written = (derivation.context?.[m.id]?.carriedPaths ?? []).filter(p => m.outputs.some(o => nested(p, o)));
    if (written.length) fail(`${m.id}: outputs overwrite evidence its context handoff carries (${written.join(', ')}); a bound mission needs separate outputs (rebuild the handoff or run it natively)`);
  }
  const bound = { ...plan, missions: plan.missions.map(m => derivation.context?.[m.id]?.binding ? { ...m, context: derivation.context[m.id].binding } : m) };
  return validateMissionPlan(bound);
}
