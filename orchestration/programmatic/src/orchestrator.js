import { readFile, writeFile, mkdir, open, realpath, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { resolveAdapter, executionBackend, resultSchema, validateExecution } from './adapters.js';
import { openSessionLifecycle } from '../../../core/session-lifecycle.mjs';
import { correlation, metricEvent, observation, opaque } from '../../../observability/metrics.mjs';
import { performance } from 'node:perf_hooks';

const hash = value => createHash('sha256').update(value).digest('hex');
const exact = (object, keys) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(key => keys.includes(key));
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0) && new Set(value).size === value.length;
const positive = value => Number.isSafeInteger(value) && value > 0;

export function validatePlan(plan) {
  if (!exact(plan, ['missions', 'concurrency', 'deadlineMs', 'timeoutMs', 'correction']) || !Array.isArray(plan.missions) || !plan.missions.length ||
      (!positive(plan.concurrency) || plan.concurrency > 3) || !positive(plan.deadlineMs) || !positive(plan.timeoutMs) || plan.deadlineMs > 2147483647 || plan.timeoutMs > 2147483647) throw new Error('invalid plan settings');
  const ids = new Set();
  for (const m of plan.missions) {
    if (!exact(m, ['id', 'adapter', 'executionBackend', 'executionConfig', 'prompt', 'acceptance', 'dependsOn', 'inputs', 'outputs']) ||
        typeof m.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(m.id) || ids.has(m.id) || !['codex', 'claude'].includes(m.adapter) ||
        typeof m.prompt !== 'string' || !m.prompt.trim() || !strings(m.acceptance) || !m.acceptance.length ||
        !strings(m.dependsOn) || !strings(m.inputs) || !strings(m.outputs) || !m.outputs.length) throw new Error('invalid mission contract');
    validateExecution(m);
    ids.add(m.id);
  }
  const paseoAgents = plan.missions.filter(m => executionBackend(m) === 'paseo').map(m => m.executionConfig.agentId);
  if (new Set(paseoAgents).size !== paseoAgents.length) throw new Error('Paseo missions require distinct owner-provisioned agents');
  const seen = new Set(), active = new Set();
  const visit = id => {
    if (active.has(id)) throw new Error('dependency cycle');
    if (seen.has(id)) return;
    const m = plan.missions.find(item => item.id === id);
    if (!m) throw new Error('unknown dependency');
    active.add(id); m.dependsOn.forEach(visit); active.delete(id); seen.add(id);
  };
  ids.forEach(visit);
  // Separate output ownership keeps journal evidence meaningful across concurrent missions.
  const outputs = plan.missions.flatMap(m => m.outputs);
  if (new Set(outputs).size !== outputs.length) throw new Error('missions must own distinct output paths');
  if (plan.correction !== undefined) {
    const c = plan.correction;
    if (!exact(c, ['deliver', 'checks', 'maxCycles']) || !ids.has(c.deliver) || !strings(c.checks) || !c.checks.length || !Number.isSafeInteger(c.maxCycles) || c.maxCycles < 0) throw new Error('invalid correction policy');
    const reaches = (id, ancestor) => plan.missions.find(m => m.id === id).dependsOn.some(dep => dep === ancestor || reaches(dep, ancestor));
    if (c.checks.some(id => !ids.has(id) || id === c.deliver || !plan.missions.find(m => m.id === id).dependsOn.includes(c.deliver))) throw new Error('checks must directly depend on deliver');
    if (c.checks.some(id => c.checks.some(peer => peer !== id && reaches(id, peer)))) throw new Error('checks must be independent');
  }
  return plan;
}

export function validateResult(result, mission) {
  if (!exact(result, ['status', 'summary', 'evidence']) || Object.keys(result).length !== 3 ||
      !['completed', 'blocked'].includes(result.status) || typeof result.summary !== 'string' || !result.summary.trim() ||
      !strings(result.evidence) || result.evidence.some(file => !mission.outputs.includes(file)) ||
      (result.status === 'completed' && (result.evidence.length !== mission.outputs.length || !result.evidence.length))) throw new Error('invalid structured result');
  return result;
}

async function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || path.normalize(relative) !== relative || relative === '..' || relative.startsWith(`..${path.sep}`)) throw new Error('evidence path must be a normalized workspace-relative file');
  const resolved = await realpath(path.join(root, relative));
  if (!resolved.startsWith(root + path.sep)) throw new Error('evidence escapes workspace');
  return resolved;
}
async function snapshot(root, files) {
  return Promise.all(files.map(async file => ({ path: file, sha256: hash(await readFile(await safeFile(root, file))) })));
}
async function validEvidence(root, evidence) {
  try { return JSON.stringify(await snapshot(root, evidence.map(e => e.path))) === JSON.stringify(evidence); } catch { return false; }
}

export async function orchestrate(plan, { cwd = process.cwd(), journalDir = '.orchestration', signal, adapters = {}, paseo = {}, roles = {} } = {}) {
  validatePlan(plan);
  for (const [id, role] of Object.entries(roles)) {
    if (!plan.missions.some(m => m.id === id) || !['executor', 'explorer', 'reviewer', 'validator', 'unspecified'].includes(role)) throw new Error('invalid telemetry role');
  }
  const resolvedAdapters = new Map(plan.missions.map(m => [m.id, resolveAdapter(m, { adapters, paseo, validate: validateResult })]));
  cwd = await realpath(cwd);
  // Validate declared paths before any CLI is launched, including missing output files.
  for (const m of plan.missions) for (const file of [...m.inputs, ...m.outputs]) {
    if (path.isAbsolute(file) || path.normalize(file) !== file || file === '..' || file.startsWith(`..${path.sep}`)) throw new Error('invalid declared path');
  }
  const directory = path.resolve(cwd, journalDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lockPath = path.join(directory, 'lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); } catch { throw new Error('journal locked; verify no runner is active before removing a stale lock'); }
  let temp, journal, timer, lifecycle;
  const control = new AbortController();
  const interrupt = () => control.abort(signal?.reason || new Error('interrupted'));
  signal?.addEventListener('abort', interrupt, { once: true });
  if (signal?.aborted) interrupt();
  const planHash = hash(JSON.stringify({ plan, cwd }));
  const policyHash = hash(JSON.stringify(plan.correction ?? null));
  const runId = randomUUID();
  const latest = new Map();
  const unfinished = new Set();
  let cycles = 0, correctionFeedback = [];
  const running = new Map();
  let writes = Promise.resolve();
  const journalPath = path.join(directory, 'journal.jsonl');
  let telemetrySequence = 0;
  const runStarted = performance.now();
  const contextFor = (m, execution) => correlation({ runId, ...(m ? { missionId: hash(JSON.stringify({ cwd, id: m.id })),
    executionId: execution?.executionId, harness: m.adapter, backend: executionBackend(m), role: Object.hasOwn(roles, m.id) ? roles[m.id] : 'unspecified' } : {}) });
  const emit = (event, context = contextFor(), details = {}) => {
    const telemetry = metricEvent(context, event.type, details);
    const telemetryId = opaque(`${runId}:${telemetrySequence++}`);
    writes = writes.then(async () => {
      await journal.writeFile(JSON.stringify({ ...event, telemetryId, telemetry, planHash, policyHash, workspace: cwd, runId, at: new Date().toISOString() }) + '\n');
      await journal.sync();
    });
    return writes;
  };
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, runId }));
    let history = '';
    try { history = await readFile(journalPath, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // Fail closed on truncated/corrupt journals; manual recovery must preserve evidence.
    if (history && !history.endsWith('\n')) throw new Error('truncated journal; manual recovery required');
    for (const line of history.split('\n').filter(Boolean)) {
      const event = JSON.parse(line);
      // Legacy records remain reusable for their exact plan. New records are workspace-scoped;
      // per-mission keys invalidate only contracts, inputs and dependencies that changed.
      if (event.workspace !== cwd && event.planHash !== planHash) continue;
      if (event.type === 'correction' && (event.policyHash === policyHash || event.planHash === planHash)) { cycles = event.cycle; correctionFeedback = event.feedback; event.invalidate.forEach(id => latest.delete(id)); }
      if (event.type === 'start') { latest.delete(event.id); unfinished.add(event.id); }
      if (event.type === 'result') {
        const mission = plan.missions.find(m => m.id === event.id);
        if (!mission || (event.contractHash && event.contractHash !== hash(JSON.stringify(mission)))) continue;
        validateResult(event.result, mission);
        if (typeof event.key !== 'string' || !Array.isArray(event.evidence) ||
            JSON.stringify(event.evidence.map(e => e.path)) !== JSON.stringify(event.result.evidence) ||
            event.evidence.some(e => !/^[a-f0-9]{64}$/.test(e.sha256))) throw new Error('invalid journal evidence');
        latest.set(event.id, event);
        unfinished.delete(event.id);
      }
    }
    journal = await open(journalPath, 'a', 0o600);
    lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
    temp = await mkdtemp(path.join(os.tmpdir(), 'native-orchestration-'));
    const schemaPath = path.join(temp, 'result-schema.json');
    await writeFile(schemaPath, JSON.stringify(resultSchema));
    timer = setTimeout(() => control.abort(Object.assign(new Error('execution deadline exceeded'), { code: 'AEE_TIMEOUT' })), plan.deadlineMs);
    await emit({ type: 'run-start' });
    const done = new Map();
    let fatal;
    const identities = new Map();
    const keyFor = async m => {
      for (const id of m.dependsOn) {
        if (!await validEvidence(cwd, done.get(id).evidence)) throw new Error(`dependency evidence changed: ${id}`);
      }
      return hash(JSON.stringify({ mission: m, ...(identities.has(m.id) ? { execution: identities.get(m.id) } : {}), inputs: await snapshot(cwd, m.inputs), dependencies: m.dependsOn.map(id => { const r = done.get(id); return { key: r.key, result: r.result, evidence: r.evidence }; }) }));
    };
    const execute = async m => {
      let execution, cancel, acceptingObservations = false;
      const measuredStart = performance.now();
      try {
        if (control.signal.aborted) throw control.signal.reason;
        const missionId = hash(JSON.stringify({ cwd, id: m.id }));
        const previous = lifecycle.get(missionId);
        if ((previous && !['succeeded', 'failed', 'cancelled'].includes(previous.state)) ||
            (!previous && unfinished.has(m.id))) {
          await emit({ type: 'duplicate-prevented', id: m.id }, contextFor(m));
          throw new Error('unfinished execution requires reconciliation before retry or resume');
        }
        const started = Date.now();
        const adapter = resolvedAdapters.get(m.id);
        if (typeof adapter.identity === 'function') identities.set(m.id, await adapter.identity({ mission: m, cwd, signal: control.signal, timeoutMs: plan.timeoutMs }));
        else if (executionBackend(m) === 'paseo') identities.set(m.id, { backend: 'paseo', sdkVersion: '0.22.4', configuration: m.executionConfig });
        const key = await keyFor(m);
        const cached = latest.get(m.id);
        if (cached?.key === key && cached.result.status === 'completed' && await validEvidence(cwd, cached.evidence)) {
          validateResult(cached.result, m);
          done.set(m.id, cached);
          await emit({ type: 'reuse', id: m.id, key }, contextFor(m));
          return;
        }
        execution = await lifecycle.reserve({ missionId, executionKey: hash(JSON.stringify({ key, cycles, predecessor: previous?.executionId ?? null })),
          providerSessionId: executionBackend(m) === 'paseo' && typeof adapter.identity === 'function'
            ? hash(JSON.stringify(identities.get(m.id))) : null });
        if (previous && ['failed', 'cancelled'].includes(previous.state)) await emit({ type: 'retry', id: m.id }, contextFor(m, execution));
        cancel = () => { void lifecycle.requestCancellation(execution.executionId).catch(() => {}); };
        control.signal.addEventListener('abort', cancel, { once: true });
        if (control.signal.aborted) { cancel(); throw control.signal.reason; }
        await emit({ type: 'start', id: m.id, key, contractHash: hash(JSON.stringify(m)) }, contextFor(m, execution));
        latest.delete(m.id);
        const feedback = plan.correction?.deliver === m.id
          ? correctionFeedback : [];
        const prompt = JSON.stringify({ mission: m, inputEvidence: await snapshot(cwd, m.inputs),
          ...(plan.correction?.checks.includes(m.id) ? { candidateEvidence: done.get(plan.correction.deliver).evidence } : {}),
          dependencyResults: m.dependsOn.map(id => ({ id, result: done.get(id).result, evidence: done.get(id).evidence })), correctionFeedback: feedback,
          instructions: 'Perform this mission using the existing native configuration and any methodology explicitly required by the mission. Do not spawn or delegate additional agent sessions. Do not select or change model or reasoning effort. Do not bypass approvals or change permissions. No remote operations, publication, push, paid API, or fallback. Return only the specified structured result. Completed requires all declared output files. Report blocked if acceptance cannot be met.', resultSchema });
        const remaining = typeof adapter.identity === 'function' ? plan.timeoutMs - (Date.now() - started) : plan.timeoutMs;
        if (remaining <= 0) throw Object.assign(new Error('mission timeout during execution preflight'), { code: 'AEE_TIMEOUT' });
        acceptingObservations = true;
        const observe = value => {
          if (!acceptingObservations) throw new Error('execution observation window closed');
          return emit({ type: 'observation', id: m.id }, contextFor(m, execution), { observation: observation(value) });
        };
        const result = validateResult(await adapter({ observe, mission: m, prompt, cwd, signal: control.signal, timeoutMs: remaining, schemaPath, outputPath: path.join(temp, `${m.id}-${randomUUID()}.json`) }), m);
        acceptingObservations = false;
        if (control.signal.aborted) throw control.signal.reason;
        if (key !== await keyFor(m)) throw new Error('mission inputs changed during execution');
        const evidence = await snapshot(cwd, result.evidence);
        const record = { type: 'result', id: m.id, key, contractHash: hash(JSON.stringify(m)), result, evidence };
        await emit(record, contextFor(m, execution), { durationMs: Math.max(0, Math.round(performance.now() - measuredStart)) });
        await lifecycle.complete(execution.executionId);
        latest.set(m.id, record); done.set(m.id, record);
      } catch (error) {
        acceptingObservations = false;
        const reason = error.code === 'AEE_TIMEOUT' || control.signal.reason?.code === 'AEE_TIMEOUT' ? 'timeout' : control.signal.aborted ? 'cancel-requested' : 'failure';
        if (execution) await lifecycle.interrupt(execution.executionId, control.signal.aborted);
        fatal ||= { id: m.id, message: error.message };
        control.abort(error);
        await emit({ type: 'failure', id: m.id, message: error.message }, contextFor(m, execution), {
          durationMs: Math.max(0, Math.round(performance.now() - measuredStart)),
          reason });
      } finally {
        if (cancel) control.signal.removeEventListener('abort', cancel);
      }
    };
    while (true) {
      if (control.signal.aborted || fatal) break;
      for (const m of plan.missions) {
        if (running.size >= plan.concurrency) break;
        if (done.has(m.id) || running.has(m.id) || !m.dependsOn.every(id => done.get(id)?.result.status === 'completed')) continue;
        const task = execute(m).finally(() => running.delete(m.id));
        running.set(m.id, task);
      }
      if (running.size) { await Promise.race(running.values()); continue; }
      const blocked = [...done.values()].filter(r => r.result.status === 'blocked');
      const c = plan.correction;
      if (blocked.length && c && blocked.every(r => c.checks.includes(r.id)) && c.checks.every(id => done.has(id)) && cycles < c.maxCycles) {
        const invalidate = new Set([c.deliver]);
        let size;
        do { size = invalidate.size; plan.missions.forEach(m => { if (m.dependsOn.some(id => invalidate.has(id))) invalidate.add(m.id); }); } while (size !== invalidate.size);
        // Preserve check feedback while invalidating all affected results durably.
        const feedback = c.checks.map(id => ({ id, result: done.get(id).result }));
        await emit({ type: 'correction', cycle: ++cycles, invalidate: [...invalidate], feedback });
        invalidate.forEach(id => { done.delete(id); latest.delete(id); });
        // Feedback is also supplied via the next mission prompt, including after a crash.
        correctionFeedback = feedback;
        continue;
      }
      break;
    }
    await Promise.allSettled(running.values());
    let status = signal?.aborted ? 'interrupted' : fatal ? 'failed' : control.signal.aborted ? 'failed' : done.size === plan.missions.length && [...done.values()].every(r => r.result.status === 'completed') ? 'completed' : 'blocked';
    if (status === 'completed') {
      for (const record of done.values()) {
        try {
          if (!await validEvidence(cwd, record.evidence)) throw new Error('evidence changed after mission completion');
          const mission = plan.missions.find(m => m.id === record.id);
          if (record.key !== await keyFor(mission)) throw new Error('mission inputs changed after completion');
        } catch (error) {
          status = 'failed'; fatal = { id: record.id, message: error.message }; break;
        }
      }
    }
    const report = { status, cycles, ...(fatal ? { error: fatal } : {}), ...(control.signal.aborted ? { stopReason: control.signal.reason?.message || 'interrupted' } : {}), missions: Object.fromEntries([...done].map(([id, record]) => [id, record.result])), pending: plan.missions.filter(m => !done.has(m.id)).map(m => m.id), journal: journalPath };
    await emit({ type: 'run-stop', report }, contextFor(), { durationMs: Math.max(0, Math.round(performance.now() - runStarted)) });
    return report;
  } finally {
    control.abort(new Error('runner stopped'));
    await Promise.allSettled(running.values());
    clearTimeout(timer);
    signal?.removeEventListener('abort', interrupt);
    if (journal) await journal.close();
    if (temp) await rm(temp, { recursive: true, force: true });
    await lifecycle?.close();
    await lock.close();
    await rm(lockPath, { force: true });
  }
}
