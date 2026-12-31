# CLI contract

Status: **approved target design (INT-09A/B)** under accepted
[ADR 0005](adr/0005-cli-and-runtime-architecture.md). The INT-09D0 foundation
(registry, parser, dispatcher, envelope, exit codes and gates) is implemented in
[`cli/`](../cli/README.md); see [§8](#8-int-09d0-implementation-clarifications).
Domain services are still planned. Baseline
`d22654d`. The implemented command surface is described in the
[daily workflow](guides/daily-workflow.md); this document defines the public
contract that INT-09C–H implement. Runtime decisions are in
[ADR 0005](adr/0005-cli-and-runtime-architecture.md); packaging in
[distribution strategy](distribution-strategy.md); delivery in the
[INT-09 roadmap](../ROADMAP.md#int-09-cli-product-and-v10-preparation).

Labels used below: **[I]** implemented today, **[T]** target
requirement (proposed; approved domains and options from the owner brief), **[R]** recommendation, **[U]** unresolved decision (owner choice).

## 1. Grammar

```text
aee [global-options] <domain> <action> [arguments] [options] [-- passthrough]
aee [global-options] <cross-domain-command> [options]
```

- [T] Subcommands, not action flags: `aee harness install codex`, never
  `aee harness --install`.
- [T] Depth is at most three tokens. A third token is permitted only when a domain
  manages several distinct resources (`aee quota statusline enable`).
- [T] Domains are nouns, actions are verbs. Shared verbs keep one meaning
  everywhere: `list`, `show`, `status` (read-only), `validate` (read-only
  integrity/schema), `diff` (read-only), `install`/`init`, `update`, `rollback`,
  `remove`, `enable`/`disable` (explicit activation), `backup`/`restore`.
- [T] Read-only verbs never write, prompt or contact a provider. Mutating verbs
  support `--dry-run` and print the same plan the real run applies.
- [T] Help, version, completion, argument parsing, suggestions and deterministic
  diagnostics (`doctor`, `status`, `validate`) never invoke an LLM, never generate
  provider activity and never change model, reasoning effort or permissions.

## 2. Command inventory

Stability: **S** stable at v1.0, **E** experimental (may change in minor releases,
marked in help), **H** hidden/internal (protocol entry points for native hooks and
status lines; excluded from help and completion but versioned).

| Domain | Actions | Stability | Notes |
| --- | --- | --- | --- |
| *(cross-domain)* | `status`, `doctor`, `help`, `version`, `completion` | S | `status`: one read-only summary across domains; `doctor`: checks with `pass/warn/fail/unknown` and one `next` each |
| `project` | `init`, `status`, `validate`, `update`, `rollback`, `remove`, `recover` | S (`recover` E) | Project-local `.aee/` sidecar; `init` never installs a harness or activates integrations |
| `harness` | `list`, `install`, `status`, `validate`, `update`, `rollback`, `remove`, `doctor`, `hook <list\|show\|register\|remove>` | S (`hook` E) | AEE resources for `codex`, `claude-code` (future harnesses by adapter). Never installs the external harness CLI. `doctor` = native configuration/trust diagnostics. `hook`: section 6.1 |
| `mission` | `begin`, `admit`, `renew`, `status`, `freeze`, `gate`, `override`, `close` | S | Native mission lifecycle (existing semantics); `renew` (INT-09D4.3) never grants admission and exits 3 on refusal |
| `workflow` | `run`, `validate`, `show` | S (`run`), E (rest) | Programmatic orchestration of `PLAN.json` |
| `session` | `list`, `status`, `wait`, `recover`, `reconcile` | S (`list` E) | Execution journal, waiting and recovery |
| `agent` | `list`, `show`, `validate`, `profile <list\|show\|register\|remove>` | E | AEE profile definitions and delegation; `profile` manages native registrations, opt-in per project (section 6.1) |
| `rules` | `list`, `show`, `validate`, `diff`, `audit`, `backup`, `restore`, `propose` | E → S | See section 6 |
| `permissions` | `show`, `check`, `diff`, `explain`, `propose` | E → S | See section 6; read-only plus proposal files |
| `quota` | `read`, `record`, `status`, `statusline <status\|preview\|enable\|disable\|decline\|configure>` | S (`configure` TTY only) | Observations only; never refreshes by generating activity. `read --harness codex` starts the native Codex interface: provider-contacting, never part of `status`/`doctor` |
| `budget` | `show`, `validate`, `check` | S | `check` = dry admission; recorded admission remains `mission admit` |
| `evidence` | `list`, `show`, `verify`, `provenance` | E | Curated evidence, fingerprints and provenance |
| `telemetry` | `status`, `declare`, `report` | E (implemented; native telemetry remains optional) | Optional; `status --store PRIVATE [--rollout FILE --worktree ROOT]` diagnoses prerequisites without loading helpers or granting consent. `declare --rollout FILE --worktree ROOT --store PRIVATE --task TASK` delegates to the existing native utility, requiring actual-thread identity, authorized explicit helpers and native consent; dry run never writes. `report --dir D [--ledger-dir L --native-bindings B --until ISO [--from ISO]]` is read-only: no ingestion, declaration, acquisition or provider contact |
| `integration` | `list`, `status`, `prepare`, `enable`, `disable` | S | `prepare paseo\|effect\|both\|none` writes pinned dependency selections only (legacy `--dependencies`), never loads or activates; `enable paseo` refuses (fail-closed); `enable effect` (not `prepare`) requires `--experimental`; `rtk`, `context-mode` optional |
| `config` | `show`, `get`, `set`, `validate`, `diff`, `rollback`, `snapshots unpin` | S (`rollback`, `snapshots unpin` E) | AEE configuration; transaction rollback may touch native files and requires explicit native consent |
| *(hidden)* | `mission hook`, `quota statusline-hook`, `quota capture` | H | Stable argv protocols for registered native hooks/status lines |

Every mutating domain action shares one lifecycle: validate → plan → (confirm) →
snapshot → apply → record. `--dry-run` stops after plan.

## 3. Options

### 3.1 Global options (accepted at any position before `--`, except `-V`)

| Option | Meaning | Default / environment |
| --- | --- | --- |
| `-h`, `--help` | Contextual help for the current level (root, domain, action) | — |
| `-V`, `--version` | Program version; root only. With `--json`: program, contract, resource schema and runtime versions | — |
| `-v`, `--verbose` (`-vv`, `-vvv`) | Progressive diagnostics on stderr: 1 progress steps; 2 resolved paths and decisions; 3 subprocess argv and timings | 0 |
| `-q`, `--quiet` | Suppress non-error stderr; stdout result and exit code unchanged | off |
| `--json` | One versioned JSON envelope on stdout (section 4); implies `--no-color` and no spinners | off |
| `--no-color` | Disable ANSI styling | color enabled only when stderr is a TTY and `NO_COLOR` is unset |
| `--non-interactive` | Never prompt; a required confirmation without `--yes` exits 3 with a `next` hint | auto when stdin is not a TTY, or `AEE_NON_INTERACTIVE=1` |
| `--debug` | `-vvv` plus stack traces and internal timings; redacted | off |
| `-C`, `--directory DIR` | Resolution root for project-scoped commands (replaces legacy `--project`). Does **not** `chdir` the process or children; they receive explicit paths | current directory |

### 3.2 Contextual options (only where declared)

| Option | Applies to | Rule |
| --- | --- | --- |
| `-y`, `--yes` | Mutating commands that would prompt | Satisfies only gates the registry marks `confirmation` or `consent` (see gate classes below) for the operation the user typed |
| `--dry-run` | Every mutating command | Plan only; identical plan to the real run; exit 0 valid plan, 4 conflict |
| `--timeout DURATION` | `workflow run`, `session wait`, `quota read`, `doctor`, `harness doctor`, probes | `250ms`, `30s`, `5m`; bare number = seconds; legacy `--timeout-ms` kept as alias on `session wait`. `workflow run`: total elapsed deadline (section 4.6) |
| `--harness NAME` | Commands spanning harnesses | `codex`, `claude-code`; repeatable for reads; consent requires one explicit harness, never a configuration default |
| `--scope SCOPE` | `rules`, `permissions`, `config` | `global`, `project`, `local`, `effective` (rules/permissions) |

[T] All existing domain options are kept verbatim (e.g. mission `--dir`, `--budget`,
`--phase`, `--task`, `--gates`, `--candidate`, `--role`, `--verdict`, `--base`;
runner `--mission`, `--failed`, `--journaled`, `--result`, `--recover-abandoned`;
quota `--store`, `--file`, `--codex-bin`, `--claude-dir`, `--replace-existing`,
`--max-age-seconds`; lifecycle `--config`, `--migrate-from`, `--node`, `--sdk-root`).
Mission `--dir` (mission state directory) is distinct from `-C`. New: `--root`
(harness configuration root, replaces `--global-root`), `--experimental`.

**Gate classes** [T]. The registry marks every gate:

- `confirmation` — AEE-local, reversible, snapshot-backed change in an explicitly
  selected scope; satisfied by a prompt or `--yes`.
- `consent` — a native registration, global-scope write, or protected AEE
  resource operation; satisfied by `--yes` only together with its exact target.
  Native targets preserve harness, scope and applicable root requirements; AEE
  resource targets use the resource identity and the action's fixed scope.
- `authorization` — business authority, publication, Git/remote actions, security
  policy, mandatory controls; never satisfied by `--yes`, a prompt answer in
  non-interactive mode, or any environment variable. Fail-closed integrations
  (Paseo) and drift conflicts are refusals, not gates.

`--yes` never implies `--replace-existing`, `--experimental`, `--stopped-confirmed`,
`--owner-attested`, `mission override` or any root/scope selection, and has no
environment-variable equivalent.

### 3.3 Placement, inheritance, conflicts and validation

- [T] Global options are parsed anywhere before `--` (intermixed, as the current
  facade already does with `parse_intermixed_args`). Contextual options belong to
  the action that declares them; an undeclared option is a usage error (exit 2)
  with a suggestion. Options match exactly; prefix abbreviation is disabled
  (otherwise `--dir` could be read as `--directory`). Everything after `--` is passed through verbatim
  (e.g. `quota read --prefer-manual FILE -- codex`).
- [T] Inheritance: global options flow to delegated implementations as explicit
  structured parameters, never as environment mutations or implicit flags.
- [T] Conflicts (exit 2): `-q` with `-v`/`--debug`; `--json` with interactive-only
  actions (e.g. `quota statusline configure`); `-V` below root; repeated
  single-value options with different values. Not conflicts: `--yes` with
  `--non-interactive`, `--dry-run` with `--yes`.
- [T] Precedence: command-line > `AEE_*` environment > project configuration >
  defaults. No environment variable satisfies a gate. Model, reasoning effort and native permissions are never read or set
  through this chain.
- [T] Validation happens entirely before side effects: enumerations, durations,
  identifiers, absolute-path requirements (`--node`, `--store` for capture),
  symlinked-root refusal, JSON inputs against their schema, and existing
  cross-option rules (e.g. global scope requires harness and root, without
  project).

## 4. Output, exit codes and interaction

### 4.1 Streams

- [T] stdout carries only the command result (human text or one JSON document).
  stderr carries progress, warnings, deprecations, prompts and errors.
- [T] With `--json`, stdout always contains exactly one envelope, including on
  failure and usage errors; a human diagnostic still goes to stderr unless `-q`.
- [T] Human output is stable in meaning but not in layout; scripts use `--json`.
  Non-TTY output contains no ANSI, spinners or cursor control.
- [I] Output consumer closure (INT-09D5): if the stdout reader disappears (`EPIPE`, e.g.
  `aee help | head -1`), further stdout writes are dropped, without an unhandled error or stack
  trace. The result was not delivered: a would-be success exits 1 (`failed`) with one stderr line
  `aee: output not delivered: stdout was closed by its consumer (EPIPE)`; a non-zero result keeps
  its exit code (usage, refusal, interruption 130/143). A closed stderr is ignored. While stdout is
  open, exactly one `aee.cli/v1` envelope is still written with `--json`.
- [I] Unknown, unavailable, not applicable and zero stay distinct in both modes: JSON uses
  `null` plus a status/reason, and human text uses `unknown`/`unavailable (…)`, never
  `undefined` or `0`.

### 4.2 Versioned machine output

```json
{"schema": "aee.cli/v1", "command": "project.status", "ok": true,
 "exitCode": 0, "data": {"kind": "aee.project.status", "version": 1},
 "warnings": [], "next": [{"command": "aee project validate", "reason": "..."}],
 "error": null}
```

- [T] `error` = `{code, message, details}` with a stable symbolic `code`
  (`usage`, `refused`, `conflict`, `unavailable`, `failed`, `interrupted`).
- [T] Within a major schema, changes are additive. Field removal or meaning change
  requires a new `data.version` and the deprecation policy (section 7).
- [T] Streaming commands (`session wait --follow`, `workflow run --json`) emit
  NDJSON events (`schema: "aee.cli.event/v1"`) and finish with one envelope.
- [T] Legacy command forms keep their current raw JSON shapes unchanged; their
  deprecation notices go to stderr only.
- [I] `aee status` capability `qualified.record` paths are relative to the AEE source
  repository; `qualified.recordScope` (`source-repository` or `null`) states it, since a
  `user` distribution kit does not ship qualification records (additive, INT-09E D/E convergence).

### 4.3 Exit codes

| Code | Meaning | Existing source |
| --- | --- | --- |
| 0 | Success; requested outcome reached | [I] all routes |
| 1 | Operation failed (runtime error, failed check) | [I] all routes |
| 2 | Usage or argument validation error; nothing executed | [I] facade argparse only, and hook protocol fail-closed refusal (kept). Node routes and facade cross-option checks exit 1 today |
| 3 | Not granted or not reached: policy/admission refusal, missing confirmation in non-interactive mode, consent required, authorization required (never satisfiable through the v1.0 CLI), registration refusal (§6.1), wait deadline without terminal state, `workflow run` deadline (`interrupted`, reason `deadline`) | [I] `mission admit` refusal, `session wait` timeout |
| 4 | Conflict or integrity failure: managed-file drift, version/schema mismatch, corrupt snapshot | [T] (today exit 1) |
| 5 | Prerequisite unavailable: runtime, harness, installation or input missing | [T] (today exit 1) |
| 130 / 143 | Interrupted by SIGINT / terminated by SIGTERM (128 + signal) | [I] runner exits 130 for both signals; quota snapshot exits 1. 143 is [T] for canonical forms |

[T] Canonical command forms use this table. Legacy forms keep their current codes
until removed (section 7).

### 4.4 Prompts, suggestions and help

- [T] Prompts only on a TTY and never in `--json` mode; every `confirmation` or
  `consent` prompt has a non-interactive equivalent (explicit argument or `--yes`).
  `authorization` gates have none and exit 3 in non-interactive mode.
- [T] Unknown domain/action/option: up to three suggestions (edit distance ≤ 2)
  and, for legacy spellings, the canonical replacement. Results may include a
  `next` list (generalizing `mission status` and `claude-quota status`).
- [T] Help levels: `aee`, `aee -h`, `aee help` (domains and cross-domain
  commands); `aee <domain> -h`, `aee help <domain>`; `aee <domain> <action> -h`.
  Action help shows synopsis, arguments, contextual options, inherited global
  options (summarized), examples, exit codes and stability.

### 4.5 Completion and generated documentation

- [T] `aee completion bash|zsh|fish|powershell` prints a script to stdout,
  generated from the command registry (ADR 0005). AEE never edits shell startup
  files; help shows the user's installation line.
- [I] INT-09D5: `bash` (3.2+, macOS default) and `zsh` (via its own `bashcompinit`, the same
  generated tables) are implemented; install with `source <(aee completion zsh)`. Only implemented,
  non-hidden commands are offered (help still lists planned ones). `fish` and `powershell` return
  `unavailable` (exit 5) with a next action until implemented.
- [T] Completion values are static (registry enumerations, file paths). No
  completion path executes Node services, reads provider state or contacts the network.
- [T] Command reference, help text, completion scripts and the exit-code table are
  generated from the registry; a deterministic check fails CI when they drift.

### 4.6 Signals and interruption

- [I] Delegated routes replace the facade process (`execv`), so signals and exit
  codes reach the implementation directly.
- [T] First SIGINT/SIGTERM: stop admitting work, let the current atomic step finish
  or roll back, persist journal state, terminate children with a bounded grace
  period, exit 130/143. Second signal: immediate child termination.
- [T] Interruption never records success, never erases journals and never resets
  budgets. `session status` reports the interrupted state with one `next` action.
- [T] Mutating lifecycle writes are atomic per file and snapshot-backed; an
  interrupted apply leaves a recoverable state reported by `doctor`
  ([I] limitation: interrupted-write recovery is manual today).
- [T] `workflow run --timeout D` is the total elapsed execution deadline from
  command start, including admission, dispatch, child execution and any waiting.
  On expiry it follows the first-signal procedure, records the interruption with
  reason `deadline` in the journal and exits 3. It never retries, restarts or
  records success; `session status` reports the state and `session recover` /
  `session reconcile` apply unchanged. A signal before the deadline keeps 130/143.
- [R] Windows: map Ctrl+C/Ctrl+Break and process-tree termination explicitly;
  `execv` semantics differ there (ADR 0005).

## 5. Mapping from implemented commands

All legacy forms remain supported (section 7). In the left column, `aee` is the legacy
compatibility facade (`python3 aee`, `python3 scripts/aee.py`; INT-09B baseline); in the right
column it is the canonical Node CLI (the stable `aee` launcher since INT-09E.4, or
`node <kit>/cli/aee.mjs`).

| Implemented [I] | Canonical target [T] |
| --- | --- |
| `install --project P` / `install` | `aee -C P project init` |
| `install --global-harness H --global-root R` | `aee harness install H --root R` |
| `install … --migrate-from DIR` | `aee project init --migrate-from DIR` / `aee harness install H --root R --migrate-from DIR` |
| `install/update --dependencies none\|paseo\|effect\|both` | `aee integration prepare <same>` (pins only; Paseo stays disabled) |
| `install/update --config F`, `--interactive` | `aee project init\|update --config F`; interactive selection on TTY |
| `update` (project / global) | `aee project update` / `aee harness update H --root R` |
| `rollback` (project / global) | `aee project rollback` / `aee harness rollback H --root R` |
| `uninstall` (project / global) | `aee project remove` / `aee harness remove H --root R` |
| `status` | `aee project status`; cross-domain summary in `aee status` |
| `validate` | `aee project validate` / `aee harness validate` |
| `config` | `aee config show` |
| `version` | `aee --version` (`aee version` kept) |
| `doctor [--node] [--sdk-root]` | `aee doctor` (runtime section; options kept) |
| `claude-quota status\|preview\|enable\|disable\|decline [--yes]` | `aee quota statusline <same> --harness claude-code [--yes]` |
| `claude-quota --interactive` | `aee quota statusline configure` (TTY only) |
| `quota codex [--codex-bin]` | `aee quota read --harness codex [--codex-bin]` |
| `quota claude --store S` | `aee quota read --harness claude-code --store S` |
| `quota manual --file F` | `aee quota record --file F` (validate a manual observation) |
| `quota prefer-manual --file F -- codex\|claude …` | `aee quota read --prefer-manual F -- codex\|claude …` (passthrough tokens unchanged) |
| `quota claude-statusline`, `quota claude-capture` | hidden `aee quota statusline-hook`, `aee quota capture` |
| `mission begin\|admit\|freeze\|gate\|override\|status\|close` | unchanged |
| `mission doctor --project P` | `aee harness doctor` (native configuration) and `aee doctor`; `mission doctor` kept |
| `mission hook` (and direct `mission.mjs hook` registrations) | hidden `aee mission hook`; registered argv paths stay valid |
| `run PLAN.json [--budget] [--require-gates] [--recover-abandoned]` | `aee workflow run PLAN.json …` |
| `session status\|wait\|recover\|reconcile` | unchanged; `--timeout-ms N` → `--timeout Nms` |
| `help [mission\|run\|session\|quota]` | `aee help [domain [action]]` |
| `scripts/candidate.py`, `check-*.py` | maintainer tooling, outside the public CLI |
| *(none)* | `rules`, `permissions`, `agent` (including `agent profile`), `harness hook`, `budget`, `evidence`, `telemetry`, `integration`, `config get/set/diff`, `completion` — new |

Terminology: the public CLI says **harness resources**. [T] Installed paths
(`.aee/kit/`), manifests and existing hook/status-line argv keep their names
through 1.x; renaming them requires a migrated rollback-safe update.

## 6. `rules` and `permissions` (OPT-01 preservation)

The [OPT-01 policy](../security/opt-01-policy.md) remains authoritative. Rules are
advisory instructions; permissions are technical controls. The two domains never
share write paths, and neither changes model, effort or native approvals.

**Rules** [T]:

- Sources come from harness adapters: `AGENTS.md` and Codex configuration
  locations; `CLAUDE.md`, local and user-level Claude Code memory and imports;
  future harness mechanisms declared by their adapter. Scopes: `global`,
  `project`, `local`; `effective` is a derived view.
- `list`/`show` report *configured* rules (files on disk, with size, hash and
  imports). *Effective* rules are only those a harness evidences as loaded
  (native diagnostics or recorded session evidence); otherwise `unknown`, never inferred.
- `validate` checks syntax, broken imports and size thresholds; `diff` compares
  scopes or a backup; `audit` reports duplicate, conflicting, obsolete and
  oversized instructions with locations.
- `backup` writes private snapshots (project scope under `.aee/`; global scope in
  the AEE sidecar of the explicit `--root`). `restore SNAPSHOT` restores only a
  snapshot AEE took, is a `confirmation` gate (global scope: `consent`, explicit
  `--root` required), and is recorded as one rollback transaction. A difference
  between the current file and the snapshot does not prevent restoring (owner decision,
  INT-09C.3): the plan names each target with its current and snapshot fingerprints
  and intended change, confirmation covers exactly that plan, and the current bytes are
  backed up before writing. It refuses (exit 4) when a target or the snapshot changes
  after planning, when integrity checks fail or a path becomes unsafe; it never deletes
  a file created after the snapshot.
- `propose` writes a patch file for owner review. Apart from an explicit `restore`,
  AEE never writes user rule files.

**Permissions** [T]:

- `show` reports native permission/approval/sandbox configuration per harness and
  scope with precedence as the harness defines it; `explain ACTION` describes
  which native control governs an action.
- `check` compares configuration against mandatory baselines: least privilege,
  Git protections (no direct push to main, no force push or history rewrite
  without specific scope), Paseo fail-closed, approval boundaries.
- `diff` and `propose` produce reviewable proposals only. `permissions apply` is
  deferred beyond v1.0; any later design must be an `authorization` gate that never
  weakens a mandatory control.

### 6.1 Native hook and agent profile registration [T]

- `aee harness hook list|show` and `aee agent profile list|show` are read-only and
  report AEE-owned and foreign entries per harness and scope, with the native
  precedence that makes an entry effective, shadowed or overridden.
- `register` and `remove` are `consent` gates: explicit harness, scope and, for
  global scope, `--root`; `--dry-run` shows the exact native change. Each run is
  one rollback transaction with backups of the touched native files.
- `remove` deletes only AEE-owned entries recorded by a prior `register`. Drift in
  a touched file, a higher-precedence managed/policy setting, or an unsupported
  configuration refuses instead of overriding it: a collision or drift exits 4 (`conflict`); a refusal (policy, missing consent, higher-precedence managed setting) exits 3 (`refused`). Registration never
  weakens native permissions or disables fail-closed hook behavior; hook argv paths
  stay stable (section 7). [I] Today hook and profile registration are manual.

## 7. Compatibility, deprecation and migration

| Phase | Releases | Legacy forms |
| --- | --- | --- |
| Alias | 0.x (INT-09C onward) | Work silently; help and docs show canonical forms |
| Deprecated | 1.x | Work; one stderr deprecation notice per invocation (suppressed by `-q`), never on stdout |
| Removable | ≥ 2.0 | Only after one full minor-release deprecation period and a changelog entry |

- [T] Legacy forms keep their outputs, exit codes and options through 1.x.
  Hidden protocol commands and registered native argv paths are never removed
  without a migration that rewrites registrations through a reviewed, rollback-safe update.
- [T] Configuration `schemaVersion` and resource manifests migrate forward only
  through `update`, with a snapshot; downgrade is `rollback`.
- [T] Version compatibility window and schema-skew handling: see
  [distribution strategy](distribution-strategy.md#versions-and-channels).
- [R] Migration order: shared contracts and dispatcher skeleton (D0), domain
  services and aliases (C) with output/exit/signal layer (D), then runtime
  convergence (ADR 0005 option 3, in E) behind unchanged black-box tests.

## 8. INT-09D0 implementation clarifications

Implemented in [`cli/`](../cli/README.md). [registry.json](../cli/registry.json) is the
single normative source for the command inventory, the gate class of every mutation
and the legacy option inventory. Tests:
foundation tests (source archive: `tests/cli-foundation.test.mjs`).

- **Gate classes.** Every write carries one of `none`, `confirmation`, `consent`,
  `authorization` or `refused`. Argument-dependent rules are allowed, for example
  `integration enable paseo` → `refused` and `rules restore --scope global` →
  `consent`. `none` keeps existing no-prompt semantics, such as mission
  lifecycle records, journals and proposal files. A missing or unknown class
  fails registry validation. `mission override` is `authorization`.
- **Native consent targets.** Consent for native resources requires an explicit single `--harness` (or a
  harness argument) and a scope. The scope is either typed with `--scope` or
  fixed by an action that has a single scope (the `quota statusline` actions are
  `global`). `--root` is required for out-of-project writes, either always
  (`harness install/update/rollback/remove`, `quota statusline`) or for
  `--scope global`. A missing target is exit 2. `--root` must be absolute and
  must not itself be a symbolic link (exit 3). Services re-validate at apply
  time. `--claude-dir` is accepted as an alias of `--root` only on
  `quota statusline` actions. Legacy `claude-quota` default-directory consent is
  unchanged through 1.x.
- **AEE resource consent (D2.2).** `target.ownership: "aee"` selects one resource
  through `resource: {kind, argument|option}` and a fixed project scope. The
  selector is one exact `identifier` (1–200 ASCII letters/digits/dot/underscore/
  hyphen, starting with a letter/digit); wildcard and path selectors are refused.
  Domain services retain their narrower identifier validation. Native targets
  default to `ownership: "native"` for compatibility. Missing resource identity,
  ambiguous ownership or missing scope fails registry validation. Snapshot unpin
  is `aee config snapshots unpin ID --yes`: no artificial harness identity.
  Its gate binds the command, exact snapshot, fixed project scope and resolved
  project directory. It is an invocation-local decision, never reusable authority.
- **Authorization.** No `authorization` gate can be satisfied through the
  v1.0 CLI: not by `--yes`, a TTY prompt, an environment variable or
  `--dry-run`. Such commands exit 3 with an owner `next`. `refused` behaves the
  same way. No environment variable satisfies any gate. A TTY prompt can satisfy
  only a `confirmation` gate. `consent` requires `--yes` with the explicit target.
  Interactive consent flows (`quota statusline configure`) need a reviewed contract
  update before INT-09C implements them.
- **Abbreviations.** Prefix abbreviation is rejected for canonical forms only.
  Legacy facade forms keep argparse parsing, including its abbreviations, until
  they are removed.
- **Unimplemented commands.** A `planned` canonical command exits 5
  (`unavailable`) without invoking anything, and names its legacy form in
  `next` when one exists.

### Resource recovery and rollback contracts (INT-09D2.2)

Shared grammar and adapter interfaces are implemented and synthetically tested;
the following operational entries remain `planned` on the D branch until C.6D3
wires its canonical services. No combined C/D operational qualification is claimed.

```text
aee project recover --transaction ID --action revert|accept [--expected HASH] [--dry-run] [--yes]
aee config rollback --to ID [--key KEY] [--expected HASH] [--dry-run] [--yes]
aee config snapshots unpin ID [--dry-run] [--yes]
```

Recovery and transaction rollback additionally accept `--harness NAME --scope SCOPE`
for native resources. Both are explicit, even on dry-run; `effective` is not a
mutation scope. `--root` remains required for global scope, but the inspected C
transaction service supports only Claude Code project native files. The shared
adapter refuses other native harnesses/scopes and external roots. It never infers
scope from ambient configuration or migrates a legacy global sidecar.

Recovery plans one exact transaction with C's `planRecovery`, validates an
interrupted state, available outcome and complete precondition, then calls C's
`applyRecovery` with `outcome: action` and `expected: plan.precondition`.
`--expected` is an optional additional caller precondition; mismatch is exit 4.
C revalidates state and journals at apply, retaining drift/conflict evidence.
Unknown, missing or incomplete state blocks apply. A confirmation alone never
supplies native consent: the plan's stronger gate is rechecked after planning.

Dry-run calls no mutation service, supplies no mutation consent and never consumes
authorization. AEE configuration and native configuration remain distinct: a native
selection cannot authorize an AEE-only plan, and a native plan without explicit
harness/scope cannot apply. AEE key rollback remains C's configuration service;
snapshot selection, protected evidence, retention and lifecycle history stay there.
Confirmation, technical consent and business authorization remain separate.
- **Exit codes.**
  - Registration: refusal → 3, collision or drift → 4 (§6.1).
  - `workflow run` deadline: `interrupted` with reason `deadline` → 3,
    as in §4.6. Exit 124 is not used; changing it would require an owner
    contract decision.
  - Signals: SIGINT → 130 and SIGTERM → 143 for canonical forms.
  - Deadline enforcement and signal shutdown remain INT-09D work.
- **`--experimental`.** Accepted only on `integration enable`. It is required
  and permitted only for `effect`.
- **`--timeout`.** Restricted to `workflow run`, `session wait`, `quota read`,
  `doctor` and `harness doctor`. `--timeout-ms` (milliseconds) is accepted only
  on `session wait`.
- **Option forms.** Short options cannot be bundled (except `-vv`/`-vvv`) and
  cannot take attached values. `--opt=value` is accepted for long options.
- **Legacy option inventory.** It is recorded verbatim from the facade,
  `mission.mjs`, the runner and `quota-snapshot.mjs` usage strings, which are
  declared normative. A test checks it against those parsers.
- **Facade routing.**
  - Routed to Node: canonical-only first tokens and a root `-V`/`--version`.
  - Kept on the facade: legacy tokens (`status`, `doctor`, `help`, `version`,
    `config`, `mission`, `session`, `quota`, …) and bare `aee`. Their canonical
    meanings are reachable through `node cli/aee.mjs` until INT-09C/D switch the
    alias phase.

### INT-09D1 additions

- **Implemented.** `status`, `doctor` and `permissions show|check|diff|explain`
  ([services](../services/README.md)). `permissions explain` accepts a
  multi-word action, up to 4 tokens. `permissions propose` remains planned.
- **Failures with data.** A failure envelope may carry `data` when the result is
  a diagnostic report. `doctor` or `permissions check` with a failed check exits
  1, with `error.code` `failed`.
- **Output redaction.** All output is redacted by key and by text pattern. The
  guarantees and limitations are documented in the
  [CLI README](../cli/README.md#output-redaction-int-09d1).
- **Registry integrity.** Duplicate JSON object keys at any depth, and malformed
  JSON, fail registry loading (exit 4).

### INT-09D2 additions

- **Implemented.** `session status|wait|recover|reconcile`. `session list`
  remains planned (experimental). Exit codes follow the legacy forms: `wait`
  closed → 0, deadline with the session still active → 3 (`refused`), stopped in
  another state → 1. `recover` and `reconcile` refusals → 3. `--stopped-confirmed`
  and `--owner-attested` stay explicit owner attestations, never implied by `--yes`.
- **Signals.** SIGINT/SIGTERM and the deadline follow §4.6: bounded acknowledge,
  bounded termination of tracked children, a second signal forces termination,
  exactly one result, and 130/143/3 with `interrupted`. Unconfirmed termination
  is reported `unresolved` and blocks retry until reconciled. See
  [execution supervision](../cli/README.md#execution-supervision-int-09d2).
- **Deadlines.** The earliest deadline wins and is never extended. Recording the
  journal reason `deadline` for `workflow run` needs an orchestrator change
  (reserved for C/D arbitration).

### INT-09D3 additions

- **Implemented.** `evidence list|show|verify|provenance` (read-only), built on
  the existing provenance records and native mission records
  ([services](../services/README.md#evidence-int-09d3)).
- **`evidence verify [record] [--candidate REF]`.**
  - Reports integrity and applicability separately, plus a selective
    requalification summary.
  - Exit codes: a requested record with a closure fingerprint mismatch or a
    malformed record exits 4 (`conflict`). Applicability results exit 0.
  - An unknown or invalid record id exits 5 or 2.
- **Reuse rule.** Evidence reuse never satisfies the mandatory independent gates
  or the applicable structural checks.

### INT-09G.6 additions

- **Implemented.** `workflow plan SPEC.json [--dir MISSION] [--phase P]
  [--verification-plan PLAN.json] [--harness claude-code|codex]` (read-only, planning only):
  the INT-09G.2 decision (mode, reasons, role missions, gates, serialization) and its simulated
  measurement, with `budget` from the mission's recorded G.4 decisions (without `--dir`, a budget
  declared in the spec is accepted and reported as `budgetSource: declared in spec`, not derived), item `evidence` from
  `criteria` in a G.3 gate-view plan and inputs from verified G.1 `context` handoffs. With a
  harness, a fully delegated decision is projected to a `workflow run` plan (with each verified
  handoff's `context` binding, re-verified by the runner at consumption); direct and hybrid
  decisions report why they run natively. It dispatches, acquires and admits nothing. Registered under
  the planner's owner `INT-09G.2`; exposed by INT-09G.6.
- **Exit codes.** Invalid spec, derivation or tampered/expired handoff exit 2; a refused or
  unreadable admission record yields `stopped` and exits 3 with the decision.

### INT-09G.3 additions

- **Implemented.** `evidence plan --file MANIFEST [--gate-view]` (read-only):
  deterministic reusable/affected/missing/unknown evidence, required and avoided
  verification activities, planned versus executed activities and, outside the gate
  view, the acceptance decision ([services](../services/README.md#verification-planning-int-09g3)).
- **Exit codes.** Missing `--file`, unreadable or symbolic-link manifest, invalid JSON
  or schema exit 2 (`usage`). Classification results exit 0.
- **Reuse rule.** Unchanged: reuse never satisfies the mandatory independent gates or
  structural checks.

### INT-09D2.1 additions

- **Interruption envelope.** Structured interruption evidence (`handler`,
  `directChildren`, `descendants`, `reconciliation`), reported by handlers with
  `context.reportExecution`. Unknown descendant termination is never confirmed.
  See the [CLI README](../cli/README.md#structured-interruption-contract-int-09d21).
- **Registry `providerContact`.** Values `none`, `conditional` or `required`,
  where `required` holds if and only if `provider: true`. `mission begin`,
  `admit` and `close` are `conditional`, because they can run the mission's
  authorized snapshot command. This is capability classification only; it never
  authorizes or triggers an acquisition.
- **Deadline journal.** `workflow run` deadline aborts are journaled as
  `deadline`. The owner authorized the change to the provenance-pinned
  orchestrator; see
  INT-09D2.1 record (source archive: `qualification/int09d2-1.md`).

## 9. INT-09C reconciliation (C.6A, C.6B, C.6C)

INT-09C.1–C.5 application services are in [`core/services/`](../core/services/README.md)
and are qualified on fixtures only. INT-09C.6B wires the project, harness, config,
rules, integration, quota and budget commands through
[`services/adoption/`](../services/README.md) into the trusted handler table. The
[command-to-service mapping](../core/services/README.md#command-to-service-mapping-c6)
lists each INT-09C registry command, its wiring status and the gaps that remain.
INT-09C.6C wires these commands through
[`services/orchestration/`](../services/README.md):
- `agent list|show|validate` and `agent profile list|show|register|remove`;
- `workflow validate|show`;
- `mission status|begin|admit|gate|close`;
- `mission override`, which exits 3 at the `authorization` gate.

`workflow run`, `mission freeze` and `mission hook` stay `planned` for the reasons below.

Owner decisions:

1. **`quota statusline configure`** (option A): the explicit target (`--root` or
   `--claude-dir`) and `--yes` satisfy the registry `consent` gate before the existing
   TTY-only status line menu (`scripts/statusline.mjs`, Node since INT-09E.3.2) opens. The menu's own prompts only
   confirm further, and §8 is unchanged. Without a TTY the command is refused (exit 3).
   Under `--json` the parser rejects it as a usage error (exit 2).
2. **Prune preconditions** are enforced in the service, not only by CLI handlers.
   `applyPrune` refuses unless the newest journal is a committed apply (a committed
   rollback journal counts; a recovery record does not), refuses while a lock is held or a transaction is interrupted, and
   keeps pinned, incomplete and evidence snapshots.
3. **Retention** is read and set through `aee config` (`config get|set retention.keep`).
   Its storage stays `.aee/retention.json`; the default is five and the range 1–100.
   Setting it uses the `confirmation` gate of `config set`.
4. **Canonical forms for snapshots, rollback, recovery, pin, unpin and prune** must stay
   consistent with ADR 0005 and the existing registry. No registry entries exist for
   them, so they remain unwired. `project rollback` maps to the rc.1 whole-sidecar
   rollback. The services require:
   - rollback and recovery: `consent` when a target is under `.claude/`, otherwise
     `confirmation`; recovery `accept`, or a revert with nothing to restore, is always
     `confirmation`;
   - pin: `confirmation`;
   - unpin: `consent`.
5. **Single-key configuration rollback** remains outstanding [T].
6. **Rules restore** keeps the §6 contract: a confirmed exact plan bound to current and
   snapshot fingerprints, a recoverable backup of current content, and refusal if
   either changes after planning.
7. **Business authorization.** No CLI input satisfies an `authorization` gate.
   `mission override` always exits 3 (§8); owners use
   `orchestration/native/mission.mjs override`.

Other reconciled rules:

- **Engines.** The workflow service requires the `programmatic` engine explicitly.
  Effect is experimental and not reachable through the CLI. Paseo is disabled and
  fail-closed (`integration enable paseo` is `refused`).
- **Admission vocabulary.** Six distinct kinds:
  - *advisory admission*: `budget check` and `mission admit --dry-run`, never recorded;
  - *recorded native admission*: `mission admit` appends a decision, and a refusal exits
    3 and is mandatory for its phase;
  - *enforcement*: `admissionMode` reports `advisory`, `hook-configured` (Claude Code
    subagent launches only, activation unknown) or `unknown`;
  - *business authorization*: `mission override`, never satisfiable through the CLI;
  - *technical consent*: `agent profile` and `harness hook` writes;
  - *owner confirmation*: AEE-local project writes.

  A failed snapshot acquisition is recorded as a refusal (missing current snapshot), with
  the acquisition error in the decision row's `observation`, and never as an admission.
  `mission close --admit` records its closure admission with the same tracked
  acquisition. A failed acquisition at close reports quota `unavailable`, never
  `not-requested`.
- **Restricted until coordinated with INT-09D.**
  - `workflow run` stays `planned`; the legacy `run PLAN.json` stays available.
    - The runner terminates its native harness process groups itself and observes only
      each leader's exit.
    - On a stop, the D2 dispatcher replaces the handler result, so it cannot disclose
      unobserved group descendants. An interrupted run could therefore report
      `termination: confirmed` with nothing to qualify it.
    - Required D change: a way for the handler to contribute descendant or termination
      evidence to the interrupt envelope, or a `termination` value for "in-process
      stopped, runner-managed descendants unobserved".
  - `mission freeze` stays `planned`; the legacy `mission freeze` stays available.
    `orchestration/native/mission.mjs` spawns `git` and `check-applicable.py` internally
    without exposing the children for tracking.
  - `mission hook` stays the registered native argv entry point.
- **Trusted in-process inputs.** `adapters`, `activity`, `sdkRoot` and
  `ownerAuthorized` are never populated from CLI input. `confirmed` and `consent` are
  derived only from the dispatcher's gate result.
- **`config set`.** Only `retention.keep` is applied. Other keys return their validated
  plan with `--dry-run`; without it they exit 5, because the apply step is outstanding.
- **Quota.** Observations that are `missing` or `unavailable` exit 5. They stay
  distinct from invalid input (2), execution failure (1) and admission refusal
  (`budget check`, 3). Percentages are never converted into tokens or money.
- **INT-09D2 restrictions for C wiring.**
  - Forward `context.signal` to services.
  - Bound child timeouts by `context.deadline`, which the dispatcher resolves with
    `resolveDeadline` (earliest wins, never extended).
  - Track processes only within qualified ownership boundaries. C never uses
    process-group tracking: the residual ownership race is unresolved (owner
    restriction). This supersedes, for INT-09C, step 3 of the
    [workflow deadline and cancellation contract](../cli/README.md) until a corrected
    termination contract is accepted.
  - The C services spawn non-detached child processes asynchronously, each with its
    existing timeout (as of INT-09E.3.2, the lifecycle and the non-interactive status line
    actions run in process instead, see the
    [distribution strategy](distribution-strategy.md#python-responsibilities-and-node-consolidation-int-09e2-e3)):
    - historically, the Python lifecycle (`scripts/aee.py` install, update and rollback), now in process;
    - the quota snapshot command `quota-snapshot.mjs codex`, which starts the Codex
      app-server;
    - historically, the Python `claude-quota` status line service; now only the interactive
      menu (`scripts/statusline.mjs`) is a tracked child;
    - since C.6C, the owner's budget snapshot command for `mission begin|admit|close`
      (acquired by the C service, then passed to the native helper, which spawns nothing
      for it) and for the workflow runner budget.

    The handlers register each such child with `context.track(child)`. `budget check`
    spawns nothing. The native adapters' detached harness processes stay under the
    runner's own termination.
  - On an interrupted `quota read --harness codex`, the envelope's `termination` covers
    the tracked acquisition child only (INT-09D2-R1 definition). The Codex app-server it
    started is stopped by `quota-snapshot.mjs` itself and is not independently observed
    by the CLI; disclosing that in the interrupt envelope needs D support.
  - Termination of any descendant, including the Codex app-server, stays `unresolved`
    unless effective termination is established, and is never claimed as cleaned up.
    An orphan-group warning is not evidence of successful cleanup.
  - Uncertain execution is reconciled before any resume; `resumeWorkflow` refuses
    unreconciled plan executions.
  - **Deadline journal mapping (coordinated C/D change, not made here).**
    - Required change: in `orchestration/programmatic/src/orchestrator.js`, the closure's
      `run.stopReason` maps only the runner's own `AEE_TIMEOUT` to `timeout`. Any external
      abort becomes `cancel-requested`. The change maps the D2 dispatcher's deadline abort
      reason (`signal.reason.reason === 'deadline'`) to `deadline`.
    - Affected provenance: the orchestrator's provenance hashes. A new evolution record is
      needed in `qualification/` and in the record list of `scripts/check-integration.py`.
    - Affected evidence: closure records and fingerprints.
    - Targeted verification: `budget-gate`, `runner-recovery`, `integration`,
      `session-*` and `cli-session` tests, plus a deadline-run regression.
    - Dependent capability: `workflow run` (with `--timeout` and deadline-classified
      interruption).
  - **Registry classification.** `mission begin|admit|close` are `provider: false`, but
    the owner's snapshot command may contact a provider (for example Codex). The
    classification needs review (D0 registry).

### INT-09C.6D1 additions (multi-harness and project lifecycle)

Wired through the rc.1 lifecycle (`scripts/aee.py` at the time; `core/services/lifecycle.mjs`
in process since INT-09E.3). Each plan is the lifecycle's own `--dry-run`, and each apply is the
same command (originally run as a tracked, asynchronous child):
- `project update|remove`;
- `harness install|update|rollback|remove|status|validate HARNESS --root ROOT`.

| Capability | Claude Code | Codex |
| --- | --- | --- |
| Global AEE sidecar (`harness install\|update\|rollback\|remove\|status\|validate`, explicit `--root`) | supported | supported |
| Project registration and lifecycle (`project init\|update\|rollback\|remove`) | supported | supported (harness-neutral sidecar) |
| Native profile and hook registration, project scope | supported (`.claude/agents/aee-<role>.md`, `.claude/settings.local.json`) | unsupported: placement depends on the installed Codex version and is not qualified (`harness-unsupported`) |
| Native registration, global scope | unsupported: the documented contract is project scope; no global hooks (`scope-unsupported`) | unsupported |
| Effective activation | `unknown` | `unknown` |

- **Project update** refreshes only manifest-listed AEE resources and keeps the current
  configuration unless `--config FILE` is given. The plan binds the file's content.
  History, the ownership ledger, journals, rules backups and user files are kept.
  Managed-file drift refuses (exit 4).
- **Project remove** runs rc.1 `uninstall`. It deletes only manifest-listed AEE files and
  keeps history, the ownership ledger, transaction journals, rules backups, mission state
  and every other file. It never deletes the project directory or native settings. It is
  refused (`owned-registrations-present`, exit 3) while the ledger still records AEE-owned
  native registrations; remove those first with `harness hook remove` or `agent profile
  remove`. A drifted or duplicate owned entry cannot be removed by AEE: first restore its
  recorded bytes, or clean it up manually so that it becomes `missing` (then `remove`
  forgets it).
- **Global operations** require the harness argument, `--root` (absolute, not a symbolic
  link) and `--yes`. The registry `consent` gate is checked by the dispatcher, and the
  service re-checks the harness and root. Another harness's sidecar in the same root is a
  conflict (exit 4). So is a root holding INT-09C project state (ownership ledger,
  journals, lock, rules snapshots, pins or retention): `project-sidecar`, exit 4, use the
  project commands. Global sidecars carry no C ledger or journals, so no AEE lock is taken
  there. A failure after the lifecycle child started exits 1 (rc.1 apply is not atomic).
  Success is verified against the expected sidecar state.
- **`--adopt`** (new registry option, on `harness hook register` and `agent profile
  register`) records ownership of a compatible manual entry. It writes only the ledger and
  never edits native files or takes over an incompatible entry.
- **`--replace-existing`** binds to the unowned entry's fingerprint observed when the
  applying command plans, not to an earlier `--dry-run`. The transaction re-verifies it under its lock (`stale-plan` otherwise)
  and backs up the replaced bytes in its journal. Neither option is implied by `--yes`.
- **Activation.** Registration and configuration never prove that a running harness loaded
  a resource. The minimal C.6E qualification is one live Claude Code session per
  registered resource:
  - for the hook, a transcript-verified PreToolUse observation (`mission close`
    `hookObservations`);
  - for profiles, the native agent listing.

  For Codex it first needs a documented native placement.

### INT-09C.6D2 additions (configuration, snapshots, rollback and rules)

Command forms, reconciled with ADR 0005: nouns and verbs, at most three tokens, with a
third token only for a domain that manages several resources:
- `config set KEY VALUE` and `config diff`;
- `config rollback --to ID [--key KEY]`;
- `config snapshots list|pin|prune`;
- `rules diff SNAPSHOT`;
- `rules propose SOURCE SECTION --file FILE`.

No new top-level domain. Snapshots are the C transaction journals of the project
sidecar, kept with the configuration that governs their retention.

- **`config set`** applies explicit keys through the single configuration writer (rc.1
  `update --config` under the AEE lock, history snapshot kept, result verified).
  - It never persists CLI or environment overrides.
  - It refuses `version-skew` (exit 4) when the installed kit differs from this
    distribution; use `project update`.
  - `retention.keep` keeps its own storage.
- **`config diff`** is read-only. Per key it reports the default, the project value, the
  effective value and its source, plus `retention.keep`. Values are AEE enums and
  booleans.
- **`config rollback --to ID`** rolls back one committed C transaction, using the
  existing journal integrity, current-state fingerprint and backup safeguards.
  - Whole rc.1 lifecycle snapshots are refused, with `next: aee project rollback`.
  - A transaction that changed native harness files (`.claude/`) needs explicit
    harness and scope consent. Resolved in C.6D3 through the INT-09D2.2 contract (see
    below); the C.6D2 `consent-form-required` refusal is superseded.
- **`config rollback --key KEY --to snapshot-ID`** reads the key from an
  integrity-verified rc.1 lifecycle snapshot and applies it as an ordinary change to the
  current configuration. Every other key is unchanged, and the result is validated
  before any write. `retention.keep` is not versioned there and is refused.
- **`config snapshots list`** is read-only: transaction journals (state, protection,
  pins), retention, the lock, interrupted transactions, and the rc.1 lifecycle history in
  chronological order, with the `previous` pointer and integrity (`verified`, `failed`
  when hashes differ, or `incompatible` when hashes are intact but the configuration is
  invalid for this version). The history is read-only and never pinned or pruned.
- **`config snapshots pin ID`** requires `confirmation`. **`config snapshots prune`**
  requires `confirmation` and keeps the service-layer recorded-apply precondition and all
  protections.
- `config snapshots unpin` and the recovery form were unresolved in C.6D2. INT-09D2.2
  defined their shared contracts (an exact AEE resource consent target, and
  `project recover`); C.6D3 wires them (see below).
- **`rules diff SNAPSHOT`** is read-only. **`rules propose SOURCE SECTION --file FILE`**
  writes only a proposal under `.aee/rules/proposals/` and never edits the rule file;
  `--dry-run` writes nothing and `--output` is refused. Rule restoration keeps the §6
  contract.
- **Scope safeguards (C.6D1 carry-forward).**
  - `ROOT/.aee` that is a regular file, a symbolic link or unmanaged is refused
    (`root-sidecar-invalid`, exit 4) before any rc.1 call.
  - Canonical `harness install` writes a global-scope marker (`.aee/global-scope.json`).
    Global `update|rollback|remove`, and `install` into an existing sidecar, require that
    marker for the same harness. Otherwise they are refused (`scope-unverified`), so an
    unmarked project sidecar is never treated as global.
  - Global sidecars created by the legacy form stay managed by the legacy
    `--global-harness` form.
  - Project-side commands refuse a marked global root (`global-sidecar`, exit 4). The
    refusal sits in the AEE lock, which every C project mutation takes: configuration,
    retention, pins, prune, rollback, rules, registrations, integrations and project
    lifecycle. Plans and dry runs of `config set`, integrations and registrations refuse
    too.
  - If install succeeds but the marker write fails (`marker-failed`, exit 4), the sidecar
    stays manageable only through the legacy form.
  - Residual: global sidecars created by the legacy form carry no marker, so project-side
    commands run inside such a root are not refused. The canonical global commands still
    refuse to manage it (`scope-unverified`).
  - `--replace-existing` binds to the fingerprint observed by the applying command, never
    to an earlier dry run.
  - Global rc.1 operations take no AEE lock and keep no C journal. Concurrent global
    operations on one root are not serialized by AEE, and their recovery is rc.1
    `rollback` (single `previous` pointer).

### INT-09C.6D3 additions (C/D convergence)

Merges main `06ae9e7` (INT-09D2.1, D2.2, D3, D4.1) and wires the remaining operational
entries on the accepted contracts. C services are reused unchanged in their engines; no
execution, consent, recovery or orchestration mechanism is duplicated.

- **`workflow run PLAN`** (INT-09D2.1):
  - always runs the `programmatic` engine, selected explicitly. Effect stays
    programmatic-API only and experimental; Paseo stays disabled and fail-closed;
  - forwards `context.signal`, so a dispatcher deadline (`--timeout`, earliest wins) is
    journaled by the runner as `run.stopReason: deadline`;
  - tracks the runner's budget snapshot child with `context.track(child)`;
  - before running, reports through `context.reportExecution`:
    - descendants `unobserved` at the boundary `programmatic runner native sessions`,
      because the runner stops its harness process groups itself and observes only each
      leader exit;
    - a required reconciliation (`aee session status`).

    An interrupted run therefore never reports `termination: confirmed`. The
    dispatcher's `transitionEvidence` remains the only transition rule;
  - only a verified completion (closure closed) exits 0. `completed-unverified` and
    `failed` exit 1; `refused` and `blocked` exit 3;
  - `--dry-run` is the read-only `prepareWorkflow` readiness and launches nothing;
  - unreconciled executions of the plan still block a run (`runMission`).
- **`mission freeze --dir DIR`**:
  - **Tracked mode in the native helper.** The helper gains optional direct-child
    tracking: `git` and `check-applicable.py` are handed to `context.track`, bounded and
    cancellable. The validation snapshot is acquired by the same tracked child path as
    `mission admit`, only after a ready candidate record (legacy order): a refused or
    failed freeze never runs the snapshot command. A failed acquisition is recorded as a
    refusal with its observation.
  - **Host projects (INT-09E E-18).** `--check FILE` selects the `-C` project root (the Git top
    level, distinct from the AEE program) and runs the declared, committed JavaScript check with
    the current Node; refusals (root, path, symbolic link, untracked or changed check, dirty
    candidate, other project or check for the mission) exit 3 before any record.
  - **Commit candidates only.** Tracked mode binds commit candidates (the clean HEAD) only,
    because the content binding of a worktree candidate spawns untracked children. That
    form stays with the legacy helper.
  - **Interruption.** An interrupted or timed-out check records nothing (it is not a
    permanent candidate failure). The handler reports unobserved descendants and a
    required reconciliation (`aee mission status --dir DIR`).
  - **Candidate root.** The kit checkout, as with the legacy form.
  - **Registry.** `providerContact: conditional`.
- **`project recover --transaction ID --action revert|accept`**:
  - the D2.2 `createRecoveryHandler`, bound statically to C's `planRecovery` and
    `applyRecovery`;
  - native reverts need `--harness claude-code --scope project`, including dry runs.
    `accept` and reverts of AEE-owned files need confirmation.
- **`config rollback --to TRANSACTION`**:
  - `authorizeResourcePlan` runs on every ready plan before `applyRollback`, which
    receives its `expected`, `confirmed` and optional `consent` for the same directory and
    transaction;
  - native files need exactly `--harness claude-code --scope project`, including dry
    runs. Other harnesses, scopes and `--root` are refused. Native selection on an
    AEE-owned plan conflicts (4), and `--expected` mismatch conflicts (4);
  - `--key` with `--harness`, `--scope` or `--root` is a usage error. Key rollback and the
    lifecycle-snapshot restriction are unchanged.
- **`config snapshots unpin ID`**:
  - `snapshotUnpinInput` with the exact AEE project resource target, and `consent` through
    `--yes`;
  - the dry run uses the read-only `listSnapshots` and never calls `setPin`. It reports the
    protection that remains (`incomplete`, `evidence`, `unreadable`,
    `recovery-evidence`), because unpin removes the pin only.
- **Global sidecars.** `planRollback`, `applyRollback`, `planRecovery`, `applyRecovery` and
  `setPin` refuse a sidecar carrying `global-scope.json` (`global-sidecar`) before any
  journal is read or plan is built, and the unpin and pin dry runs do the same. Nothing
  is migrated, no marker is created and no scope is inferred.
  - Exit codes: through the shared recovery adapter the refusal exits 3; through
    `config rollback` it exits 4 (conflict).
  - Residual: global sidecars created by the legacy form carry no marker and remain
    indistinguishable from a project sidecar. INT-09C.6E.2 restricts them operationally
    (see below).

### INT-09C.6E.2: legacy global sidecars (operational restriction)

- **Finding: no reliable identification.** rc.1 persists no scope:
  - a legacy global install writes the same `config.json` (only `harness` fixed to the
    selected harness) and manifest as a project install;
  - the scope appears only in the lifecycle's printed output (`scripts/aee.py`, `payload`,
    `manifest`, `scope=` in the plan output);
  - a project whose `harness` is `codex` or `claude-code` is byte-equivalent.

  AEE therefore infers nothing from directory names, location, harness or the absence of
  registrations, and creates no marker.
- **Existing protection.** Canonical `harness update|rollback|remove`, and `harness
  install` into an existing sidecar, refuse an unmarked sidecar (`scope-unverified`), so
  they never adopt a legacy global sidecar. Project-side commands cannot tell one apart.
  For example, `aee project rollback` run inside a legacy global root restores that
  sidecar's previous snapshot.
- **No conversion path.** After legacy `uninstall` the sidecar is `uninstalled`, not
  `absent`, so canonical `harness install` still refuses it. Converting a legacy global
  sidecar would need either deleting `ROOT/.aee` (destructive, not offered) or an explicit
  adoption operation (a new ownership contract: owner decision, not implemented).
- **Restriction**, the supported daily procedure:
  1. A sidecar under a harness configuration root without `.aee/global-scope.json` is a
     legacy global sidecar. Manage it only with the legacy form: `python3 scripts/aee.py
     install|update|rollback|uninstall --global-harness H --global-root ROOT` (optional facade) or,
     since INT-09E.3 without Python, `node scripts/lifecycle.mjs` with the same arguments; both check
     the stored harness.
  2. Never run project-scope `aee` commands (`project`, `config`, `rules`, `integration`,
     `harness hook`, `agent profile`, `workflow`) with the working directory or `-C` at a
     harness configuration root. Run them from project directories only.
  3. Create new global sidecars only with canonical `aee harness install H --root ROOT`,
     which writes the marker. Project-side commands then refuse that root.
  4. If a project command was run on a legacy global root by mistake, restore it with the
     legacy `rollback --global-harness H --global-root ROOT`, after a `--dry-run`. C state
     files left in it (for example `transactions/`) keep the canonical global commands
     refused (`project-sidecar`).

## G.4.5 exact-plan owner control

The experimental `governance policy|plan|apply|config` routes share the existing budget gate, native mission lock and configuration transaction. `governance apply` requires either explicit owner attestation of the exact bound plan or prior bounded adaptive authority; `--yes` and technical execution approval do not supply it. This reviewed service-level owner path does not change the generic authorization gate or other commands. See [policy, time and maintenance semantics](budget-owner-control.md).
