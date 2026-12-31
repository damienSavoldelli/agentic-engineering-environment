# Optional Effect workflow

Status: Experimental INT-06D implementation; qualified only by the synthetic
checks in INT-06D evidence (source archive: `qualification/int06d.md`). Uses externally
installed `effect@4.2.2` and `@effect/sql-sqlite-node@4.2.2` (both MIT). No upstream
code, dependency tree or lockfile is bundled. Installed package metadata declares
no runtime dependencies beyond the SQLite package's Effect peer. Nothing is
installed or activated by AEE installation or native execution.

`runEffectWorkflow(plan, { cwd, sdkRoot, activity, signal, journalDir })` from
`workflow.mjs` explicitly selects Effect instead of the programmatic runner.
`sdkRoot` is an existing installation directory containing `node_modules`, supplied
by trusted application code; normal package resolution is used when omitted.
Both versions are checked before reservation. The runtime must provide
`node:sqlite` including `backup`; Node 22.14 fails before reservation. The recorded
successful checks used an already-installed Node 22.22.0 runtime in Node-only mode.
Other runtime versions and operating systems are unqualified.

The plan uses AEE's existing mission contract, restricted to one mission,
`concurrency: 1`, no dependencies and no correction policy. `activity` must be an
explicitly supplied trusted synthetic async function. It receives `mission`,
canonical `cwd`, an abort `signal`, `executionId` and `inputEvidence`, and returns
the strict AEE structured result. For example, an activity can write the declared
synthetic receipt and return `{ status: 'completed', summary: 'Synthetic receipt',
evidence: mission.outputs }`. Callers supply their own temporary workspace and
plan; the tests (source archive: `tests/effect-workflow.test.mjs`) provide executable examples.
No CLI, live adapter, session launcher or permission responder is provided.
`adapter` remains a required shared-contract field but does not select a harness
in this synthetic increment. Paseo configuration and non-native backend fields
are rejected. Never inject real execution as a way to bypass this scope.

Effect's single-process cluster owns the workflow and activity persistence in
SQLite. It opens no runner transport. Cluster configuration uses an empty config
provider instead of ambient environment settings. AEE's shared policy/evidence
modules validate contracts, results, input keys and output hashes. The existing
session lifecycle reserves before submission; shared telemetry helpers write
allowlisted local events, with no usage/quota inference. Timeout and cancellation
request activity cancellation through its signal; arbitrary async JavaScript is
not forcibly terminated. The host must reconcile outstanding work.

The default private `.orchestration/` directory contains `engine.json`, the shared
`lock`, `lifecycle/`, `metrics.jsonl`, and a separate `workflow-<execution>.sqlite`
database per attempt. New directories use 0700 and initial files use 0600;
existing permissions and trusted parents remain the host's responsibility. Retired
attempt databases remain private for inspection and are never opened by a replacement
attempt. Do not delete state to obtain another attempt. The programmatic runner
claims the same directory; engine mismatch, legacy runner journals and concurrent
ownership fail closed. Every invocation for a mission must use the same directory;
different directories are not a cross-store coordination mechanism. Direct/native
execution remains independent and has no Effect imports or installation requirement.

## Controlled recovery

Effect's default interrupted-activity retry is explicitly disabled. No retry
combinator, automatic resume, failed-activity reset or fallback is used. Every
activity body also has a submission guard. Errors, invalid results, timeouts and
process death leave the lifecycle uncertain; startup blocks before constructing
the Effect runtime. A transport error or cancellation never proves termination.

After proving the former owner and its work have stopped, recover stale locks
manually, preserving the ledger and databases. Use the existing
[`openSessionLifecycle(...).reconcile(executionId, observe)`](../../core/session-lifecycle.md)
interface with trusted evidence for that exact execution and provider binding.
Unknown, missing or mismatched observations do not unlock recovery. Reconcile
partial external side effects as well as execution state. An observed failed or
cancelled execution permits an explicitly invoked new attempt with a new UUID and
isolated database. The activity must recover an existing external receipt or use
an established idempotency key before considering another external operation.
Lifecycle reconciliation alone does not establish that an external effect is absent.

A succeeded execution with an unchanged key is polled for its durable completion;
it never submits another activity. Missing durable completion or tampered output
blocks. Changed declared inputs or contracts create a new key and attempt, while
uncertain work still blocks even when its contract changes. Evidence and input keys
are rechecked after execution and before returning cached completion. Activity
implementation, undeclared inputs and native configuration are not fingerprinted.

Graphs, parallel missions, candidate gates, selective descendant invalidation,
bounded correction cycles, live execution, durable signals and distributed runners
are outside this increment. Plans requiring those features are rejected; the
existing runner retains them. No production, exactly-once side-effect, native
permission parity, effective authentication or efficiency claim is added.
