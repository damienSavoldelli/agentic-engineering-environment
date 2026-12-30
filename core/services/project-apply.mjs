// @ts-check
// INT-09C.1 mutating project services. Each operation re-validates target,
// ownership and the plan's preconditions before writing, and is all-or-nothing.
// `confirmed` only reports that the adapter satisfied a `confirmation` gate for the
// operation the user typed; it is never business authorization, never replaces an
// unowned entry and never bypasses a refusal.
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectInstallation, safePath, sha256 } from './installation.mjs';
import { acquireLock, interruptedTransactions } from './transaction.mjs';
import { lifecycleChild } from './lifecycle.mjs';
import { isGlobalSidecar } from './scope.mjs';
import { LEDGER, inspectRegistrations, planProjectRegistration, readLedger } from './project.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** @param {string} path */
const sha256OrAbsent = path => (lstatSync(path, { throwIfNoEntry: false }) ? sha256(readFileSync(path)) : 'absent');

/** @param {string} code @param {string} message */
const refused = (code, message) => ({ status: 'refused', errors: [{ code, message }] });

/**
 * Registers a project by delegating to the rc.1 lifecycle (`install --project`),
 * which keeps its own preflight, snapshot and manifest semantics.
 * Runs in process since INT-09E.3 (no child to track, no timeout needed: local I/O only);
 * `signal` refuses before start, and a signal during the run is handled after the transaction.
 * @param {{ directory: string, expected: string, confirmed?: boolean, signal?: AbortSignal }} input
 *   expected: `precondition` from planProjectRegistration
 */
export async function registerProject({ directory, expected, confirmed = false, signal }) {
  const plan = planProjectRegistration({ directory });
  // INT-09Z-FIN-P2: the read-only plan stays environment-free; a legacy global sidecar (native home) is refused here.
  if (plan.directory && isGlobalSidecar(plan.directory)) return refused('global-sidecar', 'This directory holds a global harness sidecar; it is not a project');
  if (plan.status === 'registered') return { status: 'unchanged', version: plan.installed, errors: [] };
  if (plan.status !== 'ready') return { status: 'refused', errors: plan.errors };
  if (expected !== plan.precondition) return refused('stale-plan', 'Installation state changed since the plan; re-plan');
  if (confirmed !== true) return refused('confirmation-required', 'Project registration requires confirmation');
  try {
    await lifecycleChild(['install', '--project', /** @type {string} */ (plan.directory)], { signal });
  } catch (error) {
    const failure = /** @type {any} */ (error);
    if (failure.aborted) return refused('interrupted', 'Registration interrupted; inspect the project sidecar before retrying');
    const stderr = String(failure.stderr || '').trim().split('\n').pop() || (failure.killed ? 'Lifecycle timed out' : 'Lifecycle failed');
    return refused('lifecycle-failed', stderr);
  }
  const after = inspectInstallation(join(/** @type {string} */ (plan.directory), '.aee'));
  if (after.status !== 'installed' || after.drifted.length) return refused('lifecycle-incomplete', 'Installation not verified after registration');
  return { status: 'registered', version: after.version, errors: [] };
}

/**
 * Explicitly adopts compatible manual registrations into the AEE ownership ledger.
 * Writes only `.aee/registrations.json` (previous ledger kept as
 * `registrations.previous.json`); never edits native files. Collisions, drift,
 * duplicates and changed fingerprints refuse the whole operation.
 * @param {{ directory: string, entries: Record<string, string>, confirmed?: boolean }} input
 *   entries: registration id -> fingerprint observed by inspectRegistrations
 */
export function adoptRegistrations({ directory, entries, confirmed = false }) {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries) || !Object.keys(entries).length) {
    return refused('entries-required', 'Name each registration to adopt with its observed fingerprint');
  }
  const report = inspectRegistrations({ directory });
  if (report.status !== 'ok') return { status: 'refused', errors: report.diagnostics.length ? report.diagnostics : [{ code: 'invalid', message: 'Registration state invalid' }] };
  if (report.installation !== 'installed') return refused('not-installed', 'Adoption requires an installed, managed project sidecar');
  const home = join(resolve(directory), '.aee');
  const installation = inspectInstallation(home);
  if (installation.drifted.length) return refused('managed-drift', 'Managed files changed: ' + installation.drifted.join(', '));
  const adopt = [];
  const unchanged = [];
  const errors = [];
  for (const [id, fingerprint] of Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const entry = report.entries.find(e => e.id === id);
    if (!entry) { errors.push({ code: 'unknown-entry', message: 'Unsupported registration: ' + id }); continue; }
    if (entry.status === 'owned' && entry.recorded === fingerprint) { unchanged.push(id); continue; }
    if (entry.status === 'collision') { errors.push({ code: 'collision', message: 'Not an AEE-compatible registration; not adopted: ' + id }); continue; }
    if (entry.status !== 'aee-unrecorded') { errors.push({ code: entry.status, message: `Cannot adopt ${id} in state ${entry.status}` }); continue; }
    if (entry.fingerprint !== fingerprint) { errors.push({ code: 'stale-plan', message: 'Registration changed since inspection: ' + id }); continue; }
    adopt.push(entry);
  }
  if (errors.length) return { status: 'refused', errors };
  if (!adopt.length) return { status: 'unchanged', adopted: [], unchanged, errors: [] };
  if (confirmed !== true) return refused('confirmation-required', 'Adoption requires confirmation');

  const ledger = readLedger(home);
  if (ledger.status === 'invalid') return refused('ledger-invalid', 'Invalid registration ledger');
  if (ledger.fingerprint !== report.ledger?.fingerprint) return refused('stale-plan', 'Registration ledger changed since inspection');
  const next = { schemaVersion: 1, entries: { ...ledger.entries } };
  for (const entry of adopt) next.entries[entry.id] = { path: entry.path, fingerprint: /** @type {string} */ (entry.fingerprint) };
  const sorted = Object.fromEntries(Object.entries(next.entries).sort(([a], [b]) => (a < b ? -1 : 1)));
  // Explicit link check first, then path validation; both refuse with a structured result.
  if (lstatSync(join(home, 'registrations.previous.json'), { throwIfNoEntry: false })?.isSymbolicLink()) {
    return refused('ledger-invalid', 'Symlinked ledger backup refused');
  }
  let target, temp, previous, previousTemp;
  try {
    target = safePath(home, LEDGER);
    temp = safePath(home, LEDGER + '.tmp');
    previous = safePath(home, 'registrations.previous.json');
    previousTemp = safePath(home, 'registrations.previous.json.tmp');
  } catch (error) {
    return refused('unsafe-path', /** @type {Error} */ (error).message);
  }
  if (lstatSync(temp, { throwIfNoEntry: false }) || lstatSync(previousTemp, { throwIfNoEntry: false })) {
    return refused('interrupted-write', 'A previous ledger write was interrupted; inspect the .tmp files in .aee/');
  }
  // Same concurrency boundary as other C.2 mutations: one mutation per sidecar.
  const lock = acquireLock(home, 'adopt');
  if (!lock.ok) return lock.result;
  try {
    if (interruptedTransactions(home).length) return refused('interrupted-transaction', 'Interrupted transaction requires owner recovery before adoption');
    if (sha256OrAbsent(target) !== ledger.fingerprint) return refused('stale-plan', 'Registration ledger changed since inspection');
    // Exclusive creation (`wx`) never follows a link; rename replaces the entry itself.
    if (ledger.status === 'valid') {
      writeFileSync(previousTemp, readFileSync(target), { mode: 0o600, flag: 'wx' });
      renameSync(previousTemp, previous);
    }
    writeFileSync(temp, JSON.stringify({ schemaVersion: 1, entries: sorted }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, target);
  } catch (error) {
    for (const path of [temp, previousTemp]) { try { unlinkSync(path); } catch { /* not created */ } }
    return refused('write-failed', /** @type {Error} */ (error).message);
  } finally {
    lock.release();
  }
  return { status: 'adopted', adopted: adopt.map(e => e.id), unchanged, errors: [] };
}
