# INT-06B.4 — Local observability qualification

Status: **Closed at its validated local observability scope** by owner instruction.
INT-06B.5 is consolidated below as documentary evidence only.
Base: INT-06B.3 closure `1157594`; branch `feat/int06b4-observability`.
The implementation phase performed no commit, remote operation, live session,
daemon, paid API, dependency change, authentication investigation, model/effort
change or global activation. This closure authorizes a local commit using normal
Git hooks only; no push, PR or merge is authorized.
Prior implementations, OPT-02/03 evidence and INT-06B.1–3 reservations are retained.

## Closure scope

Closure retains the implementation and all **37 passing tests** recorded below;
no test, audit, experiment or investigation is rerun. The recorded distribution
and whitespace results remain historical evidence, not newly executed checks.
Only this qualification record and the roadmap are edited for closure. The local
commit also records the previously implemented INT-06B.4 runtime, tests, runtime
documentation and inventory changes, without modifying them during closure.
Targeted Git scope/whitespace and unchanged-file checks accompany normal Git hooks;
no hook, sandbox or approval bypass is authorized. Prior qualification records
remain authoritative and unchanged. Closure neither extends live qualification
nor releases the operational reservations consolidated under INT-06B.5 below.

## Implementation and evidence reuse

[Execution metrics](../observability/metrics.md) enrich existing runner events in
its existing fsynced journal rather than introducing a competing collector.
Lifecycle operation/timestamp metadata attaches to the existing session ledger;
public record shapes and state transition authority are unchanged. Legacy rows
remain readable and do not invent missing observations. Old readers cannot reopen
new lifecycle metadata; use this revision for recovery.

The native AIDD attribution script, consent checks, external helper boundary and
[OPT-02/03 qualification](opt-telemetry.md) are unchanged. Inherited qualification
is reused, not rerun or expanded. Native-ledger and runner observations are not
added together. The adapter's fixed timeout code adds classification without
changing launch, authentication, process cancellation or permission arguments.
Paseo, business permission decisions and methodology integrations are unchanged.

No third-party implementation/assets were imported. The implementation uses only
Node.js built-ins. Optional Paseo normalization is unsupported: existing pinned
0.22.4 evidence does not establish exact-execution usage/quota receipts. No new
SDK or provider research was opened. Operational Paseo activation remains NO-GO.

## Focused checks

Environment: Node.js 22.14.0, Darwin arm64, 2026-12-26. Temporary files, synthetic
measurements and in-process adapters only; no real native CLI or SDK connection.

`node --test tests/observability.test.mjs tests/session-lifecycle.test.mjs tests/integration.test.mjs tests/paseo.test.mjs`

Result: **37 passed, 0 failed**: 5 observability checks plus 32 affected runner,
lifecycle and optional-backend checks. This is a local regression result, not a
new live harness/security qualification or a historical laboratory rerun.

| Acceptance | Recorded evidence |
| --- | --- |
| Correlation and agent attribution | Fixed run/mission/execution references; execution-specific worker agent and parent; explicit role/harness/backend; null agent on reuse/pre-reservation refusal; conflicting receipt or execution attribution refused |
| No double counting | Identical event IDs and stable provider response receipts counted once; conflicts refused; cached/reasoning categories kept separate; run/worker durations and lifecycle operations not added together |
| Unavailable metrics | Null versus measured zero; partial reasoning counters; explicit quota/context availability; cumulative/estimated receipts rejected; no provider coverage inferred |
| Persistence/recovery | Repeated read-only deterministic summaries; fsynced journal receipts; reopened lifecycle and explicit reconciliation; truncated journal refusal and existing ledger corruption checks |
| Reuse/prevention | Unchanged evidence reused after restart with one adapter call; outstanding execution blocks the next call before preflight; explicit reconciliation then a recorded retry |
| Sanitization/private storage | Unknown payload fields discarded; projection excludes supplied private markers, paths, errors and result bodies; new runner directory 0700 and journal 0600; lifecycle private-mode checks preserved |
| Native independence | Offline native fixtures and existing SDK-absence refusal; no Paseo import/installation on native execution |
| Security/lifecycle | Existing subscription/permission arguments, conservative unknown state, cancellation intent, exact-execution reconciliation, locks, legacy recovery, candidate checks and bounded corrections pass affected checks |

`python3 scripts/check-distribution.py` checks the updated public inventory and
local documentation links: **PASS, 128 exact public files**. `git diff --check`:
**PASS**, no whitespace errors. No broad
repository audit, installation check or unrelated historical suite is needed.

## Implemented measures and limits

Measured locally: runner/worker elapsed durations, starts/outcomes, evidence reuse,
blocked duplicate attempts, retry reservations, tagged native timeouts/deadlines,
failures, cancellation intent and lifecycle reconciliation operation counts.
Execution identity denotes a local reservation, not an authenticated provider thread.
Role labels are trusted host metadata and default to unspecified. Reuse never
creates a new agent or attributes historical/native usage to it.

An explicit trusted execution-bound receipt interface supports measured per-response
input/output/cached/reasoning counters, separate context observations, subscription
quota snapshots with units/bucket/time, permission decisions and human intervention
events. Delivered adapters do not yet supply those receipts. Those metrics remain
unavailable in ordinary native/Paseo runs, including external orchestrator model
consumption, provider-native approvals and human supervision time. The existing
native-ledger utility still preserves its supplied counters. No session-wide SDK
counter is converted to an execution delta. Estimates, inferred quota use and API
costs are unsupported; no measured quota or token savings are claimed.

Coverage is supplied events only. Stable response identities and trusted observation
sources are prerequisites; cross-route identity aliases cannot be detected.
Operation counts and mission summaries are distinct from execution counts and
are never proof of exactly-once side effects. Cancellation/timeout does not prove
remote termination. Summaries do not validate lifecycle transitions or grant retry
authority; the actual ledger remains authoritative. Local locks cover cooperating
callers sharing storage, not other hosts or clients.

Existing journal payloads remain private, including result summaries and diagnostic
messages inherited from the runner. Only added telemetry metadata is allowlisted.
Trusted host storage/parents, existing file modes and disclosure review remain
required; existing modes and symlinks are not audited or repaired. Opaque references
remain linkable private metadata. No power-loss, concurrent-reader snapshot or live
provider qualification is claimed. Stop at this supported scope.

## Changed files

Runtime: `observability/metrics.mjs`,
`orchestration/programmatic/src/orchestrator.js`,
`core/session-lifecycle.mjs`, `integrations/harnesses/native-adapters.js`.
Tests: `tests/observability.test.mjs`.
Documentation and packaging: `observability/metrics.md`, `observability/README.md`,
`orchestration/programmatic/README.md`, `core/session-lifecycle.md`,
`integrations/harnesses/README.md`, `docs/guides/observability-finops.md`,
`tests/README.md`, `ROADMAP.md`, `distribution/files.json`, and this qualification
record. No prior qualification record was rewritten.

## INT-06B.5 documentary consolidation

Status: **Documentary consolidation complete**, with unresolved prerequisites
retained. This is not a new implementation, runtime qualification, security audit
or operational approval. No investigation, test, experiment, SDK inspection,
authentication work or external lab is reopened. Existing evidence is reused only
for its recorded version, environment and behavior.

| Evidence retained | Validated scope and remaining prerequisite |
| --- | --- |
| [INT-06A](int06a.md) | Structural optional pinned SDK binding; no operational authentication qualification. Native operation remains independent. |
| [INT-06B.1](int06b1.md) | Controlled environment preparation, 21 synthetic tests, 8 disposable experimental tests and both containment failures retained. Owned daemon to effective provider child/session to subscription credential/account route remains unproven. Same-session evidence, enforced containment, mutation protection and a pre-generation gate remain unresolved. No production verifier or qualified launcher is supplied; a dedicated daemon remains a candidate only. |
| [INT-06B.2](int06b2.md) | Local single-use business decisions and synthetic denial routing; native restrictions remain authoritative. Trusted host issuance/clock/scope mapping, actual native permission enforcement, Claude permission/isolation parity, atomic session/request binding and acknowledged effective remote denial remain unqualified. No automatic native approval is permitted. |
| [INT-06B.3](int06b3.md) | Shared local ledger reservation and restart protection; no exact-execution remote observer, remote resume, confirmed cancellation or atomic reconciliation-and-submit. Trusted storage and exact-execution observations remain prerequisites; unknown state blocks retry. No cross-host exclusion, exactly-once side effects or power-loss qualification is established. |
| INT-06B.4, recorded above | 37 passing local synthetic tests retained. Delivered adapters lack qualified usage/quota receipts; optional Paseo normalization, native approvals, human duration and external orchestrator consumption remain unavailable. Existing storage permissions/symlinks and disclosure review remain host responsibilities. No live telemetry coverage or quota savings are established. |
| [OPT-02/03](opt-telemetry.md) | Existing consent/native ledger and prospective explicit attribution mechanisms retained. Child declarations are independent; pre-declaration or missing evidence stays unknown, conflicts stay ambiguous. Inherited qualification is not complete lifecycle attribution. |

Paseo 0.22.4 remains **optional, operationally disabled and fail-closed**.
The mandatory `verifySubscription` guard and every outstanding INT-06A/INT-06B.1–3
security and operational requirement remain in force. Caller-side login status,
session fingerprints, idle state or synthetic success do not establish effective
subscription routing, native permission enforcement or interrupted-execution
termination. Relevant dependency audit concerns, isolation requirements and
provider/configuration drift risks remain unresolved; no new audit is run here.
Remote lifecycle qualification, event-driven waiting, optional dependency lifecycle
and the remaining INT-06C–E requirements are not closed by this documentary work.

### INT-07 native provider telemetry objective

Assign native provider telemetry integration to **INT-07 real-world qualification**.
Reuse existing OPT-02/03 mechanisms, consent rules, private native ledgers and
explicit prospective bindings. Preserve their unknown/ambiguous states and require
each child's own declaration; do not duplicate collection, infer historical
bindings or add native-ledger and runner totals together. Qualification must bind
real reported response identities to the exact mission/execution/agent and normalize
supported measured receipts into the existing summaries without double counting.

Keep unavailable separate from zero, measured values separate from estimates,
context-window observations separate from cumulative consumption, and token
consumption separate from subscription quota snapshots. Unsupported provider
metrics remain documented as unavailable. Any efficiency or quota-savings claim
requires actual comparable evidence on representative missions with recorded
versions, environments, source coverage and limitations. Native-provider telemetry
qualification does not release Paseo activation or other outstanding prerequisites.
This objective authorizes no new implementation, sessions, tests or investigations
in the present closure.
