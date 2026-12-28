// @ts-check
// INT-09C.3 rollback, recovery and snapshot retention over the C.2 transaction
// journals (`.aee/transactions/<id>/`). Each journal is one rollback snapshot. The rc.1
// lifecycle history (`.aee/history/`) is owned by core/services/lifecycle.mjs and is never
// pruned here. Locks are never broken and interrupted transactions are never discarded
// automatically: recovery is an explicit, confirmed outcome over verified state.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { inspectInstallation, safePath, sha256 } from './installation.mjs';
import {
  FINAL_STATES, JOURNALS, LOCK, TRANSACTION_ID, acquireLock, atomicWrite, fileState, interruptedTransactions,
  removeOwnDirectory, runTransaction,
} from './transaction.mjs';

export const DEFAULT_RETENTION = 5;
export const MAX_RETENTION = 100;
const RETENTION = 'retention.json';
const PINS = 'pins.json';

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** @param {string} code @param {string} message */
const refused = (code, message) => ({ status: 'refused', errors: [diag(code, message)] });

/** @param {unknown} directory */
function projectBase(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) return null;
  const stat = lstatSync(directory, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return null;
  const base = resolve(directory);
  return inspectInstallation(join(base, '.aee')).status === 'installed' ? base : null;
}
const NOT_INSTALLED = () => refused('not-installed', 'An explicit absolute directory with an installed project sidecar is required');

/**
 * INT-09C.6D3: a sidecar carrying the global-scope marker (`harness install`) is a global
 * harness sidecar, never a project. Transaction rollback, recovery and pin changes are
 * refused before any plan is built; scope is never inferred and no marker is created.
 * @param {string} base
 */
function globalScopeRefusal(base) {
  try {
    return lstatSync(join(base, '.aee', 'global-scope.json'), { throwIfNoEntry: false })
      ? refused('global-sidecar', 'This is a global harness sidecar; project transactions are not planned or applied in it') : null;
  } catch { return refused('unsafe-path', 'Sidecar not accessible'); }
}

/** Creation time encoded in the identifier (base36 milliseconds). @param {string} id */
const createdAt = id => {
  const ms = parseInt(id.split('-')[0], 36);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
/** Deterministic order: creation time, then identifier. @param {string} a @param {string} b */
const byAge = (a, b) => (parseInt(a.split('-')[0], 36) - parseInt(b.split('-')[0], 36)) || (a < b ? -1 : a > b ? 1 : 0);

/**
 * Reads one journal, verifying its location and shape; never repairs.
 * @param {string} home @param {string} id
 */
export function readJournal(home, id) {
  if (typeof id !== 'string' || !TRANSACTION_ID.test(id)) return { ok: false, error: diag('transaction-invalid', 'Invalid transaction identifier') };
  const state = fileState(home, `${JOURNALS}/${id}/journal.json`);
  if (!state.ok) return { ok: false, error: diag('journal-unsafe', 'Journal is not a regular, non-linked file') };
  if (state.sha === 'absent') return { ok: false, error: diag('journal-missing', 'Journal file is missing; the transaction cannot be classified and is kept for owner inspection') };
  let journal;
  try { journal = JSON.parse(readFileSync(/** @type {string} */ (state.path), 'utf8')); } catch { return { ok: false, error: diag('journal-invalid', 'Journal is not valid JSON') }; }
  const valid = journal?.schemaVersion === 1 && typeof journal.operation === 'string' && typeof journal.state === 'string' &&
    Array.isArray(journal.files) && journal.files.every(f => f && typeof f.path === 'string' && typeof f.before === 'string' && typeof f.after === 'string');
  if (!valid) return { ok: false, error: diag('journal-invalid', 'Journal shape is invalid') };
  return { ok: true, journal, sha: /** @type {string} */ (state.sha), dir: safePath(home, `${JOURNALS}/${id}`) };
}

/** @param {string} home */
function readJsonFile(home, name, fallback) {
  const state = fileState(home, name);
  if (!state.ok) return { ok: false, error: diag('metadata-unsafe', `${name} is not a regular, non-linked file`) };
  if (state.sha === 'absent') return { ok: true, value: fallback, sha: 'absent' };
  try { return { ok: true, value: JSON.parse(readFileSync(/** @type {string} */ (state.path), 'utf8')), sha: state.sha }; } catch { return { ok: false, error: diag('metadata-invalid', `${name} is not valid JSON`) }; }
}

/** @param {string} home */
function readRetention(home) {
  const read = readJsonFile(home, RETENTION, { schemaVersion: 1, keep: DEFAULT_RETENTION });
  if (!read.ok) return read;
  const { value } = read;
  if (value?.schemaVersion !== 1 || !Number.isInteger(value.keep) || value.keep < 1 || value.keep > MAX_RETENTION || Object.keys(value).length !== 2) {
    return { ok: false, error: diag('retention-invalid', 'Invalid retention configuration') };
  }
  return { ok: true, keep: value.keep, sha: read.sha, configured: read.sha !== 'absent' };
}

/** @param {string} home */
function readPins(home) {
  const read = readJsonFile(home, PINS, { schemaVersion: 1, pinned: [] });
  if (!read.ok) return read;
  const { value } = read;
  if (value?.schemaVersion !== 1 || !Array.isArray(value.pinned) || !value.pinned.every(id => TRANSACTION_ID.test(id)) || new Set(value.pinned).size !== value.pinned.length) {
    return { ok: false, error: diag('pins-invalid', 'Invalid pin list') };
  }
  return { ok: true, pinned: /** @type {string[]} */ (value.pinned), sha: read.sha };
}

/** @param {string} home */
function inspectLock(home) {
  const state = fileState(home, LOCK);
  if (!state.ok) return { present: true, operation: null, safe: false };
  if (state.sha === 'absent') return { present: false, operation: null, safe: true };
  let operation = null;
  try { operation = JSON.parse(readFileSync(/** @type {string} */ (state.path), 'utf8')).operation ?? null; } catch { /* unreadable */ }
  return { present: true, operation: typeof operation === 'string' ? operation : null, safe: true };
}

/**
 * Read-only inventory of snapshots (transaction journals) with state, protection
 * and the retention that pruning would apply.
 * @param {{ directory: string }} input
 */
export function listSnapshots({ directory }) {
  const base = projectBase(directory);
  if (!base) return NOT_INSTALLED();
  const home = join(base, '.aee');
  const retention = readRetention(home);
  const pins = readPins(home);
  const errors = [retention, pins].filter(r => !r.ok).map(r => /** @type {any} */ (r).error);
  const dir = join(home, JOURNALS);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) errors.push(diag('journals-unsafe', 'Journal directory is not a regular directory'));
  const ids = stat && !errors.some(e => e.code === 'journals-unsafe') ? readdirSync(dir).sort(byAge) : [];
  const pinned = pins.ok ? /** @type {string[]} */ (/** @type {any} */ (pins).pinned) : [];
  const snapshots = ids.map(id => {
    const read = readJournal(home, id);
    const journal = read.ok ? read.journal : null;
    const reasons = [];
    if (pinned.includes(id)) reasons.push('pinned');
    if (!journal) reasons.push('unreadable');
    else if (!FINAL_STATES.includes(journal.state)) reasons.push('incomplete');
    else if (journal.state !== 'committed') reasons.push('evidence');
    if (journal?.meta?.recoveryOf) reasons.push('recovery-evidence');
    return { id, createdAt: createdAt(id), operation: journal?.operation ?? null, state: journal?.state ?? 'unreadable',
      meta: journal?.meta ?? null, paths: journal ? journal.files.map(f => f.path) : [], protected: reasons.length > 0, reasons,
      ...(read.ok ? {} : { error: read.error }) };
  });
  return { status: errors.length ? 'invalid' : 'ok', snapshots,
    retention: retention.ok ? { keep: /** @type {any} */ (retention).keep, configured: /** @type {any} */ (retention).configured } : null,
    lock: inspectLock(home), interrupted: interruptedTransactions(home), errors };
}

/** Gate for writes back into native harness files versus AEE/project-local files. @param {string[]} paths */
const gateFor = paths => (paths.some(p => p.startsWith('.claude/')) ? 'consent' : 'confirmation');

/**
 * Checks the gate input the CLI adapter supplies.
 * @param {string} gate @param {{ confirmed?: boolean, consent?: { harness: string, scope: string } }} input
 */
function gateSatisfied(gate, input) {
  if (gate === 'consent') return input.consent?.harness === 'claude-code' && input.consent?.scope === 'project';
  return input.confirmed === true;
}

/**
 * Builds the reverse change set of a journal, verifying current state and backups.
 * @param {string} base @param {{ dir: string, journal: any }} read
 */
function reverseChanges(base, read) {
  const changes = [];
  const files = [];
  for (const file of read.journal.files) {
    const state = fileState(base, file.path);
    if (!state.ok) return { error: diag('unsafe-path', /** @type {string} */ (state.message)) };
    const current = /** @type {string} */ (state.sha);
    if (current === file.before) { files.push({ path: file.path, current, target: file.before, action: 'unchanged' }); continue; }
    if (current !== file.after) {
      return { error: diag('drifted', `${file.path} changed after the transaction; never overwritten`) };
    }
    let next = null;
    if (file.before !== 'absent') {
      const backup = fileState(read.dir, String(file.backup));
      if (!backup.ok || backup.sha !== file.before) return { error: diag('snapshot-modified', `Backup for ${file.path} is missing or modified`) };
      next = readFileSync(/** @type {string} */ (backup.path));
    }
    changes.push({ path: file.path, expected: current, next, mode: file.mode ?? 0o600 });
    files.push({ path: file.path, current, target: file.before, action: file.before === 'absent' ? 'delete' : current === 'absent' ? 'recreate' : 'restore' });
  }
  return { changes, files };
}

/** @param {string} base @param {string} transaction */
function buildRollback(base, transaction) {
  const home = join(base, '.aee');
  const read = readJournal(home, transaction);
  if (!read.ok) return { plan: { status: 'refused', errors: [read.error] }, internal: [] };
  const { journal } = read;
  // No shortcut on earlier rollbacks: per-file state decides (a rolled-back rollback re-enables it).
  if (journal.state !== 'committed' && journal.state !== 'recovered-accepted') {
    return { plan: { status: 'refused', errors: [diag('not-committed', `Only committed transactions roll back (state ${journal.state})`)] }, internal: [] };
  }
  const reversed = reverseChanges(base, read);
  if (reversed.error) return { plan: { status: 'refused', errors: [reversed.error] }, internal: [] };
  const changes = /** @type {import('./transaction.mjs').Change[]} */ (reversed.changes);
  const precondition = sha256(JSON.stringify([read.sha, changes.map(c => [c.path, c.expected, c.next ? sha256(c.next) : 'absent'])]));
  return { plan: { status: changes.length ? 'ready' : 'unchanged', transaction, operation: journal.operation,
    gate: gateFor(changes.map(c => c.path)), files: reversed.files, precondition, errors: [] }, internal: changes };
}

/**
 * Plans rolling back one explicitly selected committed transaction. Read-only.
 * @param {{ directory: string, transaction: string }} input
 */
export function planRollback({ directory, transaction }) {
  const base = projectBase(directory);
  return base ? globalScopeRefusal(base) ?? buildRollback(base, transaction).plan : NOT_INSTALLED();
}

/**
 * Rolls back a transaction as a new journaled transaction (itself rollback-able).
 * Native targets need consent for the Claude Code project scope; others confirmation.
 * @param {{ directory: string, transaction: string, expected: string, confirmed?: boolean,
 *   consent?: { harness: string, scope: string }, faultAfter?: number }} input
 */
export function applyRollback(input) {
  const base = projectBase(input.directory);
  if (!base) return NOT_INSTALLED();
  const scope = globalScopeRefusal(base);
  if (scope) return scope;
  const { plan, internal } = buildRollback(base, input.transaction);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'State or snapshot changed since the plan; re-plan') };
  if (!gateSatisfied(/** @type {string} */ (plan.gate), input)) return { ...plan, ...refused(`${plan.gate}-required`, `Rollback requires ${plan.gate}`) };
  const result = runTransaction({ base, operation: 'rollback', changes: internal, meta: { rollbackOf: input.transaction }, faultAfter: input.faultAfter });
  return result.status === 'committed' ? { ...plan, status: 'rolled-back', rollbackTransaction: result.transaction } : { ...plan, ...result };
}

/** @param {string} base @param {string} transaction */
function buildRecovery(base, transaction) {
  const home = join(base, '.aee');
  const read = readJournal(home, transaction);
  if (!read.ok) return { plan: { status: 'refused', errors: [read.error] }, internal: [], read: null };
  const { journal } = read;
  if (journal.state === 'recovered-reverted' || journal.state === 'recovered-accepted') return { plan: { status: 'unchanged', transaction, state: journal.state, errors: [] }, internal: [], read };
  if (FINAL_STATES.includes(journal.state)) return { plan: { status: 'refused', errors: [diag('not-interrupted', `Transaction is ${journal.state}; nothing to recover`)] }, internal: [], read };
  const classes = [];
  for (const file of journal.files) {
    const state = fileState(base, file.path);
    if (!state.ok) return { plan: { status: 'refused', errors: [diag('unsafe-path', /** @type {string} */ (state.message))] }, internal: [], read };
    classes.push(state.sha === file.before ? 'before' : state.sha === file.after ? 'after' : 'other');
  }
  if (classes.includes('other')) return { plan: { status: 'refused', errors: [diag('drifted', 'A target matches neither its recorded prior nor intended state; owner inspection required')] }, internal: [], read };
  const reversed = reverseChanges(base, read);
  if (reversed.error) return { plan: { status: 'refused', errors: [reversed.error] }, internal: [], read };
  const outcomes = ['revert'];
  if (classes.every(c => c === 'after') && classes.length) outcomes.push('accept');
  const precondition = sha256(JSON.stringify([read.sha, journal.files.map((f, i) => [f.path, classes[i]])]));
  return { plan: { status: 'ready', transaction, state: journal.state, outcomes, files: reversed.files,
    gate: gateFor(/** @type {any[]} */ (reversed.changes).map(c => c.path)), precondition, errors: [] }, internal: reversed.changes, read };
}

/**
 * Plans recovery of one interrupted transaction (`applying`, `recovery-required`).
 * Outcomes: `revert` (restore recorded prior state) and, when every target already
 * holds its intended bytes, `accept`. A target in any other state refuses.
 * @param {{ directory: string, transaction: string }} input
 */
export function planRecovery({ directory, transaction }) {
  const base = projectBase(directory);
  return base ? globalScopeRefusal(base) ?? buildRecovery(base, transaction).plan : NOT_INSTALLED();
}

/**
 * The transaction being recovered plus recovery records linked to it in either
 * direction, so an interrupted recovery never deadlocks with its original.
 * @param {string} home @param {string} id
 */
function linkedRecoveries(home, id) {
  const linked = new Set([id]);
  const own = readJournal(home, id);
  if (own.ok && typeof own.journal.meta?.recoveryOf === 'string') linked.add(own.journal.meta.recoveryOf);
  for (const other of interruptedTransactions(home)) {
    const read = readJournal(home, other);
    if (read.ok && read.journal.meta?.recoveryOf === id) linked.add(other);
  }
  return [...linked];
}

/**
 * Applies the chosen recovery outcome and records it in the original journal.
 * @param {{ directory: string, transaction: string, outcome: 'revert'|'accept', expected: string,
 *   confirmed?: boolean, consent?: { harness: string, scope: string }, faultAfter?: number }} input
 */
export function applyRecovery(input) {
  const base = projectBase(input.directory);
  if (!base) return NOT_INSTALLED();
  const scope = globalScopeRefusal(base);
  if (scope) return scope;
  const home = join(base, '.aee');
  const { plan, internal, read } = buildRecovery(base, input.transaction);
  if (plan.status !== 'ready') return plan;
  if (!/** @type {string[]} */ (plan.outcomes).includes(input.outcome)) return { ...plan, ...refused('outcome-unavailable', 'Recovery outcome not available for the observed state') };
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'State changed since the plan; re-plan') };
  const gate = input.outcome === 'accept' || !internal.length ? 'confirmation' : /** @type {string} */ (plan.gate);
  if (!gateSatisfied(gate, input)) return { ...plan, ...refused(`${gate}-required`, `Recovery requires ${gate}`) };
  let recoveryTransaction = null;
  if (input.outcome === 'revert' && internal.length) {
    const result = runTransaction({ base, operation: 'recovery', changes: /** @type {any} */ (internal), meta: { recoveryOf: input.transaction },
      recovering: linkedRecoveries(home, input.transaction), faultAfter: input.faultAfter });
    if (result.status !== 'committed') return { ...plan, ...result };
    recoveryTransaction = result.transaction;
  }
  const lock = acquireLock(home, 'recovery-record');
  if (!lock.ok) return { ...plan, ...lock.result, recoveryTransaction };
  try {
    const again = readJournal(home, input.transaction);
    if (!again.ok || again.sha !== /** @type {any} */ (read).sha) return { ...plan, ...refused('stale-plan', 'Journal changed during recovery'), recoveryTransaction };
    // Without a recovery transaction, re-classify the targets under the lock.
    if (!recoveryTransaction && buildRecovery(base, input.transaction).plan.precondition !== plan.precondition) {
      return { ...plan, ...refused('stale-plan', 'Targets changed since the plan; re-plan') };
    }
    const journal = { ...again.journal, state: input.outcome === 'accept' ? 'recovered-accepted' : 'recovered-reverted',
      meta: { ...(again.journal.meta || {}), ...(recoveryTransaction ? { recoveredBy: recoveryTransaction } : {}) } };
    atomicWrite(join(/** @type {string} */ (again.dir), 'journal.json'), Buffer.from(JSON.stringify(journal, null, 2) + '\n'), 0o600);
  } catch (error) {
    return { ...plan, status: 'failed', recoveryTransaction, errors: [diag('record-failed', 'Recovery applied but the original journal was not updated; it still blocks: ' + /** @type {Error} */ (error).message)] };
  } finally {
    lock.release();
  }
  return { ...plan, status: 'recovered', outcome: input.outcome, recoveryTransaction };
}

/**
 * Writes AEE metadata (pins, retention) under the lock with an expected prior hash.
 * Pins may be written while a transaction is interrupted (pinning only protects).
 * @param {string} home @param {string} name @param {string} expected @param {unknown} value @param {string} operation
 */
function writeMetadata(home, name, expected, value, operation) {
  const lock = acquireLock(home, operation);
  if (!lock.ok) return lock.result;
  try {
    if (name !== PINS && interruptedTransactions(home).length) return refused('interrupted-transaction', 'Interrupted transaction requires owner recovery');
    const state = fileState(home, name);
    if (!state.ok) return refused('metadata-unsafe', `${name} is not a regular, non-linked file`);
    if (state.sha !== expected) return refused('stale-plan', `${name} changed since the plan`);
    atomicWrite(/** @type {string} */ (state.path), Buffer.from(JSON.stringify(value, null, 2) + '\n'), 0o600);
    return { status: 'written', errors: [] };
  } catch (error) {
    return { status: 'failed', errors: [diag('write-failed', /** @type {Error} */ (error).message)] };
  } finally {
    lock.release();
  }
}

/**
 * Pins (confirmation) or unpins (consent, contract reservation) one snapshot.
 * Idempotent: pinning a pinned snapshot or unpinning an unpinned one is unchanged.
 * @param {{ directory: string, transaction: string, pinned: boolean, confirmed?: boolean, consent?: { scope: string } }} input
 */
export function setPin({ directory, transaction, pinned, confirmed = false, consent }) {
  const base = projectBase(directory);
  if (!base) return NOT_INSTALLED();
  const scope = globalScopeRefusal(base);
  if (scope) return scope;
  const home = join(base, '.aee');
  const read = readJournal(home, transaction);
  // A journal-less directory (interrupted preparation) may be pinned as evidence; nothing else.
  if (!read.ok && !(read.error.code === 'journal-missing' && lstatSync(join(home, JOURNALS, transaction), { throwIfNoEntry: false })?.isDirectory())) {
    return { status: 'refused', errors: [read.ok ? diag('transaction-invalid', 'Unknown transaction') : read.error] };
  }
  const pins = readPins(home);
  if (!pins.ok) return { status: 'refused', errors: [/** @type {any} */ (pins).error] };
  const list = /** @type {string[]} */ (/** @type {any} */ (pins).pinned);
  if (list.includes(transaction) === pinned) return { status: 'unchanged', transaction, pinned, errors: [] };
  if (pinned ? confirmed !== true : consent?.scope !== 'project') {
    return refused(pinned ? 'confirmation-required' : 'consent-required', pinned ? 'Pinning requires confirmation' : 'Unpinning requires consent naming the project scope');
  }
  const next = pinned ? [...list, transaction].sort(byAge) : list.filter(id => id !== transaction);
  const result = writeMetadata(home, PINS, /** @type {any} */ (pins).sha, { schemaVersion: 1, pinned: next }, pinned ? 'pin' : 'unpin');
  return result.status === 'written' ? { status: pinned ? 'pinned' : 'unpinned', transaction, errors: [] } : result;
}

/**
 * Sets the number of unprotected committed snapshots to keep (default 5, minimum 1).
 * Stored in `.aee/retention.json` because the rc.1 config.json schema is exact.
 * @param {{ directory: string, keep: number, confirmed?: boolean }} input
 */
export function setRetention({ directory, keep, confirmed = false }) {
  const base = projectBase(directory);
  if (!base) return NOT_INSTALLED();
  if (!Number.isInteger(keep) || keep < 1 || keep > MAX_RETENTION) return refused('retention-invalid', `Retention must be an integer from 1 to ${MAX_RETENTION}`);
  const home = join(base, '.aee');
  const current = readRetention(home);
  if (!current.ok) return { status: 'refused', errors: [/** @type {any} */ (current).error] };
  if (/** @type {any} */ (current).keep === keep && /** @type {any} */ (current).configured) return { status: 'unchanged', keep, errors: [] };
  if (confirmed !== true) return refused('confirmation-required', 'Changing retention requires confirmation');
  const result = writeMetadata(home, RETENTION, /** @type {any} */ (current).sha, { schemaVersion: 1, keep }, 'retention');
  return result.status === 'written' ? { status: 'updated', keep, previous: /** @type {any} */ (current).keep, errors: [] } : result;
}

/**
 * Plans pruning: keeps the newest `keep` unprotected committed snapshots; never
 * prunes pinned, incomplete, unreadable or evidence snapshots (which do not count).
 * @param {{ directory: string }} input
 */
export function planPrune({ directory }) {
  const base = projectBase(directory);
  if (!base) return NOT_INSTALLED();
  const listed = listSnapshots({ directory: base });
  if (listed.status !== 'ok') return { status: 'refused', errors: /** @type {any} */ (listed).errors };
  const keep = /** @type {any} */ (listed).retention.keep;
  const candidates = /** @type {any[]} */ (listed.snapshots).filter(s => !s.protected);
  const prune = candidates.slice(0, Math.max(0, candidates.length - keep)).map(s => s.id);
  const home = join(base, '.aee');
  const precondition = sha256(JSON.stringify(prune.map(id => [id, /** @type {any} */ (readJournal(home, id)).sha])));
  return { status: prune.length ? 'ready' : 'unchanged', gate: 'confirmation', keep, prune,
    kept: /** @type {any[]} */ (listed.snapshots).filter(s => !prune.includes(s.id)).map(s => ({ id: s.id, reasons: s.reasons })), precondition, errors: [] };
}

/**
 * Prunes the planned snapshots, only after a recorded apply: the newest journal must be
 * a committed apply (owner decision, cli-contract §9). It is refused while a lock is held
 * or a transaction is interrupted. Plan and journals are re-verified under the lock.
 * @param {{ directory: string, expected: string, confirmed?: boolean }} input
 */
export function applyPrune({ directory, expected, confirmed = false }) {
  const base = projectBase(directory);
  if (!base) return NOT_INSTALLED();
  const plan = planPrune({ directory: base });
  if (plan.status !== 'ready') return plan;
  if (expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Snapshots changed since the plan; re-plan') };
  if (confirmed !== true) return { ...plan, ...refused('confirmation-required', 'Pruning requires confirmation') };
  const home = join(base, '.aee');
  const lock = acquireLock(home, 'prune');
  if (!lock.ok) return { ...plan, ...lock.result };
  const pruned = [];
  try {
    if (interruptedTransactions(home).length) return { ...plan, ...refused('interrupted-transaction', 'Interrupted transaction requires owner recovery') };
    // Owner decision (C.6A): prune only after a recorded apply, enforced here. The newest
    // journal must be a committed apply; a rolled-back, incomplete or recovery journal refuses.
    const newest = /** @type {any[]} */ (listSnapshots({ directory: base }).snapshots).at(-1);
    if (!newest || newest.state !== 'committed' || newest.meta?.recoveryOf) {
      return { ...plan, ...refused('apply-not-recorded', 'Pruning runs only after a recorded, committed apply') };
    }
    const again = planPrune({ directory: base });
    if (again.precondition !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Snapshots changed since the plan; re-plan') };
    for (const id of /** @type {string[]} */ (plan.prune)) { removeOwnDirectory(home, `${JOURNALS}/${id}`); pruned.push(id); }
  } catch (error) {
    return { ...plan, status: 'failed', pruned, errors: [diag('prune-failed', 'Pruning stopped; remaining snapshots kept: ' + /** @type {Error} */ (error).message)] };
  } finally {
    lock.release();
  }
  return { ...plan, status: 'pruned', pruned };
}
