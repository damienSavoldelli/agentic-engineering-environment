# Observability and AI FinOps

Status: Implemented, opt-in telemetry attribution utility; partial inherited
qualification. No collection is enabled by default and no automatic ingestion is
provided. Core and orchestration do not depend on this optional AIDD-ledger utility.

[Telemetry integration](telemetry/README.md) adapts the existing local Codex context
attribution extension without changing its attribution algorithm. Native ledger
counters remain authoritative. Unknown and ambiguous attribution remain explicit;
children do not inherit task bindings automatically.

| Resource | Current treatment |
| --- | --- |
| Subscription quota | Unavailable; token reductions do not establish quota savings |
| Input, cached and output tokens | Preserve supplied native-ledger fields unchanged; missing fields remain unavailable |
| Execution time | Runner events measure orchestration time, not inference alone; telemetry report does not infer duration |
| Human supervision | Not measured; optional mission records may report it separately |
| API cost | Not computed; current native adapters require subscription authentication and reject known API credentials |

Never collapse unavailable, not applicable and measured zero. API pricing estimates,
if added later for an authorized API path, must state currency, rate source/date and
method; subscription usage is not an API invoice.

The runner enforces concurrency, deadlines, mission timeouts and correction counts
within its documented boundaries. Token, quota, cost and human-attention budgets are
advisory until a concrete enforcement mechanism exists. No automatic model or effort
selection is permitted. Raw ledger, rollout and sidecar data remain private; publish
only sanitized summaries. See [reused evidence](../qualification/opt-telemetry.md).
