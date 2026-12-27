// Deterministic mission closure: aggregates verified results, independent gate verdicts,
// budget decisions and journal usage receipts. No dispatch, model call or retry.
import { readFile, mkdir, rename, open } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { aggregate } from '../observability/metrics.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const counters = ['input', 'output', 'cached', 'reasoning'];
const categories = ['execution', 'validation', 'coordination', 'unattributed'];

// rows: journal rows already scoped to the workspace. categoryOf(missionRef) returns
// 'execution' | 'validation' for current-plan missions, anything else is unattributed.
export function usageByCategory(rows, categoryOf) {
  const groups = aggregate(rows.filter(r => r.telemetry?.type === 'observation').map(r => ({ id: r.telemetryId, event: r.telemetry })));
  const usage = Object.fromEntries(categories.map(c => [c, { samples: 0, tokens: Object.fromEntries(counters.map(k => [k, null])) }]));
  for (const g of groups) {
    if (!g.usageSamples) continue;
    const mapped = g.context.mission === null ? 'coordination' : categoryOf(g.context.mission);
    const u = usage[categories.includes(mapped) ? mapped : 'unattributed'];
    u.samples += g.usageSamples;
    for (const k of counters) if (g.tokens[k].observed !== null) u.tokens[k] = (u.tokens[k] ?? 0) + g.tokens[k].observed;
  }
  for (const u of Object.values(usage)) u.availability = !u.samples ? 'unavailable'
    : Object.values(u.tokens).every(v => v !== null) ? 'reported' : 'partial';
  return usage;
}

export function budgetSummary(rows, missionIds) {
  const decisions = rows.filter(r => r.type === 'budget' && missionIds.includes(r.id));
  const refused = decisions.filter(r => !r.decision?.admit);
  const last = refused.at(-1);
  return { enforced: decisions.length > 0 || rows.some(r => r.type === 'budget-baseline'), admitted: decisions.length - refused.length,
    refused: refused.length, lastRefusal: last ? { mission: last.id, phase: last.decision.phase ?? null, reasons: last.decision.reasons ?? [] } : null };
}

// records: id -> { result, evidence, current } for this run's verified records.
// run: { status, stopReason: null|'budget'|'timeout'|'failure'|'cancel-requested'|'deadline', failedMission }.
// unreconciled: mission IDs with uncertain execution requiring exact reconciliation.
export function buildClosure({ plan, records, run, cycles = 0, unreconciled = [], budget = null, usage = null }) {
  const reasons = new Set();
  const missions = plan.missions.map(m => {
    const r = records.get(m.id);
    const status = unreconciled.includes(m.id) ? 'unreconciled' : !r ? 'missing' : !r.current ? 'stale' : r.result.status;
    if (status !== 'completed') reasons.add(`${m.id}: ${status}`);
    return { id: m.id, status, contract: hash(JSON.stringify(m)), acceptance: m.acceptance,
      evidence: r ? r.evidence : [] };
  });
  const c = plan.correction;
  const deliver = c ? missions.find(m => m.id === c.deliver) : null;
  const verdicts = (c?.checks ?? []).map(id => {
    const m = missions.find(item => item.id === id);
    return { id, verdict: m.status === 'completed' ? 'pass' : m.status === 'blocked' ? 'blocked' : 'missing' };
  });
  const gates = { declared: Boolean(c), deliver: c?.deliver ?? null, candidate: deliver?.status === 'completed' ? deliver.evidence : [], verdicts };
  if (!c) reasons.add('no independent gates declared');
  if (run.status !== 'completed') reasons.add(`run ${run.status}${run.stopReason ? ` (${run.stopReason}${run.failedMission ? `: ${run.failedMission}` : ''})` : ''}`);
  const allCompleted = missions.every(m => m.status === 'completed');
  const status = run.status === 'completed' && allCompleted && verdicts.every(v => v.verdict === 'pass') ? 'closed'
    : missions.some(m => ['blocked', 'unreconciled'].includes(m.status)) || ['budget', 'failure'].includes(run.stopReason) ? 'blocked' : 'incomplete';
  if (status === 'closed' && reasons.delete('no independent gates declared')) reasons.add('closed without declared independent gates');
  const limitations = ['Acceptance is attested by structured results, verified evidence hashes and declared gates; semantic acceptance is not re-judged.'];
  if (usage && categories.every(k => usage[k].availability === 'unavailable')) limitations.push('No usage receipts in the journal; token separation unavailable.');
  const body = { version: 1, plan: hash(canonical(plan)), status, reasons: [...reasons].sort(), run, cycles, missions, gates, budget, usage, limitations };
  return { ...body, fingerprint: hash(canonical(body)) };
}

export function renderSummary(closure) {
  const lines = [`# Mission closure: ${closure.status}`, '', `Fingerprint: \`${closure.fingerprint}\``, `Run: ${closure.run.status}; correction cycles: ${closure.cycles}`];
  if (closure.reasons.length) lines.push('', 'Reasons:', ...closure.reasons.map(r => `- ${r}`));
  lines.push('', '| Mission | Status | Evidence |', '| --- | --- | --- |', ...closure.missions.map(m => `| ${m.id} | ${m.status} | ${m.evidence.length} |`));
  lines.push('', closure.gates.declared ? `Gates on ${closure.gates.deliver}: ${closure.gates.verdicts.map(v => `${v.id}=${v.verdict}`).join(', ')}` : 'Gates: none declared');
  if (closure.budget) lines.push(`Budget: ${closure.budget.enforced ? `${closure.budget.admitted} admitted, ${closure.budget.refused} refused` : 'not enforced'}`);
  if (closure.usage) lines.push(`Usage: ${categories.map(k => `${k} ${closure.usage[k].availability}${closure.usage[k].samples ? ` (${closure.usage[k].samples} samples)` : ''}`).join('; ')}`);
  return lines.join('\n') + '\n';
}

async function atomicWrite(file, text) {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  const handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
  await rename(temp, file);
}

// Content-addressed records are immutable history; latest.json is replaced atomically.
// Re-closing identical evidence reuses the existing record; a conflicting record fails closed.
export async function persistClosure(directory, closure) {
  const dir = path.join(directory, 'closure');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const json = JSON.stringify(closure, null, 2) + '\n';
  const record = path.join(dir, `${closure.fingerprint}.json`);
  let existing = null;
  try { existing = await readFile(record, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing !== null && existing !== json) throw new Error('closure record conflict; preserve and inspect manually');
  if (existing === null) await atomicWrite(record, json);
  await atomicWrite(path.join(dir, `${closure.fingerprint}.md`), renderSummary(closure));
  let latest = null;
  try { latest = await readFile(path.join(dir, 'latest.json'), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (latest !== json) await atomicWrite(path.join(dir, 'latest.json'), json);
  return { record, summary: path.join(dir, `${closure.fingerprint}.md`), reused: existing !== null };
}
