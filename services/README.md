# Application services

Services shared by the CLI and the future SDK/MCP adapters (ADR 0005, decision 2).
They take explicit inputs and return plain data. They never parse argv, print,
prompt, read `process.env` directly, or exit. The CLI wires them through the
trusted handler table in [cli/handlers.mjs](../cli/handlers.mjs).

## Diagnostics (INT-09D1)

[inspect.mjs](diagnostics/inspect.mjs) gathers local evidence once and reads only
these files:

- `-C/.aee/{manifest,config}.json`
- Claude Code settings:
  - managed (macOS and Linux paths)
  - `-C/.claude/settings.local.json`
  - `-C/.claude/settings.json`
  - `<root>/settings.json`, where the root is `$CLAUDE_CONFIG_DIR` or `~/.claude`
- `<root>/config.toml`, where the root is `$CODEX_HOME` or `~/.codex`
- the global AEE sidecar manifests under each harness root
- package metadata under an explicit `--sdk-root`

Reading rules:

- Files are bounded to 1 MiB.
- Files are opened with `O_NOFOLLOW`: a symbolic link as the final path
  component is reported, never followed.
- Type and size are checked on the opened descriptor.
- Parent directories resolve normally.
- Settings are reduced to a safe projection: permission mode and rules, hook
  counts, AEE ownership, the sandbox flag and the `statusLine` ownership.
- `env`, MCP servers, hook commands and unrecognized values are never output.
- Permission rule strings (`allow`/`ask`/`deny`) are output as configured,
  text-redacted and truncated to 300 characters, because they are the diagnostic
  itself.
- Codex keys are read by a top-level line scan, not by a TOML parser.

[index.mjs](diagnostics/index.mjs) builds `status`, `doctor` and the read-only
`permissions show|check|diff|explain` results from that evidence.

What the diagnostics never do:

- write, spawn processes, contact a network or repair anything;
- probe the runtime. The SQLite/Effect capability is reported `unknown`; the
  legacy `python3 aee doctor` probes it;
- verify managed-file integrity. It is reported `unknown`; that is `project validate`,
  owned by INT-09C.

How results are reported:

- Registration, activation (`enabled`) and qualification are separate fields.
- When there is no evidence, the value is `unknown`, never `no`.
- Qualification only points to the scoped record in `qualification/`. It is not
  a claim of maturity.
- Permission results describe the configuration. They are not proof that a
  control is effective, and harness defaults that are not set are not evaluated.

## Execution and session (INT-09D2)

[execution](execution/index.mjs):

- `resolveDeadline`: the earliest applicable deadline, never extended.
- `createSupervisor`: bounded termination of tracked child processes. It is
  idempotent, and termination is confirmed only by an observed exit. Process
  groups are signalled only while owned: before the leader is reaped, or at its
  exit checkpoint during an active termination. After that a group is never
  signalled again; it is only probed. Signal delivery is injectable
  (`signalProcess`) for deterministic tests.

[session](session/index.mjs) is an adapter over the runner journal lifecycle
(`orchestration/programmatic/src/session.js`, unchanged). It reports:

- `known` (a recorded session exists or not);
- `execution` (`none`, `active`, `completed`, `blocked`, `incomplete`,
  `interrupted`, `unresolved`);
- recorded local state and confirmed runtime state (lock owner liveness), as
  separate fields.

It never dispatches, retries or infers success.

## Daily adoption adapters (INT-09C.6B)

[`adoption/index.mjs`](adoption/index.mjs) holds the CLI handlers for the project, harness,
config, rules, integration, quota and budget commands. Each handler calls one INT-09C
application service in [`core/services/`](../core/services/README.md) and maps its
result to `ok`/`fail`. Gates stay with the dispatcher. Children are registered with
`context.track(child)` only, never in process-group mode.

## Agent, workflow and mission adapters (INT-09C.6C)

[`orchestration/index.mjs`](orchestration/index.mjs) wires `agent`, `workflow validate|show`
and `mission status|begin|admit|gate|close|override` to the INT-09C services. Budget
snapshot acquisition runs as a child tracked with `context.track(child)` (never in
process-group mode). `workflow run` and `mission freeze` stay `planned`; see
[cli-contract §9](../docs/cli-contract.md#9-int-09c-reconciliation-c6a-c6b-c6c).

## Lifecycle adapters (INT-09C.6D1)

`adoption/index.mjs` also wires `project update|remove` and the global `harness
install|update|rollback|remove|status|validate` commands to
[`core/services/sidecar.mjs`](../core/services/sidecar.mjs), which reuses the rc.1
lifecycle as tracked asynchronous children. It also maps `--adopt` and
`--replace-existing` for hook and agent profile registration.

## Configuration, snapshots and rules adapters (INT-09C.6D2)

`adoption/index.mjs` also wires `config set|diff|rollback`, `config snapshots
list|pin|prune`, `rules diff` and `rules propose` to
[`core/services/configuration.mjs`](../core/services/configuration.mjs) and the existing
recovery and rules services. All configuration writes share one rc.1 writer.
