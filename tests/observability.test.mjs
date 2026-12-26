import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { correlation, metricEvent, observation, aggregate, opaque, summarizeJournal, summarizeLifecycle } from '../observability/metrics.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { openSessionLifecycle } from '../core/session-lifecycle.mjs';

const worker = correlation({ runId: 'run', missionId: opaque('mission'), executionId: 'execution', harness: 'codex', backend: 'native', role: 'validator' });
const event = (id, type, details = {}, context = worker) => ({ id: opaque(id), event: metricEvent(context, type, details) });
const usage = (sampleId, tokens) => observation({ kind: 'usage', sampleId, basis: 'measured', mode: 'delta', tokens });
async function temporary(t) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-observability-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}
const plan = { concurrency: 1, deadlineMs: 2000, timeoutMs: 1000, missions: [{ id: 'receipt', adapter: 'claude', prompt: 'private-prompt-marker', acceptance: ['Receipt'], dependsOn: [], inputs: [], outputs: ['receipt.md'] }] };

// Fixed values, never timing thresholds or a real CLI/SDK.
test('correlation, per-response deduplication, unknown counters and overlapping token categories', () => {
  const a = event('a', 'observation', { observation: usage('response', { input: 20, cached: 10, output: 4 }) });
  const b = event('b', 'observation', { observation: usage('response-2', { input: 0, cached: 0, output: 2, reasoning: 1 }) });
  const duplicate = event('duplicate', 'observation', { observation: a.event.observation });
  const root = event('root', 'run-stop', { durationMs: 100 }, correlation({ runId: 'run' }));
  const records = [a, b, a, duplicate, event('end', 'result', { durationMs: 80 }), root];
  const summary = aggregate(records);
  assert.deepEqual(summary, aggregate(records.toReversed()));
  const g = summary.find(g => g.context.actor === 'subagent');
  assert.equal(g.context.role, 'validator');
  assert.equal(g.context.agent, g.context.execution);
  assert.equal(g.context.parentAgent, opaque('run'));
  assert.deepEqual(g.tokens.input, { observed: 20, samples: 2, missing: 0, availability: 'reported' });
  assert.equal(g.tokens.output.observed, 6);
  assert.equal(g.tokens.cached.observed, 10); // No sum with inclusive input.
  assert.deepEqual(g.tokens.reasoning, { observed: 1, samples: 1, missing: 1, availability: 'partial' });
  assert.equal(g.usageSamples, 2);
  assert.equal(g.events.observation, 2);
  assert.equal(g.durationMs, 80);
  const orchestrator = summary.find(g => g.context.actor === 'orchestrator');
  assert.equal(orchestrator.tokens.input.observed, null);
  assert.equal(orchestrator.tokens.input.availability, 'unavailable');
  assert.equal(orchestrator.durationMs, 100); // Wall times are separate, never added.
  assert.deepEqual(orchestrator.quotaSnapshots, []);
  assert.throws(() => aggregate([a, { ...a, event: metricEvent(worker, 'start') }]), /conflicting event/);
  assert.throws(() => aggregate([a, event('other', 'observation', { observation: a.event.observation }, { ...worker, execution: opaque('other'), agent: opaque('other') })]), /conflicting receipt/);
  assert.throws(() => aggregate([a, event('role-change', 'start', {}, { ...worker, role: 'executor' })]), /attribution/);
});

test('measured zero, unavailable, context windows, quota snapshots and sanitized decisions remain distinct', () => {
  const o = observation({ kind: 'usage', sampleId: 'private-response', basis: 'measured', mode: 'delta', tokens: { input: 0 }, contextWindowUsed: 300, prompt: 'private-prompt', credentials: 'private-key' });
  const quota = observation({ kind: 'quota', sampleId: 'quota-sample', basis: 'measured', bucket: 'private-subscription', unit: 'percent', remaining: 12.5, limit: 100, observedAt: '2026-12-26T00:00:00Z' });
  const records = [event('u', 'observation', { observation: o }), event('q', 'observation', { observation: quota })];
  for (const [kind, field, value] of [['permission', 'decision', 'require-owner'], ['human', 'state', 'requested']]) {
    records.push(event(kind, 'observation', { observation: observation({ kind, sampleId: kind, basis: 'measured', [field]: value, toolOutput: 'private-output' }) }));
  }
  const [g] = aggregate(records);
  assert.equal(g.tokens.input.observed, 0);
  assert.equal(g.tokens.output.observed, null);
  assert.equal(g.contextWindow[0].used, 300);
  assert.equal(g.quotaSnapshots[0].remaining, 12.5);
  assert.equal(g.decisions['require-owner'], 1);
  assert.equal(g.human.requested, 1);
  assert(!JSON.stringify(g).includes('private-'));
  for (const bad of [{ mode: 'cumulative' }, { basis: 'estimated' }, { tokens: { input: -1 } }]) {
    assert.throws(() => observation({ kind: 'usage', sampleId: 'x', basis: 'measured', mode: 'delta', ...bad }));
  }
  assert.throws(() => aggregate([event('payload', 'start', {}, { ...worker, payload: 'secret' })]), /correlation/);
});

test('runner persists sanitized measurements, recovers and reuses evidence without launching another execution', async t => {
  const cwd = await temporary(t);
  let calls = 0, late;
  const adapter = async ({ mission, observe }) => {
    calls++;
    late = observe;
    await observe({ kind: 'usage', sampleId: 'private-response', basis: 'measured', mode: 'delta', tokens: { input: 5, output: 0 }, raw: 'private-output' });
    await writeFile(path.join(cwd, 'receipt.md'), 'Synthetic receipt');
    return { status: 'completed', summary: 'private-result-marker', evidence: mission.outputs };
  };
  const options = { cwd, adapters: { claude: adapter }, roles: { receipt: 'executor' } };
  const first = await orchestrate(plan, options);
  assert.equal(first.status, 'completed');
  assert.throws(() => late({}), /window closed/);
  const journal = path.join(cwd, '.orchestration/journal.jsonl');
  const before = await summarizeJournal(journal);
  assert.deepEqual(before, await summarizeJournal(journal));
  const g = before.groups.find(g => g.usageSamples);
  assert.equal(g.context.role, 'executor');
  assert.equal(g.tokens.input.observed, 5);
  assert.equal(g.tokens.reasoning.observed, null);
  assert(g.durationMs >= 0);
  assert.equal((await stat(path.dirname(journal))).mode & 0o777, 0o700);
  assert.equal((await stat(journal)).mode & 0o777, 0o600);
  assert.equal((await orchestrate(plan, options)).status, 'completed');
  assert.equal(calls, 1);
  const recovered = await summarizeJournal(journal);
  assert.equal(recovered.groups.reduce((n, g) => n + (g.events.start ?? 0), 0), 1);
  assert.equal(recovered.groups.reduce((n, g) => n + (g.events.reuse ?? 0), 0), 1);
  const reuse = recovered.groups.find(g => g.events.reuse);
  assert.equal(reuse.context.agent, null); // No fresh agent is invented for reuse.
  assert.equal(reuse.tokens.input.observed, null);
  assert.equal(reuse.action, 'evidence-reused');
  assert.equal(recovered.missions.reduce((n, m) => n + m.executionsStarted, 0), 1);
  assert.equal(recovered.missions.reduce((n, m) => n + m.evidenceReused, 0), 1);
  for (const marker of ['private-prompt', 'private-result', 'private-output', cwd, 'receipt.md']) assert(!JSON.stringify(recovered).includes(marker));
  const text = await readFile(journal, 'utf8');
  await writeFile(journal, text + '{');
  await assert.rejects(summarizeJournal(journal), /truncated/);
});

test('uncertain execution prevention, explicit reconciliation and retry have distinct durable evidence', async t => {
  const cwd = await temporary(t);
  let calls = 0;
  const adapter = async () => { calls++; throw Object.assign(new Error('private-error'), { code: 'AEE_TIMEOUT' }); };
  const options = { cwd, adapters: { claude: adapter } };
  await orchestrate(plan, options);
  await orchestrate(plan, options);
  assert.equal(calls, 1);
  const journal = path.join(cwd, '.orchestration/journal.jsonl');
  const summary = await summarizeJournal(journal);
  assert.equal(summary.groups.reduce((n, g) => n + (g.reasons.timeout ?? 0), 0), 1);
  assert.equal(summary.groups.filter(g => g.action === 'reconcile-before-retry').length, 1);
  const directory = path.join(cwd, '.orchestration/lifecycle');
  const sessions = path.join(directory, 'sessions.jsonl');
  let lifecycle = await openSessionLifecycle(directory);
  const record = JSON.parse((await readFile(sessions, 'utf8')).split('\n')[0]);
  await lifecycle.reconcile(record.executionId, r => ({ executionId: r.executionId, providerSessionId: r.providerSessionId, state: 'failed' }));
  await lifecycle.close();
  const recovered = await summarizeLifecycle(sessions);
  assert.equal(recovered.groups[0].operations.reconcile, 1);
  assert.equal(recovered.groups[0].state, 'failed');
  assert.equal(recovered.groups[0].execution, opaque(record.executionId));
  await orchestrate(plan, options);
  assert.equal(calls, 2);
  assert.equal((await summarizeJournal(journal)).groups.reduce((n, g) => n + (g.events.retry ?? 0), 0), 1);
  assert(!JSON.stringify(await summarizeJournal(journal)).includes('private-error'));
});

test('cancellation remains intent, and legacy metadata never fabricates metrics or reconciliation', async t => {
  const cwd = await temporary(t), controller = new AbortController();
  await orchestrate(plan, { cwd, signal: controller.signal, adapters: { claude: async () => { controller.abort(); throw new Error('interrupted'); } } });
  const journal = path.join(cwd, '.orchestration/journal.jsonl');
  const summary = await summarizeJournal(journal);
  assert.equal(summary.groups.reduce((n, g) => n + (g.reasons['cancel-requested'] ?? 0), 0), 1);
  const sessions = path.join(cwd, '.orchestration/lifecycle/sessions.jsonl');
  const lifecycle = await summarizeLifecycle(sessions);
  assert.equal(lifecycle.groups[0].state, 'unknown');
  assert.equal(lifecycle.groups[0].cancellationRequested, true);
  const rows = (await readFile(sessions, 'utf8')).trim().split('\n').map(JSON.parse);
  await writeFile(sessions, rows.map(({ telemetry, ...row }) => JSON.stringify(row)).join('\n') + '\n');
  const legacy = await summarizeLifecycle(sessions);
  assert.equal(legacy.legacyTransitions, rows.length);
  assert.deepEqual(legacy.groups[0].operations, {});
  const reopened = await openSessionLifecycle(path.dirname(sessions));
  assert.equal(reopened.get(rows[0].missionId).state, 'unknown');
  await reopened.close();
  await writeFile(journal, JSON.stringify({ type: 'start', prompt: 'private' }) + '\n');
  assert.deepEqual(await summarizeJournal(journal), { groups: [], missions: [], legacyEvents: 1, coverage: 'reported-events-only' });
});
