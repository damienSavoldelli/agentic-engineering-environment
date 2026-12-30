// Session lifecycle automation over the runner's existing private journal directory.
// Read-only inspection, event-driven waiting and conservative abandoned-lock recovery.
// It never dispatches, resumes or retries work, answers prompts or changes permissions.
import { watch } from 'node:fs';
import { link, open, readFile, realpath, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { openSessionLifecycle } from '../../../core/session-lifecycle.mjs';
import { validateResult } from '../../../core/mission-policy.mjs';
import { snapshot, validEvidence, missionKey, validateEvidenceRecord, inputDrift } from '../../../core/mission-evidence.mjs';
import { correlation, metricEvent, opaque } from '../../../observability/metrics.mjs';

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

// Per-execution recovery options derived only from recorded facts, so the operator need not audit
// the journal. Options are commands to consider, never actions taken; none dispatches work.
function recoveryOptions(pending, sessionRows, journalRows, cwd) {
  const latest = new Map();
  for (const { telemetry, ...record } of sessionRows) latest.set(record.missionId, record);
  const scoped = journalRows.filter(row => row.workspace === cwd || row.workspace === undefined);
  return pending.map(ref => {
    const record = latest.get(ref);
    const id = scoped.find(row => row.type === 'start' && hash(JSON.stringify({ cwd, id: row.id })) === ref)?.id ?? null;
    if (!record) return { mission: id, executionId: null, state: 'unrecorded', options: ['owner-review: legacy start without a lifecycle record; no reconcile path'] };
    // Reconciliation reads workspace-scoped rows only; legacy rows never yield a reconcile command.
    const mine = type => scoped.filter(row => row.type === type && row.executionId === record.executionId && row.workspace === cwd);
    const starts = mine('start');
    const start = starts[0];
    const after = start ? scoped.slice(scoped.indexOf(start) + 1) : [];
    const end = after.findIndex(row => row.type === 'start' && row.id === start.id);
    const journaled = (end < 0 ? after : after.slice(0, end)).some(row => row.type === 'result' && row.id === start.id && row.key === start.key);
    const recorded = { start: starts.length, processExit: mine('process-exit').length, resultRejected: mine('result-rejected').length,
      journaledResult: journaled, reconciliation: mine('reconciliation').at(-1)?.outcome ?? null };
    const reconcile = flag => `reconcile <plan.json> --mission ${start?.id ?? id} ${flag}`;
    let options;
    if (record.state === 'running') options = ['recover --stopped-confirmed (after verifying the runner and its children stopped)'];
    else if (recorded.start !== 1) options = ['owner-review: ambiguous execution identity; no reconcile path'];
    else if (recorded.reconciliation) options = [reconcile(recorded.reconciliation === 'failed' ? '--failed' : journaled ? '--journaled' : '--result <result.json>') + ' (completes an interrupted reconciliation)'];
    else if (journaled) options = [reconcile('--journaled')];
    else if (recorded.processExit === 1 && start.publicationMode === 'isolated-generation') options = [reconcile('--generation <published-oid>') + ' (only for verified published outputs)', reconcile('--failed')];
    else if (recorded.processExit === 1 && recorded.resultRejected === 1) options = [reconcile('--result <result.json>') + ' (after reviewing the diagnostic and outputs)', reconcile('--failed')];
    else if (recorded.processExit === 1) options = [reconcile('--failed')];
    else if (recorded.processExit === 0) options = [reconcile('--failed --owner-attested') + ' (only after verifying the execution stopped and reviewing its side effects)'];
    else options = ['owner-review: multiple recorded process completions; no reconcile path'];
    return { mission: start?.id ?? id, executionId: record.executionId, state: record.state, recorded, options };
  });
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
  if (lock === 'unverified') return report('locked-unverified', { reason: 'journal lock owner not provable on this host (unparsable, legacy or foreign lock)' });
  if (lock === 'absent' && lifecycleLock !== 'absent') return report('locked-unverified', { reason: `lifecycle lock without journal lock (lifecycle owner ${lifecycleLock})` });
  // Partial trailing writes are never interpreted; recovery stays manual.
  if ((journal && !journal.endsWith('\n')) || (sessions && !sessions.endsWith('\n'))) return report('locked-unverified', { reason: 'truncated private metadata' });
  const pending = outstanding(rows(sessions), rows(journal), cwd);
  const executions = () => ({ executions: recoveryOptions(pending, rows(sessions), rows(journal), cwd) });
  if (lock === 'dead') return report('abandoned', { outstanding: pending, ...(pending.length ? executions() : {}) });
  if (pending.length) return report('reconciliation-required', { outstanding: pending, ...executions() });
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

// Owner-invoked reconciliation of one unknown native execution from evidence the runner itself
// recorded for that exact execution. Never dispatches, retries or infers provider state.
// `failed` needs an observed process completion, or, when none was recorded, an explicit owner
// attestation (`ownerAttested`) that the execution stopped. `succeeded` also needs a rejected result
// whose declared outputs are unchanged, the original mission key and an owner result that passes the
// strict contract unmodified. `journaled` completes an execution whose accepted result was journaled
// before its lifecycle completion. Anything missing or ambiguous refuses and leaves the state unknown.
export async function reconcileExecution({ cwd = process.cwd(), journalDir = '.orchestration', plan, missionId, outcome, result, ownerAttested = false, publishedEvidence } = {}) {
  const { validatePlan } = await import('./orchestrator.js');
  validatePlan(plan);
  if (!['failed', 'succeeded', 'journaled', 'published'].includes(outcome) || (outcome === 'succeeded') !== (result !== undefined) ||
      (outcome === 'published' ? typeof publishedEvidence !== 'function' : publishedEvidence !== undefined) ||
      typeof ownerAttested !== 'boolean' || (ownerAttested && outcome !== 'failed')) throw new Error('reconcile requires --failed, --result, --journaled or verified --generation; --owner-attested applies only to --failed');
  // The recorded outcome of `journaled` is success; its basis distinguishes it.
  const recorded = ['journaled', 'published'].includes(outcome) ? 'succeeded' : outcome;
  const mission = plan.missions.find(m => m.id === missionId);
  if (!mission) throw new Error('mission not in plan');
  cwd = await realpath(cwd);
  const ref = hash(JSON.stringify({ cwd, id: missionId }));
  const refuse = (reason, status) => ({ reconciled: false, reason, ...(status ? { state: status.state, next: status.next } : {}) });
  const status = await inspectSession({ cwd, journalDir });
  if (status.state !== 'reconciliation-required' || !status.outstanding.includes(ref)) return refuse(`no outstanding execution of ${missionId}`, status);
  const directory = path.resolve(cwd, journalDir);
  const lockPath = path.join(directory, 'lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); } catch { return refuse('journal locked'); }
  let lifecycle;
  try {
    await lock.writeFile(JSON.stringify(lockOwner()));
    lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
    const record = lifecycle.get(ref);
    // `running` is never reconciled here: an owner first proves the runner stopped (recover).
    if (!record || !['unknown', 'cancel-requested'].includes(record.state)) return refuse(`execution state is ${record?.state ?? 'unrecorded'}; only a stopped unknown execution can be reconciled`);
    const journalPath = path.join(directory, 'journal.jsonl');
    const journal = await text(journalPath);
    if (journal && !journal.endsWith('\n')) return refuse('truncated journal');
    const scoped = rows(journal).filter(row => row.workspace === cwd);
    const mine = type => scoped.filter(row => row.type === type && row.id === missionId && row.executionId === record.executionId);
    const starts = mine('start'), exits = mine('process-exit'), rejected = mine('result-rejected');
    if (starts.length !== 1) return refuse('ambiguous execution identity: no single recorded start for this execution');
    const [start] = starts;
    // Idempotence: a journaled reconciliation whose lifecycle write was interrupted is only completed,
    // never re-appended; a different outcome conflicts with the recorded one.
    const prior = mine('reconciliation');
    if (prior.length > 1 || (prior.length === 1 && prior[0].outcome !== recorded)) return refuse(`execution already reconciled as ${prior.map(r => r.outcome).join(', ')}`);
    const completeOnly = prior.length === 1;
    if (!completeOnly) {
      if (ownerAttested ? exits.length !== 0 : exits.length !== 1) {
        return refuse(ownerAttested ? 'a process completion is recorded; reconcile without --owner-attested' : 'no single recorded process completion for this execution');
      }
    }
    // Accepted results between this start and any later start of the mission.
    const after = scoped.slice(scoped.indexOf(start) + 1);
    const window = after.slice(0, (i => i < 0 ? after.length : i)(after.findIndex(row => row.type === 'start' && row.id === missionId)));
    const journaled = window.filter(row => row.type === 'result' && row.id === missionId && row.key === start.key);
    // An accepted result (e.g. a crash before lifecycle completion) is never overridden here.
    if (!completeOnly && outcome !== 'journaled' && journaled.length) {
      return refuse('an accepted result is already journaled for this execution; reconcile with --journaled');
    }
    const planHash = hash(JSON.stringify({ plan, cwd }));
    const runId = randomUUID();
    const context = correlation({ runId, missionId: ref, executionId: record.executionId, harness: mission.adapter, backend: 'native', role: 'unspecified' });
    const rowFor = (event, sequence) => JSON.stringify({ ...event, telemetryId: opaque(`${runId}:${sequence}`), telemetry: metricEvent(context, event.type),
      planHash, policyHash: hash(JSON.stringify(plan.correction ?? null)), workspace: cwd, runId, at: new Date().toISOString() }) + '\n';
    let appended = '';
    if (!completeOnly && outcome === 'journaled') {
      if (journaled.length !== 1) return refuse('no single accepted result journaled for this execution');
      if (start.contractHash !== hash(JSON.stringify(mission)) || journaled[0].contractHash !== start.contractHash) return refuse('mission contract changed since execution');
      try { validateEvidenceRecord(journaled[0], mission); } catch (error) { return refuse(error.message); }
    }
    if (!completeOnly && outcome === 'published') {
      if (!mission.executionConfig?.sandbox) return refuse('execution is not an isolated publication mission');
      if (start.contractHash !== hash(JSON.stringify(mission))) return refuse('mission contract changed since execution');
      if (typeof start.reconciliationKey !== 'string' || !/^[a-f0-9]{64}$/.test(start.reconciliationKey)) return refuse('execution lacks a valid recorded reconciliation key');
      try {
        const proof = await publishedEvidence({ cwd, directory, plan, mission, start });
        if (typeof proof?.verifyUnchanged !== 'function') return refuse('published evidence reader lacks a continuity check');
        const root = await realpath(proof.artifactRoot);
        validateResult(proof.result, mission);
        if (proof.result.status !== 'completed' || !await validEvidence(root, proof.expectedEvidence)) return refuse('published output evidence changed');
        const done = new Map();
        for (const row of scoped) if (row.type === 'result') {
          const dep = plan.missions.find(m => m.id === row.id);
          if (dep && mission.dependsOn.includes(row.id) && row.contractHash === hash(JSON.stringify(dep))) done.set(row.id, row);
        }
        if (!mission.dependsOn.every(id => done.has(id))) return refuse('dependency results unavailable');
        const original = start.inputs;
        if (await missionKey(root, mission, done, undefined, original) !== start.reconciliationKey) return refuse('mission inputs or dependencies changed since execution');
        const evidence = await snapshot(root, proof.result.evidence);
        if (original && (await inputDrift(root, mission, original, evidence)).length) return refuse('unexpected input drift outside recorded outputs');
        const accepted = validateEvidenceRecord({ type: 'result', id: missionId, key: start.key, contractHash: start.contractHash,
          ...(original ? { inputs: original } : {}), result: proof.result, evidence, publication: proof.publication }, mission);
        await proof.verifyUnchanged();
        appended += rowFor(accepted, 0);
      } catch (error) { return refuse(`published evidence refused: ${error.message}`); }
    }
    if (!completeOnly && outcome === 'succeeded') {
      if (Object.hasOwn(mission, 'executionBackend') && mission.executionBackend !== 'native') return refuse('only native executions can be reconciled as succeeded');
      if (mission.executionConfig?.sandbox) return refuse('isolated result reconciliation requires published generation evidence; a manual result alone is insufficient');
      if (rejected.length !== 1) return refuse('no single recorded result rejection for this execution');
      const diagnostic = await text(path.join(directory, rejected[0].diagnostic));
      if (diagnostic === undefined || hash(diagnostic) !== rejected[0].diagnosticSha256) return refuse('rejection diagnostic missing or altered');
      if (start.contractHash !== hash(JSON.stringify(mission))) return refuse('mission contract changed since execution');
      let detail;
      try { detail = JSON.parse(diagnostic); } catch { return refuse('invalid rejection diagnostic'); }
      if (detail?.key !== start.key || detail.executionId !== record.executionId || detail.missionId !== missionId ||
          JSON.stringify(detail.outputs) !== JSON.stringify(rejected[0].outputs)) return refuse('rejection does not bind the recorded execution key and outputs');
      try { validateResult(result, mission); } catch (error) { return refuse(error.message); }
      if (result.status !== 'completed') return refuse('only a completed result can reconcile an execution as succeeded');
      const outputs = rejected[0].outputs;
      if (outputs.some(o => o.sha256 === null) || !await validEvidence(cwd, outputs)) return refuse('declared outputs missing or changed since the rejection');
      // Dependencies from accepted journal results; the key must equal the one the execution started with.
      const done = new Map();
      for (const row of scoped) if (row.type === 'result') {
        const dep = plan.missions.find(m => m.id === row.id);
        if (dep && mission.dependsOn.includes(row.id) && row.contractHash === hash(JSON.stringify(dep))) done.set(row.id, row);
      }
      if (!mission.dependsOn.every(id => done.has(id))) return refuse('dependency results unavailable');
      // The original identity comes from the recorded start (inputs as they were before execution),
      // never from the workspace the execution modified. Without that record, current inputs are used.
      const original = start.inputs;
      if (start.reconciliationKey !== undefined && (typeof start.reconciliationKey !== 'string' || !/^[a-f0-9]{64}$/.test(start.reconciliationKey))) return refuse('invalid recorded reconciliation key');
      let inputKey;
      try { inputKey = await missionKey(cwd, mission, done, undefined, original); } catch (error) { return refuse(error.message); }
      if (inputKey !== (start.reconciliationKey ?? start.key)) return refuse(original ? 'dependencies changed since execution' : 'mission inputs or dependencies changed since execution');
      const key = start.key; // Retain the identity-bearing execution key; no new identity is inferred.
      const evidence = await snapshot(cwd, result.evidence);
      if (original && (await inputDrift(cwd, mission, original, evidence)).length) return refuse('unexpected input drift: an input changed outside the recorded declared outputs');
      const accepted = validateEvidenceRecord({ type: 'result', id: missionId, key, contractHash: start.contractHash, ...(original ? { inputs: original } : {}), result, evidence }, mission);
      appended += rowFor(accepted, 0);
    }
    const basis = { succeeded: ['process-exit', 'result-rejected', 'outputs-unchanged', 'key-unchanged', 'owner-result-valid'],
      journaled: ['process-exit', 'journaled-result'], published: ['process-exit', 'published-generation', 'receipt-execution-binding', 'key-unchanged', 'outputs-unchanged'],
      failed: ownerAttested ? ['owner-attested-stopped'] : ['process-exit'] }[outcome];
    if (!completeOnly) appended += rowFor({ type: 'reconciliation', id: missionId, executionId: record.executionId, outcome: recorded, basis }, 1);
    // Journal first, in one fsynced append: a crash before the lifecycle write leaves the execution
    // unknown, and rerunning the same outcome completes it without new journal rows.
    if (appended) {
      const handle = await open(journalPath, 'a', 0o600);
      try { await handle.writeFile(appended); await handle.sync(); } finally { await handle.close(); }
    }
    await lifecycle.reconcile(record.executionId, current => ({ executionId: current.executionId, providerSessionId: current.providerSessionId, state: recorded }));
  } finally {
    await lifecycle?.close();
    await lock.close();
    await rm(lockPath, { force: true });
  }
  const after = await inspectSession({ cwd, journalDir });
  return { reconciled: true, outcome: recorded, state: after.state, next: after.next };
}
