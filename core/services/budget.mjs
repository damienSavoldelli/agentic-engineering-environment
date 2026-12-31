// @ts-check
// INT-09C.4 budget services (cli-contract §2 `budget show|validate|check`) over the
// existing budget gate (core/budget-gate.mjs) and native mission files
// (orchestration/native/mission.mjs). `check` is a dry admission: it records nothing and
// never overrides a refusal. Recorded admission remains `mission admit`; a refusal there
// is mandatory for the recorded phase. Effective enforcement exists only through the
// registered Claude Code PreToolUse hook, for subagent launches, and its activation is
// never inferred from configuration.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { admitDispatch, governanceAt, governed, phaseCapacity, strictHeadroom, PHASES, validateBudgetPolicy } from '../budget-gate.mjs';
import { validateBudgetFile, validateLifecycleEvents } from '../../orchestration/native/mission.mjs';
import { digest, evaluateAccountingAdmission, recordedAccountObservations, requiresDecisionHistory, resolveAccounting } from '../../orchestration/native/renewal.mjs';
import { HOOK_ID, inspectRegistrations } from './project.mjs';
import { readClaudeQuota } from './quota.mjs';
import { admissionFromDecisions } from '../delegation-inputs.mjs';

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });

/**
 * Reads a regular, non-linked JSON file named by an explicit absolute path.
 * @param {unknown} file @param {boolean} [privateOnly]
 */
function readJson(file, privateOnly = false) {
  if (typeof file !== 'string' || !isAbsolute(file)) return { error: diag('path-invalid', 'An explicit absolute path is required') };
  let stat;
  try { stat = lstatSync(file, { throwIfNoEntry: false }); } catch { return { error: diag('path-invalid', 'Path not accessible') }; }
  if (!stat) return { error: diag('missing', 'File not found') };
  if (stat.isSymbolicLink() || !stat.isFile()) return { error: diag('path-unsafe', 'Not a regular, non-linked file') };
  if (privateOnly && stat.mode & 0o077) return { error: diag('path-unsafe', 'Mission state must be private') };
  try { return { value: JSON.parse(readFileSync(file, 'utf8')) }; } catch { return { error: diag('json-invalid', 'Not valid JSON') }; }
}

/** Classifies the snapshot command without echoing its paths. @param {string[]} command */
function commandKind(command) {
  const args = command.slice(1);
  const mode = args.find(a => ['codex', 'claude', 'manual', 'prefer-manual', 'claude-statusline'].includes(a));
  const script = args.some(a => a.endsWith('quota-snapshot.mjs'));
  const kind = script && mode ? mode : 'other';
  // Unknown commands: provider contact is not known (null), never assumed absent.
  return { configured: true, kind, providerContact: kind === 'other' ? null : mode === 'codex' || (mode === 'prefer-manual' && args.includes('codex')) };
}

/**
 * Validates a budget file (`{ policy, snapshotCommand, baseline? }`). Read-only.
 * @param {{ file: string }} input
 */
export function validateBudget({ file }) {
  const read = readJson(file);
  if (read.error) return { status: 'invalid', errors: [read.error] };
  try { validateBudgetFile(read.value); } catch (error) {
    return { status: 'invalid', errors: [diag('policy-invalid', String(/** @type {Error} */ (error).message).split('\n')[0])] };
  }
  return { status: 'valid', errors: [] };
}

/**
 * Summarizes a valid budget: effective ceilings and reserves per window, deadline,
 * accepted sources and the snapshot command kind (never its paths). Read-only.
 * @param {{ file: string, now?: number }} input
 */
export function showBudget({ file, now = Date.now() }) {
  const validation = validateBudget({ file });
  if (validation.status !== 'valid') return validation;
  const budget = /** @type {any} */ (readJson(file)).value;
  const { policy } = validateBudgetFile(budget);
  const overrides = (policy.overrides ?? []).filter(o => Date.parse(o.at) <= now);
  const windows = Object.fromEntries(Object.entries(policy.windows).map(([name, w]) => {
    const applied = overrides.filter(o => o.window === name);
    const last = applied.at(-1);
    return [name, { basis: 'consumed-since-baseline', originalCeiling: /** @type {any} */ (w).ceiling, ceiling: last ? last.ceiling : /** @type {any} */ (w).ceiling,
      reserve: applied.reduce((r, o) => o.reserve ?? r, /** @type {any} */ (w).reserve), overrides: applied.length }];
  }));
  const sources = overrides.filter(o => o.snapshotSources).at(-1)?.snapshotSources ?? policy.snapshotSources ?? 'any';
  return { status: 'valid', kind: 'budget', deadline: governanceAt(policy, now).deadline, ...(governed(governanceAt(policy, now).schemaVersion) ? { governance: governanceAt(policy, now) } : {}), maxSnapshotAgeMs: policy.maxSnapshotAgeMs, timeReserveMs: policy.timeReserveMs,
    phases: Object.fromEntries(PHASES.map(phase => [phase, capacityView(phaseCapacity(policy, phase, now))])),
    correction: policy.correction, acceptedSources: sources, windows, snapshotCommand: commandKind(budget.snapshotCommand),
    baseline: budget.baseline === undefined ? 'acquired at mission begin' : 'supplied', errors: [] };
}

/**
 * Admission mode for a project: `advisory` unless the AEE mission-admission hook is
 * configured in Claude Code project settings; even then activation is `unknown` and
 * enforcement covers subagent launches only. Read-only.
 * @param {{ directory: string }} input
 */
export function admissionMode({ directory }) {
  const report = inspectRegistrations({ directory });
  const hook = report.entries.find(e => e.id === HOOK_ID);
  const configured = !!hook && ['owned', 'aee-unrecorded'].includes(hook.status);
  // `advisory` only when no hook can fire: absent locally and no settings/hook diagnostics
  // (shared-settings hooks, unreadable settings). Any other state is `unknown`.
  const relevant = report.diagnostics.filter(d => ['hook-in-shared-settings', 'settings-invalid', 'ledger-invalid', 'ledger-unknown-entry', 'directory-not-absolute', 'directory-missing', 'directory-symlink', 'directory-not-directory'].includes(d.code));
  const advisory = report.status === 'ok' && hook?.status === 'absent' && !relevant.length;
  return {
    mode: configured && !relevant.length ? 'hook-configured' : advisory ? 'advisory' : 'unknown',
    hook: hook ? { status: hook.status, owned: hook.recorded !== null } : { status: 'unknown', owned: false },
    activation: 'unknown',
    scope: configured && !relevant.length ? 'Claude Code subagent launches only; direct work, checks and closure stay advisory'
      : advisory ? 'every boundary is advisory (mission admit records decisions; nothing blocks)'
        : 'unknown: a hook may still run (shared settings, drifted, duplicate, colliding or unreadable configuration); inspect before relying on admission',
    codex: 'advisory: no Codex enforcement hook is documented',
    errors: [...relevant],
  };
}

/** @param {string} dir */
function readMissionState(dir) {
  if (typeof dir !== 'string' || !isAbsolute(dir)) return { error: diag('path-invalid', 'An explicit absolute mission directory is required') };
  let stat, dstat, renewalPresent;
  try { stat = lstatSync(dir, { throwIfNoEntry: false }); } catch { return { error: diag('mission-unsafe', 'Mission directory not accessible') }; }
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory() || stat.mode & 0o077) return { error: diag('mission-unsafe', 'Mission directory must be a private, real directory') };
  if (lstatSync(join(dir, 'transition.lock'), { throwIfNoEntry: false })) return { error: diag('mission-unsafe', 'Native transition active or interrupted; advisory check unavailable') };
  const mission = readJson(join(dir, 'mission.json'), true);
  if (mission.error) return { error: mission.error };
  const value = mission.value;
  if (value?.recovery) return { error: diag('recovery-native-validation-required', 'Recovered episode requires native source-continuity validation; advisory admission unavailable') };
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.baseline === undefined) return { error: diag('mission-invalid', 'mission.json is not a valid mission record') };
  try { validateBudgetPolicy(value.policy); } catch { return { error: diag('mission-invalid', 'mission.json has no valid budget policy') }; }
  let decisions = [];
  try { renewalPresent = Boolean(lstatSync(join(dir, 'renewals.jsonl'), { throwIfNoEntry: false })); }
  catch { return { error: diag('mission-unsafe', 'Renewal journal not accessible') }; }
  const requiredHistory = requiresDecisionHistory(value, renewalPresent);
  const file = join(dir, 'decisions.jsonl');
  try { dstat = lstatSync(file, { throwIfNoEntry: false }); } catch { return { error: diag('mission-unsafe', 'decisions.jsonl not accessible') }; }
  if (!dstat && requiredHistory) return { error: diag('decisions-invalid', 'Required decisions.jsonl is missing; nothing initialized') };
  if (dstat) {
    if (dstat.isSymbolicLink() || !dstat.isFile() || (requiredHistory && dstat.mode & 0o077)) return { error: diag('mission-unsafe', 'decisions.jsonl is not a private regular file') };
    // Same read-side checks as `mission admit` (orchestration/native/mission.mjs lines()):
    // trailing newline, JSON per line and a boolean `decision.admit`; nothing is skipped.
    let text;
    // Unreadable (permissions, I/O): fail closed with a fixed message; no path or raw error.
    try { text = readFileSync(file, 'utf8'); } catch { return { error: diag('mission-unsafe', 'decisions.jsonl is not readable; the owner inspects the mission directory') }; }
    const refusal = diag('decisions-invalid', 'decisions.jsonl has a truncated, malformed or invalid record; mission admit and the hook refuse too; the owner inspects it');
    if (text && !text.endsWith('\n')) return { error: refusal };
    for (const line of text.split('\n').filter(Boolean)) {
      let row;
      try { row = JSON.parse(line); } catch { return { error: refusal }; }
      if (!row || typeof row !== 'object' || !row.decision || typeof row.decision !== 'object' || typeof row.decision.admit !== 'boolean') return { error: refusal };
      decisions.push(row);
    }
  }
  try {
    const journal = (name, required) => {
      const file = join(dir, name), info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) { if (required) throw new Error('Required accounting journal missing'); return []; }
      if (!info.isFile() || info.isSymbolicLink() || info.mode & 0o077) throw new Error('Unsafe accounting journal');
      const text = readFileSync(file, 'utf8');
      if (text && !text.endsWith('\n')) throw new Error('Truncated accounting journal');
      return text.split('\n').filter(Boolean).map(JSON.parse);
    };
    if (validateLifecycleEvents(journal('events.jsonl', value.reliabilityVersion === 1)).some(e => ['continuity-policy', 'renewal-policy'].includes(e.kind))) throw new Error('Prospective continuity adoption requires validated native lifecycle context');
    const accounting = resolveAccounting(value, decisions, journal('renewals.jsonl', [1, 2].includes(value.renewalVersion)), journal('observations.jsonl', value.observationVersion === 1));
    if (lstatSync(join(dir, 'transition.lock'), { throwIfNoEntry: false })) throw new Error('Native transition changed during advisory read');
    return { mission: value, decisions, accounting };
  } catch { return { error: diag('mission-invalid', 'Native accounting evidence missing, inconsistent or unavailable') }; }
}

/**
 * Delegation budget state (INT-09G.6) from the recorded native admission decisions of one mission,
 * read with the same validated journal reader as `budget check`. Records nothing and acquires nothing;
 * unreadable or inconsistent mission evidence refuses, as native `mission admit` and the hook do.
 * @param {{ missionDir: string, phase?: string, now?: number }} input
 */
export function delegationAdmission({ missionDir, phase = 'execution', now = Date.now() }) {
  if (!PHASES.includes(phase)) return { admission: 'refused', reason: 'invalid phase', phase, basis: 'recorded G.4 admission decision' };
  const state = readMissionState(missionDir);
  if (state.error) return { admission: 'refused', reason: `mission evidence unavailable: ${state.error.message}`, phase, basis: 'recorded G.4 admission decision' };
  return admissionFromDecisions(state.decisions, { phase, now, maxAgeMs: state.mission.policy.maxSnapshotAgeMs });
}

/**
 * Dry admission (`budget check`): evaluates the existing budget gate for a phase without
 * recording anything and without acquiring from a provider. The current snapshot is
 * supplied explicitly or read from the stored Claude capture. There is no override input:
 * refusals (provider capacity, reached limits, resets, deadline, stale or unaccepted
 * sources) can only change through the policy's own appended owner records.
 * @param {{ phase: string, budgetFile?: string, missionDir?: string, current?: unknown,
 *   claudeDir?: string, directory?: string, now?: number }} input
 */
export function checkBudget({ phase, budgetFile, missionDir, current, claudeDir, directory, now = Date.now() }) {
  if (!PHASES.includes(phase)) return { status: 'invalid', errors: [diag('phase-invalid', 'phase must be one of ' + PHASES.join(', '))] };
  if ((budgetFile === undefined) === (missionDir === undefined)) return { status: 'invalid', errors: [diag('source-ambiguous', 'Supply exactly one of budgetFile or missionDir')] };
  let policy, baseline, correctionsUsed = 0, baselineOrigin, nativeState;
  if (missionDir !== undefined) {
    const state = readMissionState(missionDir);
    if (state.error) return { status: 'invalid', errors: [state.error] };
    nativeState = state;
    ({ policy, baseline } = state.mission);
    correctionsUsed = state.decisions.filter(d => d?.decision?.phase === 'correction' && d.decision.admit === true).length;
    baselineOrigin = 'mission';
  } else {
    const validation = validateBudget({ file: /** @type {string} */ (budgetFile) });
    if (validation.status !== 'valid') return validation;
    const budget = /** @type {any} */ (readJson(budgetFile)).value;
    policy = validateBudgetFile(budget).policy;
    baseline = budget.baseline;
    baselineOrigin = baseline === undefined ? 'current (no mission: consumption since baseline is zero)' : 'budget file';
  }
  let observation = current;
  let quota = null;
  if (observation === undefined && claudeDir !== undefined) {
    quota = readClaudeQuota({ claudeDir, now, maxAgeSeconds: Math.max(1, Math.floor(policy.maxSnapshotAgeMs / 1000)) });
    // A stale capture is passed as-is: the gate itself refuses it as stale.
    if (quota.availability === 'available') observation = { provider: 'claude', source: quota.source, capturedAt: quota.capturedAt,
      windows: Object.fromEntries(Object.entries(quota.windows).map(([n, w]) => [n, { usedPercent: w.usedPercent, resetsAt: w.resetsAt }])) };
  }
  if (baseline === undefined) baseline = observation;
  let decision;
  try { decision = nativeState ? evaluateAccountingAdmission(nativeState.mission, nativeState.decisions, nativeState.accounting, observation, phase, now, undefined, { accountObservations: recordedAccountObservations(nativeState.decisions) })
    : admitDispatch({ policy, phase, baseline, current: observation, now, correctionsUsed }); } catch (error) {
    return { status: 'invalid', errors: [diag('policy-invalid', String(/** @type {Error} */ (error).message).split('\n')[0])] };
  }
  return {
    status: decision.admit ? 'admissible' : 'refused', kind: 'budget-check', recorded: false, phase, baselineOrigin,
    decision: { admit: decision.admit, reasons: decision.reasons, next: decision.next ?? [], windows: decision.windows, deadline: decision.deadline, source: decision.source, ...(decision.governance ? { governance: decision.governance, warnings: decision.warnings } : {}) },
    preflight: budgetPreflight({ policy, decision, now }),
    quota: quota ? { status: quota.status, ageSeconds: quota.ageSeconds ?? null } : null,
    enforcement: directory !== undefined ? admissionMode({ directory }) : { mode: 'unknown', activation: 'unknown' },
    note: 'Dry check only. Recorded admission is mission admit; its refusal is mandatory for that phase and no CLI option, prompt or --yes overrides it.',
    errors: [],
  };
}

// Presentation omits private owner override reasons while preserving effective numeric limits.
function capacityView(capacity) {
  return { ...capacity, windows: Object.fromEntries(Object.entries(capacity.windows).map(([name, w]) => {
    const { overrides, ...limit } = w.limit;
    return [name, { ...w, limit: { ...limit, overrides: overrides.length } }];
  })) };
}

/** Read-only projection around the existing decision; other-phase limits are illustrations only. */
export function budgetPreflight({ policy, decision, now = Date.now() }) {
  validateBudgetPolicy(policy);
  return {
    status: 'advisory', grantsAdmission: false, scope: 'account-level', missionAttribution: 'not-inferred',
    phases: Object.fromEntries(PHASES.map(phase => {
      const capacity = capacityView(phaseCapacity(policy, phase, now));
      return [phase, { ...capacity, windows: Object.fromEntries(Object.entries(capacity.windows).map(([name, w]) => {
        const recorded = decision?.windows?.[name];
        return [name, { ...w, headroom: strictHeadroom(w.hardThreshold === undefined ? w.threshold : w.hardThreshold, recorded?.consumed),
          ...(w.thresholdMode ? { estimateHeadroom: { margin: Number.isSafeInteger(recorded?.consumed) ? w.threshold - recorded.consumed : null, grantsAdmission: false } } : {}),
          accountRemainingAtObservation: Number.isSafeInteger(recorded?.used) ? 100 - recorded.used : null,
          resetsAt: recorded?.resetsAt ?? null,
          deadlineCrossesReset: recorded?.resetsAt ? capacity.deadline === null ? null : Date.parse(capacity.deadline) >= Date.parse(recorded.resetsAt) : null }];
      })) }];
    })),
    warning: 'Validation admission does not guarantee a subsequent correction. Correction protects validation and closure again; fresh admission, correction allowance, freshness, resets and account capacity still apply.',
    note: 'Existing reserve-release semantics only. Phase margins reuse one observation, not new measurements or simulated admissions.'
  };
}

/** Deterministic owner-declared sizing aid; ceilings are recommendations, never targets. */
export function recommendBudget({ complexity, risk, mandatoryGates, remainingWork = 1, evidence = [] }) {
  const levels = { small: [10, 6, 2], standard: [20, 12, 3], complex: [30, 19, 5] };
  const risks = { low: 1, medium: 1.25, high: 1.5 };
  if (!Object.hasOwn(levels, complexity) || !Object.hasOwn(risks, risk) || !Number.isSafeInteger(mandatoryGates) || mandatoryGates < 0 || mandatoryGates > 4 ||
      !Number.isFinite(remainingWork) || remainingWork <= 0 || remainingWork > 1 || !Array.isArray(evidence) || evidence.some(e =>
        typeof e.id !== 'string' || !['comparable', 'context-only'].includes(e.applicability) || !Number.isSafeInteger(e.fiveHourPoints) || e.fiveHourPoints < 0 || !Number.isSafeInteger(e.weeklyPoints) || e.weeklyPoints < 0)) throw new Error('invalid declared sizing inputs');
  const scale = risks[risk] * remainingWork, base = levels[complexity];
  const execution = { minutes: Math.ceil(base[0] * scale), fiveHour: Math.ceil(base[1] * scale), weekly: Math.ceil(base[2] * scale) };
  const reserves = {
    minutes: { correction: 5, validation: 5 * mandatoryGates, closure: 8 },
    fiveHour: { correction: 2, validation: 2 * mandatoryGates, closure: 3 },
    weekly: { correction: 1, validation: Math.ceil(mandatoryGates / 2), closure: 1 }
  };
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  const comparable = evidence.filter(e => e.applicability === 'comparable');
  const windows = Object.fromEntries(['fiveHour', 'weekly'].map(name => {
    const observed = Math.max(0, ...comparable.map(e => e[name + 'Points']));
    const margin = name === 'fiveHour' ? 2 : 1;
    return [name, { ceiling: Math.max(execution[name] + sum(reserves[name]) + 1, observed + margin), reserve: reserves[name] }];
  }));
  return { status: 'guidance', grantsAdmission: false, inputs: { complexity, risk, mandatoryGates, remainingWork },
    execution, windows, elapsedMinutes: execution.minutes + sum(reserves.minutes) + 1, timeReservesMinutes: reserves.minutes,
    evidence: evidence.map(e => ({ ...e, scope: 'account-level; concurrent usage included; no exclusive attribution' })),
    note: 'Owner-declared comparability, complexity and remaining work; heuristic caps, not forecasts or targets. Historical totals include all phases and concurrent account consumption. No provider capacity, savings or mandatory-gate waiver is implied.' };
}

/** Pure, policy-bound proposal. Original declared reserves are immutable minimum floors. */
export function planAllocationAdjustment({ policy, window, reserve, reason, now = Date.now() }) {
  validateBudgetPolicy(policy);
  if (!Object.hasOwn(policy.windows, window) || !Number.isFinite(now) || (governanceAt(policy, now).deadline !== null && now >= Date.parse(governanceAt(policy, now).deadline)) || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('invalid allocation proposal');
  const current = phaseCapacity(policy, 'closure', now).windows[window].limit;
  const floors = policy.windows[window].reserve;
  if (!reserve || Object.keys(reserve).sort().join() !== 'closure,correction,validation' || Object.entries(floors).some(([p, floor]) => !Number.isSafeInteger(reserve[p]) || reserve[p] < floor)) throw new Error('mandatory reserve floor cannot be reduced');
  const at = new Date(now).toISOString();
  const adjustment = { at, window, ceiling: current.ceiling, reserve: { ...reserve }, reason: reason.trim() };
  const proposed = { ...policy, overrides: [...(policy.overrides ?? []), adjustment] };
  validateBudgetPolicy(proposed);
  return { kind: 'budget-allocation-plan', status: digest(reserve) === digest(current.reserve) ? 'unchanged' : 'ready', authorizationRequired: digest(reserve) !== digest(current.reserve), grantsAdmission: false,
    precondition: digest(policy), at, window, ceiling: current.ceiling, reserve: { ...reserve }, reason: reason.trim(),
    floors: { ...floors }, before: Object.fromEntries(PHASES.map(p => [p, phaseCapacity(policy, p, now).windows[window].threshold])),
    after: Object.fromEntries(PHASES.map(p => [p, phaseCapacity(proposed, p, now).windows[window].threshold])),
    note: 'Reserve-only owner proposal; effective ceiling and original reserve floors unchanged. No unused mission consumption is inferred; phase transition release may already suffice.' };
}
export function verifyAllocationPlan({ policy, plan, now = Date.now() }) {
  if (!plan || plan.status !== 'ready' || plan.precondition !== digest(policy) || Date.parse(plan.at) > now || (governanceAt(policy, now).deadline !== null && now >= Date.parse(governanceAt(policy, now).deadline))) throw new Error('stale allocation proposal');
  const expected = planAllocationAdjustment({ policy, window: plan.window, reserve: plan.reserve, reason: plan.reason, now: Date.parse(plan.at) });
  if (digest(expected) !== digest(plan)) throw new Error('allocation proposal changed');
  return { at: new Date(now).toISOString(), window: plan.window, ceiling: plan.ceiling, reserve: plan.reserve, reason: plan.reason };
}
