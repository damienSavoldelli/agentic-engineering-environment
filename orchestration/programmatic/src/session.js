// Session lifecycle automation over the runner's existing private journal directory.
// Read-only inspection, event-driven waiting and conservative abandoned-lock recovery.
// It never dispatches, resumes or retries work, answers prompts or changes permissions.
import { watch } from 'node:fs';
import { link, open, readFile, realpath, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { openSessionLifecycle } from '../../../core/session-lifecycle.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const terminal = state => ['succeeded', 'failed', 'cancelled'].includes(state);
// Stop states end waiting; every state maps to exactly one deterministic next action.
export const sessionStates = Object.freeze({
  idle: 'launch',
  active: 'wait',
  'locked-unverified': 'verify-owner',
  abandoned: 'recover',
  'reconciliation-required': 'reconcile',
  incomplete: 'rerun',
  blocked: 'owner-review',
  closed: 'stop',
});
export const lockOwner = () => ({ pid: process.pid, host: os.hostname() });

async function text(file) {
  try { return await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
const rows = content => content ? content.split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];

// Liveness is only provable on this host for a recorded pid; anything else stays unverified.
function liveness(content) {
  if (content === undefined) return 'absent';
  let owner;
  try { owner = JSON.parse(content); } catch { return 'unverified'; }
  if (!owner || !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || owner.host !== os.hostname()) return 'unverified';
  try { process.kill(owner.pid, 0); return 'alive'; }
  catch (error) { return error.code === 'ESRCH' ? 'dead' : 'alive'; }
}

function outstanding(sessionRows, journalRows, cwd) {
  const latest = new Map();
  for (const { telemetry, ...record } of sessionRows) latest.set(record.missionId, record);
  const pending = new Set([...latest.values()].filter(r => !terminal(r.state)).map(r => r.missionId));
  // Legacy journal starts lacking a later result and any lifecycle record also block restart.
  const starts = new Map();
  for (const row of journalRows) if (row.workspace === cwd || row.workspace === undefined) {
    if (row.type === 'start') starts.set(row.id, true);
    if (row.type === 'result') starts.delete(row.id);
  }
  for (const id of starts.keys()) { const ref = hash(JSON.stringify({ cwd, id })); if (!latest.has(ref)) pending.add(ref); }
  return [...pending].sort();
}

export async function inspectSession({ cwd = process.cwd(), journalDir = '.orchestration' } = {}) {
  cwd = await realpath(cwd);
  const directory = path.resolve(cwd, journalDir);
  // Locks first: the runner writes run-stop and closure before releasing its lock, so a
  // released lock observed here guarantees the later reads see that run's final records.
  const lock = liveness(await text(path.join(directory, 'lock')));
  const lifecycleLock = liveness(await text(path.join(directory, 'lifecycle', 'lock')));
  const journal = await text(path.join(directory, 'journal.jsonl'));
  const sessions = await text(path.join(directory, 'lifecycle', 'sessions.jsonl'));
  const closureText = await text(path.join(directory, 'closure', 'latest.json'));
  const report = (state, details = {}) => ({ state, next: sessionStates[state], lock, ...details });
  if (journal === undefined && sessions === undefined && closureText === undefined && lock === 'absent' && lifecycleLock === 'absent') return report('idle');
  if (lock === 'alive') return report('active');
  if (lock === 'unverified' || (lock === 'absent' && lifecycleLock !== 'absent')) return report('locked-unverified');
  // Partial trailing writes are never interpreted; recovery stays manual.
  if ((journal && !journal.endsWith('\n')) || (sessions && !sessions.endsWith('\n'))) return report('locked-unverified', { reason: 'truncated private metadata' });
  const pending = outstanding(rows(sessions), rows(journal), cwd);
  if (lock === 'dead') return report('abandoned', { outstanding: pending });
  if (pending.length) return report('reconciliation-required', { outstanding: pending });
  const lastStop = rows(journal).filter(row => row.type === 'run-stop' && row.workspace === cwd).at(-1);
  const closure = closureText ? JSON.parse(closureText) : undefined;
  const details = { run: lastStop?.report.status ?? null, closure: closure ? { status: closure.status, fingerprint: closure.fingerprint, reasons: closure.reasons } : null };
  if (closure?.status === 'closed' && lastStop?.report.status === 'completed') return report('closed', details);
  if (closure?.status === 'blocked') return report('blocked', details);
  return report('incomplete', details);
}

// Event-driven: re-inspects only on journal directory change events. A bounded liveness
// heartbeat covers owners killed without any filesystem event; it is not work polling.
export async function waitForSession({ cwd = process.cwd(), journalDir = '.orchestration', timeoutMs = 3600000, livenessMs = 30000, signal } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(livenessMs) || livenessMs <= 0) throw new Error('invalid wait bounds');
  cwd = await realpath(cwd);
  const directory = path.resolve(cwd, journalDir);
  return new Promise((resolve, reject) => {
    let settled = false, checking = Promise.resolve(), watchers = [];
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline); clearInterval(heartbeat);
      watchers.forEach(w => w.close());
      signal?.removeEventListener('abort', abort);
      error ? reject(error) : resolve(value);
    };
    const check = () => { checking = checking.then(async () => {
      if (settled) return;
      const status = await inspectSession({ cwd, journalDir });
      if (status.state !== 'active') finish(null, { ...status, waited: 'stopped' });
    }).catch(error => finish(error)); };
    const abort = () => finish(signal.reason ?? new Error('interrupted'));
    const deadline = setTimeout(() => { checking.then(async () => {
      if (settled) return;
      const status = await inspectSession({ cwd, journalDir });
      finish(null, { ...status, waited: status.state === 'active' ? 'timeout' : 'stopped' });
    }).catch(error => finish(error)); }, timeoutMs);
    const heartbeat = setInterval(check, livenessMs);
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    for (const target of [directory, path.join(directory, 'closure')]) {
      try { const w = watch(target, check); w.on('error', () => {}); watchers.push(w); }
      catch (error) { if (error.code !== 'ENOENT') return finish(error); }
    }
    check();
  });
}

// Move a lock aside only if it still holds the exact stale content observed.
async function takeStale(lockPath, expected) {
  const aside = `${lockPath}.stale-${randomUUID()}`;
  await rename(lockPath, aside);
  if (await text(aside) !== expected) {
    // link never replaces a lock created meanwhile; on failure the aside file is kept.
    try { await link(aside, lockPath); await unlink(aside); }
    catch { throw new Error(`lock changed during recovery; preserved at ${path.basename(aside)}`); }
    throw new Error('lock changed during recovery; inspect again');
  }
  await rm(aside);
}

// Removes locks of a dead same-host owner. Outstanding executions become `unknown` only
// after the owner attests that the runner's detached children stopped; never terminal.
export async function recoverSession({ cwd = process.cwd(), journalDir = '.orchestration', stoppedConfirmed = false } = {}) {
  const status = await inspectSession({ cwd, journalDir });
  if (status.state !== 'abandoned') return { recovered: false, reason: `session is ${status.state}`, ...status };
  if (status.outstanding.length && !stoppedConfirmed) {
    return { recovered: false, reason: 'outstanding executions; confirm the runner and its child processes stopped', ...status };
  }
  const directory = path.resolve(await realpath(cwd), journalDir);
  const lockPath = path.join(directory, 'lock');
  const lifecycleLockPath = path.join(directory, 'lifecycle', 'lock');
  const stale = await text(lockPath);
  const lifecycleStale = await text(lifecycleLockPath);
  // Re-prove death on the exact content to be removed: a new owner may have locked since inspection.
  if (liveness(stale) !== 'dead') return { recovered: false, reason: 'journal lock owner changed; inspect again', ...status };
  // A lifecycle lock must belong to the same dead owner (pid and host) or be legacy-empty.
  const owner = content => { const { pid, host } = JSON.parse(content); return JSON.stringify({ pid, host }); };
  if (lifecycleStale !== undefined && lifecycleStale !== '' &&
      (liveness(lifecycleStale) !== 'dead' || owner(lifecycleStale) !== owner(stale))) {
    return { recovered: false, reason: 'lifecycle lock owner not verified as the same dead owner', ...status };
  }
  await takeStale(lockPath, stale);
  let mine;
  try { mine = await open(lockPath, 'wx', 0o600); }
  catch { throw new Error('journal lock reacquired by another owner during recovery'); }
  let marked = 0;
  try {
    await mine.writeFile(JSON.stringify(lockOwner()));
    if (lifecycleStale !== undefined) await takeStale(lifecycleLockPath, lifecycleStale);
    if (status.outstanding.length) {
      const lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
      try {
        for (const missionId of status.outstanding) {
          const record = lifecycle.get(missionId);
          if (record && !terminal(record.state) && record.state !== 'unknown') { await lifecycle.interrupt(record.executionId, false); marked++; }
        }
      } finally { await lifecycle.close(); }
    }
  } finally {
    await mine.close();
    await rm(lockPath, { force: true });
  }
  const { state, next, outstanding: pending } = await inspectSession({ cwd, journalDir });
  return { recovered: true, markedUnknown: marked, state, next, ...(pending ? { outstanding: pending } : {}) };
}
