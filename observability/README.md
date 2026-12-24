# Observability and AI FinOps

Status: Planned runtime capability; design constraints documented.

Future modules may measure mission outcomes, latency, failures, context/token usage
and resource consumption. Document metric definitions, measurement limitations,
retention, redaction and collection consent before collecting data. Distinguish
observed usage from estimates and report currency, rate source and timestamp for
any cost estimate. Unknown cost must remain unknown rather than reported as zero.

Prefer local, minimal measurement. Raw prompts, completions, telemetry, personal
paths, session identifiers and runtime databases must not enter this public repository.
Evidence may contain sanitized aggregates that reveal no confidential project data.
No collector, dashboard, billing integration or automatic model selection is implemented.
