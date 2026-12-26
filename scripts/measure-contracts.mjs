#!/usr/bin/env node
// Deterministic serialized size of representative runner envelopes: legacy (pre-INT-07 context), previous
// (aee-mission/2) and current; plus role-addressed delegation policy bytes.
// Synthetic fixed hashes/summaries; no I/O beyond the packaged example plan and policy, no model call.
// Reports UTF-8 bytes and JS string characters only. Tokens are not measured here.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildMissionEnvelope } from '../core/mission-contract.mjs';
import { resultSchema } from '../integrations/harnesses/native-adapters.js';

const plan = JSON.parse(await readFile(new URL('../examples/component-integration/aidd.json', import.meta.url), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const evidenceOf = paths => paths.map(path => ({ path, sha256: sha(path) }));
const summary = id => `Synthetic ${id} summary of representative length for deterministic measurement only; no model output.`;
const record = (m, status = 'completed') => ({ id: m.id, result: { status, summary: summary(m.id), evidence: m.outputs }, evidence: evidenceOf(m.outputs) });
const legacyInstructions = 'Perform this mission using the existing native configuration and any methodology explicitly required by the mission. Do not spawn or delegate additional agent sessions. Do not select or change model or reasoning effort. Do not bypass approvals or change permissions. No remote operations, publication, push, paid API, or fallback. Return only the specified structured result. Completed requires all declared output files. Report blocked if acceptance cannot be met.';

// Verbatim shape of orchestrator.js at e077b72.
function legacy(m, done, feedback) {
  return JSON.stringify({ mission: m, inputEvidence: evidenceOf(m.inputs),
    ...(plan.correction?.checks.includes(m.id) ? { candidateEvidence: done.get(plan.correction.deliver).evidence } : {}),
    dependencyResults: m.dependsOn.map(id => ({ id, result: done.get(id).result, evidence: done.get(id).evidence })), correctionFeedback: feedback,
    instructions: legacyInstructions, resultSchema });
}
function current(m, done, feedback, backend) {
  return JSON.stringify(buildMissionEnvelope({ mission: m, inputEvidence: evidenceOf(m.inputs),
    dependencies: m.dependsOn.map(id => ({ id, result: done.get(id).result, evidence: done.get(id).evidence })),
    candidateId: plan.correction?.checks.includes(m.id) ? plan.correction.deliver : undefined, correctionFeedback: feedback,
    resultSchema: backend === 'native' ? undefined : resultSchema }));
}

// aee-mission/2 (8082c82): the candidate dependency still carried the author's summary.
function previous(m, done, feedback, backend) {
  const e = JSON.parse(current(m, done, feedback, backend));
  e.contract = 'aee-mission/2';
  e.dependencyResults = e.dependencyResults.map(d => d.evidence === 'candidateEvidence'
    ? { id: d.id, status: d.status, summary: done.get(d.id).result.summary, evidence: d.evidence } : d);
  return JSON.stringify(e);
}

const done = new Map(plan.missions.map(m => [m.id, record(m, plan.correction.checks.includes(m.id) ? 'blocked' : 'completed')]));
const feedback = plan.correction.checks.map(id => ({ id, result: done.get(id).result }));
const scenarios = [...plan.missions.map(m => [m.id, m, []]), ['deliver-correction', plan.missions.find(m => m.id === plan.correction.deliver), feedback]];
const measure = text => ({ chars: text.length, bytes: Buffer.byteLength(text, 'utf8') });
const rows = [];
for (const backend of ['native', 'paseo']) for (const [name, m, fb] of scenarios) {
  const before = measure(legacy(m, done, fb)), prior = measure(previous(m, done, fb, backend)), after = measure(current(m, done, fb, backend));
  rows.push({ backend, scenario: name, beforeBytes: before.bytes, previousBytes: prior.bytes, afterBytes: after.bytes, beforeChars: before.chars, afterChars: after.chars,
    reductionPct: Number((100 * (before.bytes - after.bytes) / before.bytes).toFixed(1)) });
}
const pct = (from, to) => Number((100 * (from - to) / from).toFixed(1));
const total = backend => rows.filter(r => r.backend === backend).reduce((a, r) => ({ before: a.before + r.beforeBytes, previous: a.previous + r.previousBytes, after: a.after + r.afterBytes }), { before: 0, previous: 0, after: 0 });
const totals = Object.fromEntries(['native', 'paseo'].map(b => { const t = total(b); return [b, { ...t, reductionPct: pct(t.before, t.after), reductionFromPreviousPct: pct(t.previous, t.after) }]; }));

// Delegation policy bytes a role must read: whole file vs the sections addressed to it (heading "— readers").
const policy = await readFile(new URL('../core/policies/delegation.md', import.meta.url), 'utf8');
const sections = policy.split(/^(?=## )/m).slice(1).map(text => ({ readers: text.split('\n')[0].split(' — ')[1] ?? '', bytes: Buffer.byteLength(text, 'utf8') }));
const addressed = role => sections.filter(s => s.readers.includes('all roles') || s.readers.includes(role)).reduce((a, s) => a + s.bytes, 0);
const fullBytes = Buffer.byteLength(policy, 'utf8');
const roleContext = Object.fromEntries(['Explorer', 'Executor', 'Validator', 'Reviewer'].map(role => [role, { fullPolicyBytes: fullBytes, addressedBytes: addressed(role), reductionPct: pct(fullBytes, addressed(role)) }]));
process.stdout.write(JSON.stringify({ basis: 'serialized UTF-8 bytes and characters; tokens not measured', rows, totals, roleContext }, null, 2) + '\n');
