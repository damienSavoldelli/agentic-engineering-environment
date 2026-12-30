// @ts-check
// INT-09C.2 transaction foundation for native and AEE-local mutations.
// Boundary: one mutation at a time per project sidecar (`.aee/lock`, exclusive
// creation, never broken automatically). Each transaction validates every target,
// re-verifies per-file preconditions under the lock, backs up existing bytes into a
// private journal (`.aee/transactions/<id>/`), writes through temp file + rename and,
// on failure, restores what it already changed. The full rollback lifecycle and
// snapshot retention belong to INT-09C.3; journals and backups are kept.
import { randomBytes } from 'node:crypto';
import {
  chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { dirname } from 'node:path';
import { isGlobalSidecar } from './scope.mjs';
import { safePath, sha256 } from './installation.mjs';

export const LOCK = 'lock';
export const JOURNALS = 'transactions';
/** Journal states after which a transaction no longer blocks mutations. */
export const FINAL_STATES = Object.freeze(['committed', 'rolled-back', 'recovered-reverted', 'recovered-accepted']);
export const TRANSACTION_ID = /^[a-z0-9]{6,12}-[0-9a-f]{8}$/;

/**
 * @typedef {{ path: string, expected: string, next: Buffer|null, mode?: number }} Change
 *   path: relative to the project directory; expected: sha256 of current bytes or 'absent';
 *   next: new bytes, or null to delete the file.
 * @typedef {{ status: 'committed'|'refused'|'failed', transaction?: string, recovered?: boolean,
 *   errors: import('./installation.mjs').Diagnostic[] }} TransactionResult
 */

/** @param {string} path */
function lstat(path) {
  try { return lstatSync(path); } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
    throw error;
  }
}

/** @param {string} code @param {string} message @returns {TransactionResult} */
const refused = (code, message) => ({ status: 'refused', errors: [{ code, message }] });

/**
 * Current state of one file under base: sha256, 'absent', or a refusal reason.
 * @param {string} base @param {string} rel
 */
export function fileState(base, rel) {
  let path;
  try { path = safePath(base, rel); } catch (error) { return { ok: false, code: 'unsafe-path', message: /** @type {Error} */ (error).message }; }
  const stat = lstat(path);
  if (!stat) return { ok: true, path, sha: 'absent', mode: null };
  if (stat.isSymbolicLink()) return { ok: false, code: 'unsafe-path', message: 'Symlink refused: ' + rel };
  if (!stat.isFile()) return { ok: false, code: 'unsafe-path', message: 'Not a regular file: ' + rel };
  return { ok: true, path, sha: sha256(readFileSync(path)), mode: stat.mode & 0o777 };
}

/**
 * Lists interrupted transactions (journal state `applying` or `recovery-required`).
 * @param {string} home `.aee` directory
 */
export function interruptedTransactions(home) {
  const dir = join(home, JOURNALS);
  const stat = lstat(dir);
  if (!stat) return [];
  if (stat.isSymbolicLink() || !stat.isDirectory()) return ['<invalid journal directory>'];
  return readdirSync(dir).sort().filter(id => {
    try {
      const journal = JSON.parse(readFileSync(safePath(home, `${JOURNALS}/${id}/journal.json`), 'utf8'));
      return !FINAL_STATES.includes(journal.state);
    } catch { return true; }
  });
}

/**
 * Acquires the sidecar mutation lock. Never waits and never breaks a stale lock.
 * @param {string} home @param {string} operation
 * @returns {{ ok: true, release: () => void } | { ok: false, result: TransactionResult }}
 */
export function acquireLock(home, operation) {
  // INT-09C.6D2: a sidecar marked as a global harness sidecar (canonical `harness install`)
  // never receives project-side C mutations (transactions, ledger, retention, pins, rules,
  // configuration). Global sidecars are managed only by the `harness` commands.
  try {
    if (isGlobalSidecar(dirname(home))) {
      return { ok: false, result: refused('global-sidecar', 'This is a global harness sidecar; project commands do not modify it (use harness update|rollback|remove --root)') };
    }
  } catch { return { ok: false, result: refused('unsafe-path', 'Sidecar not accessible') }; }
  let path;
  try { path = safePath(home, LOCK); } catch (error) { return { ok: false, result: refused('unsafe-path', /** @type {Error} */ (error).message) }; }
  try {
    writeFileSync(path, JSON.stringify({ operation }) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') {
      return { ok: false, result: refused('locked', 'Another AEE mutation holds .aee/lock; if none is running, the owner removes it after inspection') };
    }
    return { ok: false, result: refused('lock-failed', /** @type {Error} */ (error).message) };
  }
  return { ok: true, release: () => { try { unlinkSync(path); } catch { /* already gone */ } } };
}

/** Temp file (exclusive) + rename; never follows a link at the target. @param {string} path @param {Buffer} data @param {number} mode */
export function atomicWrite(path, data, mode) {
  const temp = `${path}.aee-tmp-${randomBytes(6).toString('hex')}`;
  writeFileSync(temp, data, { flag: 'wx', mode });
  try {
    chmodSync(temp, mode);
    renameSync(temp, path);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* not created */ }
    throw error;
  }
}

/**
 * Creates missing parent directories of `rel` under base, refusing links; records
 * created directories so compensation can remove them.
 * @param {string} base @param {string} rel @param {string[]} created
 */
function ensureParents(base, rel, created) {
  const parts = rel.split('/').slice(0, -1);
  let current = base;
  for (const part of parts) {
    current = join(current, part);
    const stat = lstat(current);
    if (!stat) { mkdirSync(current, { mode: 0o700 }); created.push(current); }
    else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe parent: ' + part);
  }
}

/**
 * Removes a directory this module created under `.aee/<area>/<id>`; the location is
 * re-validated, so nothing outside the sidecar is touched.
 * @param {string} home @param {string} rel
 */
export function removeOwnDirectory(home, rel) {
  const path = safePath(home, rel);
  const stat = lstat(path);
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unexpected entry: ' + rel);
  rmSync(path, { recursive: true });
}

/**
 * Applies changes atomically per file and all-or-nothing per transaction.
 * @param {{ base: string, operation: string, changes: Change[], faultAfter?: number,
 *   meta?: Record<string, string>, recovering?: string[] }} input
 *   base: validated absolute project directory (its `.aee` sidecar must exist);
 *   faultAfter: test-only fault injection after N applied files;
 *   meta: recorded in the journal (e.g. rollbackOf, recoveryOf);
 *   recovering: the interrupted transaction this call recovers and the recovery records
 *   linked to it (`meta.recoveryOf`); every other interrupted transaction still blocks.
 * @returns {TransactionResult}
 */
export function runTransaction({ base, operation, changes, faultAfter, meta, recovering }) {
  const home = join(base, '.aee');
  const homeStat = lstat(home);
  if (!homeStat || homeStat.isSymbolicLink() || !homeStat.isDirectory()) return refused('not-installed', 'Mutations require a managed project sidecar');
  const seen = new Set();
  for (const change of changes) {
    if (seen.has(change.path)) return refused('duplicate-target', 'Duplicate transaction target: ' + change.path);
    seen.add(change.path);
    const state = fileState(base, change.path);
    if (!state.ok) return refused(/** @type {string} */ (state.code), /** @type {string} */ (state.message));
  }
  const lock = acquireLock(home, operation);
  if (!lock.ok) return lock.result;
  try {
    const pending = interruptedTransactions(home).filter(id => !(recovering ?? []).includes(id));
    if (pending.length) return refused('interrupted-transaction', 'Interrupted transaction requires owner recovery: ' + pending.join(', '));
    // Preconditions are re-verified under the lock (no change between plan and apply).
    const states = changes.map(c => ({ change: c, state: fileState(base, c.path) }));
    for (const { change, state } of states) {
      if (!state.ok) return refused(/** @type {string} */ (state.code), /** @type {string} */ (state.message));
      if (state.sha !== change.expected) return refused('stale-plan', 'Target changed since the plan: ' + change.path);
    }
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    let dir;
    /** @type {{ path: string, before: string, after: string, backup: string|null, mode: number|null }[]} */
    let files;
    /** @type {{ schemaVersion: number, operation: string, state: string, files: typeof files, meta?: Record<string, string> }} */
    let journal;
    let writeJournal;
    try {
      const journals = safePath(home, JOURNALS);
      if (!lstat(journals)) mkdirSync(journals, { mode: 0o700 });
      dir = safePath(home, `${JOURNALS}/${id}`);
      mkdirSync(dir, { mode: 0o700 });
      mkdirSync(join(dir, 'backup'), { mode: 0o700 });
      const target = /** @type {string} */ (dir);
      files = states.map(({ change, state }, index) => {
        const backup = state.sha === 'absent' ? null : `backup/${index}`;
        if (backup) writeFileSync(join(target, backup), readFileSync(/** @type {string} */ (state.path)), { flag: 'wx', mode: 0o600 });
        return { path: change.path, before: state.sha, after: change.next ? sha256(change.next) : 'absent', backup, mode: state.mode };
      });
      journal = { schemaVersion: 1, operation, state: 'applying', files, ...(meta ? { meta } : {}) };
      const current = journal;
      writeJournal = () => atomicWrite(join(target, 'journal.json'), Buffer.from(JSON.stringify(current, null, 2) + '\n'), 0o600);
      writeJournal();
    } catch (error) {
      // Nothing native was written; remove the partial journal this call created.
      let cleaned = true;
      try { removeOwnDirectory(home, `${JOURNALS}/${id}`); } catch { cleaned = false; }
      return { status: 'failed', transaction: id, recovered: cleaned, errors: [{ code: 'prepare-failed',
        message: 'Journal preparation failed; no target changed' + (cleaned ? '' : '; partial journal kept and blocks later mutations') }] };
    }
    const applied = [];
    /** @type {string[]} */
    const createdDirs = [];
    try {
      for (const [index, { change, state }] of states.entries()) {
        if (faultAfter !== undefined && applied.length >= faultAfter) throw new Error('Injected fault');
        const path = /** @type {string} */ (state.path);
        if (change.next === null) { if (state.sha !== 'absent') unlinkSync(path); }
        else {
          ensureParents(base, change.path, createdDirs);
          atomicWrite(path, change.next, state.mode ?? change.mode ?? 0o600);
        }
        applied.push(index);
      }
    } catch (error) {
      // Compensate in reverse order from the journal backups.
      let recovered = true;
      for (const index of applied.reverse()) {
        const file = files[index];
        try {
          const path = safePath(base, file.path);
          if (file.backup) atomicWrite(path, readFileSync(join(dir, file.backup)), file.mode ?? 0o600);
          else if (lstat(path)) unlinkSync(path);
        } catch { recovered = false; }
      }
      for (const created of createdDirs.reverse()) { try { rmdirSync(created); } catch { /* not empty: keep */ } }
      journal.state = recovered ? 'rolled-back' : 'recovery-required';
      try { writeJournal(); } catch { recovered = false; }
      return { status: 'failed', transaction: id, recovered, errors: [{ code: recovered ? 'apply-failed' : 'recovery-required',
        message: (recovered ? 'Mutation failed and was reverted: ' : 'Mutation failed; restore from journal backups: ') + /** @type {Error} */ (error).message }] };
    }
    journal.state = 'committed';
    try { writeJournal(); } catch {
      // Targets are applied; the journal still says `applying` and blocks later mutations.
      return { status: 'failed', transaction: id, recovered: false, errors: [{ code: 'journal-commit-failed',
        message: 'Changes were applied but the journal could not be committed; owner inspects the transaction' }] };
    }
    return { status: 'committed', transaction: id, errors: [] };
  } finally {
    lock.release();
  }
}
