# Changelog

User-facing changes are recorded here. Release candidates are not stable releases.

## 0.1.0-rc.3 — 2026-12-31

### Changed

- Preserve binary evidence hashes and full-tree proof applicability; retain exact private
  sandbox probes and refuse missing or ambiguous protected-root observations.
- Correct completion directory operands and whitespace paths, conditional help and
  diagnostic password masking; bound acquisition pipes inherited by orphaned children.
- Add owner-attested generation maintenance, inspectable quarantine audit chains and
  conservative lock recovery. Calibration of phase reserves is explicit and opt-in.
- Validate reference/title documentation links and conservative runtime loader closure;
  synchronize signal-test readiness and bound-context acceptance checks.
- Bind stable project identities and explicit relocation rebinds without changing accepted
  generation keys; refuse ambiguous mixed legacy native-home sidecars.
- Expose optional consent-preserving telemetry status/declaration and a generated CLI
  reference with drift checks. Link technical evidence prospectively without transferring gates.
- Report malformed provenance/candidate inputs without Python tracebacks; qualify combined
  dispatcher/recovery engine behavior with exact resource and consent checks.
- Keep earlier release-candidate archives distinct.

### Fixed

- Correct the integrated test fixture to expose a trusted Git path on Linux without weakening runtime security checks (`5f89f7d`).

### Qualification

- INT-09Z final candidate `851ba45`: 811 Node.js and 94 Python tests passed, with 145 additional targeted checks.
- Three autonomous mission resumptions demonstrated within the qualified local scope.
- Deterministic GitHub CI passed after the fixture correction; this does not establish full Linux operational support.
- Operational qualification remains scoped to macOS arm64. Real global installation and daily adoption remain separate steps.

## 0.1.0-rc.2 — 2026-12-30

Qualified locally; tagged retrospectively on 2026-12-31. No GitHub Release was published.

### Added

- INT-09Z (convergence of three qualified branches, not released): budget and quota hardening (segmented
  per-window accounting, renewal contract v2 with automatic reconciliation, continuity contracts 2/3, local
  inter-mission account registry activated per provider by the owner, `aee quota account` management,
  owner-adjustable corrections and manual recovery); hook-to-mission designation (`orchestration/native/mission.mjs select`,
  owner lock recovery); six mission metrics and Z33b frozen-evidence reuse; diagnostics redaction, process-group
  ownership and runner sandbox gate fixes; test-state isolation (`node --test` never reaches the default AEE
  state); legacy global sidecar refusal and `aee harness adopt|unadopt`; no source-only links in the user
  archive and licence evidence; Codex hardening (native approved quota recovery, privileged environment
  allowlist, generation publication/recovery binding, qualified CLI version pin, verified host-check entry
  bytes). Convergence fix: renewal keeps a contract-tolerated window continuous during a real reset of
  another window. The real account registry stays inactive by default. See
  [glossary](docs/glossary.md) for identifiers.

### Changed

- Converged INT-09Z candidate with B9 integrity checks at freeze, gates and closure:
  compare raw worktree bytes with Git objects, reject malformed bindings, and avoid
  reading descendants through stable symbolic-link parents. Historical evidence
  discovery and independent gates are preserved. Same-privilege filesystem races
  remain outside the isolation guarantee.
- Distinct release identity and SBOM for local user/source archives and migration
  qualification. No publication, real global installation or account-registry activation.

## 0.1.0-rc.1 — 2026-12-29

Qualified locally; tagged retrospectively on 2026-12-31. No GitHub Release was published.

### Added

- INT-09E.7: local daily-use release candidate for macOS arm64. Initial SBOM
  (`distribution/sbom.cdx.json`, CycloneDX 1.5, shipped in both archives: Node.js prerequisite and
  optional externals, no bundled third-party code); documented support scope and limits, reproducible
  user and source archives from the release commit, install/update/rollback/removal procedures.
  At initial qualification, no tag, package or remote release existed.
- INT-09E E-19-R4: sandboxed Codex missions run in private input-only copies; exact output bytes are
  received into protected receipts and published as protected Git generations (one reference updated
  by compare-and-swap, no commit, owner checkout never written) that later missions read pinned.
  Owner commands `workflow generations`, `workflow publish` and `workflow export` (binary Git patch for
  explicit owner application). A run refuses before launch if another writer published a generation
  since it built its data view; an accepted isolated run binds the project trust set. Real Codex
  qualification from the user archive passed; accepted with independent gates and native closure
  (`2c7b4ca`).

- INT-09E.1: reproducible local release archive (`scripts/build-archive.py`) and its
  [distribution contract](docs/distribution-strategy.md#release-archive-contract-int-09e1-e2).
  Nothing is published.
- INT-09E.1-R1: strict archive verification (mandatory embedded inventory, exact
  layout, uniform metadata) and release builds refused from a modified working tree.
- INT-09E.2: `user` distribution profile (160 of 281 files) derived from the single
  inventory, byte-stream conformance by canonical reconstruction, staged publication,
  per-segment private exclusion and name policy. At this stage, Python was still a user prerequisite; later INT-09E steps removed it from the canonical user runtime.
- INT-09E E-19: a native Codex mission may declare `executionConfig: {"sandbox":"workspace-write"}`, run only
  with `workflow run --authorize-codex-sandbox workspace-write` and a `--journal-dir` outside the project;
  critical state writable by the sandbox is refused, the native sandbox is probed before generation and only
  declared outputs produced by the run are accepted. Host structural checks no longer inherit `NODE_OPTIONS`;
  bases without shared history are refused before the check.
- INT-09E E-18: `aee -C PROJECT mission freeze --check FILE` freezes a host Git project from the
  installed program with the project's own declared, committed JavaScript check (run by Node, identity
  recorded, candidate and check re-verified); gates and native closure then complete normally.
- INT-09E/G convergence: the qualified INT-09G foundation (context packets, delegation and evidence planning,
  budget governance and owner control) ships in the user archive; maintainer measurement scripts stay in the
  source distribution; the provenance check accepts a fork of two qualified evolutions only when an explicit
  convergence record names both parents.
- INT-09E.6.1: status line removal guard limited to global Claude Code roots and conservative on symbolic-link
  settings; missing or moved Node reported with an explicit re-enable step; program identity from the embedded
  inventory; native-settings conflicts exit 4; configuration `schemaVersion: 1.0` refused on the read side too;
  facade checks Python 3.11+; integrated test reinforced (rollback, identifiable capture, semantic settings
  restoration, budget refusal) and covers the distributed facade.
- INT-09E.6: integrated qualification of the distributed user archive on macOS (installation, harness
  adoption, operations, maintenance, Claude status line) in `tests/integrated_test.py`; consolidated register
  of INT-09E reserves in `qualification/int09e6.md` (source archive).
- INT-09E.5: the Claude status line capture is always the harness kit's (`<claude-dir>/.aee/kit`), never a
  program version directory: enabling from an extracted program without the Claude Code harness resources
  is refused, removing or rolling back those resources while the status line uses them is refused, and
  `status` reports a registered script that no longer exists. Dependencies are documented by category;
  the installation guide states the archive's local provenance, maintainer prerequisites and qualified
  platforms.
- INT-09E.4: stable `aee` launcher (`bin/aee`, linked into a `PATH` directory by the owner; same-process
  canonical CLI, real kit resolved through the link, `aee --version --json` reports `data.kit.root`);
  user archive ships it executable; program update and rollback are link operations that leave
  project and harness resources untouched; doctor points the Effect probe to the Node script;
  documentation guard accepts only explicit legacy markers.
- INT-09E.3.2-R1: underflow and negative float zero refused in Claude settings; strict UTF-8 for
  higher-precedence settings; facade entries defer signals until the write completes (exit 130/143);
  Node-only documentation aligned, with a guard against stale Python claims.
- INT-09E.3.2: Claude status line configuration runs in Node (`core/services/statusline.mjs`);
  Node.js 22+ is the only AEE runtime prerequisite of supported canonical user paths. The facade
  forwards normalized options; configuration `schemaVersion: 1.0` is refused again (rc.1 contract);
  defaults and pins have a single source; `doctor` treats a missing `python3` as optional.
  Claude settings that cannot be preserved exactly (invalid UTF-8, unrepresentable numbers) are
  refused without writing.
- INT-09E.3: project/harness lifecycle and configuration apply run in Node
  (`core/services/lifecycle.mjs`, `scripts/lifecycle.mjs`); no Python needed for them. Python
  remains required only for Claude status line configuration and legacy `python3 aee` forms.
  Build cleanup covers partial creation and `mkdtemp` failures; bidi/invisible format
  characters and lone surrogates refused in names; `freeze` refuses a symlinked check script.
- INT-09E D/E convergence: INT-09D merged; D runtime in the `user` profile;
  `aee status` `qualified.recordScope`; `mission freeze` refuses as unavailable from a kit
  without repository checks, before any candidate record.
- INT-09E.2-R1: Unicode `Cc` names refused, bounded verification inflate, cleanup limited
  to directories the build created, shipped maintainer references classified.
- INT-09C.6E: [French daily-use guide](docs/fr/utilisation-quotidienne.md) and
  qualification record (source archive: `qualification/int09c6e.md`).
  - Live-qualified: Claude Code profile and hook registration, discovery, invocation
    and use, plus two live workflows.
  - Codex: one admitted native read-only check using the AIDD `05-review` skill.
  - Not qualified: Codex runner execution and a full AIDD workflow.
  - The original Codex mission remains blocked (process violation recorded).

  INT-09C accepted with documented operational restrictions.

- INT-09C.6E.2: documents an operational restriction for legacy global sidecars. rc.1
  persists no scope, so they cannot be identified reliably: manage them with the legacy
  form only, and never run project commands from a harness configuration root. No code
  change, migration or marker creation. An explicit adoption operation awaits an owner
  decision.

- INT-09C.6D3: C/D convergence.
  - Merges main `06ae9e7` (INT-09D2.1, D2.2, D3 and D4.1) into the C branch.
  - `workflow run` and `mission freeze` follow the D2.1 execution contract:
    signal, earliest deadline, handler-reported unobserved descendants and required
    reconciliation. `mission freeze` gains a tracked mode in the native helper, limited
    to commit candidates.
  - `project recover`, native `config rollback` and `config snapshots unpin` use the
    D2.2 shared resource contracts on the existing C recovery service.
  - Recovery, transaction rollback and pin changes refuse a marked global sidecar
    before planning.

  Fixture-qualified: a local stub `codex` on an isolated PATH, with no provider
  contact.

- INT-09C.6D2:
  - commands: `config set` (all keys, applied through the rc.1 writer), `config
    diff`, `config rollback --to ID [--key KEY]`, `config snapshots list|pin|prune`,
    `rules diff SNAPSHOT` and `rules propose SOURCE SECTION --file FILE`;
  - single-key rollback that leaves every other key unchanged;
  - scope safeguards: a structured refusal for an invalid `ROOT/.aee`, and a
    global-scope marker so that global commands never target an unmarked project
    sidecar.

  `config snapshots unpin`, the recovery forms and the rollback of native-file
  journals await owner decisions. Fixture-qualified.

- INT-09C.6D1: canonical `project update|remove` and global `harness
  install|update|rollback|remove|status|validate` (Claude Code and Codex, explicit
  `--root`), through the rc.1 lifecycle as tracked children. Project removal keeps
  history and evidence and is refused while AEE owns native registrations. Global commands
  refuse roots holding project state. `--adopt` and `--replace-existing` (bound to the
  fingerprint observed at run time, with a journal backup) are added for hook and agent profile
  registration. Codex native registration and global-scope native registration stay
  explicitly unsupported. Fixture-qualified.

- INT-09C.6C: canonical `agent list|show|validate`, `agent profile
  list|show|register|remove`, `workflow validate|show` and `mission
  status|begin|admit|gate|close`, plus a fail-closed `mission override`. Budget
  snapshot acquisition is a tracked child. `workflow run` and `mission freeze` stay
  planned pending INT-09D coordination. Fixture-qualified.

- INT-09C.6B: canonical `project status|validate|init|rollback`, `harness list`,
  `harness hook list|show|register|remove`, `rules list|show|validate|audit|backup|restore`,
  `config show|get|validate|set` (`set` applies `retention.keep`), `integration
  list|status|prepare|enable|disable`, `quota read|record|status`, `quota statusline
  status|preview|enable|disable|decline|configure` and `budget show|validate|check`,
  wired to the INT-09C services. Fixture-qualified. The lifecycle children are now
  asynchronous and tracked, and prune runs only after a recorded apply.

- INT-09C.1–C.5: [application services](core/services/README.md) for
  project, configuration, harness registration, rules, transactions and recovery,
  integrations, quota, budget, agents, workflows and missions. Fixture-qualified;
  not yet wired to canonical commands (each still reports `unavailable`).

- INT-09D2.1:
  - structured interruption evidence through `context.reportExecution`
    (handler, direct children, descendants, reconciliation); a direct-child exit
    never implies descendant termination;
  - orchestrator `run.stopReason: deadline` for dispatcher deadlines (owner
    authorized, provenance record `int09d2-1`);
  - registry `providerContact` (none, conditional, required), with mission
    begin, admit and close marked conditional;
  - process-group tracking refused by the dispatcher.

- INT-09D4.1: quota observation freshness.
  - Receipt is kept apart from value change and measurement: activity record
    schema 3 adds `observedAt`.
  - Core `claudeFreshness`/`snapshotFreshness` classify captures as fresh,
    unchanged-unknown, stale, native-unavailable, missing or invalid, each with
    one next action.
  - `aee doctor` reports `quota.claude.freshness`.
  - Stale reads name the state and the recovery.
  - Thresholds, reserves and fail-closed admission are unchanged. Unchanged
    Claude readings are still never fresh: the provider exposes no measurement
    time.

- INT-09D3: read-only `evidence list|show|verify|provenance` over the existing
  provenance and native mission records. It covers integrity (target hashes,
  closure fingerprint, candidate binding) and applicability (applicable,
  superseded, invalidated, content-identical, requalify, unknown), with a
  deterministic selective requalification summary. Mandatory gates are never
  replaced by reuse.

- INT-09D2:
  - canonical `session status|wait|recover|reconcile` over the existing runner
    journal;
  - supervised execution: bounded cancellation, termination of tracked children
    confirmed by exit, a second signal forces termination, exactly one result,
    130/143/3;
  - earliest-wins deadline resolution;
  - explicit `unresolved` termination that blocks retry until reconciled.

- INT-09D1: consistent output redaction (structured envelope plus text patterns
  on every stdout and stderr path), duplicate-key rejection for the CLI registry,
  and read-only canonical `status`, `doctor` and
  `permissions show|check|diff|explain` [diagnostics](services/README.md).
  Nothing is written, spawned or sent over the network.

- INT-09D0: [CLI foundation](cli/README.md). A JSON command registry with strict
  validation, a registry-driven parser and dispatcher, contextual help, the
  `aee.cli/v1` envelope, exit-code mapping and gate classification for every
  mutation. Canonical-only domains and a root `-V`/`--version` are routed from
  `python3 aee` to `node cli/aee.mjs`. Only `help` and `version` are implemented;
  every other canonical command reports `unavailable` (exit 5). Legacy forms,
  their outputs and their exit codes are unchanged.

- INT-09A/B (documentation only): target [CLI contract](docs/cli-contract.md),
  accepted [ADR 0005](docs/adr/0005-cli-and-runtime-architecture.md),
  [distribution strategy](docs/distribution-strategy.md) and INT-09 roadmap with
  INT-09C/D implementation contracts. No command behavior changed.

- INT-08F: consolidated Codex and Claude Code live qualifications. Native closure
  records the measurement's declared `interface`; mission measurement treats
  reordered-key duplicate ledger rows as exact duplicates while value and array-order
  differences still refuse. Scoped inbound links to removed directories are checked.
  Owner-reported results and deferred findings in record (source archive: `qualification/int08f.md`).

- INT-08E: portable `python3 aee` entry point, deterministic routing for mission,
  runner/session and quota commands, validated `config` inspection, absolute Claude
  configuration roots and prioritized statusline diagnostics. Consolidated daily
  workflow, isolated installation/update/rollback procedures, G-08 protection gaps
  and owner-reported final INT-08 integration gates; scope (source archive: `qualification/int08e.md`).

- INT-08 integration: A–D integrated. Native closure uses the core `quotaMovement`
  (manual ends stay `observed`). Supersedes the INT-08A refreshed-unchanged rule: a
  provider response alone never re-dates an unchanged Claude reading (`response-unchanged`
  is diagnostic). Hook validation requires an intact freeze binding and is claimed once
  per role, candidate and freeze; commit freezes fail if the worktree changes during the
  checks; unreadable settings or mission state keep `doctor` hook state `undetermined`
  (record (source archive: `qualification/int08-integration.md`)).
- INT-08A: quota observation reliability and operational manual admission. Claude
  status line captures re-date an unchanged reading only on provider-response evidence
  and never store expired windows; a private activity record exposes last change versus
  last refresh. `quota-snapshot.mjs prefer-manual` keeps an explicit owner observation
  usable after `begin` without relabelling it; refusals carry `next` owner actions;
  core `quotaMovement` measures deltas only between native snapshots (native
  closure delegation pending, outside this scope); `claude-quota` prefers
  the installed kit and reports overriding `statusLine` settings
  ([guide](docs/guides/quota-admission.md)).
- INT-08C: read-only native lifecycle diagnostics (`mission.mjs doctor`): configured,
  installed and observed Claude Code hook state, restart requirements (a removed
  registration is never reported inactive), duplicate/user-scope/cross-worktree hook
  registrations, instruction and worktree scope preflight without trust approval, and
  one deterministic `next` action in `status`, `close` and `doctor`. Hook role
  classification is recorded as advisory; `validation` now also requires a project
  registered gate profile, a frozen candidate and one launch per role and candidate.
- INT-07F: integrated programmatic launch: session admission before any lock or
  dispatch, opt-in recovery of provably abandoned locks without attestation, journaled
  baseline acquisition from the first admission snapshot, and a final report carrying
  the closure, session next action and explicit measurement availability.
- INT-07: native mission lifecycle (`orchestration/native/mission.mjs`) for direct
  Codex/Claude Code sessions: `begin` (budget validation, native baseline, recorded
  prerequisites), `admit` (budget gate per phase, recorded refusals), `gate`,
  append-only `override`, `status` and fingerprinted `close` (gates on one frozen
  candidate, account-level quota movement, optional mission measurement summary),
  plus an opt-in, unregistered Claude Code `PreToolUse` hook adapter that blocks
  refused subagent launches. Codex and non-hook boundaries remain advisory.
- INT-07: `aee.py claude-quota` configures Claude Code quota capture through the
  documented status line: status/preview/enable/disable/decline with `--yes` consent,
  interactive enable/preview/decline/skip, private backup and exact restoration,
  refusal of custom status line conflicts unless `--replace-existing`, and a private
  atomic store re-dated only by new readings, read by `quota-snapshot.mjs claude --store`.
- INT-07: session lifecycle automation in the programmatic runner: explicit derived
  session states with one next action each (`status`), event-driven waiting on journal
  changes with a bounded liveness heartbeat (`wait`), same-host dead-owner lock recovery
  that never resumes work and marks outstanding executions `unknown` only after owner
  attestation (`recover`), and `--require-gates` refusing plans without independent gates.
- INT-07: native quota acquisition for budget admission: Codex app-server
  `account/rateLimits/read` snapshots, Claude Code status line conversion, labelled
  manual fallback, owner-restricted snapshot sources with dated exceptions, and
  refusal on reached limits, passed resets or provider capacity below later reserves.
- INT-07: Claude Code attribution from native AIDD session declarations (`--native-bindings`,
  read-only): declared/unattributed/unknown/ambiguous states, parent-session subagent
  roles, normalized per-field measured sums, and explicit quota/cost separation.
- INT-07: role-addressed delegation policy sections, global/project/mission instruction
  layers, and check envelopes that reference the candidate by evidence only (no author
  summary). Roles read 11–24% fewer policy and role-rule bytes in full net terms; native envelopes 2.3% smaller in
  bytes versus the previous contract; tokens and quota unmeasured.
- INT-07: compact deterministic runner mission envelope (each fact once, candidate by
  reference, schema only when not natively enforced), shared role rules referenced
  once, session-reuse/evidence-reference policy and a Git attribution rule for all
  agents. Serialized native envelopes 16.2% smaller in bytes; tokens and quota unmeasured.
- INT-07: deterministic mission closure in the programmatic runner: aggregated
  verified results, independent gate verdicts, budget decisions and separated usage
  receipts; explicit closed/incomplete/blocked status, fingerprinted idempotent
  records, concise summary and no closure-only model call.
- INT-07C/D: blocker-first native mission entry, bounded evidence reuse and explicit
  prospective telemetry status; progressive global/local Codex and Claude Code
  adoption, activation, override, update, rollback and diagnostic procedures reusing
  INT-06E. Native telemetry findings and qualification limits are recorded separately;
  no new collector, global configuration change or demonstrated quota improvement.
- KIT-02C: documentary consolidation of KIT-02A local adoption and KIT-02B partial
  behavioral qualification, reported resource observations and remaining qualifications.
  Deferred Shared Runtime & Framework Integration research direction; no architecture
  approval or implementation change. Release candidate status is unchanged.
- KIT-01C: offline project-local installation, declarative configuration, plans,
  validation/status, hash-preserving update, uninstall and rollback history.
- Deterministic lifecycle regressions and CI, explicit distribution inventory,
  compatibility/release checklist and English/French adoption and maintenance guides.

### Limitations

- No automatic native registration, dependency activation, signed packaging or
  transactional crash recovery. No production qualification or demonstrated quota savings.

## Prior development work

### Added

- KIT-01B: ORCH-03/04 engine and native adapters, reusable role/context contracts,
  optional AIDD workflow mapping, portable OPT policy and opt-in telemetry utility.
- Dormant experimental RTK/Context Mode recipes; curated source provenance and
  scoped reused evidence with targeted packaging checks. No external code vendored.

- KIT-01A repository foundation: component boundaries, documentation, agent entry
  points, governance, security and third-party policy, contribution templates,
  architectural decisions and a dependency-free local structural check.
- Scoped qualification evidence for the foundation; no runtime qualification claim.
