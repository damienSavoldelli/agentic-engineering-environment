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
import {
  admit, begin, close, freeze, override, recordGate, status,
} from '../../orchestration/native/mission.mjs';
import { admissionMode, validateBudget } from './budget.mjs';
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
 * @param {{ dir: string, budgetFile: string, task?: string|null, gates?: string[],
 *   telemetry?: { status: string, reason?: string }, now?: number }} input
 */
export async function missionBegin({ dir, budgetFile, task = null, gates, telemetry, now }) {
  const validation = validateBudget({ file: budgetFile });
  if (validation.status !== 'valid') return { status: 'invalid', errors: validation.errors };
  try {
    const record = await begin(dir, JSON.parse(readFileSync(budgetFile, 'utf8')), { task, ...(gates ? { gates } : {}), ...(telemetry ? { telemetry } : {}), ...(now ? { now } : {}) });
    return { status: 'begun', kind: 'mission', task: record.task, startedAt: record.startedAt, gates: record.gates, prerequisites: record.prerequisites, errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Records one admission decision at a phase boundary. `refused` is mandatory for that
 * phase: no option, prompt or `--yes` turns it into an admission.
 * @param {{ dir: string, phase: string, snapshot?: unknown, directory?: string, now?: number }} input
 */
export async function missionAdmit({ dir, phase, snapshot, directory, now }) {
  try {
    const decision = await admit(dir, phase, { ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}) });
    return { status: decision.admit ? 'admitted' : 'refused', recorded: true, mandatory: !decision.admit, decision: { admit: decision.admit, phase: decision.phase,
      reasons: decision.reasons, next: decision.next ?? [], windows: decision.windows, deadline: decision.deadline, source: decision.source },
    enforcement: enforcement(directory), errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Freezes a candidate: applicable structural checks, circular-evidence check, then the
 * validation admission (unless `admitValidation` is false). Candidate provenance is
 * recorded by the native helper.
 * @param {{ dir: string, candidate?: string, base?: string, root?: string, admitValidation?: boolean, snapshot?: unknown, now?: number }} input
 */
export async function missionFreeze({ dir, candidate, base, root, admitValidation, snapshot, now }) {
  try {
    const result = await freeze(dir, { ...(candidate ? { candidate } : {}), ...(base ? { base } : {}), ...(root ? { root } : {}),
      ...(admitValidation !== undefined ? { admitValidation } : {}), ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}) });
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
 * @param {{ dir: string, policy: unknown, ownerAuthorized?: boolean }} input
 */
export async function missionOverride({ dir, policy, ownerAuthorized = false }) {
  if (ownerAuthorized !== true) return { status: 'refused', errors: [diag('authorization-required', 'Budget overrides are an owner authorization; the CLI cannot grant it')] };
  try {
    await override(dir, policy);
    return { status: 'overridden', errors: [] };
  } catch (error) { return failure(error); }
}

/**
 * Closes a mission for a candidate (optionally recording the closure admission first).
 * @param {{ dir: string, candidate: string, snapshot?: unknown, measurement?: unknown, admitClosure?: boolean, now?: number }} input
 */
export async function missionClose({ dir, candidate, snapshot, measurement = null, admitClosure = false, now }) {
  try {
    const closure = await close(dir, { candidate, measurement, admitClosure, ...(snapshot !== undefined ? { snapshot } : {}), ...(now ? { now } : {}) });
    return { status: closure.status === 'closed' ? 'closed' : 'blocked', closure: { status: closure.status, candidate: closure.candidate ?? candidate,
      reasons: closure.reasons ?? [], fingerprint: closure.fingerprint ?? null }, errors: [] };
  } catch (error) { return failure(error); }
}
