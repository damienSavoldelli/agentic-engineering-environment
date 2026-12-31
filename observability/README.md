# Observability and AI FinOps

Status: Implemented local runner metrics and opt-in native-ledger attribution;
synthetic execution-metrics qualification and partial inherited OPT qualification.
The runner reuses its operational journal; external telemetry ingestion remains
opt-in. Core and orchestration do not depend on the optional AIDD-ledger utility.
See [execution metrics and explicit receipts](metrics.md) and
INT-06B.4 qualification (source archive: `qualification/int06b4.md`).

[Telemetry integration](telemetry/README.md) adapts the existing local Codex context
attribution extension without changing its attribution algorithm. Native ledger
counters remain authoritative. Unknown and ambiguous attribution remain explicit;
children do not inherit task bindings automatically.

| Resource | Current treatment |
| --- | --- |
| Subscription quota | Explicit trusted snapshots only; unavailable in delivered adapters; no savings inference |
| Input, cached, output and reasoning tokens | Native-ledger fields preserved; runner supports explicit per-response receipts with null/partial availability |
| Execution time | Monotonic runner and worker elapsed time; separate from inference and human time |
| Human supervision | Not measured; optional mission records may report it separately |
| API cost | Not computed; current native adapters require subscription authentication and reject known API credentials |

Never collapse unavailable, not applicable and measured zero. API pricing estimates,
if added later for an authorized API path, must state currency, rate source/date and
method; subscription usage is not an API invoice.

The runner enforces concurrency, deadlines, mission timeouts and correction counts
within its documented boundaries. Token, quota, cost and human-attention budgets are
advisory until a concrete enforcement mechanism exists. No automatic model or effort
selection is permitted. Raw ledger, rollout and sidecar data remain private; publish
only sanitized summaries. See reused evidence (source archive: `qualification/opt-telemetry.md`).

The [INT-07 benchmark protocol](benchmark-protocol.md) defines equivalent native,
AIDD and AIDD+AEE runs with telemetry as a primary readiness gate.
Current evidence (source archive: `qualification/int07-readiness.md`) covers a partial post-consent
Codex window and the existing utility's new missing-response coverage summary; it
does not establish full mission consumption or subscription savings.
