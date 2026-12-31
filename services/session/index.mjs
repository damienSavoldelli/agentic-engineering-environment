// @ts-check
// Session application service (INT-09D2): adapter over the existing runner journal lifecycle
// (orchestration/programmatic/src/session.js). It never dispatches, resumes, retries or infers provider state.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectSession, reconcileExecution, recoverSession, waitForSession } from '../../orchestration/programmatic/src/session.js';
import { publishedExecutionEvidence } from '../../core/services/generation.mjs';

export const JOURNAL_DIR = '.orchestration';

// Recorded journal state → execution class. Missing information is never read as success.
const EXECUTION = {
  idle: 'none', active: 'active', closed: 'completed', blocked: 'blocked', incomplete: 'incomplete',
  abandoned: 'interrupted', 'reconciliation-required': 'unresolved', 'locked-unverified': 'unresolved',
};
const RUNTIME = { alive: 'owner process alive on this host', dead: 'owner process not running', absent: 'no owner lock', unverified: 'owner not provable on this host' };
const NEXT = {
  wait: { command: 'aee session wait', reason: 'A runner owns the journal' },
  'verify-owner': { command: 'aee session status', reason: 'Verify the recorded owner manually before any action' },
  recover: { command: 'aee session recover --stopped-confirmed', reason: 'Only after verifying the runner and its children stopped' },
  reconcile: { command: 'aee session reconcile PLAN.json --mission ID (--failed|--journaled|--result FILE|--generation OID)', reason: 'Reconcile uncertain executions before any retry' },
  rerun: { command: 'aee workflow run PLAN.json', reason: 'The last run ended without closure' },
  'owner-review': { command: 'owner review', reason: 'Closure blocked; review the recorded reasons' },
};

/** Shape one inspection: recorded local state versus what the runtime confirms. */
export function describe(status) {
  return {
    known: status.state !== 'idle',
    state: status.state,
    execution: EXECUTION[status.state] ?? 'unresolved',
    recorded: { source: 'local journal', next: status.next, ...(status.outstanding ? { outstanding: status.outstanding.length } : {}), ...(status.run !== undefined ? { run: status.run } : {}), ...(status.closure ? { closure: status.closure } : {}), ...(status.reason ? { reason: status.reason } : {}) },
    runtime: { lock: status.lock, confirmed: RUNTIME[status.lock] ?? 'unverified' },
    ...(status.executions ? { executions: status.executions } : {}),
  };
}

export const nextFor = status => (NEXT[status.next] ? [NEXT[status.next]] : []);

export async function status({ cwd, journalDir = JOURNAL_DIR }) {
  return inspectSession({ cwd, journalDir });
}

export async function wait({ cwd, timeoutMs, signal, journalDir = JOURNAL_DIR }) {
  return waitForSession({ cwd, journalDir, timeoutMs, signal });
}

/** Recover an abandoned journal; `stoppedConfirmed` is an explicit owner attestation, never implied by --yes. */
export async function recover({ cwd, stoppedConfirmed, dryRun, journalDir = JOURNAL_DIR }) {
  if (!dryRun) return recoverSession({ cwd, journalDir, stoppedConfirmed });
  const s = await inspectSession({ cwd, journalDir });
  if (s.state !== 'abandoned') return { recovered: false, dryRun: true, reason: `session is ${s.state}`, ...s };
  if (s.outstanding.length && !stoppedConfirmed) return { recovered: false, dryRun: true, reason: 'outstanding executions; confirm the runner and its child processes stopped', ...s };
  return { recovered: false, dryRun: true, wouldRecover: true, wouldMarkUnknown: s.outstanding.length, ...s };
}

async function json(file, cwd) {
  return JSON.parse(await readFile(path.resolve(cwd, file), 'utf8'));
}

/** Reconcile one uncertain execution from recorded evidence; refuses anything ambiguous. */
export async function reconcile({ cwd, planFile, missionId, outcome, resultFile, generation, ownerAttested, dryRun, journalDir = JOURNAL_DIR }) {
  if (outcome === 'published' && (typeof generation !== 'string' || !/^[a-f0-9]{40}$/.test(generation))) return { reconciled: false, dryRun: Boolean(dryRun), reason: 'an explicit published generation identifier is required' };
  const plan = await json(planFile, cwd);
  const result = outcome === 'succeeded' ? await json(resultFile, cwd) : undefined;
  if (!dryRun) return reconcileExecution({ cwd, journalDir, plan, missionId, outcome, result, ownerAttested,
    ...(outcome === 'published' ? { publishedEvidence: args => publishedExecutionEvidence({ ...args, generation }) } : {}) });
  const s = await inspectSession({ cwd, journalDir });
  const execution = (s.executions ?? []).find(e => e.mission === missionId);
  if (s.state !== 'reconciliation-required' || !execution) return { reconciled: false, dryRun: true, reason: `no outstanding execution of ${missionId}`, state: s.state, next: s.next };
  return { reconciled: false, dryRun: true, wouldAttempt: outcome, execution };
}
