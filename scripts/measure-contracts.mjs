#!/usr/bin/env node
// Deterministic serialized size of representative runner envelopes: legacy (pre-INT-07 context) vs current.
// Synthetic fixed hashes/summaries; no I/O beyond the packaged example plan, no model call.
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

const done = new Map(plan.missions.map(m => [m.id, record(m, plan.correction.checks.includes(m.id) ? 'blocked' : 'completed')]));
const feedback = plan.correction.checks.map(id => ({ id, result: done.get(id).result }));
const scenarios = [...plan.missions.map(m => [m.id, m, []]), ['deliver-correction', plan.missions.find(m => m.id === plan.correction.deliver), feedback]];
const measure = text => ({ chars: text.length, bytes: Buffer.byteLength(text, 'utf8') });
const rows = [];
for (const backend of ['native', 'paseo']) for (const [name, m, fb] of scenarios) {
  const before = measure(legacy(m, done, fb)), after = measure(current(m, done, fb, backend));
  rows.push({ backend, scenario: name, beforeBytes: before.bytes, afterBytes: after.bytes, beforeChars: before.chars, afterChars: after.chars,
    reductionPct: Number((100 * (before.bytes - after.bytes) / before.bytes).toFixed(1)) });
}
const total = backend => rows.filter(r => r.backend === backend).reduce((a, r) => ({ before: a.before + r.beforeBytes, after: a.after + r.afterBytes }), { before: 0, after: 0 });
const totals = Object.fromEntries(['native', 'paseo'].map(b => { const t = total(b); return [b, { ...t, reductionPct: Number((100 * (t.before - t.after) / t.before).toFixed(1)) }]; }));
process.stdout.write(JSON.stringify({ basis: 'serialized UTF-8 bytes and characters; tokens not measured', rows, totals }, null, 2) + '\n');
