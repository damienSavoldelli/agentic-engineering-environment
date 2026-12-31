// @ts-check
// INT-09C.6D1 sidecar lifecycle services over the rc.1 lifecycle (core/services/lifecycle.mjs):
// project update/remove and global harness install/update/rollback/remove/status/
// validate. No new installer: every plan is the lifecycle's own `--dry-run`, every apply
// is the same lifecycle command run in process (INT-09E.3), after the plan's precondition
// is re-verified; interruption points are those of `lifecycleChild` (before start, after completion).
//
// Project removal (`uninstall`) deletes only manifest-listed AEE files; history, the
// ownership ledger, transaction journals, rules backups and mission state stay. It is
// refused while AEE still owns native registrations (remove them first), while a lock
// is held or a transaction is interrupted. It never deletes the project directory.
import { linkSync, lstatSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { legacyGlobalSidecar } from './scope.mjs';
import { isAbsolute, join, resolve } from 'node:path';
import { inspectInstallation, sha256 } from './installation.mjs';
import { lifecycle } from './integration.mjs';
import { lifecycleChild } from './lifecycle.mjs';
import { discoverHarnessInstallations, readLedger } from './project.mjs';
import { atomicWrite } from './transaction.mjs';

/** Scope marker written by canonical `harness install` into a global sidecar (INT-09C.6D2). */
export const GLOBAL_MARKER = 'global-scope.json';

/**
 * Reads the global-scope marker of a sidecar: { harness } when present and valid, null when
 * absent, 'invalid' otherwise. Never throws.
 * @param {string} home
 */
export function readGlobalMarker(home) {
  try {
    const stat = lstatSync(join(home, GLOBAL_MARKER), { throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isSymbolicLink() || !stat.isFile()) return 'invalid';
    const value = JSON.parse(readFileSync(join(home, GLOBAL_MARKER), 'utf8'));
    return value?.schemaVersion === 1 && GLOBAL_HARNESSES.includes(value.harness) ? { harness: value.harness } : 'invalid';
  } catch { return 'invalid'; }
}

export const GLOBAL_HARNESSES = Object.freeze(['codex', 'claude-code']);

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** @param {string} code @param {string} message */
const refused = (code, message) => ({ status: 'refused', errors: [diag(code, message)] });

/** Content fingerprint of an optional input file (binds the plan to its bytes). @param {string|undefined} p */
const contentSha = p => { if (!p) return null; try { return sha256(readFileSync(p)); } catch { return 'unreadable'; } };

/** @param {unknown} p */
function realDirectory(p) {
  if (typeof p !== 'string' || !isAbsolute(p)) return null;
  try {
    const stat = lstatSync(p);
    return stat.isSymbolicLink() || !stat.isDirectory() ? null : resolve(p);
  } catch { return null; }
}

/**
 * Runs the lifecycle `--dry-run` for `args` and returns its parsed plan.
 * @param {string[]} args @param {{ signal?: AbortSignal }} exec
 */
async function dryRun(args, exec) {
  try {
    const { stdout } = await lifecycleChild([...args, '--dry-run'], { signal: exec.signal });
    return { plan: JSON.parse(stdout) };
  } catch (error) {
    const failure = /** @type {any} */ (error);
    if (failure.aborted) return { error: diag('interrupted', 'Planning interrupted') };
    const line = String(failure.stderr || '').trim().split('\n').pop()?.replace(/^ERROR: /, '') || (failure.killed ? 'Lifecycle timed out' : 'Lifecycle refused');
    // INT-09E.5: the shared lifecycle guard keeps its own code (a refusal, not a conflict).
    if (line.startsWith('statusline-active:')) return { error: diag('statusline-active', line) };
    if (line.startsWith('statusline-unknown:')) return { error: diag('statusline-unknown', line) };
    return { error: diag(/drift|changed|conflict|unmanaged|mismatch|symlink/i.test(line) ? 'lifecycle-conflict' : 'lifecycle-refused', line) };
  }
}

/**
 * @typedef {{ signal?: AbortSignal, timeoutMs?: number, onSpawn?: (child: any) => void }} Exec (timeoutMs/onSpawn: accepted from the CLI exec context, unused since INT-09E.3)
 */

/** Lifecycle arguments for a project operation. @param {'update'|'remove'} operation @param {string} base @param {string|undefined} configFile */
const projectArgs = (operation, base, configFile) => [operation === 'remove' ? 'uninstall' : 'update', '--project', base, ...(configFile ? ['--config', configFile] : [])];

/**
 * Plans `project update` (kit refresh, optional `--config`) or `project remove`.
 * @param {{ directory: string, operation: 'update'|'remove', configFile?: string, exec?: Exec }} input
 */
export async function planProjectLifecycle({ directory, operation, configFile, exec = {} }) {
  const base = realDirectory(directory);
  if (!base) return refused('directory-invalid', 'An explicit absolute, non-symlinked project directory is required');
  if (configFile !== undefined && (typeof configFile !== 'string' || !isAbsolute(configFile))) return refused('path-invalid', '--config must resolve to an absolute file');
  if (operation === 'remove' && configFile) return refused('option-invalid', '--config applies to update only');
  const home = join(base, '.aee');
  if (readGlobalMarker(home) !== null || legacyGlobalSidecar(base) !== null) return refused('global-sidecar', 'This directory holds a global harness sidecar; use harness update|rollback|remove with --root');
  const installation = inspectInstallation(home);
  if (installation.status !== 'installed') return refused(installation.status === 'absent' ? 'not-installed' : installation.status === 'uninstalled' ? 'not-installed' : (installation.errors[0]?.code ?? 'invalid'), 'Requires an installed, managed project sidecar');
  if (installation.drifted.length) return refused('managed-drift', 'Managed files changed: ' + installation.drifted.join(', '));
  if (operation === 'remove') {
    const ledger = readLedger(home);
    if (ledger.status === 'invalid') return refused('ledger-invalid', 'Invalid registration ledger; ownership cannot be established');
    const owned = Object.keys(ledger.entries);
    if (owned.length) return refused('owned-registrations-present', `AEE still owns native registrations (${owned.join(', ')}); remove them first with harness hook / agent profile remove (a drifted or duplicate entry must first be restored to its recorded bytes, or cleaned up manually and then forgotten)`);
  }
  const lifecyclePlan = await dryRun(projectArgs(operation, base, configFile), exec);
  if (lifecyclePlan.error) return { status: 'refused', errors: [lifecyclePlan.error] };
  const plan = lifecyclePlan.plan;
  const unchanged = !plan.write?.length && !plan.remove?.length;
  const precondition = sha256(JSON.stringify([installation.fingerprint, contentSha(configFile), plan]));
  return { status: unchanged ? 'unchanged' : 'ready', gate: 'confirmation', operation, version: plan.version, write: plan.write ?? [], remove: plan.remove ?? [],
    kept: operation === 'remove' ? ['history', 'registrations ledger', 'transaction journals', 'rules backups', 'mission state', 'all non-manifest files'] : undefined,
    precondition, errors: [] };
}

/**
 * Applies a planned project update/remove through the rc.1 lifecycle, under the AEE
 * lock, after re-verifying the plan.
 * @param {{ directory: string, operation: 'update'|'remove', configFile?: string, expected: string, confirmed?: boolean, exec?: Exec }} input
 */
export async function applyProjectLifecycle(input) {
  const exec = input.exec ?? {};
  const plan = await planProjectLifecycle(input);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Installation changed since the plan; re-plan') };
  if (input.confirmed !== true) return { ...plan, ...refused('confirmation-required', `Project ${input.operation} requires confirmation`) };
  const base = /** @type {string} */ (realDirectory(input.directory));
  const run = await lifecycle(base, projectArgs(input.operation, base, input.configFile), `project-${input.operation}`,
    async () => ((await planProjectLifecycle(input)).precondition === plan.precondition ? null : refused('stale-plan', 'Installation changed since the plan; re-plan')), exec);
  if (!run.ok) return { ...plan, ...run.result };
  const after = inspectInstallation(join(base, '.aee'));
  const expectedStatus = input.operation === 'remove' ? 'uninstalled' : 'installed';
  if (after.status !== expectedStatus || after.drifted.length) return { ...plan, status: 'failed', errors: [diag('verification-failed', `Sidecar is ${after.status} after ${input.operation}`)] };
  return { ...plan, status: input.operation === 'remove' ? 'removed' : 'updated', installation: after.status, installedVersion: after.version };
}

/** Lifecycle arguments for a global harness operation. */
function globalArgs(operation, harness, root, { configFile, migrateFrom } = {}) {
  const command = { install: 'install', update: 'update', rollback: 'rollback', remove: 'uninstall' }[operation];
  return [command, '--global-harness', harness, '--global-root', root,
    ...(configFile ? ['--config', configFile] : []), ...(migrateFrom ? ['--migrate-from', migrateFrom] : [])];
}

/**
 * Read-only status/validate of one global harness sidecar under an explicit root.
 * @param {{ harness: string, root: string }} input
 */
export function inspectGlobalHarness({ harness, root }) {
  if (!GLOBAL_HARNESSES.includes(harness)) return refused('harness-unsupported', 'Unsupported harness');
  if (!realDirectory(root)) return refused('root-invalid', 'An explicit absolute, non-symlinked existing root is required');
  const [entry] = discoverHarnessInstallations([{ harness, root }]);
  const installation = entry.installation;
  return { status: entry.status, harness, configured: installation?.config ?? null, version: installation?.version ?? null,
    drifted: installation?.drifted ?? [], native: { registration: 'not managed by the sidecar', activation: 'unknown' }, errors: entry.errors };
}

/**
 * Plans a global harness lifecycle operation (explicit harness and root).
 * @param {{ operation: 'install'|'update'|'rollback'|'remove', harness: string, root: string, configFile?: string, migrateFrom?: string, exec?: Exec }} input
 */
export async function planGlobalHarness({ operation, harness, root, configFile, migrateFrom, exec = {} }) {
  if (!GLOBAL_HARNESSES.includes(harness)) return refused('harness-unsupported', 'Unsupported harness');
  const base = realDirectory(root);
  if (!base) return refused('root-invalid', 'An explicit absolute, non-symlinked existing root is required');
  for (const p of [configFile, migrateFrom]) if (p !== undefined && (typeof p !== 'string' || !isAbsolute(p))) return refused('path-invalid', 'Option paths must resolve to absolute paths');
  const home = join(base, '.aee');
  const installation = inspectInstallation(home);
  // A regular file, symlink or unmanaged directory at ROOT/.aee is refused before any rc.1 call.
  if (installation.status === 'invalid' || installation.status === 'unmanaged') {
    return refused('root-sidecar-invalid', 'ROOT/.aee is not a managed AEE sidecar directory (' + (installation.errors[0]?.code ?? installation.status) + ')');
  }
  if (installation.status === 'installed' && installation.config?.harness !== harness) return refused('harness-mismatch', 'The root holds a sidecar for another harness');
  // A root carrying INT-09C project state (ownership ledger, journals, lock, rules
  // snapshots) is a project sidecar: global operations would bypass the project
  // safeguards (owned registrations, AEE lock). Use the project commands instead.
  const projectState = ['registrations.json', 'transactions', 'lock', 'rules', 'retention.json', 'pins.json'].filter(n => {
    try { return !!lstatSync(join(home, n), { throwIfNoEntry: false }); } catch { return true; }
  });
  if (projectState.length) return refused('project-sidecar', `The root holds project state (${projectState.join(', ')}); use project update|rollback|remove`);
  // Scope discrimination (INT-09C.6D2): an existing sidecar is treated as global only when
  // canonical `harness install` marked it. Unmarked sidecars (projects, or global sidecars
  // created by the legacy form) are refused; the legacy `--global-harness` form stays available.
  const marker = readGlobalMarker(home);
  if (marker === 'invalid') return refused('scope-unverified', 'Invalid global-scope marker; inspect ROOT/.aee before any global operation');
  if (installation.status !== 'absent' && (marker === null || marker.harness !== harness)) {
    return refused('scope-unverified', 'Cannot establish that ROOT/.aee is a global sidecar for this harness; use the legacy form `install|update|rollback|uninstall --global-harness HARNESS --global-root ROOT`' + (legacyGlobalSidecar(base)?.harness === harness ? ', or adopt this legacy global sidecar first (planGlobalAdoption)' : ''));
  }
  const lifecyclePlan = await dryRun(globalArgs(operation, harness, base, { configFile, migrateFrom }), exec);
  if (lifecyclePlan.error) return { status: 'refused', errors: [lifecyclePlan.error] };
  const plan = lifecyclePlan.plan;
  const unchanged = !plan.write?.length && !plan.remove?.length;
  const precondition = sha256(JSON.stringify([installation.fingerprint, contentSha(configFile), migrateFrom ?? null, plan]));
  return { status: unchanged ? 'unchanged' : 'ready', gate: 'consent', operation, harness, version: plan.version, write: plan.write ?? [], remove: plan.remove ?? [],
    native: { registration: 'unchanged: the sidecar holds AEE resources only', activation: 'unknown' }, precondition, errors: [] };
}

/**
 * Applies a planned global harness operation after re-verifying the plan. The rc.1
 * global sidecar carries no C ownership ledger or journals, so no AEE lock is taken there.
 * @param {Parameters<typeof planGlobalHarness>[0] & { expected: string, consent?: { harness: string, root: string } }} input
 */
export async function applyGlobalHarness(input) {
  const exec = input.exec ?? {};
  const plan = await planGlobalHarness(input);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Root state changed since the plan; re-plan') };
  const base = /** @type {string} */ (realDirectory(input.root));
  if (input.consent?.harness !== input.harness || input.consent?.root !== base) return { ...plan, ...refused('consent-required', 'Global changes require consent naming the explicit harness and root') };
  try {
    await lifecycleChild(globalArgs(input.operation, input.harness, base, input), { signal: exec.signal });
  } catch (error) {
    const failure = /** @type {any} */ (error);
    // The child started and rc.1 apply is not atomic: this is a failure, not a refusal.
    if (failure.aborted) return { ...plan, status: 'failed', errors: [diag('interrupted', 'Lifecycle interrupted after start; inspect harness status before retrying')] };
    return { ...plan, status: 'failed', errors: [diag('lifecycle-failed', String(failure.stderr || '').trim().split('\n').pop()?.replace(/^ERROR: /, '') || (failure.killed ? 'Lifecycle timed out' : 'Lifecycle failed'))] };
  }
  if (input.operation === 'install') {
    try { atomicWrite(join(base, '.aee', GLOBAL_MARKER), Buffer.from(JSON.stringify({ schemaVersion: 1, harness: input.harness }) + '\n'), 0o600); } catch (error) {
      return { ...plan, status: 'failed', errors: [diag('marker-failed', 'Installed, but the global-scope marker could not be written: ' + /** @type {Error} */ (error).message)] };
    }
  }
  const after = inspectGlobalHarness({ harness: input.harness, root: base });
  const expected = input.operation === 'remove' ? ['uninstalled'] : input.operation === 'rollback' ? ['installed', 'uninstalled'] : ['installed'];
  if (!expected.includes(after.status) || after.drifted.length) {
    return { ...plan, status: 'failed', errors: [diag('verification-failed', `Sidecar is ${after.status} after ${input.operation}`)] };
  }
  return { ...plan, status: 'applied', installation: after.status, installedVersion: after.version };
}

// ---- INT-09Z-FIN-P2 (Z-24): prepared migration of a legacy global sidecar (adoption of the scope marker) ----
// Adoption writes one file, ROOT/.aee/global-scope.json (0600, atomic), flagged `adopted`; nothing else in ROOT or
// ROOT/.aee changes (configuration, permissions, rules, native files and history stay byte-identical). It needs the
// legacy-global classification (scope.mjs), the plan precondition and consent naming the harness and the root.
// Rollback removes only an adopted marker whose bytes are unchanged, returning ROOT to its exact previous state.
export const ADOPTION = 'legacy-global-harness';
/** @param {string} harness */
export const adoptionMarker = harness => Buffer.from(JSON.stringify({ schemaVersion: 1, harness, adopted: ADOPTION }) + '\n');

/** Digest of every entry under ROOT/.aee except the marker (paths, types, bytes, modes). @param {string} home */
export function sidecarTreeDigest(home) {
  const entries = [];
  const walk = rel => {
    for (const name of readdirSync(join(home, rel)).sort()) {
      const path = rel ? join(rel, name) : name;
      if (path === GLOBAL_MARKER) continue;
      const stat = lstatSync(join(home, path));
      if (stat.isDirectory()) { entries.push([path, 'dir', stat.mode & 0o7777]); walk(path); }
      else if (stat.isFile()) entries.push([path, 'file', stat.mode & 0o7777, sha256(readFileSync(join(home, path)))]);
      else entries.push([path, stat.isSymbolicLink() ? 'link' : 'other', stat.mode & 0o7777]);
    }
  };
  walk('');
  return sha256(JSON.stringify(entries));
}

/** @param {{ harness: string, root: string, env?: NodeJS.ProcessEnv }} input */
export function planGlobalAdoption({ harness, root, env = process.env }) {
  if (!GLOBAL_HARNESSES.includes(harness)) return refused('harness-unsupported', 'Unsupported harness');
  const base = realDirectory(root);
  if (!base) return refused('root-invalid', 'An explicit absolute, non-symlinked existing root is required');
  const home = join(base, '.aee');
  const marker = readGlobalMarker(home);
  if (marker !== null) return refused(marker === 'invalid' ? 'scope-unverified' : 'already-marked', marker === 'invalid' ? 'Invalid global-scope marker; inspect ROOT/.aee' : 'ROOT/.aee already carries a global-scope marker');
  const legacy = legacyGlobalSidecar(base, env);
  if (legacy?.projectState?.length) return refused('scope-ambiguous', 'Native configuration home holds an unmarked managed sidecar with project state; owner inspection is required before any adoption or project operation');
  if (!legacy || legacy.harness !== harness) return refused('not-legacy-global', 'ROOT is not the native configuration home of this harness holding its managed legacy sidecar without project state; nothing to adopt');
  const installation = inspectInstallation(home);
  if (installation.status !== 'installed' || installation.drifted.length) return refused('sidecar-not-clean', `Legacy sidecar is ${installation.status}${installation.drifted.length ? ' with drift' : ''}; repair it with the legacy form first`);
  const tree = sidecarTreeDigest(home);
  const precondition = sha256(JSON.stringify(['adopt', harness, base, installation.fingerprint, tree]));
  return { status: 'ready', gate: 'consent', operation: 'adopt', harness, root: base, write: [join('.aee', GLOBAL_MARKER)], remove: [],
    marker: sha256(adoptionMarker(harness)), tree, precondition, native: { registration: 'unchanged', activation: 'unchanged' }, errors: [] };
}

/** @param {Parameters<typeof planGlobalAdoption>[0] & { expected: string, consent?: { harness: string, root: string } }} input */
export function applyGlobalAdoption(input) {
  const plan = planGlobalAdoption(input);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Root state changed since the plan; re-plan') };
  if (input.consent?.harness !== input.harness || input.consent?.root !== plan.root) return { ...plan, ...refused('consent-required', 'Adoption requires consent naming the explicit harness and root') };
  const home = join(plan.root, '.aee');
  const file = join(home, GLOBAL_MARKER);
  const bytes = adoptionMarker(input.harness);
  if (sha256(bytes) !== plan.marker) return { ...plan, ...refused('stale-plan', 'Marker content differs from the plan; re-plan') };
  input.beforeWrite?.();  // test seam: simulates a concurrent change between the final re-plan and the write
  // INT-09Z-FIN-P2b: no-clobber creation (hard link of a private temporary file): a marker that appeared
  // concurrently makes the apply fail instead of being replaced.
  const temp = join(home, `.global-scope.${randomBytes(6).toString('hex')}.tmp`);
  let own;
  try {
    try {
      writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' });
      const t = lstatSync(temp); own = `${t.dev}:${t.ino}`;
      linkSync(temp, file);
    } finally { try { unlinkSync(temp); } catch { /* absent */ } }
  } catch (error) {
    const code = /** @type {any} */ (error).code;
    return { ...plan, status: 'failed', errors: [diag(code === 'EEXIST' ? 'concurrent-change' : 'marker-failed', code === 'EEXIST' ? 'A global-scope marker appeared after the plan; nothing replaced' : 'Global-scope marker not written: ' + /** @type {Error} */ (error).message)] };
  }
  const identity = () => { const m = lstatSync(file, { throwIfNoEntry: false }); return m ? `${m.dev}:${m.ino}` : null; };
  const written = (() => { try { return readFileSync(file); } catch { return null; } })();
  if (identity() !== own || !written?.equals(bytes) || sidecarTreeDigest(home) !== plan.tree) {
    // Concurrent change detected after the write: remove only our own (same inode), unchanged marker.
    // Bytes re-read immediately before the removal (INT-09Z-FIN-P1b correction, P2b reserve).
    const current = (() => { try { return readFileSync(file); } catch { return null; } })();
    if (identity() === own && current?.equals(bytes)) { try { unlinkSync(file); } catch { /* reported below */ } }
    return { ...plan, status: 'failed', errors: [diag('concurrent-change', 'ROOT/.aee changed during adoption; own marker removed when unchanged, nothing else touched; re-plan')] };
  }
  return { ...plan, status: 'applied' };
}

/** Read-only rollback plan (dry run and apply share it). @param {{ harness: string, root: string }} input */
export function planGlobalUnadoption({ harness, root }) {
  if (!GLOBAL_HARNESSES.includes(harness)) return refused('harness-unsupported', 'Unsupported harness');
  const base = realDirectory(root);
  if (!base) return refused('root-invalid', 'An explicit absolute, non-symlinked existing root is required');
  const file = join(base, '.aee', GLOBAL_MARKER);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return refused('not-adopted', 'No global-scope marker to roll back');
  if (!stat.isFile() || stat.isSymbolicLink() || sha256(readFileSync(file)) !== sha256(adoptionMarker(harness))) {
    return refused('not-adopted', 'The marker was not written by adoption for this harness or has changed; it is left in place');
  }
  return { status: 'ready', gate: 'consent', operation: 'unadopt', harness, root: base, write: [], remove: [join('.aee', GLOBAL_MARKER)],
    marker: sha256(adoptionMarker(harness)), identity: `${stat.dev}:${stat.ino}`, errors: [] };
}

/** Removes an adopted, unchanged marker. @param {{ harness: string, root: string, consent?: { harness: string, root: string }, env?: NodeJS.ProcessEnv }} input */
export function rollbackGlobalAdoption({ harness, root, consent, env = process.env, beforeRemove }) {
  const plan = planGlobalUnadoption({ harness, root });
  if (plan.status !== 'ready') return plan;
  const base = plan.root;
  if (consent?.harness !== harness || consent?.root !== base) return refused('consent-required', 'Rollback requires consent naming the explicit harness and root');
  const file = join(base, '.aee', GLOBAL_MARKER);
  beforeRemove?.();  // test seam: concurrent change between the rollback plan and the removal
  // Identity and exact bytes are both re-verified immediately before the removal (INT-09Z-FIN-P1b correction, P2b
  // reserve); the remaining lstat-to-unlink gap is inherent to POSIX (no unlink-if-unchanged).
  const now = lstatSync(file, { throwIfNoEntry: false });
  const bytes = (() => { try { return readFileSync(file); } catch { return null; } })();
  if (!now || `${now.dev}:${now.ino}` !== plan.identity || !bytes || sha256(bytes) !== plan.marker) return refused('concurrent-change', 'The marker changed since the rollback plan; nothing removed');
  unlinkSync(file);
  const legacy = legacyGlobalSidecar(base, env);
  return legacy?.harness === harness ? { status: 'rolled-back', harness, root: base, errors: [] }
    : { status: 'failed', harness, root: base, errors: [diag('verification-failed', 'Marker removed but ROOT is no longer classified legacy-global')] };
}
