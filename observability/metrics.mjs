// A projection of the existing runner journal, not a second telemetry store.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const opaque = value => createHash('sha256').update(String(value)).digest('hex');
const ref = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const utc = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*Z$/.test(value) && Number.isFinite(Date.parse(value));
const count = value => value === null || (Number.isSafeInteger(value) && value >= 0);
const counters = ['input', 'output', 'cached', 'reasoning'];
const types = ['run-start', 'run-stop', 'start', 'result', 'failure', 'reuse', 'duplicate-prevented', 'retry', 'correction', 'observation', 'budget-baseline', 'budget-policy', 'budget', 'process-exit', 'result-rejected', 'reconciliation'];
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const roles = ['orchestrator', 'executor', 'explorer', 'reviewer', 'validator', 'unspecified'];
export function correlation({ runId, missionId = null, executionId = null, harness = 'runner', backend = 'local', role = 'orchestrator' }) {
  if (!roles.includes(role) || !['runner', 'codex', 'claude'].includes(harness) || !['local', 'native', 'paseo'].includes(backend)) throw new Error('invalid telemetry correlation');
  return { run: opaque(runId), mission: missionId, execution: executionId ? opaque(executionId) : null,
    agent: executionId ? opaque(executionId) : missionId ? null : opaque(runId), parentAgent: executionId ? opaque(runId) : null,
    actor: missionId ? 'subagent' : 'orchestrator', role, harness, backend };
}

// Trusted adapters supply explicit per-response deltas only. No cumulative/context
// counters can be silently converted into consumption. Unknown fields are discarded.
export function observation(value) {
  if (!value || typeof value.sampleId !== 'string' || !value.sampleId || value.basis !== 'measured') throw new Error('explicit measured observation identity required');
  const base = { kind: value.kind, sample: opaque(value.sampleId), basis: 'measured' };
  if (value.kind === 'usage') {
    if (value.mode !== 'delta') throw new Error('usage must be a per-response delta');
    const tokens = Object.fromEntries(counters.map(key => [key, value.tokens?.[key] ?? null]));
    if (!Object.values(tokens).every(count) || !count(value.contextWindowUsed ?? null)) throw new Error('invalid usage counters');
    return { ...base, mode: 'delta', tokens, contextWindowUsed: value.contextWindowUsed ?? null };
  }
  if (value.kind === 'quota') {
    if (typeof value.bucket !== 'string' || !value.bucket || !['percent', 'requests', 'tokens'].includes(value.unit) ||
        !amount(value.remaining) || !amount(value.limit) || value.remaining > value.limit || !utc(value.observedAt) || (value.unit === 'percent' && value.limit > 100)) throw new Error('invalid explicit quota snapshot');
    return { ...base, bucket: opaque(value.bucket), unit: value.unit, remaining: value.remaining, limit: value.limit, observedAt: new Date(value.observedAt).toISOString() };
  }
  if (value.kind === 'permission' && ['allow', 'deny', 'require-owner'].includes(value.decision)) return { ...base, decision: value.decision };
  if (value.kind === 'human' && ['requested', 'resolved'].includes(value.state)) return { ...base, state: value.state };
  throw new Error('unsupported observation');
}

export function metricEvent(context, type, { durationMs = null, reason = null, observation: receipt = null } = {}) {
  if (!types.includes(type) || !count(durationMs) || ![null, 'failure', 'timeout', 'cancel-requested', 'reconciliation-required', 'budget'].includes(reason)) throw new Error('invalid metric event');
  return { version: 1, context, type, durationMs, reason, observation: receipt };
}

function validate(event) {
  const c = event?.context;
  if (!c || !ref(c.run) || (c.mission !== null && !ref(c.mission)) || (c.execution !== null && !ref(c.execution)) || (c.agent !== null && !ref(c.agent)) ||
      (c.parentAgent !== null && !ref(c.parentAgent)) || !['orchestrator', 'subagent'].includes(c.actor) || !roles.includes(c.role) ||
      !['runner', 'codex', 'claude'].includes(c.harness) || !['local', 'native', 'paseo'].includes(c.backend) ||
      Object.keys(c).sort().join() !== 'actor,agent,backend,execution,harness,mission,parentAgent,role,run' ||
      (c.execution !== null && (c.agent !== c.execution || c.parentAgent !== c.run)) ||
      (c.actor === 'subagent' && (c.mission === null || (c.execution === null && (c.agent !== null || c.parentAgent !== null)))) ||
      (c.actor === 'orchestrator' && (c.mission !== null || c.execution !== null || c.agent !== c.run))) throw new Error('invalid metric correlation');
  const o = event.observation;
  if (o) {
    if (c.actor === 'subagent' && c.execution === null) throw new Error('receipt requires execution attribution');
    if (!ref(o.sample) || o.basis !== 'measured') throw new Error('invalid receipt');
    const expected = o.kind === 'usage' ? ['basis', 'contextWindowUsed', 'kind', 'mode', 'sample', 'tokens'] :
      o.kind === 'quota' ? ['basis', 'bucket', 'kind', 'limit', 'observedAt', 'remaining', 'sample', 'unit'] :
        o.kind === 'permission' ? ['basis', 'decision', 'kind', 'sample'] : o.kind === 'human' ? ['basis', 'kind', 'sample', 'state'] : [];
    if (Object.keys(o).sort().join() !== expected.sort().join() ||
        (o.kind === 'usage' && (o.mode !== 'delta' || Object.keys(o.tokens).sort().join() !== counters.toSorted().join() || !Object.values(o.tokens).every(count) || !count(o.contextWindowUsed))) ||
        (o.kind === 'quota' && (!ref(o.bucket) || !['percent', 'requests', 'tokens'].includes(o.unit) || !amount(o.remaining) || !amount(o.limit) || o.remaining > o.limit || !utc(o.observedAt) || (o.unit === 'percent' && o.limit > 100))) ||
        (o.kind === 'permission' && !['allow', 'deny', 'require-owner'].includes(o.decision)) ||
        (o.kind === 'human' && !['requested', 'resolved'].includes(o.state))) throw new Error('invalid receipt');
  }
  if ((event.type === 'observation') !== Boolean(o) || canonical(event) !== canonical(metricEvent(c, event.type, event))) throw new Error('invalid metric schema');
}

export function aggregate(events) {
  const unique = new Map(), bindings = new Map(), receipts = new Map(), groups = new Map();
  for (const { id, event } of events) {
    if (!ref(id)) throw new Error('invalid event identity');
    validate(event);
    const text = canonical(event);
    if (unique.has(id) && unique.get(id) !== text) throw new Error('conflicting event duplicate');
    unique.set(id, text);
  }
  for (const [id, text] of [...unique].sort(([a], [b]) => a.localeCompare(b))) {
    const e = JSON.parse(text), c = e.context;
    if (c.execution) {
      const binding = canonical(c);
      if (bindings.has(c.execution) && bindings.get(c.execution) !== binding) throw new Error('conflicting execution attribution');
      bindings.set(c.execution, binding);
    }
    const groupKey = canonical(c);
    if (!groups.has(groupKey)) groups.set(groupKey, { context: c, events: {}, reasons: {}, durationMs: null,
      tokens: Object.fromEntries(counters.map(k => [k, { observed: null, samples: 0, missing: 0 }])),
      usageSamples: 0, contextWindow: [], quotaSnapshots: [], decisions: { allow: 0, deny: 0, 'require-owner': 0 }, human: { requested: 0, resolved: 0 } });
    const g = groups.get(groupKey), o = e.observation;
    if (o) {
      const receiptKey = `${c.harness}:${o.kind}:${o.sample}`;
      // The same provider response may never be credited to two agents/executions.
      const receipt = canonical({ context: c, observation: o });
      if (receipts.has(receiptKey)) {
        if (receipts.get(receiptKey) !== receipt) throw new Error('conflicting receipt or attribution');
        continue;
      }
      receipts.set(receiptKey, receipt);
      if (o.kind === 'usage') {
        g.usageSamples++;
        for (const key of counters) {
          const t = g.tokens[key];
          if (o.tokens[key] === null) t.missing++;
          else { t.observed = (t.observed ?? 0) + o.tokens[key]; t.samples++; if (!Number.isSafeInteger(t.observed)) throw new Error('token aggregate overflow'); }
        }
        if (o.contextWindowUsed !== null) g.contextWindow.push({ sample: o.sample, used: o.contextWindowUsed });
      }
      if (o.kind === 'quota') g.quotaSnapshots.push(o);
      if (o.kind === 'permission') g.decisions[o.decision]++;
      if (o.kind === 'human') g.human[o.state]++;
    }
    if (e.reason) g.reasons[e.reason] = (g.reasons[e.reason] ?? 0) + 1;
    g.events[e.type] = (g.events[e.type] ?? 0) + 1;
    if (e.durationMs !== null && ['result', 'failure', 'run-stop'].includes(e.type)) {
      if (g.durationMs !== null) throw new Error('multiple execution duration outcomes');
      g.durationMs = e.durationMs;
    }
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => ({ ...g,
    tokens: Object.fromEntries(counters.map(k => [k, { ...g.tokens[k], availability: !g.tokens[k].samples ? 'unavailable' : g.tokens[k].missing ? 'partial' : 'reported' }])),
    quotaAvailability: g.quotaSnapshots.length ? 'reported' : 'unavailable',
    contextWindowAvailability: g.contextWindow.length ? 'reported' : 'unavailable',
    action: g.events['duplicate-prevented'] ? 'reconcile-before-retry' : g.events.failure ? 'inspect-private-failure' : g.events.reuse ? 'evidence-reused' : 'none' }));
}

export async function summarizeJournal(file) {
  const text = await readFile(file, 'utf8');
  if (text && !text.endsWith('\n')) throw new Error('truncated journal; manual recovery required');
  const events = [];
  let legacyEvents = 0;
  for (const line of text.split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (row.telemetry) events.push({ id: row.telemetryId, event: row.telemetry });
    else legacyEvents++;
  }
  const groups = aggregate(events);
  const missions = new Map();
  for (const g of groups) {
    if (g.context.mission === null) continue;
    const key = `${g.context.run}:${g.context.mission}`;
    if (!missions.has(key)) missions.set(key, { run: g.context.run, mission: g.context.mission, executionsStarted: 0, evidenceReused: 0, duplicatesPrevented: 0, retries: 0, failures: 0, action: 'none' });
    const m = missions.get(key);
    for (const [field, type] of [['executionsStarted', 'start'], ['evidenceReused', 'reuse'], ['duplicatesPrevented', 'duplicate-prevented'], ['retries', 'retry'], ['failures', 'failure']]) m[field] += g.events[type] ?? 0;
    m.action = m.duplicatesPrevented ? 'reconcile-before-retry' : m.failures ? 'inspect-private-failure' : m.evidenceReused ? 'evidence-reused' : 'none';
  }
  return { groups, missions: [...missions.values()], legacyEvents, coverage: 'reported-events-only' };
}

// Lifecycle transitions are reported separately from runner outcomes: adding them
// to execution counts would count each execution more than once.
export async function summarizeLifecycle(file) {
  const text = await readFile(file, 'utf8');
  if (text && !text.endsWith('\n')) throw new Error('truncated lifecycle ledger');
  const groups = new Map();
  let legacyTransitions = 0;
  for (const line of text.split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (!ref(row.missionId) || typeof row.executionId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.executionId) ||
        !['running', 'unknown', 'cancel-requested', 'succeeded', 'failed', 'cancelled'].includes(row.state)) throw new Error('invalid lifecycle identity or state');
    const key = opaque(row.executionId);
    if (!groups.has(key)) groups.set(key, { mission: row.missionId, execution: key, operations: {}, state: null, cancellationRequested: false });
    const g = groups.get(key);
    if (g.mission !== row.missionId || typeof row.cancellationRequested !== 'boolean') throw new Error('invalid lifecycle attribution');
    g.state = row.state; g.cancellationRequested = row.cancellationRequested;
    if (row.telemetry === undefined) { legacyTransitions++; continue; }
    const op = row.telemetry.operation;
    if (!['reserve', 'complete', 'interrupt', 'cancel-requested', 'reconcile'].includes(op) || !Number.isFinite(Date.parse(row.telemetry.at))) throw new Error('invalid lifecycle telemetry');
    g.operations[op] = (g.operations[op] ?? 0) + 1;
  }
  return { groups: [...groups.values()].sort((a, b) => a.execution.localeCompare(b.execution)), legacyTransitions };
}
