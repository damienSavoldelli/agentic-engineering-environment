// Integrated mission lifecycle over existing components: session admission, optional
// proven-abandoned recovery, the runner (budget gate, gates, corrections, closure) and a
// final actionable status. It adds no scheduling, collection, model call or retry.
import { workspaceGuard } from '../../../integrations/harnesses/trusted-exec.js';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { orchestrate, validatePlan } from './orchestrator.js';
import { executionBackend } from './adapters.js';
import { inspectSession, recoverSession } from './session.js';
import { validateBudgetPolicy, normalizeSnapshot } from '../../../core/budget-gate.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const summary = ({ state, next, reason, outstanding }) => ({ state, next, ...(reason ? { reason } : {}), ...(outstanding ? { outstanding } : {}) });

// Session states that make a launch unsafe or pointless; each keeps its explicit next action.
async function admitSession(plan, { cwd, journalDir, recoverAbandoned }) {
  let session = await inspectSession({ cwd, journalDir });
  let recovery;
  if (session.state === 'abandoned' && recoverAbandoned) {
    // Never attests stopped children: outstanding executions still refuse recovery.
    recovery = await recoverSession({ cwd, journalDir, stoppedConfirmed: false });
    session = await inspectSession({ cwd, journalDir });
  }
  const refuse = reason => ({ admitted: false, reason, session: summary(session), ...(recovery ? { recovery: { recovered: recovery.recovered, reason: recovery.reason ?? null } } : {}) });
  if (['active', 'locked-unverified', 'abandoned'].includes(session.state)) return refuse(`session ${session.state}`);
  if (session.state === 'reconciliation-required') {
    // Only executions of this plan's missions block it; unrelated history stays with its owner.
    const refs = new Set(plan.missions.map(m => hash(JSON.stringify({ cwd, id: m.id }))));
    if (session.outstanding.some(ref => refs.has(ref))) return refuse('unreconciled execution of a plan mission');
  }
  return { admitted: true, session: summary(session), ...(recovery ? { recovery: { recovered: recovery.recovered, markedUnknown: recovery.markedUnknown } } : {}) };
}

// Measurement availability from deterministic sources only; nothing is collected here.
async function measurementOf(report, journalPath, cwd) {
  let usage = null;
  try { usage = JSON.parse(await readFile(report.closure.record, 'utf8')).usage; } catch { usage = null; }
  const journalUsage = usage ? Object.fromEntries(Object.entries(usage).map(([k, u]) => [k, u.availability])) : 'unavailable';
  // Run window for an authorized, separate native-ledger measurement; never fabricated as zero.
  let window = null;
  try {
    const rows = (await readFile(journalPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(r => r.workspace === cwd);
    const stop = rows.filter(r => r.type === 'run-stop').at(-1);
    const start = stop ? rows.find(r => r.type === 'run-start' && r.runId === stop.runId) : undefined;
    if (start && stop) window = { from: start.at, until: stop.at };
  } catch { window = null; }
  return {
    journalUsage,
    nativeLedger: { state: 'not-run', reason: 'requires explicit authorization to read private native ledger evidence', window },
    attribution: 'journal receipts only; delivered adapters emit none and runner-context usage is not attributed',
  };
}

export async function runMission(plan, { cwd = process.cwd(), journalDir = '.orchestration', recoverAbandoned = false, ...options } = {}) {
  // INT-09E E-19-R3: common choke point of every runner entry (aee workflow run, low-level CLI, programmatic):
  // a quarantined workspace or a changed trust set since the last accepted sandboxed run refuses.
  await workspaceGuard(cwd);
  validatePlan(plan);
  if (typeof recoverAbandoned !== 'boolean') throw new Error('invalid recoverAbandoned option');
  // INT-09Z-B3 (Z-38): common pre-start sandbox authorization. A native mission declaring a Codex sandbox runs only
  // through the owner-authorized isolated adapter (its identity hook re-checks the authorization, the protected
  // state and the native probe before the start event). Without it, refuse here, before session admission: no
  // journal, no start event, nothing to reconcile.
  // Same reads as the runner (adapters.js): the backend from executionBackend (own property) and the adapter as an
  // own property of the injection; the sandbox declaration is detected through any read path (fail-safe).
  const unauthorized = plan.missions.filter(m => m.executionConfig?.sandbox !== undefined && executionBackend(m) === 'native'
    && !(options.adapters && Object.hasOwn(options.adapters, m.adapter) && typeof options.adapters[m.adapter]?.identity === 'function'));
  if (unauthorized.length) {
    throw new Error(`missions ${unauthorized.map(m => m.id).join(', ')} declare a Codex sandbox that this entry point cannot authorize; use \`aee workflow run --authorize-codex-sandbox\`; nothing launched`);
  }
  if (options.requireGates === true && !(plan.correction?.checks?.length > 0)) throw new Error('plan declares no mandatory independent gates');
  // Validate budget options before any recovery side effect; the runner re-validates fully.
  if (options.budget !== undefined) {
    if (!options.budget || typeof options.budget.snapshot !== 'function') throw new Error('invalid budget options');
    validateBudgetPolicy(options.budget.policy);
    if (options.budget.baseline !== undefined) normalizeSnapshot(options.budget.baseline);
  }
  cwd = await realpath(cwd);
  const admission = await admitSession(plan, { cwd, journalDir, recoverAbandoned });
  if (!admission.admitted) return { status: 'refused', admission, dispatched: false };
  const report = await orchestrate(plan, { ...options, cwd, journalDir });
  const session = await inspectSession({ cwd, journalDir });
  return { ...report, admission, session: summary(session), measurement: await measurementOf(report, path.resolve(cwd, journalDir, 'journal.jsonl'), cwd) };
}
