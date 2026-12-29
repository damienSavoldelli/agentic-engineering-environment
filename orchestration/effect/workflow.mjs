import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdir, open, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { validateMissionPlan, validateResult } from '../../core/mission-policy.mjs';
import { missionKey, snapshot, validEvidence, validateEvidenceRecord } from '../../core/mission-evidence.mjs';
import { openSessionLifecycle } from '../../core/session-lifecycle.mjs';
import { claimEngine } from '../../core/engine-ownership.mjs';
import { correlation, metricEvent, opaque } from '../../observability/metrics.mjs';

// Optional dependencies are resolved only on explicit invocation. No installer,
// package search, adapter fallback, daemon, or native session is involved.
async function dependencies(sdkRoot) {
  const require = createRequire(sdkRoot ? path.join(path.resolve(sdkRoot), 'package.json') : import.meta.url);
  for (const name of ['effect', '@effect/sql-sqlite-node']) {
    if (require(require.resolve(`${name}/package.json`)).version !== '4.2.2') throw new Error(`${name}@4.2.2 required`);
  }
  if (typeof (await import('node:sqlite')).backup !== 'function') {
    throw new Error('Effect SQLite requires a Node runtime with node:sqlite backup support');
  }
  const load = name => import(pathToFileURL(require.resolve(name)).href);
  const [base, workflow, cluster, sqlite, digest] = await Promise.all([
    load('effect'), load('effect/workflow'), load('effect/cluster'),
    load('@effect/sql-sqlite-node/SqliteClient'), load('effect/crypto/Digest'),
  ]);
  return { ...base, ...workflow, ...cluster, sqlite, digest };
}

// This increment intentionally supports one synthetic mission only. The caller
// supplies trusted application code, never a module/function name from a plan.
export async function runEffectWorkflow(plan, { cwd = process.cwd(), journalDir = '.orchestration', sdkRoot,
  activity, signal } = {}) {
  validateMissionPlan(plan);
  if (plan.missions.length !== 1 || plan.concurrency !== 1 || plan.correction !== undefined ||
      plan.missions[0].dependsOn.length) throw new Error('Effect increment supports one mission without corrections');
  if (plan.missions[0].context !== undefined) throw new Error('context-bound missions require the programmatic runner (runtime G.1 verification)');
  const mission = structuredClone(plan.missions[0]);
  if ((Object.hasOwn(mission, 'executionBackend') && mission.executionBackend !== 'native') ||
      Object.hasOwn(mission, 'executionConfig')) throw new Error('Effect increment supports synthetic activities only');
  if (typeof activity !== 'function') throw new Error('explicit synthetic activity required');
  cwd = await realpath(cwd);
  for (const file of [...mission.inputs, ...mission.outputs]) {
    if (path.isAbsolute(file) || path.normalize(file) !== file || file === '..' || file.startsWith(`..${path.sep}`)) throw new Error('invalid declared path');
    const parent = await realpath(path.dirname(path.join(cwd, file)));
    if (parent !== cwd && !parent.startsWith(cwd + path.sep)) throw new Error('declared path escapes workspace');
  }
  // Resolve/version-check before reserving any external activity.
  const { Effect, Layer, Schema, Schedule, ConfigProvider, Workflow,
    Activity, SingleRunner, ClusterWorkflowEngine, sqlite, digest } = await dependencies(sdkRoot);
  const directory = path.resolve(cwd, journalDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lockPath = path.join(directory, 'lock');
  const lock = await open(lockPath, 'wx', 0o600).catch(() => { throw new Error('journal locked; reconcile ownership before recovery'); });
  let lifecycle, journal, execution, metricExecution, timer, sequence = 0;
  const runId = randomUUID(), started = performance.now();
  const missionId = opaque(JSON.stringify({ cwd, id: mission.id }));
  const control = new AbortController();
  const abort = () => control.abort(signal?.reason ?? new Error('interrupted'));
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const emit = async (type, details = {}) => {
    const context = correlation({ runId, missionId, executionId: metricExecution });
    await journal.writeFile(JSON.stringify({ telemetryId: opaque(`${runId}:${sequence++}`),
      telemetry: metricEvent(context, type, details) }) + '\n');
    await journal.sync();
  };
  try {
    await claimEngine(directory, 'effect');
    lifecycle = await openSessionLifecycle(path.join(directory, 'lifecycle'));
    journal = await open(path.join(directory, 'metrics.jsonl'), 'a', 0o600);
    const previous = lifecycle.get(missionId);
    // Must run before creating a workflow runtime: cluster startup can replay
    // pending messages. Uncertainty is never delegated to Effect's retry rules.
    if (previous && !['succeeded', 'failed', 'cancelled'].includes(previous.state)) {
      await emit('duplicate-prevented', { reason: 'reconciliation-required' });
      throw new Error('unfinished execution requires exact-execution reconciliation before recovery');
    }
    if (control.signal.aborted) throw control.signal.reason;
    const key = await missionKey(cwd, mission, new Map());
    const reuse = previous?.state === 'succeeded' && previous.executionKey === key;
    execution = reuse ? previous : await lifecycle.reserve({ missionId, executionKey: key });
    if (!reuse) metricExecution = execution.executionId;
    if (!reuse && previous && ['failed', 'cancelled'].includes(previous.state)) await emit('retry');
    timer = setTimeout(() => control.abort(new Error('workflow deadline exceeded')), Math.min(plan.deadlineMs, plan.timeoutMs));
    const workflow = Workflow.make(`aee-int06d-v1-${execution.executionId}`, {
      payload: { key: Schema.String }, idempotencyKey: p => p.key,
      success: Schema.String, error: Schema.String,
    });
    const attempt = Effect.tryPromise({ try: async () => {
      if (reuse || control.signal.aborted) throw new Error('activity submission blocked');
      // Guard every body invocation, including in-process replay. The durable
      // reservation above separately blocks resubmission after process restart.
      if (submitted) throw new Error('duplicate activity submission blocked');
      submitted = true;
      await emit('start');
      const result = validateResult(await activity({ mission, cwd, signal: control.signal,
        executionId: execution.executionId, inputEvidence: await snapshot(cwd, mission.inputs) }), mission);
      if (control.signal.aborted) throw control.signal.reason;
      if (key !== await missionKey(cwd, mission, new Map())) throw new Error('mission inputs changed during execution');
      return JSON.stringify({ key, result, evidence: await snapshot(cwd, result.evidence) });
    }, catch: error => error.message || 'synthetic activity failed' });
    let submitted = false;
    const registration = workflow.toLayer(() => Activity.make({ name: 'synthetic-result-v1',
      success: Schema.String, error: Schema.String, execute: attempt, interruptRetryPolicy: Schedule.recurs(0) }));
    // Keep retired uncertain attempts isolated: starting a reconciled replacement
    // must not load or dispatch the prior attempt's pending cluster messages.
    const database = path.join(directory, `workflow-${execution.executionId}.sqlite`);
    const databaseFile = await open(database, 'a', 0o600);
    await databaseFile.close();
    const engine = ClusterWorkflowEngine.layer.pipe(
      Layer.provide(SingleRunner.layer({ runnerStorage: 'memory' })),
      Layer.provide(sqlite.layer({ filename: database })),
      Layer.provide(digest.layerWebCrypto),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
    );
    const program = Effect.gen(function* () {
      if (!reuse) return yield* workflow.execute({ key });
      const id = yield* workflow.executionId({ key });
      const polled = yield* workflow.poll(id);
      if (polled._tag !== 'Some' || polled.value._tag !== 'Complete') return yield* Effect.fail('durable completion unavailable; manual recovery required');
      return yield* polled.value.exit;
    }).pipe(Effect.provide(registration), Effect.provide(engine));
    const record = JSON.parse(await Effect.runPromise(program, { signal: control.signal }));
    validateEvidenceRecord(record, mission);
    if (record.key !== key || !await validEvidence(cwd, record.evidence) ||
        key !== await missionKey(cwd, mission, new Map())) throw new Error('durable evidence or inputs changed; recovery blocked');
    if (!reuse) await lifecycle.complete(execution.executionId);
    await emit(reuse ? 'reuse' : 'result', reuse ? {} : { durationMs: Math.round(performance.now() - started) });
    return { status: record.result.status, missions: { [mission.id]: record.result }, reused: reuse };
  } catch (error) {
    if (execution && lifecycle?.get(missionId)?.state === 'running') await lifecycle.interrupt(execution.executionId, control.signal.aborted);
    if (journal) await emit('failure', { reason: control.signal.aborted ? 'cancel-requested' : 'failure' });
    throw error;
  } finally {
    clearTimeout(timer);
    control.abort(new Error('workflow stopped'));
    signal?.removeEventListener('abort', abort);
    await journal?.close();
    await lifecycle?.close();
    await lock.close();
    await rm(lockPath);
  }
}
