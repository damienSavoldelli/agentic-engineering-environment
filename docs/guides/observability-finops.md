# Observability and AI FinOps

The [opt-in attribution utility](../../observability/telemetry/README.md) reuses the
existing native ledger and explicit prospective declarations. Reporting is read-only;
collection, ingestion, declarations and external helper trust are separately authorized.
No automatic activation or private state is distributed.

[Measurement semantics](../../observability/README.md) distinguish input/cached/output
counters, subscription quotas, runner elapsed time, inference time, human supervision
and API costs. Preserve unknown, ambiguous and not-applicable states. Two pre-declaration
child calls in historical evidence correctly remain unknown; do not infer inheritance.
No causal subscription quota savings follow from tokens, bytes or compression proxies.

The runner enforces concurrency, deadlines/timeouts, output bounds and correction
counts within its documented process/I/O limits. Token/quota/API-cost and human-time
budgets remain advisory and unmeasured unless separately supported; no automatic
model/effort changes, paid API fallback or billing integration exists.
