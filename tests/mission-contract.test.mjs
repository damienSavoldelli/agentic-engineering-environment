import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMissionEnvelope, NATIVE_SCHEMA_REFERENCE, RUNNER_INSTRUCTIONS } from '../core/mission-contract.mjs';
import { resultSchema } from '../integrations/harnesses/native-adapters.js';

const sha = c => c.repeat(64);
const deliver = { id: 'deliver', result: { status: 'completed', summary: 'Delivered', evidence: ['d.md'] }, evidence: [{ path: 'd.md', sha256: sha('a') }] };
const frame = { id: 'frame', result: { status: 'completed', summary: 'Framed', evidence: ['f.md'] }, evidence: [{ path: 'f.md', sha256: sha('b') }] };
const check = { id: 'validator', adapter: 'codex', executionBackend: 'paseo', executionConfig: { agentId: 'private-agent' }, prompt: 'Check', acceptance: ['Verdict'],
  dependsOn: ['frame', 'deliver'], inputs: ['in.md'], outputs: ['v.md'] };
const inputEvidence = [{ path: 'in.md', sha256: sha('c') }];

test('envelope is deterministic and states each fact once', () => {
  const args = { mission: check, inputEvidence, dependencies: [frame, deliver], candidateId: 'deliver' };
  const text = JSON.stringify(buildMissionEnvelope(args));
  assert.equal(text, JSON.stringify(buildMissionEnvelope(structuredClone(args))));
  const e = JSON.parse(text);
  assert.deepEqual(Object.keys(e.mission), ['id', 'prompt', 'acceptance', 'outputs']);
  for (const marker of ['private-agent', 'paseo', 'executionConfig', 'dependsOn']) assert(!text.includes(marker), marker);
  assert.deepEqual(e.candidateEvidence, deliver.evidence);
  assert.equal(text.split(sha('a')).length - 1, 1, 'candidate fingerprint appears once');
  assert.deepEqual(e.dependencyResults, [
    { id: 'frame', status: 'completed', summary: 'Framed', evidence: frame.evidence },
    { id: 'deliver', status: 'completed', evidence: 'candidateEvidence' }]);
  assert(!text.includes('Delivered'), 'author summary is withheld from the independent check');
  assert(!('correctionFeedback' in e));
  assert.equal(e.instructions, RUNNER_INSTRUCTIONS);
  assert.equal(e.resultSchema, NATIVE_SCHEMA_REFERENCE);
});

test('mandatory runner instructions and Git attribution rule are preserved', () => {
  for (const rule of ['Do not spawn or delegate', 'Do not select or change model or reasoning effort', 'Do not bypass approvals',
    'No remote operations, publication, push, paid API, or fallback', 'Never add AI co-author trailers', 'Report blocked']) assert(RUNNER_INSTRUCTIONS.includes(rule), rule);
});

test('schema is embedded when not natively enforced; feedback is compact references', () => {
  const blocked = { id: 'validator', result: { status: 'blocked', summary: 'Fix X', evidence: ['v.md'] } };
  const e = buildMissionEnvelope({ mission: { ...check, id: 'deliver', dependsOn: [] }, inputEvidence, correctionFeedback: [blocked], resultSchema });
  assert.deepEqual(e.resultSchema, resultSchema);
  assert.deepEqual(e.correctionFeedback, [{ id: 'validator', status: 'blocked', summary: 'Fix X', evidence: ['v.md'] }]);
  assert(!('candidateEvidence' in e));
  assert.throws(() => buildMissionEnvelope({ mission: check, inputEvidence, dependencies: [frame], candidateId: 'deliver' }), /candidate/);
});

test('INT-09G.3: a check mission may carry one gate-view verification plan reference, never a peer verdict', () => {
  const plan = { path: 'plan.json', sha256: sha('e') };
  const e = buildMissionEnvelope({ mission: check, inputEvidence, dependencies: [frame, deliver], candidateId: 'deliver', verificationPlan: plan });
  assert.deepEqual(e.verificationPlan, plan);
  assert(!('verificationPlan' in buildMissionEnvelope({ mission: check, inputEvidence, dependencies: [frame, deliver], candidateId: 'deliver' })));
  for (const bad of [{ path: 'p.json' }, { path: 'p.json', sha256: 'x' }, { ...plan, verdict: 'pass' }, { ...plan, path: '' }, { ...plan, path: '  ' }])
    assert.throws(() => buildMissionEnvelope({ mission: check, inputEvidence, dependencies: [frame, deliver], candidateId: 'deliver', verificationPlan: bad }), /verificationPlan/);
  assert.throws(() => buildMissionEnvelope({ mission: { ...check, id: 'deliver', dependsOn: [] }, inputEvidence, verificationPlan: plan }), /check mission/);
});
