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
import { admitDispatch, PHASES, validateBudgetPolicy } from '../budget-gate.mjs';
import { validateBudgetFile } from '../../orchestration/native/mission.mjs';
import { evaluateAccountingAdmission, requiresDecisionHistory, resolveAccounting } from '../../orchestration/native/renewal.mjs';
import { HOOK_ID, inspectRegistrations } from './project.mjs';
import { readClaudeQuota } from './quota.mjs';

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
  const { policy } = budget;
  const overrides = (policy.overrides ?? []).filter(o => Date.parse(o.at) <= now);
  const windows = Object.fromEntries(Object.entries(policy.windows).map(([name, w]) => {
    const applied = overrides.filter(o => o.window === name);
    const last = applied.at(-1);
    return [name, { basis: 'consumed-since-baseline', originalCeiling: /** @type {any} */ (w).ceiling, ceiling: last ? last.ceiling : /** @type {any} */ (w).ceiling,
      reserve: applied.reduce((r, o) => o.reserve ?? r, /** @type {any} */ (w).reserve), overrides: applied.length }];
  }));
  const sources = overrides.filter(o => o.snapshotSources).at(-1)?.snapshotSources ?? policy.snapshotSources ?? 'any';
  return { status: 'valid', kind: 'budget', deadline: policy.deadline, maxSnapshotAgeMs: policy.maxSnapshotAgeMs, timeReserveMs: policy.timeReserveMs,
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
  if (value.recovery) return { error: diag('recovery-native-validation-required', 'Recovered episode requires native source-continuity validation; advisory admission unavailable') };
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
    const accounting = resolveAccounting(value, decisions, journal('renewals.jsonl', value.renewalVersion === 1), journal('observations.jsonl', value.observationVersion === 1));
    if (lstatSync(join(dir, 'transition.lock'), { throwIfNoEntry: false })) throw new Error('Native transition changed during advisory read');
    return { mission: value, decisions, accounting };
  } catch { return { error: diag('mission-invalid', 'Native accounting evidence missing, inconsistent or unavailable') }; }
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
    policy = budget.policy;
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
  try { decision = nativeState ? evaluateAccountingAdmission(nativeState.mission, nativeState.decisions, nativeState.accounting, observation, phase, now)
    : admitDispatch({ policy, phase, baseline, current: observation, now, correctionsUsed }); } catch (error) {
    return { status: 'invalid', errors: [diag('policy-invalid', String(/** @type {Error} */ (error).message).split('\n')[0])] };
  }
  return {
    status: decision.admit ? 'admissible' : 'refused', kind: 'budget-check', recorded: false, phase, baselineOrigin,
    decision: { admit: decision.admit, reasons: decision.reasons, next: decision.next ?? [], windows: decision.windows, deadline: decision.deadline, source: decision.source },
    quota: quota ? { status: quota.status, ageSeconds: quota.ageSeconds ?? null } : null,
    enforcement: directory !== undefined ? admissionMode({ directory }) : { mode: 'unknown', activation: 'unknown' },
    note: 'Dry check only. Recorded admission is mission admit; its refusal is mandatory for that phase and no CLI option, prompt or --yes overrides it.',
    errors: [],
  };
}
