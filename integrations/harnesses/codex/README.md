# Codex

Status: Native subscription adapter integrated; historical read-only success and
resume reused, not repeated. Native permission and effective model/effort verification
remain incomplete; exposed AIDD names did not qualify actual workflow execution.

The shared adapter probes `codex login status` for ChatGPT subscription auth, then
uses `codex exec --output-schema ... --output-last-message ... -` with stdin input.
No shell, model/effort overrides, sandbox flags or permission bypasses are added.
The caller's cwd/environment and native project configuration remain applicable.

`profiles/*.toml` adapt the source role instruction format, without model or effort
fields. They are dormant templates, not an automatically registered role catalog.
For direct use, provide the corresponding [Markdown profile](../../../agents/README.md)
and native mission contract. For native custom roles, map templates explicitly
using the installed Codex version's supported project-local configuration; registration
and permission enforcement have not been qualified here. Do not overwrite existing
configuration or install global hooks. [AGENTS.md](../../../AGENTS.md) stays concise.

Direct Codex missions use the [native lifecycle](../../../orchestration/native/README.md#native-mission-lifecycle)
with `quota-snapshot.mjs codex` as `snapshotCommand`. No Codex hook enforcement is
supplied or qualified: `mission.mjs admit` decisions are advisory, recorded evidence.

## Autonomous execution within native controls

Prefer authorized execution within existing permissions. When a known sandbox restriction blocks an authorized operation, proactively use the supported native approval mechanism when available; request only the necessary approval rather than asking the owner to run the command. Use owner terminal execution only when no supported authorized execution mechanism is available. Apply this across the full mission lifecycle. Never bypass security restrictions, automatically expand permissions, treat technical approval as business authorization, or repeat a known failing execution path. Distinguish native approval requests from manual terminal interventions.
