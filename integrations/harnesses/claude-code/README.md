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
`aee-validator` or `aee-reviewer`, registered in the project `.claude/agents/` with that
name, its role declared in `--gates`, for a frozen candidate, once per role and
candidate; otherwise `execution`, the stricter threshold; see
[role classification](../../../orchestration/native/README.md#role-classification).
Prompt and description text are never read. The type is model-selected, so the phase
choice is advisory and not identity proof), records the decision and exits 2 on refusal, unreadable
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
one live refusal were recorded in INT-07G (record (source archive: `qualification/int07g.md`)).

### Explicit hook-to-mission association (INT-09Z-Q.10)

Instead of moving mission directories into `.aee/native/current`, the hook directory may hold a private
`pointer.json` that designates one admitted mission:
`node orchestration/native/mission.mjs select --dir .aee/native/current --mission /abs/mission`. The hook then
applies exactly that mission's budget, with the same classification, claims and fail-closed rules. An unsafe,
invalid or dangling pointer refuses every launch, and a terminal designated mission passes through. Re-designating
away from a mission that is still active requires `--authorized-by owner --reason TEXT`. The owner decision is
recorded in that mission as a hash-chained `recovery` event (`hook-detach`); the mission stays active, keeps its
refusals and can be designated again later. Without that owner record, a blocked mission's delegated work can never
run on another mission's budget.

Only one `select` runs at a time: `select.lock` records its process, host and time. An interrupted lock is never
removed automatically. The owner recovers it with
`mission.mjs select --dir HOOKDIR --recover-lock --reason TEXT --authorized-by owner`, which preserves it under a
new name, records the recovery, and refuses while the recorded process is alive on this host.

Designations are transactional in the private `pointer-history.jsonl` (INT-09Z-Q.10c):
- an intent is recorded before the detachment event and the pointer switch, and a commit or abort after them;
- a failed switch voids a recorded detachment with a `hook-detach-void` event in that mission;
- the next `select` reconciles any interrupted designation from the effective pointer, so no switch is declared
  that did not happen;
- if the commit record cannot be written after a switch, `select` reports the effective switch with a
  pending-history warning and the next `select` reconciles it.

A malformed history fails closed. Missions are compared by their real path, so an alias is the same mission. A
designated mission that disappears after the pointer has been read makes the launch fail closed. Rotating the
history is a later improvement.

Observed on 2026-12-30: an O1 carrier mission was refused by its weekly envelope while it stayed designated, so
every sub-agent launch was refused, including other missions' gates. It was resolved by an owner decision; with
pointers, that decision is a recorded detachment instead of an abandonment. The distinctions seen during that
qualification:
- the hook configuration was reloaded within the running session;
- custom agent profiles in `.claude/agents/` became available only later;
- the budget admission happens before the tool runs;
- the agent itself can still fail after a granted admission (for example an unknown agent type), and its
  validation claim stays consumed.

### Hook lifecycle and restart

Configuration is read for the next session; a running session may keep its previous
hooks (INT-07G: deleting the settings file did not stop the hook in the running
session). After explicit owner authorization:

1. Install: add the registration above to the project-local settings of the checkout or
   worktree that will run the mission (worktrees do not share `settings.local.json`).
2. Activate: start a new Claude Code session in that checkout; accept native trust
   prompts yourself (AEE never approves them). `mission.mjs doctor --session <id>`
   reports `restartRequired: true` if the configuration changed after the session started.
3. Confirm: the next real subagent launch records an observation (`observed-active`).
4. Remove: delete only the AEE entry, then restart Claude Code. Until restarted,
   `doctor` reports `undetermined` or `stale-active`, never inactive.

When state cannot be determined (unknown session, unreadable settings or mission
state), `doctor` returns one owner action instead of retrying.

## Autonomous execution within native controls

Prefer authorized execution within existing permissions. When a known sandbox restriction blocks an authorized operation, proactively use the supported native approval mechanism when available; request only the necessary approval rather than asking the owner to run the command. Use owner terminal execution only when no supported authorized execution mechanism is available. Apply this across the full mission lifecycle. Never bypass security restrictions, automatically expand permissions, treat technical approval as business authorization, or repeat a known failing execution path. Distinguish native approval requests from manual terminal interventions.
