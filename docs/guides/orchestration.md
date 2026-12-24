# Orchestration and execution harnesses

Status: Planned runtime orchestration and integrations.

Native coordination uses a harness's own delegation and execution features.
Programmatic coordination uses explicit local programs. Neither exists as an AEE
runtime yet. Codex and Claude Code are initial integration targets; the top-level
agent instruction files are navigation and repository policy only.

For each implemented orchestration path, document supported harness version, task
ownership, handoff artifacts, concurrency, cancellation, failure recovery, evidence
and resource limits. Preserve native sandboxing, approvals and permissions. Do not
assume that similarly named features across harnesses have equivalent semantics.

Delegate only with a demonstrated benefit and respect mission limits. Independent
review, when required, must remain independent of the authoring work. No automatic
provider, model or reasoning-effort switching is authorized by these boundaries.
