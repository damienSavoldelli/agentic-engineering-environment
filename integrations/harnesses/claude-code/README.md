# Claude Code

Status: Native subscription adapter integrated; historical read-only success and
resume reused, not repeated. Native permission enforcement, effective effort/context
variant and Claude AIDD discovery remain incomplete.

The shared adapter probes `claude auth status --json` for logged-in `claude.ai`
authentication, then uses `claude -p --output-format json --json-schema ...` with
stdin input. A successful native envelope and `structured_output` are required.
No shell, model/effort overrides or permission bypass flags are added.

`profiles/*.md` are dormant project-local subagent instruction templates. After
explicit configuration authorization, review and place only selected profiles in
the target project's supported Claude agent directory. No tools/permissions/model
settings are supplied: existing native controls apply and remain unqualified as
access enforcement. Direct scoped missions may use the generic profiles instead.
[CLAUDE.md](../../../CLAUDE.md) links to the shared repository policy; no global
configuration, hook or automatic role installation is provided.

## Native mission lifecycle

Direct Claude Code missions use the [native lifecycle](../../../orchestration/native/README.md#native-mission-lifecycle):
`aidd telemetry task NAME` for prospective attribution when consented, then
`mission.mjs begin|admit|gate|close` with the status line quota store as
`snapshotCommand`. Without the hook below, every admission is advisory.

## Optional budget admission hook

Claude Code blocks a tool call when a `PreToolUse` command hook exits 2. `mission.mjs
hook` admits each subagent launch (`validation` only when the subagent type is exactly
a registered AEE gate profile, `aee-validator` or `aee-reviewer`, whose role the mission
declared in `--gates`; otherwise `execution`, the stricter threshold. Prompt and
description text are never read. The type is model-selected, so the phase choice is
advisory and not identity proof; a same-named non-AEE agent would also match), records the decision and exits 2 on refusal, unreadable
state, missing `--dir` or any helper error for an active mission (fail closed). It
passes through only when the directory holds no `mission.json` or a `closed` closure.
A missing Node.js executable or script path makes the command itself fail with a
non-blocking exit code (fail open); verify the command once after registration. Only after
explicit owner authorization, add it to the project-local, untracked
`.claude/settings.local.json` (merge with existing hooks; never global settings):

```json
{ "hooks": { "PreToolUse": [ { "matcher": "Agent|Task", "hooks": [ { "type": "command",
  "command": "node \"$CLAUDE_PROJECT_DIR\"/orchestration/native/mission.mjs hook --dir \"$CLAUDE_PROJECT_DIR\"/.aee/native/current" } ] } ] } }
```

Then `begin --dir .aee/native/current` per mission (move or remove the directory
after closure to start the next one). AEE registers nothing. The hook covers subagent launches only: direct
work in the main session, correction phase selection and in-flight interruption
stay advisory. Its decision logic is tested with synthetic hook input; one live admission and
one live refusal were recorded in INT-07G ([record](../../../qualification/int07g.md)).
