# Agent profiles

Integrated roles: [Explorer](explorer.md), [Executor](executor.md),
[Validator](validator.md) and [Reviewer](reviewer.md). Each is a small role contract,
independent of harness syntax and external methodology.

Use the [native mission template](../templates/missions/native.md) directly or
reference the role in a runner plan. Codex TOML and Claude Markdown templates live
under their harness integrations and remain dormant until explicitly configured.
The [delegation policy](../core/policies/delegation.md) defines context inheritance,
fresh isolated contexts where supported, rereading, waits and consolidated closure.
Fresh context does not imply filesystem isolation. Preserve independent controls
and owner-exclusive model/effort selection.

## Shared role rules

- Receive only the scoped mission, required context and evidence. Read only the
  delegation policy sections addressed to roles:
  [instruction layers](../core/policies/delegation.md#instruction-layers--all-roles),
  [evidence and rereading](../core/policies/delegation.md#evidence-and-rereading--all-roles);
  Validator/Reviewer also [session reuse](../core/policies/delegation.md#session-reuse--principal-validator-reviewer).
  Do not select models/effort, expand authority or delegate recursively. Stop at acceptance or an explicit blocker.
- Never add Co-authored-by trailers or AI-generated attribution to commits or pull
  requests. Preserve the owner's configured Git identity; do not modify Git author
  configuration.
- For the runner, return its strict `status`, `summary`, `evidence` object; put detailed
  structured findings and candidate identifiers in the declared evidence artifact.

## Autonomous execution within native controls

Prefer authorized execution within existing permissions. When a known sandbox restriction blocks an authorized operation, proactively use the supported native approval mechanism when available; request only the necessary approval rather than asking the owner to run the command. Use owner terminal execution only when no supported authorized execution mechanism is available. Apply this across the full mission lifecycle. Never bypass security restrictions, automatically expand permissions, treat technical approval as business authorization, or repeat a known failing execution path. Distinguish native approval requests from manual terminal interventions.
