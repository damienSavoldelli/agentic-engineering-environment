# Programmatic orchestration

Status: Implemented ORCH-03/04 integration; prior qualification reused within its
scope. Node.js 22+ standard library only. No package installation is required.

The imported engine is in `src/orchestrator.js`; the CLI is `src/cli.js`. Harness
mechanics live in `integrations/harnesses/native-adapters.js`. Core scheduling has
no required external methodology. The only engine change removes the unconditional
AIDD wording from the mission envelope; the scheduling/resume algorithm is retained.

A plan declares `concurrency` (1–3), positive `deadlineMs` and `timeoutMs` (each at
most 2147483647), and nonempty `missions`. Each mission declares `id`, `adapter`
(`codex` or `claude`), `prompt`, nonempty `acceptance`, `dependsOn`, `inputs` and
nonempty `outputs`. Unknown fields, dependency cycles and duplicate output owners
fail validation. Use normalized workspace-relative file paths. Output parent
directories must exist. Inputs are immutable during execution; edit targets belong
in outputs. Declare all acceptance-relevant linked content/configuration as inputs.

One mission gives direct runner execution. A dependency chain gives sequential
execution; independent missions give parallel execution; a graph combines both.
`concurrency: 1` serializes eligible missions without removing independent gates.
Direct/native operation is also available [without this runner](../native/README.md).

## Authorized execution only

The following launches real native sessions, never a dry run. Inspect and adapt
[the synthetic plan](../../examples/component-integration/aidd.json), explicitly
choose the adapter and ensure required external AIDD resources exist. Owner-selected
models and effort remain in native settings. From the AEE root, only after launch
authorization:

```sh
mkdir -p .aee/demo
node orchestration/programmatic/src/cli.js examples/component-integration/aidd.json > .aee/demo/completion.json
```

This mission does not authorize running that example. The example grants no Git,
remote, paid API or global-setting authority. Missing required methodology resources
requires blocked. To use no external framework, author a plan with framework-free
prompts and acceptance; no adapter or scheduling change is necessary.

Programmatic import: `orchestrate(plan, { cwd, signal })` from
`orchestration/programmatic/src/orchestrator.js`. It returns a consolidated report.
CLI exits: 0 completed, 130 interrupted, 1 blocked/failed/configuration error.
Strict mission results are exactly `status` (`completed` or `blocked`), nonempty
`summary`, and `evidence` (declared output paths). Completed requires every output;
blocked may cite a subset. Existence/schema checks do not prove semantic acceptance.

## Independent gates and stopping

`correction` declares a Deliver ID, named independent checks and `maxCycles`.
Every check directly depends on Deliver and cannot depend transitively on a peer.
Each receives identical `candidateEvidence` paths/hashes, `inputEvidence` and its own
mission. Checks must inspect the actual candidate, never peer reports. Native
fresh sessions and prompt boundaries do not enforce filesystem isolation.

Only blocked check results allow bounded corrections after all named checks finish.
Deliver gets all check feedback; it and its descendants are invalidated, then both
checks run against the new candidate. Frame and unrelated valid work remain reusable.
Zero correction cycles preserves the gates. Failures, invalid results, missing
files, denial or timeouts stop without automatic retry; fatal errors abort peers.
SIGINT/SIGTERM cancels active work. POSIX process groups escalate to SIGKILL after
250 ms; Windows descendants and detached processes are unqualified. Output is bounded
to 1 MiB. Deadlines do not hard-preempt hashing or journal filesystem operations.

## Journal, selective invalidation and recovery

The default private `.orchestration/journal.jsonl` persists starts, outcomes,
evidence hashes and correction budgets; it contains local paths/run identifiers
and must never be published. An exclusive lock prevents concurrent journal users.
Rerunning an unchanged plan reuses completed results only when contracts, declared
input hashes, dependency keys and output hashes match. Changed contracts/inputs
invalidate affected work; scheduling-only changes can retain valid results.
Legacy records reuse only their exact plan. Native settings/models/tool versions
and undeclared inputs are not automatically fingerprinted.

A durable start invalidates an older completion. Interrupted missions can have
side effects: review partial files before authorized resume. This is evidence-based
reuse, not exactly-once execution or rollback. Do not edit the workspace concurrently.
Verify a previous runner and its children are stopped before manually removing a
stale lock. Corrupt/truncated journals fail closed; preserve a private copy and
recover only a reviewed complete prefix. Do not delete journals or edit correction
policies to evade exhausted budgets. See [reused evidence](../../qualification/orchestration.md).
