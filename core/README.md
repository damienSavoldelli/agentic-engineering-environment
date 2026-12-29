# Core

The opt-in [context service](../docs/context-engineering.md) prepares explicit role
context and bounded continuity handoffs using the existing mission/evidence contracts.
It makes no lifecycle, admission or evidence-applicability decision.

Status: Implemented policy, evidence helpers and reusable session ledger; no runtime engine.

Core holds shared engineering principles and the proportional mission lifecycle.
It must remain independent of provider, execution harness and external methodology.
The baseline is [mission policy](policies/mission-lifecycle.md). Component-specific
configuration belongs with its component; core does not select models or tools.

The [session lifecycle ledger](session-lifecycle.md) provides local execution
reservation, private metadata persistence and explicit reconciliation independently
of any harness or orchestration engine.

## Reusable mission rules (INT-06C)

[Mission policy](mission-policy.mjs) owns the existing mission graph/contract
validation, strict structured results and bounded correction decision.
`validateMissionPlan(plan)` validates the shared contract; callers must additionally
validate the selected execution backend and its configuration before execution.
It does not establish backend availability, permissions or business authorization.
`validateResult(result, mission)` preserves completed/blocked output ownership.
`nextCorrection(plan, done, cycles)` returns a correction event or `null` using
validated plans/results. It waits for all named independent gates, includes their
feedback, and identifies Deliver and all descendants for invalidation. It never
mutates the supplied result map or starts work.

[Mission evidence](mission-evidence.mjs) owns workspace-contained snapshots,
evidence checks, persisted result-record validation and per-mission reuse keys.
`snapshot(root, files)` and `validEvidence(root, evidence)` require a canonical
workspace root. `validateEvidenceRecord(record, mission)` checks the structured
result and its ordered path/hash correspondence; actual file integrity still
requires `validEvidence`. `missionKey(root, mission, done, identity?, inputEvidence?)` verifies
dependency evidence and fingerprints the mission, declared inputs (or the supplied
recorded original input fingerprints), dependency records and optional execution
identity. `inputDrift(root, mission, inputEvidence, evidence)` lists content-free
input changes not explained by the mission's own recorded output evidence. `done` maps dependency IDs to records
containing `key`, `result` and `evidence`. Native key serialization is unchanged;
execution identity remains supplied by the backend boundary. Undeclared inputs
and native configuration are not newly fingerprinted.

[Verification planning](verification-plan.mjs) (INT-09G.3) is pure: given resolved file
hashes, change sets and the runtime environment, `planVerification(manifest, observed)`
classifies evidence as reusable, affected or unknown, derives missing criteria, required
and avoided activities and deterministic counts; `acceptanceDecision(input)` separates
mandatory criteria, blocking defects, non-blocking observations, owner-accepted
limitations and optional improvements: `accept`, `awaiting-gates`, a bounded `correct` or
`blocked`, never an open-ended loop. Mandatory
kinds (`structural`, `security`, `gate`) are never satisfied by reuse.

[Delegation planning](delegation-plan.mjs) (INT-09G.2) is pure: `decideDelegation(task)`
applies the [execution-mode rules](policies/delegation.md#execution-mode--principal-int-09g2)
to declared items (kind, size, risk, dependencies, scope, outputs, evidence state, G.4
admission state) and returns the mode with reasons, native operations, direct work, targeted
role missions with stages, serialization reasons and retained gates. `toRunnerPlan` projects a
fully delegated decision onto the existing runner plan; `measureDecision`/`compareDelegation`
report simulated counts against a delegate-all comparator. No model, effort or routing input.

[Delegation inputs](delegation-inputs.mjs) (INT-09G.6) are pure mappings onto that task contract,
never re-evaluations: item `evidence` from a G.3 gate-view plan's criterion states (weakest wins;
mandatory evidence never qualifies an item), `budget.admission` from recorded G.4 native decisions
(`admitted`; `constrained` when the decision recorded an exhausted estimated phase budget or no whole
point remains before its strict, hard or provider-capacity refusal limit; `unknown` when absent or older than the policy's
snapshot freshness; `refused` when the latest decision refused), and G.1 handoffs verified on receipt
as packet/handoff `{path, sha256}` inputs plus the evidence references the handoff carries (exact
duplicates merged), so runner dispatch and reuse fingerprints cover them; `bindRunnerContext`
attaches each binding to its projected runner mission for verification at every consumption (INT-09G.6.1). A runner plan may
carry the same gate-view `verificationPlan`, delivered only to independent checks.

[Mission closure](mission-closure.mjs) (INT-07) deterministically aggregates
verified records, gate verdicts, budget decisions and journal usage receipts into a
fingerprinted closure with an explicit `closed`/`incomplete`/`blocked` status and a
concise summary; `persistClosure` writes it idempotently and atomically. It makes no
dispatch or model call.

[Quota snapshots](quota-snapshot.mjs) (INT-07) convert supported native quota
interfaces (Codex app-server rate limits, Claude Code status line `rate_limits`) and
owner manual readings into [budget gate](budget-gate.mjs) snapshots. Pure functions:
no acquisition, authentication or network access; identities are dropped.
`claudeObservation` classifies a status line reading against the stored Claude capture;
`claudeStoreUpdate` re-dates it only for higher usage or a newer window; repeated, lower,
older or expired renders never refresh it, and response evidence (`claudeActivity`/
`advanceActivity`) is diagnostic only (`response-unchanged`): a provider response alone does
not prove an unchanged reading fresh. `preferManual` selects an explicit owner reading
without relabelling it. The budget gate's `quotaMovement` measures deltas only between native
snapshots (the native closure in `mission.mjs` delegates to it) and `nextActions` gives one owner action per refusal class
([quota admission](../docs/guides/quota-admission.md)).

The engine owns scheduling, journal locking/replay/durable writes, correction
budget recovery, lifecycle reservation/reconciliation, cancellation and telemetry.
It must persist a correction before invalidating results or starting the next
cycle, recheck keys after execution and evidence before final completion, and
retain backend preflight before reuse and uncertain-execution blocking before
preflight. These helpers provide neither retries nor exactly-once side effects.
They use only the Node.js standard library, import no harness or optional backend,
and do not add another orchestrator. The optional [INT-06D workflow](../orchestration/effect/README.md)
reuses these rules for one synthetic mission; graphs and corrections are rejected. All INT-06B
[reservations](../ROADMAP.md#int-06b--security-session-management-and-observability)
remain in force.

[Project and configuration services](services/README.md) (INT-09C.1) provide
read-only discovery, effective configuration with provenance, managed-entry drift and
explicit registration/adoption as application services for the future CLI adapter.
