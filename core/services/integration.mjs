// @ts-check
// INT-09C.3 integration and project rollback services (cli-contract §2 `integration`,
// `project rollback`). Integrations are configuration selections applied through the
// rc.1 lifecycle (`scripts/aee.py update --config`), which keeps its own snapshot so
// `project rollback` restores the previous configuration. Nothing here installs,
// loads or activates a package, hook or server: Paseo stays fail-closed, Effect needs
// explicit `experimental`, RTK / Context Mode / AIDD record the owner's selection only.
import { randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectInstallation, safePath, sha256 } from './installation.mjs';
import { planConfigChange } from './project.mjs';
import { acquireLock, fileState, interruptedTransactions } from './transaction.mjs';
import { runChild } from './child.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const LIFECYCLE = join(ROOT, 'scripts/aee.py');

/** Dependency selections combine as sets: none ⊂ {paseo, effect} ⊂ both. */
const DEPS = { none: [], paseo: ['paseo'], effect: ['effect'], both: ['paseo', 'effect'] };
/** @param {string[]} set */
const selection = set => (set.includes('paseo') && set.includes('effect') ? 'both' : set.includes('paseo') ? 'paseo' : set.includes('effect') ? 'effect' : 'none');

export const INTEGRATIONS = Object.freeze({
  paseo: { kind: 'dependency', enable: 'refused', note: 'Disabled and fail-closed; prepare writes pins only' },
  effect: { kind: 'dependency', enable: 'experimental', note: 'Experimental; enable requires explicit experimental selection' },
  rtk: { kind: 'config', key: 'rtk', on: true, off: false, note: 'Records the selection; activation stays manual (extensions/rtk/README.md)' },
  'context-mode': { kind: 'config', key: 'contextMode', on: true, off: false, note: 'Records the selection; activation stays manual (extensions/context-mode/README.md)' },
});

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** @param {string} code @param {string} message */
const refused = (code, message) => ({ status: 'refused', errors: [diag(code, message)] });

/** @param {unknown} directory */
function projectBase(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) return null;
  const stat = lstatSync(directory, { throwIfNoEntry: false });
  return stat && !stat.isSymbolicLink() && stat.isDirectory() ? resolve(directory) : null;
}

/**
 * Reports why the installed kit differs from the running distribution, or null.
 * @param {import('./installation.mjs').Installation} installation
 */
export function kitSkew(installation) {
  const version = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();
  if (installation.version !== version) return 'Installed resources differ from this program version; run project update first';
  /** @type {string[]} */
  const listed = JSON.parse(readFileSync(join(ROOT, 'distribution/files.json'), 'utf8'));
  const kit = installation.entries.filter(e => e.name.startsWith('kit/'));
  if (kit.length !== listed.length) return 'Installed kit differs from this distribution; run project update first';
  const manifest = JSON.parse(readFileSync(safePath(installation.path, 'manifest.json'), 'utf8')).files;
  for (const name of listed) {
    if (manifest['kit/' + name] !== sha256(readFileSync(join(ROOT, name)))) return 'Installed kit differs from this distribution; run project update first';
  }
  return null;
}

/**
 * Read-only integration status: configured selection, prepared pins and observed
 * activation (`unknown`: AEE has no activation evidence source).
 * @param {{ directory: string }} input
 */
export function listIntegrations({ directory }) {
  const base = projectBase(directory);
  if (!base) return refused('directory-invalid', 'Invalid project directory');
  const installation = inspectInstallation(join(base, '.aee'));
  const config = installation.config;
  let pins = {};
  const pinsEntry = installation.entries.find(e => e.name === 'dependencies/package.json');
  if (pinsEntry?.status === 'unchanged') {
    try { pins = JSON.parse(readFileSync(safePath(join(base, '.aee'), 'dependencies/package.json'), 'utf8')).dependencies ?? {}; } catch { pins = {}; }
  }
  const deps = DEPS[/** @type {'none'} */ (config?.dependencies ?? 'none')] ?? [];
  const PACKAGES = { paseo: ['@getpaseo/client'], effect: ['effect', '@effect/sql-sqlite-node'] };
  return {
    status: installation.status === 'installed' ? 'ok' : installation.status,
    installation: installation.status,
    integrations: Object.entries(INTEGRATIONS).map(([name, spec]) => {
      const configured = !config ? null : spec.kind === 'dependency' ? deps.includes(name) : config[/** @type {string} */ (spec.key)] === spec.on;
      const prepared = spec.kind === 'dependency' ? (PACKAGES[/** @type {'paseo'} */ (name)] || []).every(p => Object.hasOwn(pins, p)) : null;
      return { name, kind: spec.kind, configured, prepared, activation: 'unknown', policy: spec.enable ?? 'optional', note: spec.note };
    }),
    errors: installation.errors,
  };
}

/**
 * Maps an integration operation to configuration changes (validated by C.1).
 * @param {Record<string, any>} config @param {string} operation @param {string} name @param {boolean} experimental
 */
function changesFor(config, operation, name, experimental) {
  if (operation === 'prepare') {
    if (!Object.hasOwn(DEPS, name)) return { error: diag('integration-unsupported', 'prepare accepts paseo, effect, both or none') };
    return { changes: { dependencies: name } };
  }
  if (operation !== 'enable' && operation !== 'disable') return { error: diag('operation-unsupported', 'Operation must be prepare, enable or disable') };
  const spec = INTEGRATIONS[/** @type {'rtk'} */ (name)];
  if (!spec) return { error: diag('integration-unsupported', 'Unknown integration') };
  if (operation === 'enable' && spec.enable === 'refused') return { error: diag('fail-closed', 'Paseo is disabled and fail-closed; enable is refused') };
  if (operation === 'enable' && spec.enable === 'experimental' && experimental !== true) return { error: diag('experimental-required', 'Effect is experimental; enable requires explicit experimental selection') };
  if (spec.kind === 'dependency') {
    const current = DEPS[/** @type {'none'} */ (config.dependencies ?? 'none')];
    const next = operation === 'enable' ? [...new Set([...current, name])] : current.filter(d => d !== name);
    return { changes: { dependencies: selection(next) } };
  }
  return { changes: { [/** @type {string} */ (spec.key)]: operation === 'enable' ? spec.on : spec.off } };
}

/**
 * Plans an integration change as a validated configuration change. Read-only.
 * @param {{ directory: string, operation: string, name: string, experimental?: boolean }} input
 */
export function planIntegrationChange({ directory, operation, name, experimental = false }) {
  const base = projectBase(directory);
  if (!base) return refused('directory-invalid', 'Invalid project directory');
  if (lstatSync(join(base, '.aee', 'global-scope.json'), { throwIfNoEntry: false })) return refused('global-sidecar', 'This is a global harness sidecar; project commands do not modify it');
  const installation = inspectInstallation(join(base, '.aee'));
  if (installation.status !== 'installed' || !installation.config) return refused('not-installed', 'Integration changes require an installed project');
  // `update --config` also rewrites the kit from the running source; an integration
  // change must not silently carry a resource update (a separate operation).
  const skew = kitSkew(installation);
  if (skew) return refused('version-skew', skew);
  const mapped = changesFor(installation.config, operation, name, experimental);
  if (mapped.error) return { status: 'refused', errors: [mapped.error] };
  const plan = planConfigChange({ directory: base, changes: /** @type {Record<string, unknown>} */ (mapped.changes) });
  if (plan.status === 'refused') return plan;
  const precondition = sha256(JSON.stringify([plan.precondition, plan.after]));
  return { status: plan.status, gate: 'confirmation', operation, name, diff: plan.diff, after: plan.after, precondition,
    activation: 'unchanged', native: 'none', note: INTEGRATIONS[/** @type {'rtk'} */ (name)]?.note ?? 'Dependency selection (pins only)', errors: [] };
}

/**
 * Runs the rc.1 lifecycle under the AEE lock; refuses when locked or interrupted.
 * `check` re-verifies the plan under the lock and returns a refusal or null.
 * @param {string} base @param {string[]} args @param {string} python @param {string} operation
 * @param {() => any} check
 * @param {{ timeoutMs?: number, signal?: AbortSignal, onSpawn?: (child: any) => void }} [exec]
 */
export async function lifecycle(base, args, python, operation, check, exec = {}) {
  const home = join(base, '.aee');
  const lock = acquireLock(home, operation);
  if (!lock.ok) return { ok: false, result: lock.result };
  try {
    if (interruptedTransactions(home).length) return { ok: false, result: refused('interrupted-transaction', 'Interrupted transaction requires owner recovery') };
    const stale = await check();
    if (stale) return { ok: false, result: stale };
    const { stdout } = await runChild(python, [LIFECYCLE, ...args], { timeoutMs: exec.timeoutMs ?? 60000, signal: exec.signal, onSpawn: exec.onSpawn });
    return { ok: true, output: stdout };
  } catch (error) {
    const failure = /** @type {any} */ (error);
    if (failure.aborted) return { ok: false, result: refused('interrupted', 'Lifecycle interrupted; inspect project status before retrying') };
    const line = String(failure.stderr || '').trim().split('\n').pop() || (failure.killed ? 'Lifecycle timed out' : 'Lifecycle failed');
    return { ok: false, result: refused('lifecycle-failed', line) };
  } finally {
    lock.release();
  }
}

/**
 * Applies a planned integration change through `update --config` (rc.1 snapshot kept).
 * @param {{ directory: string, operation: string, name: string, experimental?: boolean, expected: string,
 *   confirmed?: boolean, python?: string, timeoutMs?: number, signal?: AbortSignal, onSpawn?: (child: any) => void }} input
 */
export async function applyIntegrationChange(input) {
  const plan = planIntegrationChange(input);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Configuration changed since the plan; re-plan') };
  if (input.confirmed !== true) return { ...plan, ...refused('confirmation-required', 'Integration changes require confirmation') };
  const base = /** @type {string} */ (projectBase(input.directory));
  const written = await writeConfiguration(base, /** @type {Record<string, unknown>} */ (plan.after), `integration-${input.operation}`,
    () => (planIntegrationChange(input).precondition === plan.precondition ? null : refused('stale-plan', 'Configuration changed since the plan; re-plan')), input);
  return written ? { ...plan, ...written } : { ...plan, status: 'applied', activation: 'unknown' };
}

/**
 * The single configuration writer shared by integrations and `config set|rollback`:
 * writes a private pending file, runs rc.1 `update --config` under the AEE lock after
 * `recheck`, removes the pending file, and verifies the resulting configuration. rc.1
 * keeps its own history snapshot, so `project rollback` restores the previous state.
 * Returns null on success, otherwise a refusal/failure fragment.
 * @param {string} base @param {Record<string, unknown>} after @param {string} operation
 * @param {() => any} recheck @param {{ python?: string, timeoutMs?: number, signal?: AbortSignal, onSpawn?: (child: any) => void }} exec
 */
export async function writeConfiguration(base, after, operation, recheck, exec = {}) {
  const home = join(base, '.aee');
  let pending;
  try {
    pending = safePath(home, `pending-config-${randomBytes(6).toString('hex')}.json`);
    writeFileSync(pending, JSON.stringify(after, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    return refused('write-failed', /** @type {Error} */ (error).message);
  }
  try {
    const run = await lifecycle(base, ['update', '--project', base, '--config', pending], exec.python ?? 'python3', operation, recheck, exec);
    if (!run.ok) return run.result;
  } finally {
    try { unlinkSync(pending); } catch { /* already removed */ }
  }
  const current = inspectInstallation(home);
  const matches = current.status === 'installed' && current.config && Object.keys(current.config).length === Object.keys(after).length &&
    Object.entries(after).every(([k, v]) => /** @type {any} */ (current.config)[k] === v);
  return matches ? null : { status: 'failed', errors: [diag('verification-failed', 'Configuration does not match the plan after update; use project rollback')] };
}

/**
 * Plans the rc.1 project rollback (`rollback --dry-run`, the lifecycle's own plan).
 * The rc.1 dry run performs no writes. Restores the previous configuration and kit.
 * @param {{ directory: string, python?: string, timeoutMs?: number, signal?: AbortSignal, onSpawn?: (child: any) => void }} input
 */
export async function planProjectRollback({ directory, python = 'python3', timeoutMs = 60000, signal, onSpawn }) {
  const base = projectBase(directory);
  if (!base) return refused('directory-invalid', 'Invalid project directory');
  const installation = inspectInstallation(join(base, '.aee'));
  if (installation.status !== 'installed' && installation.status !== 'uninstalled') return refused('not-installed', 'Rollback requires a managed project sidecar');
  const pointer = fileState(join(base, '.aee'), 'previous');
  if (!pointer.ok || pointer.sha === 'absent') return refused('no-history', 'No rollback history');
  let output;
  try {
    ({ stdout: output } = await runChild(python, [LIFECYCLE, 'rollback', '--project', base, '--dry-run'], { timeoutMs, signal, onSpawn }));
  } catch (error) {
    const failure = /** @type {any} */ (error);
    if (failure.aborted) return refused('interrupted', 'Rollback planning interrupted');
    return refused('lifecycle-refused', String(failure.stderr || '').trim().split('\n').pop() || 'Rollback refused');
  }
  let lifecyclePlan;
  try { lifecyclePlan = JSON.parse(output); } catch { return refused('lifecycle-output', 'Unexpected lifecycle output'); }
  const precondition = sha256(JSON.stringify([installation.fingerprint, pointer.sha, lifecyclePlan]));
  return { status: 'ready', gate: 'confirmation', version: lifecyclePlan.version, write: lifecyclePlan.write, remove: lifecyclePlan.remove, precondition, errors: [] };
}

/**
 * Applies the rc.1 project rollback after re-verifying the plan.
 * @param {{ directory: string, expected: string, confirmed?: boolean, python?: string, timeoutMs?: number, signal?: AbortSignal, onSpawn?: (child: any) => void }} input
 */
export async function applyProjectRollback(input) {
  const plan = await planProjectRollback(input);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Installation changed since the plan; re-plan') };
  if (input.confirmed !== true) return { ...plan, ...refused('confirmation-required', 'Project rollback requires confirmation') };
  const base = /** @type {string} */ (projectBase(input.directory));
  const run = await lifecycle(base, ['rollback', '--project', base], input.python ?? 'python3', 'project-rollback',
    async () => ((await planProjectRollback(input)).precondition === plan.precondition ? null : refused('stale-plan', 'Installation changed since the plan; re-plan')), input);
  if (!run.ok) return { ...plan, ...run.result };
  return { ...plan, status: 'rolled-back', installation: inspectInstallation(join(base, '.aee')).status };
}
