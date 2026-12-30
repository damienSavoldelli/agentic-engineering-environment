// @ts-check
// INT-09C.5 canonical mission services (cli-contract §2 `mission begin|admit|status|
// freeze|gate|override|close`) as structured wrappers over the existing native helper
// (orchestration/native/mission.mjs). Semantics are unchanged: every admission decision
// is recorded, a refusal is mandatory for its phase, and admission is advisory unless
// the Claude Code PreToolUse hook enforces subagent launches (see budget.mjs
// `admissionMode`). Mission identity (directory, task, startedAt), candidate provenance
// and evidence references are passed through, never rewritten. The hidden `mission
// hook` protocol stays a native argv entry point and is not wrapped.
import { readFileSync } from 'node:fs';
import { splitSnapshot } from '../budget-gate.mjs';
import { runChild } from './child.mjs';
import {
  abandon, advance, completeAnalysis, recover, recordIntervention, acquisitionCategory, admit, begin, close, effectiveSnapshotCommand, strategyDescriptor, freeze, override, readMission, recordGate, renew, status, selectionReason,
} from '../../orchestration/native/mission.mjs';
import { admissionMode, validateBudget, verifyAllocationPlan } from './budget.mjs';
import { sanitize } from './workflow.mjs';

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });

/**
 * Classifies a native helper error: its checks (state, policy, provenance, gates) are
 * refusals; operating-system I/O errors are failures. @param {unknown} error
 */
function failure(error) {
  const message = sanitize(error);
  const code = /** @type {NodeJS.ErrnoException} */ (error)?.code;
  const refused = !(typeof code === 'string' && /^E[A-Z]+$/.test(code)) && !/\b(ENOENT|EACCES|EPERM|EIO|ENOSPC|EMFILE)\b/.test(message);
  return { status: refused ? 'refused' : 'failed', errors: [diag(refused ? 'mission-refused' : 'mission-failed', message)] };
}

/**
 * INT-09C.6C: acquires one snapshot through the owner-selected command as a tracked,
 * asynchronous child (no shell, existing 30 s bound), so the CLI supervisor can stop it.
 * The native helper then receives the snapshot and spawns nothing itself.
 * @param {string[]} command @param {{ onSpawn?: (child: any) => void, timeoutMs?: number, signal?: AbortSignal }} exec
 */
export async function acquireSnapshot(command, exec) {
  try {
    const { stdout, stderr } = await runChild(command[0], command.slice(1), { timeoutMs: exec.timeoutMs ?? 30000, signal: exec.signal, onSpawn: exec.onSpawn, maxBuffer: 1 << 20 });
    const snapshot = JSON.parse(stdout);
    splitSnapshot(snapshot);
    const selection = selectionReason(stderr);   // INT-09Z-A3 (Z-12)
    return { snapshot, error: null, ...(selection ? { selection } : {}) };
  } catch (error) {
    const failure = /** @type {any} */ (error);
    const line = String(failure.stderr || '').trim().split('\n').filter(Boolean).at(-1) ?? '';
    const message = failure.aborted ? 'acquisition interrupted' : failure.killed ? 'acquisition timed out' : sanitize(line || failure.message || 'acquisition failed');
    return { snapshot: null, error: message, category: message === 'acquisition interrupted' ? null : acquisitionCategory(message.replace(/^acquisition timed out$/, 'acquisition failed')) };
  }
}

/** Optional advisory/enforcement view for a project. @param {string|undefined} directory */
const enforcement = directory => (directory === undefined ? { mode: 'unknown', activation: 'unknown' } : admissionMode({ directory }));

/**
 * Read-only mission status (task, deadline, admissions, last decision, gates, closure, next).
 * @param {{ dir: string, directory?: string, now?: number }} input
 */
export async function missionStatus({ dir, directory, now }) {
  try {
    const value = await status(dir, { now });
    return { status: 'ok', kind: 'mission-status', mission: value, enforcement: enforcement(directory), errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Begins a native mission from an owner budget file. Acquires the baseline through the
 * owner-selected snapshot command unless the budget supplies one (that command may
 * contact a provider, e.g. Codex). Refuses an already begun directory.
 * With `exec`, a missing baseline is acquired as a tracked child before `begin`.
 * @param {{ dir: string, budgetFile: string, task?: string|null, gates?: string[],
 *   telemetry?: { status: string, reason?: string }, now?: number,
 *   exec?: { onSpawn?: (child: any) => void, timeoutMs?: number, signal?: AbortSignal } }} input
 */
export async function missionBegin({ dir, budgetFile, task = null, gates, telemetry, now, exec }) {
  const validation = validateBudget({ file: budgetFile });
  if (validation.status !== 'valid') return { status: 'invalid', errors: validation.errors };
  try {
    const budget = JSON.parse(readFileSync(budgetFile, 'utf8'));
    if (exec && budget.baseline === undefined) {
      const acquired = await acquireSnapshot(budget.snapshotCommand, exec);
      if (!acquired.snapshot) return { status: 'refused', errors: [diag('baseline-unavailable', `blocked: baseline quota snapshot unavailable (${acquired.error}); nothing was recorded`)] };
      budget.baseline = acquired.snapshot;
    }
    const record = await begin(dir, budget, { task, ...(gates ? { gates } : {}), ...(telemetry ? { telemetry } : {}), ...(now ? { now } : {}) });
    return { status: 'begun', kind: 'mission', task: record.task, startedAt: record.startedAt, gates: record.gates, prerequisites: record.prerequisites, errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Records one admission decision at a phase boundary. `refused` is mandatory for that
 * phase: no option, prompt or `--yes` turns it into an admission.
 * With `exec`, the current snapshot is acquired as a tracked child; an acquisition failure
 * is recorded as a refusal (missing current snapshot), never as an admission.
 * @param {{ dir: string, phase: string, snapshot?: unknown, directory?: string, now?: number,
 *   exec?: { onSpawn?: (child: any) => void, timeoutMs?: number, signal?: AbortSignal } }} input
 */
export async function missionAdmit({ dir, phase, snapshot, directory, now, exec }) {
  try {
    let acquisition = null, acquisitionStrategy;
    if (snapshot === undefined && exec) {
      const mission = await readMission(dir);
      acquisitionStrategy = await strategyDescriptor(dir, mission);
      const acquired = await acquireSnapshot(await effectiveSnapshotCommand(dir, mission), exec);
      if (acquired.error === 'acquisition interrupted') return { status: 'refused', errors: [diag('interrupted', 'Acquisition interrupted before any decision was recorded')] };
      snapshot = acquired.snapshot;
      if (acquired.selection && acquisitionStrategy?.strategy === 'prefer-manual') acquisitionStrategy = { ...acquisitionStrategy, selection: acquired.selection };   // INT-09Z-A3 (Z-12)
      acquisition = { status: acquired.snapshot ? 'acquired' : 'unavailable', error: acquired.error };
    }
    // The acquisition error is recorded in the decision row (native `observation` field); the
    // gate itself refuses the missing snapshot, as with native acquisition.
    const decision = await admit(dir, phase, { ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}), ...(acquisitionStrategy ? { acquisitionStrategy } : {}),
      ...(acquisition?.status === 'unavailable' ? { observation: { acquisition: 'unavailable', error: acquisition.error } } : {}) });
    return { status: decision.admit ? 'admitted' : 'refused', recorded: true, mandatory: !decision.admit, decision: { admit: decision.admit, phase: decision.phase,
      reasons: decision.reasons, next: decision.next ?? [], windows: decision.windows, deadline: decision.deadline, source: decision.source, ...(decision.reconciliation ? { reconciliation: decision.reconciliation } : {}), ...(decision.governance ? { governance: decision.governance, warnings: decision.warnings } : {}) },
    ...(acquisition ? { acquisition } : {}), enforcement: enforcement(directory), errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * INT-09D4.3 canonical `mission renew`: one tracked acquisition through the mission's effective
 * strategy, then the native renewal contract (never-admitted missions only; never grants admission).
 * An unavailable or interrupted acquisition records nothing.
 * @param {{ dir: string, now?: number, snapshot?: unknown, exec?: { onSpawn?: (child: any) => void, timeoutMs?: number, signal?: AbortSignal } }} input
 */
export async function missionRenew({ dir, now, snapshot, exec }) {
  try {
    if (snapshot === undefined && exec) {
      const acquired = await acquireSnapshot(await effectiveSnapshotCommand(dir, await readMission(dir)), exec);
      if (acquired.error === 'acquisition interrupted') return { status: 'refused', recorded: false, admission: false, errors: [diag('interrupted', 'Acquisition interrupted before any renewal was recorded')] };
      if (!acquired.snapshot) return { status: 'refused', recorded: false, admission: false, acquisition: { status: 'unavailable', category: acquired.category, error: acquired.error },
        errors: [diag('acquisition-unavailable', `renewal refused: acquisition unavailable (${acquired.error})`)] };
      snapshot = acquired.snapshot;
    }
    const r = await renew(dir, { ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}) });
    return { ...r, recorded: r.status === 'renewed', errors: [] };
  } catch (error) {
    const f = failure(error);
    return { ...f, recorded: false, admission: false };
  }
}

/**
 * Freezes a candidate: applicable structural checks, circular-evidence check, then the
 * validation admission (unless `admitValidation` is false). Candidate provenance is
 * recorded by the native helper.
 * @param {{ dir: string, candidate?: string, base?: string, root?: string, admitValidation?: boolean, snapshot?: unknown, now?: number }} input
 */
export async function missionFreeze({ dir, candidate, base, root, hostCheck, admitValidation, snapshot, now, exec }) {
  try {
    // INT-09C.6D3 tracked mode (`exec`): the validation snapshot is acquired by the caller's tracked
    // child (same path as missionAdmit) and every helper child is handed to the supervisor.
    // Called by the helper only after a ready candidate record. An interrupted acquisition leaves
    // the candidate record without a validation decision; a failed one is a recorded refusal.
    const acquireValidation = exec ? async () => {
      const mission = await readMission(dir);
      const described = await strategyDescriptor(dir, mission);
      const acquired = await acquireSnapshot(await effectiveSnapshotCommand(dir, mission), exec);
      const acquisitionStrategy = acquired.selection && described.strategy === 'prefer-manual' ? { ...described, selection: acquired.selection } : described;   // INT-09Z-A3 (Z-12)
      if (acquired.error === 'acquisition interrupted') throw new Error('validation acquisition interrupted after the candidate record; no admission recorded');
      return acquired.snapshot ? { snapshot: acquired.snapshot, acquisitionStrategy } : { snapshot: null, acquisitionStrategy, observation: { acquisition: 'unavailable', error: acquired.error } };
    } : undefined;
    const result = await freeze(dir, { ...(candidate ? { candidate } : {}), ...(base ? { base } : {}), ...(root ? { root } : {}), ...(hostCheck !== undefined ? { hostCheck } : {}),
      ...(admitValidation !== undefined ? { admitValidation } : {}), ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}),
      ...(acquireValidation ? { acquireValidation } : {}), ...(exec ? { exec } : {}) });
    const status = !result.ready ? 'refused' : result.admission && !result.admission.admit ? 'frozen-admission-refused' : 'frozen';
    return { status, candidate: result.candidate, ready: result.ready, structural: result.structural?.status ?? null, circular: result.circular,
      admission: result.admission ? { admit: result.admission.admit, reasons: result.admission.reasons } : null, errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Records one independent gate verdict for a candidate (once per role and candidate).
 * @param {{ dir: string, role: string, verdict: string, candidate: string, now?: number }} input
 */
export async function missionGate({ dir, role, verdict, candidate, now }) {
  try {
    const record = await recordGate(dir, { role, verdict, candidate, ...(now ? { now } : {}) });
    return { status: 'recorded', gate: record, errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Appends an owner budget override. This is an `authorization` gate, which no v1.0 CLI
 * input satisfies (`--yes`, TTY prompt, environment or `--dry-run`: ROADMAP INT-09
 * reservation "No authorization gate is satisfiable through the v1.0 CLI" and the D0
 * gate table, cli/README.md). Owners apply overrides with the native helper
 * (`orchestration/native/mission.mjs override`) or trusted owner code passing
 * `ownerAuthorized`, which then reaches the native append-only check.
 * @param {{ dir: string, policy: unknown, ownerAuthorized?: boolean, expectedPolicy?: string, activeOnly?: boolean }} input
 */
export async function missionOverride({ dir, policy, ownerAuthorized = false, expectedPolicy, activeOnly = false }) {
  if (ownerAuthorized !== true) return { status: 'refused', errors: [diag('authorization-required', 'Budget overrides are an owner authorization; the CLI cannot grant it')] };
  try {
    await override(dir, policy, { expectedPolicy, activeOnly });
    return { status: 'overridden', errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Closes a mission for a candidate (optionally recording the closure admission first).
 * `noQuota` skips quota movement; with `exec`, the snapshot is acquired as a tracked child.
 * @param {{ dir: string, candidate: string, snapshot?: unknown, measurement?: unknown, admitClosure?: boolean, now?: number,
 *   noQuota?: boolean, exec?: { onSpawn?: (child: any) => void, timeoutMs?: number, signal?: AbortSignal } }} input
 */
export async function missionClose({ dir, candidate, snapshot, measurement = null, admitClosure = false, now, noQuota = false, exec }) {
  try {
    if (exec && snapshot === undefined && (admitClosure || !noQuota)) {
      // One tracked acquisition serves both the closure admission and the quota movement;
      // the native helper is then given values that make it spawn nothing.
      const closing = await readMission(dir);
      const acquisitionStrategy = await strategyDescriptor(dir, closing);
      const acquired = await acquireSnapshot(await effectiveSnapshotCommand(dir, closing), exec);
      if (acquired.error === 'acquisition interrupted') return { status: 'refused', errors: [diag('interrupted', 'Acquisition interrupted before closure was recorded')] };
      if (admitClosure) {
        if (typeof candidate !== 'string' || !candidate.trim()) return { status: 'refused', errors: [diag('mission-refused', 'close requires the frozen candidate identifier')] };
        await admit(dir, 'closure', { snapshot: acquired.snapshot, acquisitionStrategy, ...(now ? { now } : {}),
          ...(acquired.snapshot ? {} : { observation: { acquisition: 'unavailable', error: acquired.error } }) });
        admitClosure = false;
      }
      // `false` (not null) asks the native helper for quota movement without acquiring:
      // quotaMovement(baseline, false) reports `unavailable`, never `not-requested`.
      snapshot = noQuota ? null : (acquired.snapshot ?? false);
    } else if (noQuota) snapshot = null;
    const closure = await close(dir, { candidate, measurement, admitClosure, ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}) });
    return { status: closure.status === 'closed' ? 'closed' : 'blocked', closure: { status: closure.status, candidate: closure.candidate ?? candidate,
      reasons: closure.reasons ?? [], fingerprint: closure.fingerprint ?? null }, errors: [] };
  } catch (error) { return failure(error); }
}

// Native reliability entry points. Native permission approval remains a host operation;
// these wrappers neither widen access nor convert technical approval into authorization.
async function reliabilityOperation(operation, input) {
  try {
    const result = await operation(input.dir, input);
    const refused = result.admit === false || result.admission?.admit === false || result.ready === false;
    return { status: refused ? 'refused' : result.status ?? 'recorded', result, errors: [] };
  }
  catch (error) { return failure(error); }
}
export const missionAdvance = input => reliabilityOperation(advance, input);
export const missionCompleteAnalysis = input => reliabilityOperation(completeAnalysis, input);
export const missionAbandon = input => reliabilityOperation(abandon, input);
export const missionRecover = input => reliabilityOperation(recover, input);
export const missionRecordIntervention = input => reliabilityOperation(recordIntervention, input);

/** Trusted owner code only; no CLI flag grants this business authorization. */
export async function missionApplyAllocation({ dir, plan, ownerAuthorized = false, now = Date.now() }) {
  if (ownerAuthorized !== true) return { status: 'refused', errors: [diag('authorization-required', 'Allocation adjustment requires explicit owner authorization')] };
  try {
    const mission = await readMission(dir);
    const state = await status(dir, { now });
    if (['closed', 'completed-analysis', 'abandoned'].includes(state.closure)) throw new Error('terminal mission allocation cannot change');
    const adjustment = verifyAllocationPlan({ policy: mission.policy, plan, now });
    // Native policy-precondition and active-state checks run atomically under its existing transition lock.
    return await missionOverride({ dir, policy: { ...mission.policy, overrides: [...(mission.policy.overrides ?? []), adjustment] }, ownerAuthorized: true, expectedPolicy: plan.precondition, activeOnly: true });
  } catch (error) { return failure(error); }
}
