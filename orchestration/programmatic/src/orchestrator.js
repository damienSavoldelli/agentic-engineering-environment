import { readFile, writeFile, mkdir, open, realpath, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { resolveAdapter, executionBackend, missionResultSchema, validateExecution } from './adapters.js';
import { validateMissionPlan, validateResult, nextCorrection } from '../../../core/mission-policy.mjs';
export { validateResult } from '../../../core/mission-policy.mjs';
import { snapshot, validEvidence, missionKey, validateEvidenceRecord, editedInputs, inputDrift } from '../../../core/mission-evidence.mjs';
import { buildMissionEnvelope } from '../../../core/mission-contract.mjs';
import { verifyContextBinding } from '../../../core/services/context.mjs';
import { openSessionLifecycle } from '../../../core/session-lifecycle.mjs';
import { claimEngine } from '../../../core/engine-ownership.mjs';
import { buildClosure, budgetSummary, usageByCategory, persistClosure } from '../../../core/mission-closure.mjs';
import { admitDispatch, validateBudgetPolicy, normalizeSnapshot, assertPolicyContinuation } from '../../../core/budget-gate.mjs';
import { correlation, metricEvent, observation, opaque } from '../../../observability/metrics.mjs';
import { performance } from 'node:perf_hooks';
import { lockOwner } from './session.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const DIAGNOSTIC_LIMIT = 256 * 1024;
// Keep the public runner validation entry point and backend guards.
// INT-09D2.1: a CLI dispatcher deadline aborts with { reason: 'deadline' }; recorded additively as 'deadline'.
const deadlineAbort = reason => reason?.reason === 'deadline';

export function validatePlan(plan) {
  validateMissionPlan(plan);
  plan.missions.forEach(validateExecution);
  const paseoAgents = plan.missions.filter(m => executionBackend(m) === 'paseo').map(m => m.executionConfig.agentId);
  if (new Set(paseoAgents).size !== paseoAgents.length) throw new Error('Paseo missions require distinct owner-provisioned agents');
  return plan;
}

export async function orchestrate(plan, { cwd = process.cwd(), journalDir = '.orchestration', signal, adapters = {}, paseo = {}, roles = {}, budget, requireGates = false, tempRoot, artifactRoot } = {}) {
  validatePlan(plan);
  // Optional deterministic stop: refuse before any dispatch unless independent gates are declared.
  if (typeof requireGates !== 'boolean') throw new Error('invalid requireGates option');
  if (requireGates && !(plan.correction?.checks?.length > 0)) throw new Error('plan declares no mandatory independent gates');
  // Optional deterministic admission: the owner supplies policy, baseline and a native snapshot reader.
  if (budget !== undefined) {
    if (!budget || typeof budget.snapshot !== 'function' || (budget.closure !== undefined && (!Array.isArray(budget.closure) ||
        budget.closure.some(id => !plan.missions.some(m => m.id === id) || plan.correction?.deliver === id || plan.correction?.checks.includes(id))))) throw new Error('invalid budget options');
    validateBudgetPolicy(budget.policy);
    if (budget.baseline !== undefined) normalizeSnapshot(budget.baseline);
  }
  for (const [id, role] of Object.entries(roles)) {
    if (!plan.missions.some(m => m.id === id) || !['executor', 'explorer', 'reviewer', 'validator', 'unspecified'].includes(role)) throw new Error('invalid telemetry role');
  }
  const resolvedAdapters = new Map(plan.missions.map(m => [m.id, resolveAdapter(m, { adapters, paseo, validate: validateResult })]));
  cwd = await realpath(cwd);
  const evidenceRoot = artifactRoot === undefined ? cwd : await realpath(artifactRoot);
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
  let cycles = 0, correctionFeedback = [], budgetBaseline, budgetPolicy;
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
    await claimEngine(directory, 'programmatic');
    await lock.writeFile(JSON.stringify({ ...lockOwner(), runId }));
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
      // The first baseline and latest policy are workspace-scoped: plan edits cannot reset consumption or ceilings.
      if (event.type === 'budget-baseline' && event.workspace === cwd) { budgetBaseline ??= event.baseline; budgetPolicy = event.policy; }
      if (event.type === 'budget-policy' && event.workspace === cwd) budgetPolicy = event.policy;
      if (event.type === 'result') {
        const mission = plan.missions.find(m => m.id === event.id);
        if (!mission || (event.contractHash && event.contractHash !== hash(JSON.stringify(mission)))) continue;
        validateEvidenceRecord(event, mission);
        latest.set(event.id, event);
        unfinished.delete(event.id);
      }
    }
    journal = await open(journalPath, 'a', 0o600);
    lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
    // INT-09E E-19: a sandboxed run keeps schemas and final messages outside sandbox-writable roots.
    temp = await mkdtemp(path.join(tempRoot ?? os.tmpdir(), 'native-orchestration-'));
    // One native schema per mission: evidence is restricted to that mission's declared outputs.
    const schemaPaths = new Map();
    for (const m of plan.missions) {
      const schemaPath = path.join(temp, `${m.id}-result-schema.json`);
      await writeFile(schemaPath, JSON.stringify(missionResultSchema(m)));
      schemaPaths.set(m.id, schemaPath);
    }
    timer = setTimeout(() => control.abort(Object.assign(new Error('execution deadline exceeded'), { code: 'AEE_TIMEOUT' })), plan.deadlineMs);
    await emit({ type: 'run-start' });
    if (budget && budgetBaseline !== undefined) {
      if (budget.baseline !== undefined && JSON.stringify(budget.baseline) !== JSON.stringify(budgetBaseline)) throw new Error('budget baseline differs from the journaled baseline');
      assertPolicyContinuation(budgetPolicy, budget.policy);
      if (JSON.stringify(budgetPolicy) !== JSON.stringify(budget.policy)) await emit({ type: 'budget-policy', policy: budget.policy });
    } else if (budget && budget.baseline !== undefined) {
      budgetBaseline = budget.baseline;
      await emit({ type: 'budget-baseline', baseline: budgetBaseline, policy: budget.policy });
    }
    const phaseOf = m => budget.closure?.includes(m.id) ? 'closure' : plan.correction?.checks.includes(m.id) ? 'validation'
      : plan.correction?.deliver === m.id && cycles > 0 ? 'correction' : 'execution';
    let baselineAcquisition;
    const admit = async m => {
      const phase = phaseOf(m);
      let current, initiator = false;
      // Without a supplied or journaled baseline, one serialized acquisition per run takes a single
      // snapshot; it is journaled as the baseline (prospective, never retroactive) only when it would
      // itself be admitted, so a stale, unaccepted or incomplete reading never becomes permanent.
      // Concurrent admissions snapshot only after it settles, so none predates the baseline.
      if (budgetBaseline === undefined && budget.baseline === undefined) {
        if (!baselineAcquisition) {
          initiator = true;
          baselineAcquisition = (async () => {
            let first;
            try { first = await budget.snapshot({ signal: control.signal }); } catch { first = undefined; }
            let probe;
            try { probe = admitDispatch({ policy: budget.policy, phase, baseline: first, current: first, correctionsUsed: Math.max(0, cycles - 1) }); } catch { probe = undefined; }
            if (probe?.admit) {
              budgetBaseline = first;
              await emit({ type: 'budget-baseline', baseline: first, policy: budget.policy, acquired: true });
            }
            return first;
          })();
        }
        const first = await baselineAcquisition;
        if (initiator) current = first;
      }
      if (!initiator) { try { current = await budget.snapshot({ signal: control.signal }); } catch { current = undefined; } }
      const decision = admitDispatch({ policy: budget.policy, phase, baseline: budgetBaseline, current, correctionsUsed: Math.max(0, cycles - 1) });
      await emit({ type: 'budget', id: m.id, decision }, contextFor(m));
      if (!decision.admit) throw Object.assign(new Error(`budget refused ${phase}: ${decision.reasons.join('; ')}`), { code: 'AEE_BUDGET' });
    };
    // Private diagnostic for a rejected result: bounded final message and declared-output snapshot.
    const rejectResult = async ({ m, execution, key, error, retained }) => {
      const outputs = await Promise.all(m.outputs.map(async file => (await snapshot(evidenceRoot, [file]).catch(() => [{ path: file, sha256: null }]))[0]));
      const bytes = Buffer.from(retained.finalMessage);
      const diagnostic = { missionId: m.id, executionId: execution.executionId, key, completion: retained.completion, violations: error.violations ?? [error.message],
        finalMessage: { sha256: hash(bytes), bytes: bytes.length, truncated: bytes.length > DIAGNOSTIC_LIMIT, text: bytes.subarray(0, DIAGNOSTIC_LIMIT).toString('utf8') }, outputs };
      const relative = path.join('diagnostics', `${execution.executionId}.json`);
      const content = JSON.stringify(diagnostic, null, 2);
      await mkdir(path.join(directory, 'diagnostics'), { recursive: true, mode: 0o700 });
      await writeFile(path.join(directory, relative), content, { flag: 'wx', mode: 0o600 });
      await emit({ type: 'result-rejected', id: m.id, executionId: execution.executionId, violations: diagnostic.violations, diagnostic: relative, diagnosticSha256: hash(content), outputs }, contextFor(m, execution));
    };
    const done = new Map();
    let fatal, fatalReason;
    const identities = new Map();
    const keyFor = (m, inputEvidence) => missionKey(evidenceRoot, m, done, identities.get(m.id), inputEvidence);
    // A record is current when its key still derives from its recorded original inputs (edit-in-place)
    // or the current inputs (legacy/no overlap), and every input changed since is its own recorded output.
    const isCurrent = async (m, record) => record.inputs
      ? record.key === await keyFor(m, record.inputs) && !(await inputDrift(evidenceRoot, m, record.inputs, record.evidence)).length
      : record.key === await keyFor(m);
    const verifyBoundContext = async m => {
      if (!m.context) return;
      const context = await verifyContextBinding({ directory: cwd, mission: m, now: new Date().toISOString() });
      if (!context.valid) throw new Error(`context binding refused (${context.reason}); ${context.next}`);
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
        // INT-09G.6.1: a context-bound mission is consumed or reused only while its G.1 binding verifies now
        // (bound fingerprints, expiry at this instant, carried evidence, Executor role for this mission). An invalid
        // binding allows neither reuse nor dispatch, and is refused before any provider identity, admission or reservation.
        await verifyBoundContext(m);
        const started = Date.now();
        const adapter = resolvedAdapters.get(m.id);
        if (typeof adapter.identity === 'function') identities.set(m.id, await adapter.identity({ mission: m, cwd, ...(artifactRoot ? { inputRoot: evidenceRoot } : {}), signal: control.signal, timeoutMs: plan.timeoutMs }));
        else if (executionBackend(m) === 'paseo') identities.set(m.id, { backend: 'paseo', sdkVersion: '0.22.4', configuration: m.executionConfig });
        // The authorized input state is fingerprinted once; the key, prompt and later checks all use it.
        const inputEvidence = await snapshot(evidenceRoot, m.inputs);
        const check = plan.correction?.checks.includes(m.id);
        // INT-09G.6: the gate-view verification plan must be unchanged since planning (same dispatch fingerprint).
        if (check && plan.verificationPlan && inputEvidence.find(e => e.path === plan.verificationPlan.path)?.sha256 !== plan.verificationPlan.sha256) {
          throw new Error('verification plan changed since planning; re-plan before independent checks');
        }
        const key = await keyFor(m, inputEvidence);
        const provenance = editedInputs(m).length ? { inputs: inputEvidence } : {};
        const cached = latest.get(m.id);
        if (cached && typeof adapter.verifyPublication === 'function') await adapter.verifyPublication({ mission: m,
          key: cached.key, publication: cached.publication, evidence: cached.evidence, cwd, signal: control.signal, timeoutMs: plan.timeoutMs });
        if (cached && cached.result.status === 'completed' && await validEvidence(evidenceRoot, cached.evidence) && await isCurrent(m, cached)) {
          validateResult(cached.result, m);
          done.set(m.id, cached);
          await emit({ type: 'reuse', id: m.id, key: cached.key }, contextFor(m));
          return;
        }
        // Admission precedes reservation: a refused dispatch leaves no execution to reconcile.
        if (budget) await admit(m);
        execution = await lifecycle.reserve({ missionId, executionKey: hash(JSON.stringify({ key, cycles, predecessor: previous?.executionId ?? null })),
          providerSessionId: executionBackend(m) === 'paseo' && typeof adapter.identity === 'function'
            ? hash(JSON.stringify(identities.get(m.id))) : null });
        if (previous && ['failed', 'cancelled'].includes(previous.state)) await emit({ type: 'retry', id: m.id }, contextFor(m, execution));
        cancel = () => { void lifecycle.requestCancellation(execution.executionId).catch(() => {}); };
        control.signal.addEventListener('abort', cancel, { once: true });
        if (control.signal.aborted) { cancel(); throw control.signal.reason; }
        // Keep the original identity-bearing key unchanged. A second content-only key allows
        // stopped-execution reconciliation to verify all other inputs without persisting raw
        // adapter identity/configuration or launching a new provider probe.
        const reconciliationKey = identities.has(m.id) ? await missionKey(evidenceRoot, m, done, undefined, inputEvidence) : undefined;
        await emit({ type: 'start', id: m.id, executionId: execution.executionId, key, contractHash: hash(JSON.stringify(m)), ...provenance,
          ...(m.executionConfig?.sandbox ? { publicationMode: 'isolated-generation' } : {}),
          ...(reconciliationKey === undefined ? {} : { reconciliationKey }) }, contextFor(m, execution));
        latest.delete(m.id);
        const feedback = plan.correction?.deliver === m.id
          ? correctionFeedback : [];
        // Compact deterministic envelope; native CLIs enforce the result schema out of band.
        const prompt = JSON.stringify(buildMissionEnvelope({ mission: m, inputEvidence,
          dependencies: m.dependsOn.map(id => ({ id, result: done.get(id).result, evidence: done.get(id).evidence })),
          candidateId: check ? plan.correction.deliver : undefined, correctionFeedback: feedback,
          ...(check && plan.verificationPlan ? { verificationPlan: plan.verificationPlan } : {}),
          resultSchema: executionBackend(m) === 'native' && !Object.hasOwn(adapters, m.adapter) ? undefined : missionResultSchema(m) }));
        const remaining = typeof adapter.identity === 'function' ? plan.timeoutMs - (Date.now() - started) : plan.timeoutMs;
        if (remaining <= 0) throw Object.assign(new Error('mission timeout during execution preflight'), { code: 'AEE_TIMEOUT' });
        acceptingObservations = true;
        const observe = value => {
          if (!acceptingObservations) throw new Error('execution observation window closed');
          return emit({ type: 'observation', id: m.id }, contextFor(m, execution), { observation: observation(value) });
        };
        // Process completion, result acceptance and output verification are recorded separately.
        let retained;
        const retain = async ({ exitCode = null, finalMessage, providerSession = null } = {}) => {
          if (!acceptingObservations || retained) throw new Error('execution retention window closed');
          if (typeof finalMessage !== 'string' || (providerSession !== null && !(typeof providerSession?.source === 'string' && /^[a-f0-9]{64}$/.test(providerSession?.ref)))) throw new Error('invalid retained execution evidence');
          retained = { finalMessage, completion: 'process-exit' };
          await emit({ type: 'process-exit', id: m.id, executionId: execution.executionId, exitCode, providerSession }, contextFor(m, execution));
        };
        const verifyInputs = async evidence => {
          await verifyBoundContext(m);
          if (control.signal.aborted) throw control.signal.reason;
          if (key !== await keyFor(m, inputEvidence) || (await inputDrift(evidenceRoot, m, inputEvidence, evidence)).length) throw new Error('mission inputs changed during execution');
          if (control.signal.aborted) throw control.signal.reason;
        };
        // The built-in isolated adapter calls this before protected publication, while evidence
        // still lives in its verified receipt. This guard never travels in the model's envelope.
        const verifyPublication = async ({ result, evidence }) => {
          validateEvidenceRecord({ key, result, evidence }, m);
          await verifyInputs(evidence);
        };
        let result, evidence;
        try {
          await verifyBoundContext(m);
          const raw = await adapter({ observe, retain, verifyPublication, executionKey: key, mission: m, prompt, cwd, ...(artifactRoot ? { inputRoot: evidenceRoot } : {}), signal: control.signal, timeoutMs: remaining, schemaPath: schemaPaths.get(m.id), outputPath: path.join(temp, `${m.id}-${randomUUID()}.json`) });
          if (!retained) {
            // Injected adapters report completion by returning; their return value is the final message.
            retained = { finalMessage: JSON.stringify(raw) ?? 'undefined', completion: 'adapter-return' };
            await emit({ type: 'process-exit', id: m.id, executionId: execution.executionId, exitCode: null, providerSession: null }, contextFor(m, execution));
          }
          result = validateResult(raw, m);
          // A result naming outputs that do not exist is a partial artifact, rejected with a diagnostic.
          try { evidence = await snapshot(evidenceRoot, result.evidence); }
          catch { throw Object.assign(new Error('invalid structured result: declared evidence missing or unreadable'), { code: 'AEE_INVALID_RESULT', violations: ['declared evidence missing or unreadable'] }); }
        } catch (error) {
          if (error.code === 'AEE_INVALID_RESULT' && retained) await rejectResult({ m, execution, key, error, retained });
          throw error;
        }
        acceptingObservations = false;
        if (control.signal.aborted) throw control.signal.reason;
        // Original identity stays fixed; only declared outputs evidenced by this result may have changed.
        await verifyInputs(evidence);
        const record = { type: 'result', id: m.id, key, contractHash: hash(JSON.stringify(m)), ...provenance, result, evidence, ...(typeof adapter.publication === 'function' ? { publication: adapter.publication(m.id) } : {}) };
        validateEvidenceRecord(record, m);
        if (typeof adapter.verifyPublication === 'function') await adapter.verifyPublication({ mission: m, key,
          publication: record.publication, evidence, cwd, signal: control.signal, timeoutMs: remaining });
        await emit(record, contextFor(m, execution), { durationMs: Math.max(0, Math.round(performance.now() - measuredStart)) });
        await lifecycle.complete(execution.executionId);
        latest.set(m.id, record); done.set(m.id, record);
      } catch (error) {
        acceptingObservations = false;
        const reason = error.code === 'AEE_BUDGET' ? 'budget' : error.code === 'AEE_TIMEOUT' || control.signal.reason?.code === 'AEE_TIMEOUT' ? 'timeout' : control.signal.aborted ? 'cancel-requested' : 'failure';
        if (execution) await lifecycle.interrupt(execution.executionId, control.signal.aborted);
        if (!fatal) { fatal = { id: m.id, message: error.message }; fatalReason = reason === 'cancel-requested' && deadlineAbort(control.signal.reason) ? 'deadline' : reason; }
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
      const correction = nextCorrection(plan, done, cycles);
      if (correction) {
        // Preserve check feedback while invalidating all affected results durably.
        cycles = correction.cycle;
        await emit(correction);
        correction.invalidate.forEach(id => { done.delete(id); latest.delete(id); });
        // Feedback is also supplied via the next mission prompt, including after a crash.
        correctionFeedback = correction.feedback;
        continue;
      }
      break;
    }
    await Promise.allSettled(running.values());
    let status = signal?.aborted ? 'interrupted' : fatal ? 'failed' : control.signal.aborted ? 'failed' : done.size === plan.missions.length && [...done.values()].every(r => r.result.status === 'completed') ? 'completed' : 'blocked';
    if (status === 'completed') {
      for (const record of done.values()) {
        try {
          if (!await validEvidence(evidenceRoot, record.evidence)) throw new Error('evidence changed after mission completion');
          const mission = plan.missions.find(m => m.id === record.id);
          await verifyBoundContext(mission);
          if (!await isCurrent(mission, record)) throw new Error('mission inputs changed after completion');
        } catch (error) {
          status = 'failed'; fatal = { id: record.id, message: error.message }; fatalReason = 'failure'; break;
        }
      }
    }
    const report = { status, cycles, ...(fatal ? { error: fatal } : {}), ...(control.signal.aborted ? { stopReason: deadlineAbort(control.signal.reason) ? 'deadline' : control.signal.reason?.message || 'interrupted' } : {}), missions: Object.fromEntries([...done].map(([id, record]) => [id, record.result])), pending: plan.missions.filter(m => !done.has(m.id)).map(m => m.id), journal: journalPath };
    await emit({ type: 'run-stop', report }, contextFor(), { durationMs: Math.max(0, Math.round(performance.now() - runStarted)) });
    // Deterministic closure from this run's verified records and the durable journal; no dispatch.
    try {
      await writes;
      const scoped = (await readFile(journalPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.workspace === cwd);
      const rows = scoped.filter(row => row.planHash === planHash);
      const records = new Map();
      for (const [id, record] of done) {
        let current = false;
        try { current = await validEvidence(evidenceRoot, record.evidence) && await isCurrent(plan.missions.find(m => m.id === id), record); } catch { current = false; }
        records.set(id, { result: record.result, evidence: record.evidence, current });
      }
      const unreconciled = plan.missions.filter(m => !done.has(m.id)).filter(m => {
        const state = lifecycle.get(hash(JSON.stringify({ cwd, id: m.id })))?.state;
        return state ? !['succeeded', 'failed', 'cancelled'].includes(state) : unfinished.has(m.id);
      }).map(m => m.id);
      const categories = new Map(plan.missions.map(m => [hash(JSON.stringify({ cwd, id: m.id })), plan.correction?.checks.includes(m.id) ? 'validation' : 'execution']));
      const closure = buildClosure({ plan, records, cycles, unreconciled,
        run: { status, stopReason: fatalReason ?? (control.signal.reason?.code === 'AEE_TIMEOUT' ? 'timeout' : signal?.aborted ? (deadlineAbort(signal.reason) ? 'deadline' : 'cancel-requested') : null), failedMission: fatal?.id ?? null },
        // The journaled baseline is workspace-scoped and still applies after plan edits.
        budget: budgetSummary([...scoped.filter(row => row.type === 'budget-baseline'), ...rows], plan.missions.map(m => m.id)), usage: usageByCategory(rows, ref => categories.get(ref)) });
      const files = await persistClosure(directory, closure);
      report.closure = { status: closure.status, fingerprint: closure.fingerprint, reasons: closure.reasons, ...files };
    } catch (error) {
      report.closure = { status: 'error', error: error.message };
    }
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
