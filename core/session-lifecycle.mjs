import { mkdir, open, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

const states = ['running', 'unknown', 'cancel-requested', 'succeeded', 'failed', 'cancelled'];
const terminal = state => ['succeeded', 'failed', 'cancelled'].includes(state);
const key = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const fields = ['missionId', 'executionId', 'executionKey', 'providerSessionId', 'state', 'cancellationRequested'];
const exact = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
function valid(record) {
  return exact(record, fields) && key(record.missionId) && uuid(record.executionId) && key(record.executionKey) &&
    (record.providerSessionId === null || key(record.providerSessionId)) && states.includes(record.state) &&
    typeof record.cancellationRequested === 'boolean' &&
    (!['cancel-requested', 'cancelled'].includes(record.state) || record.cancellationRequested);
}
function transition(previous, next) {
  if (!valid(next)) return false;
  if (!previous) return next.state === 'running' && !next.cancellationRequested;
  if (previous.executionId !== next.executionId) return terminal(previous.state) && next.state === 'running' &&
    !next.cancellationRequested && (previous.executionKey !== next.executionKey || ['failed', 'cancelled'].includes(previous.state));
  if (previous.executionKey !== next.executionKey || previous.providerSessionId !== next.providerSessionId ||
      (previous.cancellationRequested && !next.cancellationRequested) || terminal(previous.state)) return false;
  return next.state === 'unknown' || next.state === 'cancel-requested' || terminal(next.state) ||
    (next.state === 'running' && !next.cancellationRequested);
}

// Exclusive local ownership and fsynced append follow the runner's journal pattern.
// The trusted host supplies an owner-only private directory, never a shared checkout.
export async function openSessionLifecycle(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lockPath = path.join(directory, 'lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch { throw new Error('session lifecycle locked; reconcile ownership before stale-lock recovery'); }
  // Owner metadata lets a host prove a same-host owner dead; it is not evidence of child termination.
  try { await lock.writeFile(JSON.stringify({ pid: process.pid, host: hostname() })); await lock.sync(); }
  catch (error) { await lock.close(); await rm(lockPath); throw error; }
  let journal, closed = false, poisoned = false, queue = Promise.resolve();
  const records = new Map(), executions = new Set();
  try {
    const journalPath = path.join(directory, 'sessions.jsonl');
    let history = '';
    try { history = await readFile(journalPath, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (history && !history.endsWith('\n')) throw new Error('incomplete session metadata; manual recovery required');
    for (const line of history.split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      const { telemetry, ...record } = row;
      if (telemetry !== undefined && (!exact(telemetry, ['operation', 'at']) ||
          !['reserve', 'complete', 'interrupt', 'cancel-requested', 'reconcile'].includes(telemetry.operation) ||
          typeof telemetry.at !== 'string' || !Number.isFinite(Date.parse(telemetry.at)))) throw new Error('invalid lifecycle telemetry');
      const previous = records.get(record.missionId);
      if (!transition(previous, record) || (previous?.executionId !== record.executionId && executions.has(record.executionId))) {
        throw new Error('inconsistent session metadata; manual recovery required');
      }
      records.set(record.missionId, Object.freeze(record));
      executions.add(record.executionId);
    }
    journal = await open(journalPath, 'a', 0o600);
    // Persist directory entries before any execution may be submitted.
    const dir = await open(directory, 'r');
    try { await dir.sync(); } finally { await dir.close(); }
  } catch (error) {
    await journal?.close();
    await lock.close();
    await rm(lockPath);
    throw error;
  }
  const serialize = operation => {
    const task = queue.then(() => {
      if (closed || poisoned) throw new Error('session lifecycle unavailable');
      return operation();
    });
    queue = task.catch(() => {});
    return task;
  };
  const save = async (record, operation) => {
    if (!transition(records.get(record.missionId), record)) throw new Error('invalid session transition');
    try { await journal.writeFile(JSON.stringify({ ...record, telemetry: { operation, at: new Date().toISOString() } }) + '\n'); await journal.sync(); }
    catch { poisoned = true; throw new Error('session persistence uncertain; execution blocked'); }
    records.set(record.missionId, Object.freeze(record));
    return record;
  };
  const current = executionId => {
    const record = [...records.values()].find(item => item.executionId === executionId);
    if (!record) throw new Error('unknown execution identity');
    return record;
  };
  return {
    get: missionId => records.get(missionId),
    reserve: ({ missionId, executionKey, providerSessionId = null }) => serialize(async () => {
      const previous = records.get(missionId);
      if (previous && !terminal(previous.state)) throw new Error('execution requires reconciliation before retry or resume');
      if (providerSessionId !== null && [...records.values()].some(record =>
        record.providerSessionId === providerSessionId && !terminal(record.state))) {
        throw new Error('provider session already reserved; reconciliation required');
      }
      return save({ missionId, executionId: randomUUID(), executionKey, providerSessionId,
        state: 'running', cancellationRequested: false }, 'reserve');
    }),
    // Only a validated adapter return confirms local completion; errors never do.
    complete: executionId => serialize(() => {
      const record = current(executionId);
      if (!['running', 'cancel-requested'].includes(record.state)) throw new Error('completion requires a current execution');
      return save({ ...record, state: 'succeeded' }, 'complete');
    }),
    interrupt: (executionId, cancellationRequested = false) => serialize(() => {
      if (typeof cancellationRequested !== 'boolean') throw new Error('invalid cancellation flag');
      const record = current(executionId);
      return save({ ...record, state: 'unknown', cancellationRequested: record.cancellationRequested || cancellationRequested }, 'interrupt');
    }),
    requestCancellation: executionId => serialize(() => save({ ...current(executionId),
      state: 'cancel-requested', cancellationRequested: true }, 'cancel-requested')),
    // Observation is trusted host evidence for this exact execution, not a status
    // inferred from a transport timeout, daemon idle state or missing agent.
    reconcile: (executionId, observe) => serialize(async () => {
      const record = current(executionId);
      if (terminal(record.state)) throw new Error('execution already terminal');
      let observation;
      try { observation = await observe(record); } catch { /* Missing evidence stays unknown. */ }
      const matched = exact(observation, ['executionId', 'providerSessionId', 'state']) &&
        observation.executionId === record.executionId && observation.providerSessionId === record.providerSessionId &&
        states.includes(observation.state) && observation.state !== 'cancel-requested' &&
        (observation.state !== 'cancelled' || record.cancellationRequested);
      const state = matched ? observation.state : 'unknown';
      return save({ ...record, state: state === 'running' && record.cancellationRequested ? 'cancel-requested' : state }, 'reconcile');
    }),
    close: async () => {
      await queue;
      if (closed) return;
      closed = true;
      await journal.close();
      await lock.close();
      await rm(lockPath);
    },
  };
}
