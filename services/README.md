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
- refresh quota observations. `quota.claude.freshness` reads the AEE status line
  store and its activity record, and classifies them with the core
  `claudeFreshness` (diagnostic default 15 min; missions apply their own policy).
  It never generates activity;
- probe the runtime. The SQLite/Effect capability is reported `unknown`; the
  read-only Node probe `node <kit>/scripts/runtime-capabilities.mjs` reports it (the legacy facade
  doctor runs the same probe);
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

## Convergence adapters (INT-09C.6D3)

- [`orchestration/index.mjs`](orchestration/index.mjs) wires `workflow run`
  (programmatic engine, `context.signal`, handler-reported runner boundary) and
  `mission freeze` (tracked mode of the native helper, commit candidates only) on the
  INT-09D2.1 execution contract.
- [`adoption/index.mjs`](adoption/index.mjs) wires `project recover`,
  `config snapshots unpin` and native transaction rollback through the shared
  [`cli/resource-contracts.mjs`](../cli/resource-contracts.mjs) (INT-09D2.2), bound to the
  existing C recovery service.

## Evidence (INT-09D3)

[evidence](evidence/index.mjs) is a thin adapter over the existing records:

- curated provenance: `qualification/*-provenance.json`, plus the
  `qualification/provenance.json` components;
- native mission records: `.aee/missions/<name>/`.

It reuses `verifyBinding` and the canonical JSON form from
`core/evidence-provenance.mjs` (the native closure fingerprint), and the bounded
reader from diagnostics.

Reading rules:

- two fixed directories, one level deep, at most 200 missions;
- record ids are validated, never used as paths;
- report bodies are never loaded, only referenced by path and size;
- each target is hashed at most once per operation;
- the only subprocess is read-only `git` (`rev-parse`, `diff --name-only`, and for HEAD `diff-index --cached`, `diff-files`, `ls-files --others`), always with `-c core.fsmonitor=false`, which removes that execution path. This is not a general guarantee for arbitrary hostile repositories.

Results:

| Field | Values |
| --- | --- |
| Integrity | record present or malformed; target hashes checked; closure fingerprint `established` (internally consistent; not a keyed signature, so not proof of authenticity) or `mismatch`; candidate binding (`verifyBinding`) |
| Applicability of a curated record | depends only on its own targets: `applicable`, `superseded` (a later record continues the `previousSha256` chain), `invalidated`, `missing-target`, `unknown` (unreadable or symlinked target, malformed record) |
| Applicability of a mission | a verdict applies only to its gated commit (the binding captured at freeze, never today's resolution of a recorded name such as `HEAD`); the fingerprinted closure gates are authoritative (journal rows not attested by the closure → `unknown`); verifying HEAD inspects staged, unstaged and untracked changes (`workingTree`): a dirty or inconclusive working tree gives `applicable-commit-only`, never `applicable`; an inspection failure is `unknown`, never `clean`: `applicable`, `content-identical` (same tree under a new commit, for example a squash merge), `requalify` (bounded changed-path delta), `not-applicable` (closed as blocked or incomplete: historical only), `unknown` |

Notes:

- Gates on earlier candidates are labelled `superseded-candidate` and kept.
- Cross-mission relationships are reported as not recorded (GOV-03 deferred).
- `verify` without an id summarizes reusable, commit-only (working tree not covered), content-identical, superseded,
  affected (with changed paths), missing, unresolved, requalify-candidate and
  historical-only records, plus the mandatory controls, which reuse never
  replaces.
- Nothing is executed.

### Verification planning (INT-09G.3)

`plan(root, manifest, {gateView})` (CLI `aee evidence plan --file M.json [--gate-view]`)
classifies mission-supplied evidence with the pure
[verification planner](../core/verification-plan.mjs). The manifest
(`aee.verification.manifest` v1) declares `criteria` (`mandatory` or `optional`) and
`evidence` items: `kind`, `activity`, `covers`, `result`, plus applicability conditions:
`inputs` (path + SHA-256), `watch` (`since` commit + path scopes for source and
dependency changes), `environment` (`node`, `platform`, `arch`), `expiresAt` and
`scope: candidate`. Optional `risks`, `executed` (actual runs) and `acceptance`.

| Status | Rule |
| --- | --- |
| `reusable` | every declared condition holds and the recorded result passed |
| `affected` | changed or missing input, dependency change in a watched scope (committed, staged, unstaged or untracked), environment differs, expired, bound to another candidate, recorded failure, or an identified risk |
| `unknown` | no applicability declared, unreadable input, unresolvable baseline, a watch scope matching no path at `since` or now, assume-unchanged/skip-worktree index flags under a watched scope, unobservable environment key, malformed item (including a `since` that is not a full commit id) or undeclared criterion; always verified, never reusable |
| `mandatory` | `structural`, `security` and `gate` kinds: always required, never reusable or avoidable; `applicability` keeps the underlying classification (INT-09G.3.6) |

A criterion is `reusable` only when all covering evidence is reusable, `missing` when no
evidence covers it (an `establish:` activity). Activities are `required` (affected,
unknown, missing or mandatory) or `avoided` (planned, not a measured saving).
`structural`, `security` and `gate` kinds are always required and counted as `mandatory`,
never as reused; gate verdicts are never echoed. `measurement` counts available, mandatory,
reused, invalidated and unknown evidence,
missing criteria, required and avoided activities; `actualDurationMs` sums only supplied
executions. Paths must be canonical Git paths (directory scopes may end with `/`); `.`, `./x`, empty
segments, backslashes and globs are malformed, hence `unknown`.
`acceptance` returns the principal's stopping decision (`accept`,
`awaiting-gates`, `correct`, `blocked`): only unmet mandatory criteria, blocking
findings and non-passing gates on the same candidate block (Validator and Reviewer are always
required; any recorded refusal on the candidate decides at once and a later pass does not
replace it; unassessed criteria are awaited until the gates report); observations and
improvements never trigger correction; an owner-accepted limitation needs a reference
and cannot waive a mandatory criterion or security finding. `--gate-view` omits that
section, never reuses `review` evidence, replaces recorded-result reasons with `recorded
result not reusable` and drops `executed` results, so independent gates get the plan without peer verdicts or principal
findings. Paths are relative to the directory it runs from (`diff --relative`, NUL-separated).
Watched changes preserve both commit-to-index and index-to-worktree differences; a staged edit
cannot disappear from the plan merely because the worktree was restored to the baseline.
Commit-evidence inspection reports a worktree with concealment flags as `unknown`.
Explicit input hashes still cover only the declared file content; use `watch` for index and
dependency coverage. Hashes and freshness establish integrity/applicability, never that a test
ran or succeeded. Results and coverage are caller-supplied historical assertions; the planner
does not authenticate them or retroactively create verification. Context handoff receipt likewise
confers no native freeze, verdict or admission.
Read-only: subprocesses are bounded Git queries (`rev-parse`, `diff`, `ls-files`, `ls-tree`).
It reports; native freeze, gates and closure remain authoritative.
