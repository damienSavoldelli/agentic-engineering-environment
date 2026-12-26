import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildClosure, budgetSummary, persistClosure, renderSummary } from '../core/mission-closure.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';

const mission = (id, dependsOn = []) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: [`${id} receipt`], dependsOn, inputs: [], outputs: [`${id}.md`] });
const plan = (maxCycles = 1) => ({ concurrency: 1, deadlineMs: 10000, timeoutMs: 5000,
  missions: [mission('deliver'), mission('review', ['deliver']), mission('validate', ['deliver'])],
  correction: { deliver: 'deliver', checks: ['review', 'validate'], maxCycles } });
const workspace = async t => {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-closure-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
};
const adapter = (cwd, dispatched, verdicts = {}) => async ({ mission: m, observe }) => {
  dispatched.push(m.id);
  await observe({ kind: 'usage', sampleId: `${m.id}-${dispatched.length}`, basis: 'measured', mode: 'delta', tokens: { input: 10, output: 2, cached: 0, reasoning: 1 } });
  await writeFile(path.join(cwd, m.outputs[0]), `${m.id}\n`);
  const status = verdicts[m.id] ?? 'completed';
  return { status, summary: `${m.id} ${status} at ${cwd}`, evidence: status === 'completed' ? m.outputs : [] };
};

test('runner closes automatically from verified results and gate verdicts, idempotently and without re-dispatch', async t => {
  const cwd = await workspace(t);
  const dispatched = [];
  const first = await orchestrate(plan(), { cwd, adapters: { codex: adapter(cwd, dispatched) } });
  assert.equal(first.status, 'completed');
  assert.equal(first.closure.status, 'closed');
  assert.equal(first.closure.reused, false);
  const closure = JSON.parse(await readFile(first.closure.record, 'utf8'));
  assert.deepEqual(closure.gates.verdicts.map(v => [v.id, v.verdict]), [['review', 'pass'], ['validate', 'pass']]);
  assert.deepEqual(closure.gates.candidate.map(e => e.path), ['deliver.md']);
  assert.deepEqual(Object.fromEntries(Object.entries(closure.usage).map(([k, u]) => [k, [u.availability, u.samples, u.tokens.input]])),
    { execution: ['reported', 1, 10], validation: ['reported', 2, 20], coordination: ['unavailable', 0, null], unattributed: ['unavailable', 0, null] });
  assert.equal(closure.budget.enforced, false);
  assert.doesNotMatch(JSON.stringify(closure), new RegExp(cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no local workspace paths in closure content');
  assert.match(await readFile(first.closure.summary, 'utf8'), /^# Mission closure: closed/);

  // Rerun: valid evidence is reused, no mission or gate is dispatched again, closure record is reused unchanged.
  const second = await orchestrate(plan(), { cwd, adapters: { codex: adapter(cwd, dispatched) } });
  assert.deepEqual(dispatched, ['deliver', 'review', 'validate']);
  assert.equal(second.closure.fingerprint, first.closure.fingerprint);
  assert.equal(second.closure.reused, true);
  assert.equal(await readFile(path.join(cwd, '.orchestration/closure/latest.json'), 'utf8'), await readFile(first.closure.record, 'utf8'));

  // Changed evidence produces a new record; the earlier closure is preserved as history.
  await writeFile(path.join(cwd, 'deliver.md'), 'tampered\n');
  const third = await orchestrate(plan(), { cwd, adapters: { codex: adapter(cwd, dispatched) } });
  assert.equal(third.closure.status, 'closed');
  assert.notEqual(third.closure.fingerprint, first.closure.fingerprint);
  const names = await readdir(path.join(cwd, '.orchestration/closure'));
  assert.ok(names.includes(`${first.closure.fingerprint}.json`) && names.includes(`${third.closure.fingerprint}.json`));
});

test('a blocked independent gate with exhausted corrections yields an explicit blocked closure', async t => {
  const cwd = await workspace(t);
  const report = await orchestrate(plan(0), { cwd, adapters: { codex: adapter(cwd, [], { review: 'blocked' }) } });
  assert.equal(report.status, 'blocked');
  assert.equal(report.closure.status, 'blocked');
  const closure = JSON.parse(await readFile(report.closure.record, 'utf8'));
  assert.deepEqual(closure.gates.verdicts.map(v => [v.id, v.verdict]), [['review', 'blocked'], ['validate', 'pass']]);
  assert.ok(closure.reasons.includes('review: blocked'));
});

test('missing evidence after a failure is reported, never closed', async t => {
  const cwd = await workspace(t);
  const failing = async ({ mission: m }) => { if (m.id === 'review') throw new Error('synthetic failure'); return adapter(cwd, [])({ mission: m, observe: async () => {} }); };
  const report = await orchestrate(plan(), { cwd, adapters: { codex: failing } });
  assert.equal(report.status, 'failed');
  assert.equal(report.closure.status, 'blocked');
  const closure = JSON.parse(await readFile(report.closure.record, 'utf8'));
  assert.equal(closure.run.stopReason, 'failure');
  assert.equal(closure.missions.find(m => m.id === 'review').status, 'unreconciled');
});

test('a run deadline is reported as a timeout stop reason', async t => {
  const cwd = await workspace(t);
  const slow = async ({ mission: m, signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  const report = await orchestrate({ ...plan(), deadlineMs: 50 }, { cwd, adapters: { codex: slow } });
  const closure = JSON.parse(await readFile(report.closure.record, 'utf8'));
  assert.equal(closure.run.stopReason, 'timeout');
  assert.notEqual(closure.status, 'closed');
});

const records = (overrides = {}) => new Map(['deliver', 'review', 'validate'].map(id => [id, {
  result: { status: 'completed', summary: id, evidence: [`${id}.md`] }, evidence: [{ path: `${id}.md`, sha256: 'a'.repeat(64) }], current: true, ...overrides[id] }]));
const done = { status: 'completed', stopReason: null, failedMission: null };

test('closure aggregation is deterministic and distinguishes closed, incomplete, stale and blocked', () => {
  const a = buildClosure({ plan: plan(), records: records(), run: done });
  assert.equal(a.status, 'closed');
  assert.equal(buildClosure({ plan: plan(), records: records(), run: done }).fingerprint, a.fingerprint);
  const missing = records(); missing.delete('validate');
  const incomplete = buildClosure({ plan: plan(), records: missing, run: { status: 'interrupted', stopReason: 'cancel-requested', failedMission: null } });
  assert.equal(incomplete.status, 'incomplete');
  assert.deepEqual(incomplete.reasons, ['run interrupted (cancel-requested)', 'validate: missing']);
  const stale = buildClosure({ plan: plan(), records: records({ deliver: { current: false } }), run: done });
  assert.equal(stale.status, 'incomplete');
  assert.deepEqual(stale.gates.candidate, []);
  assert.equal(buildClosure({ plan: plan(), records: records(), run: { status: 'failed', stopReason: 'budget', failedMission: 'validate' } }).status, 'blocked');
  const ungated = { ...plan(), correction: undefined };
  assert.deepEqual(buildClosure({ plan: ungated, records: records(), run: done }).reasons, ['closed without declared independent gates']);
  assert.match(renderSummary(a), /Gates on deliver: review=pass, validate=pass/);
});

test('budget decisions are summarized from journal rows with the last refusal', () => {
  const rows = [{ type: 'budget-baseline' }, { type: 'budget', id: 'deliver', decision: { admit: true, phase: 'execution', reasons: [] } },
    { type: 'budget', id: 'review', decision: { admit: false, phase: 'validation', reasons: ['fiveHour: validation budget exhausted (8/8)'] } },
    { type: 'budget', id: 'other-plan', decision: { admit: false } }];
  assert.deepEqual(budgetSummary(rows, ['deliver', 'review', 'validate']), { enforced: true, admitted: 1, refused: 1,
    lastRefusal: { mission: 'review', phase: 'validation', reasons: ['fiveHour: validation budget exhausted (8/8)'] } });
  assert.deepEqual(budgetSummary([], ['deliver']), { enforced: false, admitted: 0, refused: 0, lastRefusal: null });
});

test('persistence is idempotent, ignores interrupted temporary writes and fails closed on conflicts', async t => {
  const dir = await workspace(t);
  const closure = buildClosure({ plan: plan(), records: records(), run: done });
  await writeFile(path.join(dir, 'leftover'), '');
  const first = await persistClosure(dir, closure);
  await writeFile(path.join(dir, 'closure', `.latest.json.interrupted.tmp`), '{partial');
  assert.equal((await persistClosure(dir, closure)).reused, true);
  assert.equal(first.reused, false);
  await writeFile(first.record, '{"tampered":true}\n');
  await assert.rejects(persistClosure(dir, closure), /closure record conflict/);
});
