# Observability and AI FinOps guide

Status: Planned measurement; no collection is active.

Before adding instrumentation, define the decision a metric supports, its unit,
collection boundary, retention and redaction. Collect only necessary local data.
Publish curated aggregates after confidentiality review, never raw sessions or
confidential prompts. Keep measurements separate from inferred estimates.

Future cost reports should state measured usage, missing data, pricing source and
date, currency and estimation method. Set mission budgets explicitly and report
uncertainty. AEE does not automatically change models or reasoning effort, call
paid APIs or activate billing integrations. See the [component boundary](../../observability/README.md).
