# AEE application services (INT-09C.1–C.5)

G.1 adds the opt-in [context service](../../docs/context-engineering.md): explicit
fingerprinted inventory, role packets, bounded mission-contract handoffs, verified
retrieval and deterministic byte measurements. It does not activate integrations or
change existing rule, mission, evidence, telemetry or governance interfaces.

Status: implemented application services with service-level tests; not yet wired
to the CLI. Registration with the command registry, `--json` envelopes, gates and
exit codes belong to the INT-09D0 foundation ([CLI contract](../../docs/cli-contract.md)).

All functions take explicit absolute paths and return structured results
(`status`, data, `errors`/`diagnostics` with stable `code`s). The read-only modules
never read the environment or the home directory. `registerProject` runs the lifecycle
in process through `lifecycle.mjs` (INT-09E.3; no `python3`).

| Module | Functions | Effects |
| --- | --- | --- |
| `installation.mjs` | `inspectInstallation`, `validateConfig`, `safePath` | Read-only port of the rc.1 manifest/config validation in `scripts/aee.py`; per-file drift (`unchanged`/`modified`/`missing`) |
| `project.mjs` | `discoverProject`, `discoverHarnessInstallations`, `inspectRegistrations`, `resolveConfiguration`, `planConfigChange`, `planProjectRegistration` | Read-only: no writes, prompts, child processes or provider contact |
| `project-apply.mjs` | `registerProject`, `adoptRegistrations` | Mutating; require `confirmed`. `registerProject` re-verifies the plan precondition; `adoptRegistrations` re-verifies each caller-supplied entry fingerprint and the ledger against a fresh inspection |

- **Discovery**: the project root is the explicit directory (rc.1 semantics, no
  walk-up); enclosing installations are reported. Harness sidecars are inspected only
  for roots the caller supplies; two roots for one harness are `ambiguous`.
- **Configuration**: effective values carry `source` and the `overridden` chain with
  precedence command-line > environment > project > default. Override names (e.g.
  `AEE_*` variables) are mapped by the CLI adapter. Harness sidecar configurations are
  reported per root and do not feed project values. Invalid or ambiguous input yields
  no effective configuration (no fallback). `planConfigChange` validates and diffs
  only; applying remains the existing `update --config` lifecycle. An installed
  project whose `config.json` is missing or unreadable is refused, not defaulted.
- **rc.1 parity limits**: JSON numbers cannot distinguish `1` from `1.0`, so a
  `schemaVersion` of `1.0` (rejected by Python, never written by rc.1) is accepted.
- **Registration**: `registerProject` runs the lifecycle `install --project` (`lifecycle.mjs`).
  An unmanaged `.aee`, managed drift or invalid state refuses; a registered project is
  `unchanged`.
- **Native registrations** (Claude Code, project scope): `aee-<role>` agent profiles in
  `.claude/agents/` and the mission-admission hook in `.claude/settings.local.json`.
  Entry states: `absent`, `aee-unrecorded`, `collision`, `owned`, `drifted`,
  `missing`, `duplicate`, `invalid`. Profiles are compatible only when byte-identical
  to a known AEE profile; the hook only as the exact documented command (any other
  command naming `mission.mjs` is a `collision`). Foreign entries are
  counted, never echoed. Presence does not mean a registration is active.
- **Adoption** records ownership in `.aee/registrations.json` (entry path and
  fingerprint; previous ledger kept as `registrations.previous.json`). It never edits
  native files, is all-or-nothing, and refuses collisions, drift, duplicates and
  changed fingerprints. Drift is computed per entry, so unrelated edits in the same
  settings file do not count. Replacing an unowned entry is not offered.
- `confirmed` only reports a satisfied `confirmation` gate. It is never business
  authorization and never overrides a refusal.

## INT-09C.2: harness registration, rules and transactions

| Module | Functions | Gate / effects |
| --- | --- | --- |
| `harness.mjs` | `listHarnesses`, `planHarnessChange`, `applyHarnessChange` | Read-only list/plan; apply is a `consent` gate (`consent` must name the same explicit harness and scope) |
| `rules.mjs` | `listRules`, `showRule`, `validateRules`, `auditRules`, `diffRules`, `planRuleRestore` | Read-only |
| `rules.mjs` | `backupRules`, `proposeRuleSection` | AEE-local writes under `.aee/rules/` only |
| `rules.mjs` | `applyRuleRestore` | `confirmation` gate, project scope; one transaction |
| `transaction.mjs` | `runTransaction`, `acquireLock`, `fileState`, `interruptedTransactions` | Foundation for the mutations above |

- **Harness capabilities**: Claude Code, project scope only. Supported entries are
  `aee-<role>` profiles (kit bytes) and the mission-admission hook (exact documented
  command, appended to `.claude/settings.local.json`). Hook registration is refused when
  `orchestration/native/mission.mjs` is absent at the project root (no other command form
  is documented), when project settings set `disableAllHooks`, or when an explicitly
  supplied managed-settings file disables hooks or allows managed hooks only. Codex and
  global scope are refused as `harness-unsupported` / `scope-unsupported`.
- **States reported separately**: installation (sidecar), registration (present in native
  configuration), ownership (ledger), activation (`unknown`; never inferred from files).
- **register**: `absent`/`missing` → create; `owned` → unchanged; `aee-unrecorded` →
  refused unless `adopt` (ledger only); `collision` → refused unless `replace` names the
  entry with its observed fingerprint (`--replace-existing`; the replaced bytes stay in
  the transaction backup); `drifted`, `duplicate`, `invalid` → refused.
  **remove**: only `owned` entries; `missing` → ledger entry forgotten; `absent` →
  unchanged; unowned or drifted → refused. Settings are rewritten as two-space JSON:
  unrelated values are preserved, formatting is not (an emptied `PreToolUse` array is
  kept). Plans list paths and actions, a content-free `native` descriptor of the exact
  change (hook event, matcher and command; profile kit source and SHA-256) and
  `limitations` such as `managed-not-inspected`; never existing file content.
- **Rules**: sources are `AGENTS.md` (Codex), `CLAUDE.md`, `.claude/CLAUDE.md`,
  `CLAUDE.local.md` (Claude Code), and `CLAUDE.md`/`AGENTS.md` under explicitly supplied
  global roots (read-only). Results report size, hash, `@` imports (`ok`, `missing`,
  `outside-scope`, `not-checked`), managed sections and `effective: unknown`; only
  `showRule` returns content. `auditRules` reports duplicates by line hash and location,
  not by text; conflicting or obsolete instructions are not detected. Managed sections use
  `<!-- aee:begin NAME -->` … `<!-- aee:end NAME -->`; `proposeRuleSection` writes a
  proposal file and never edits the rule file. `applyRuleRestore` restores only AEE
  snapshots and never deletes a file created after the snapshot. Owner decision
  (INT-09C.3, recorded in cli-contract §6): a difference from the snapshot does not
  prevent restoring; each plan action names the target, its current and snapshot
  fingerprints and the intended change (`overwrite`, `recreate`, `kept`, `unchanged`),
  confirmation covers that exact plan, and the transaction backs up the current bytes
  before writing (recoverable with `applyRollback`). It refuses when targets or the
  snapshot change after planning. Snapshot manifests and blobs must be regular,
  non-linked files; errors never echo their content. A failed backup removes its own
  incomplete snapshot.
  Global-scope backup, restore and proposals are deferred.
- **Transaction boundary**: one mutation per project sidecar, through the exclusive
  `.aee/lock` (never waited on or broken automatically; `locked` refusal). Under the lock,
  every target is re-validated (no `..`, no symlinked component, regular files only) and
  its expected hash re-checked (`stale-plan`). Existing bytes are backed up into
  `.aee/transactions/<id>/` before temp-file + rename writes. A failure reverts applied
  files and removes directories it created (`rolled-back`, or `recovery-required` with
  backups kept). A failed journal preparation removes its own partial journal; a failed
  final journal write returns `journal-commit-failed`. Any journal not
  `committed`/`rolled-back` blocks later mutations (`interrupted-transaction`) until the
  owner recovers it; `adoptRegistrations` honours both the lock and this block. The lock
  is advisory: it serializes AEE mutations, not other processes. Rollback commands,
  journal pruning and snapshot retention are INT-09C.3.

## INT-09C.3: rollback, recovery, retention and integrations

| Module | Functions | Gate / effects |
| --- | --- | --- |
| `recovery.mjs` | `listSnapshots`, `planRollback`, `planRecovery`, `planPrune` | Read-only |
| `recovery.mjs` | `applyRollback`, `applyRecovery` | `consent` (Claude Code, project) when a target is under `.claude/`, otherwise `confirmation` |
| `recovery.mjs` | `setPin` (pin: `confirmation`; unpin: `consent` naming the project scope), `setRetention`, `applyPrune` (`confirmation`) | AEE metadata under `.aee/` |
| `integration.mjs` | `listIntegrations`, `planIntegrationChange`, `planProjectRollback` | Read-only (`planProjectRollback` runs the rc.1 `rollback --dry-run`) |
| `integration.mjs` | `applyIntegrationChange`, `applyProjectRollback` | `confirmation`; delegated to rc.1 `update --config` / `rollback` |

- **Snapshots** are the C.2 transaction journals. The rc.1 `.aee/history/` snapshots stay
  owned by the lifecycle (`core/services/lifecycle.mjs` since INT-09E.3) and are never pruned here; rules backups are explicit user
  backups and are never pruned automatically.
- **Rollback** selects one committed transaction explicitly. Every target must still hold
  the bytes the transaction wrote, and every backup must match its recorded hash;
  otherwise `drifted` or `snapshot-modified`. Ownership ledgers are restored with the
  native files. The rollback is itself a journaled transaction (`meta.rollbackOf`). The
  plan is decided per file: after a rollback it reports `unchanged`, and after that
  rollback is itself rolled back the original can be rolled back again.
- **Recovery** of an `applying` or `recovery-required` journal classifies each target as
  prior, intended or other. Outcomes are `revert` (restore prior bytes, journaled with
  `meta.recoveryOf`) and, only when every target holds its intended bytes, `accept`.
  Any other state refuses (`drifted`). Without file changes (`accept`), targets are
  re-classified under the lock. Recovering a transaction exempts only the recovery
  records linked to it (`meta.recoveryOf`, either direction), so an interrupted recovery
  never deadlocks with its original; every other interrupted transaction still blocks.
  A journal-less transaction directory is refused
  (`journal-missing`), kept and still blocks mutations; locks are reported, never broken.
- **Retention**: `.aee/retention.json` (`keep`, default 5, 1–100). The rc.1
  `config.json` schema is exact, so the key cannot live there. Pins are stored in
  `.aee/pins.json`; pins can be written while a transaction is interrupted (pinning only
  protects), retention changes cannot. The unpin `consent` gate follows the ROADMAP
  retention reservation. Protected snapshots are pinned, incomplete or unreadable, non-committed
  (failure evidence) or recovery records. They are never pruned and are not counted.
  `planPrune` keeps the newest `keep` unprotected committed snapshots. `applyPrune`
  re-verifies under the lock and refuses while a transaction is interrupted. Pruning is
  explicit and runs only after a recorded apply: the newest journal must be a committed
  apply (owner decision, enforced in `applyPrune`, cli-contract §9). Prune has no
  canonical command yet.
- **Integrations**: `prepare paseo|effect|both|none` sets the pinned dependency selection.
  `enable|disable` covers `effect` (enable needs `experimental`), `paseo` (enable refused,
  fail-closed; disable allowed), `rtk` and `context-mode` (the contract's integration
  set; the AIDD methodology stays a `config` selection). A plan is refused with
  `version-skew` when the installed kit differs from the running distribution, because
  `update --config` would also rewrite it: resource updates stay a separate operation.
  Changes go through
  `update --config`, so rc.1 snapshots allow `planProjectRollback`/`applyProjectRollback`
  to restore the previous configuration. Status reports `configured`, `prepared` and
  `activation: unknown`. Nothing is installed, loaded or registered natively; RTK and
  Context Mode activation stays manual.
- **Limits**: one AEE mutation per sidecar (advisory lock); no automatic lock breaking,
  journal discarding or pruning; global-scope rollback is not supported (no global
  C.2 mutations exist); configuration rollback is the whole-sidecar rc.1 rollback, not
  per key.

## INT-09C.4: quota, budget and admission

| Module | Functions | Effects |
| --- | --- | --- |
| `quota.mjs` | `readClaudeQuota`, `quotaStatus`, `validateManualObservation` | Read-only; no provider contact |
| `quota.mjs` | `readCodexQuota` | Explicit provider contact: starts the native Codex app-server through `scripts/quota-snapshot.mjs codex` |
| `budget.mjs` | `validateBudget`, `showBudget`, `checkBudget`, `admissionMode`, `delegationAdmission` | Read-only; `checkBudget` and `delegationAdmission` record nothing |

- **Reuse**: conversion, store validation and Codex acquisition are the existing
  `core/quota-snapshot.mjs` and `scripts/quota-snapshot.mjs`; policy validation and
  decisions are `core/budget-gate.mjs` and `validateBudgetFile` from
  `orchestration/native/mission.mjs`. Recorded admission stays `mission admit`; telemetry
  (consent, ingestion, deduplication) is untouched and belongs to INT-09D.
- **Claude store**: `<claude dir>/aee-quota/claude.json` (written only by the AEE status
  line capture configured by `core/services/statusline.mjs`). The Claude directory is always explicit; the
  services never read `$HOME` or `CLAUDE_CONFIG_DIR` themselves. States: `fresh`,
  `stale` (never re-dated), `missing`, `invalid` (shape, future time) and `unavailable`
  (link, non-file or non-private store). Each window reports `current` or `reset-passed`.
  Provenance comes from the private activity record (`changedAt`, `responseAt`,
  `lastObservation`); session correlation keys are never returned.
- **Codex**: no stored capture exists, so status reports `not-observed`; only an explicit
  `readCodexQuota` contacts the provider. Unsupported window durations fail closed.
- **Measures**: subscription window percentages only. Context consumption, cumulative
  and cached tokens are not measured here, and percentages are never converted into
  tokens, cost or remaining work. Manual observations stay `source: manual`; the budget
  policy decides whether they are accepted.
- **Budget check**: a dry admission over the policy (budget file, or a private mission
  directory with its recorded baseline and correction count). The current snapshot is
  supplied or read from the Claude store, never acquired from a provider. There is no
  override input: refusals change only through the policy's appended owner records, and
  provider capacity, reached limits, resets and deadlines have no override.
- **Admission mode**: `hook-configured` when the AEE mission-admission hook is owned or a
  compatible manual entry in `settings.local.json` (Claude Code subagent launches only,
  activation `unknown`); `advisory` only when no hook can run (absent and no settings
  diagnostics); otherwise `unknown` (hook in shared settings, drifted, duplicate, colliding
  or unreadable configuration). Codex admission is advisory. A `mission admit` refusal is
  mandatory for its phase. Mission records are read with the same checks as `mission
  admit` (a truncated or invalid `decisions.jsonl` record refuses), and malformed mission
  state returns `mission-invalid`.
- **Codex errors** relay only the acquisition script's own diagnostics; argv, paths and
  other output become a fixed message (`timed out`, `failed (exit N)`).
- **`quota statusline configure` (owner decision, option A; wired in C.6B)**: the
  explicit target and `--yes` satisfy the `consent` gate before the TTY-only status line
  menu opens: `scripts/statusline.mjs`, a tracked child over the Node service
  `statusline.mjs` (INT-09E.3.2; the former Python menu was removed). Native permissions are
  unchanged. It is refused without a TTY and is a usage error under `--json`.
- **Diagnostic correction (C.1–C.3)**: the C.1–C.3 reports stated the Claude quota as
  unavailable because the wrong path (`~/.claude/aee/claude.json`) was queried. The existing
  store (`<claude dir>/aee-quota/claude.json`) was available. Those earlier statements are
  kept as historical reports and superseded by this note. Quota observations are
  account-wide subscription readings; they are not attributable to an AEE mission or
  increment.
- **Governance note (C.4)**: admission for INT-09C.1–C.4 was advisory; no native mission
  was begun and no budget policy was supplied. The owner explicitly authorized one
  additional, narrowly scoped correction (unreadable `decisions.jsonl` refusal) beyond the
  single correction cycle; it is recorded here and in the commit message, not in a native
  lifecycle journal, and no native admission is claimed.

## INT-09C.5: agents, workflows and missions

| Module | Functions | Effects |
| --- | --- | --- |
| `agent.mjs` | `listAgents`, `showAgent`, `validateAgents` | Read-only over `agents/*.md` and the dormant harness templates |
| `workflow.mjs` | `validateWorkflow`, `showWorkflow`, `prepareWorkflow`, `planDelegation` | Read-only; no provider contact |
| `workflow.mjs` | `runWorkflow`, `resumeWorkflow` | Launch native harness sessions through the existing runner (provider contact) |
| `mission.mjs` | `missionStatus` (read-only), `missionBegin`, `missionAdmit`, `missionFreeze`, `missionGate`, `missionOverride`, `missionClose` | Structured wrappers over `orchestration/native/mission.mjs` |

- **Reuse, no new engine**: plan validation is the runner's `validatePlan`; execution is
  `runMission` (session admission, budget gate, independent gates, corrections, closure)
  or, experimentally, `runEffectWorkflow`; session state is `inspectSession`; mission
  semantics are the native helper's. Scheduling, reuse and invalidation stay in the runner.
- **Engine**: `programmatic` or `effect`, always explicit; no default and no fallback.
  A journal owned by another engine refuses (`engine-mismatch`). Effect needs
  `experimental` and a trusted in-process synthetic `activity`, so it is not
  CLI-reachable. Paseo missions validate but stay fail-closed (no verifier ships).
- **States reported separately**: plan structure (`validate`), observations from the
  journal (`show`: `journaled-result:<status>`, `reused`, `started-without-result`, …,
  never verified completion), readiness (`prepare`), and the run outcome: `dispatched`,
  `observed` (runner status per mission), `verified.completion` (completed run *and*
  closed closure; otherwise `status: completed-unverified`), `cancellation` (`requested` versus `effectiveInterruption`) and
  `resumable` (session state and next action).
- **Resume** (programmatic engine only; Effect resume is refused as `engine-unsupported`)
  re-runs the same plan. The runner reuses only verified
  results (unchanged mission key, inputs and evidence) and re-runs invalidated work. It
  is refused without journal rows for the exact plan (`nothing-to-resume`; an edited plan is
  a new plan). `prepare` blocks on `reconciliation-required` only when an outstanding
  execution belongs to this plan, as `runMission` does. After an
  interruption during execution the session is `reconciliation-required` and resume is
  refused until it is reconciled (session domain).
- **Budget**: `prepare` runs the C.4 dry check; `run` passes the owner budget file to the
  runner, whose admission refusals stop dispatch. No input overrides a refusal.
- **Missions**: every admission decision is recorded; `refused` is mandatory for its
  phase (`mandatory: true`). `missionOverride` is an `authorization` gate: refused unless
  trusted owner code passes `ownerAuthorized`. Per the accepted D0 gate table and the
  ROADMAP reservation, no v1.0 CLI input (`--yes`, TTY prompt, environment, `--dry-run`)
  satisfies it; owners use `orchestration/native/mission.mjs override`. Native helper checks
  return `refused`; I/O errors return `failed`. Errors are first lines with absolute
  paths removed; mission status passes mission identity and provenance through.
  `adapters`, `activity`, `sdkRoot` (module loading) and `ownerAuthorized` are trusted
  in-process inputs that a CLI must never map from user input.

### Interface requirements for INT-09D

- **D2 (session lifecycle, signals, deadlines, resume)**: pass one `AbortSignal` per
  `runWorkflow` call, combining signal interruption and the `--timeout` deadline; the plan's
  own `deadlineMs`/`timeoutMs` stay runner-enforced. Map results: `cancellation.requested`
  = abort requested; `effectiveInterruption` = runner stopped (`status: interrupted`); exit
  130/143 for signals and the deadline mapping for `--timeout`. Technical recovery stays
  `session recover|reconcile` (`inspectSession` states). `resumeWorkflow` adds no session
  recovery and never passes `recoverAbandoned` unless the user explicitly requests it.
  Shutdown must let the runner journal `run-stop` and closure before exit.
- **D2 (D2-R1 accepted as `abce196`, integrated in main) — C.6 wiring requirements**:
  forward `context.signal` to `runWorkflow` (→ `runMission`); select the deadline with
  D2's `resolveDeadline` (earliest applicable, never extending an existing one); child
  processes are spawned inside the runner's native adapters, so registering them through
  `context.track` needs an adapter-level hook, not a service change, and only within
  qualified ownership boundaries. **Restriction (D2-R1, accepted):** C never activates
  `track(child, {group: true})`; the residual process-group ownership race is unresolved,
  and no local workaround or duplicate termination mechanism is allowed. An orphan-group
  warning is not evidence of successful cleanup. Never replay interrupted execution
  with unresolved state: `resumeWorkflow` already refuses while executions of the plan are
  unreconciled. Map cancellation as *requested* (`cancellation.requested`), *confirmed*
  (`effectiveInterruption` with no outstanding plan execution, session not
  `reconciliation-required`/`abandoned`) and *unresolved* (otherwise). Recording `deadline`
  as the interruption reason needs a minimal orchestrator change: in
  `orchestration/programmatic/src/orchestrator.js` closure `run.stopReason`, map D2's
  deadline abort reason to `deadline` (today only the runner's own `AEE_TIMEOUT` maps to
  `timeout`; any external abort is `cancel-requested`). Affected evidence: orchestrator
  provenance hashes checked by `scripts/check-integration.py`, closure records and
  fingerprints, and the runner tests (`budget-gate`, `runner-recovery`, `integration`,
  `session-*`). Not modified here.
- **D3 (evidence)**: candidate provenance, freeze bindings, closure fingerprints and
  journal records stay produced by the native helper and the runner. These services
  only pass references through and never rewrite evidence.
- **D4 (telemetry and observability)**: the runner keeps emitting its existing metric
  events and closure usage. These services add no collection; `measurement` from
  `runMission` stays journal-receipt-only.
- **CLI wiring (D0 registry)**: `workflow run` needs an explicit engine. Map the canonical
  command to `programmatic`, the only CLI-reachable engine, explicitly in the handler.
  `mission override` stays `authorization`: always exit 3 per the D0 gate table.

Tests: `node --test tests/project-services.test.mjs tests/harness-rules-services.test.mjs tests/recovery-integration-services.test.mjs tests/quota-budget-services.test.mjs tests/workflow-mission-services.test.mjs`
(isolated temporary fixtures built with the rc.1 lifecycle; `tests/temp-root.mjs`
provides the validated cleanup).

## Command-to-service mapping (C.6)

*Status* is the registry availability after INT-09C.6B. *Gate* is the registry class.
Handlers are in [`services/adoption/index.mjs`](../../services/adoption/index.mjs).

| Canonical command | Service (`core/services/…`) | Gate | Status | Gap / note |
| --- | --- | --- | --- | --- |
| `project status`, `project validate` | `project.discoverProject`, `installation.inspectInstallation` | read | implemented | absent → 5, drift/invalid → 4 |
| `project init` | `project.planProjectRegistration`, `project-apply.registerProject` | confirmation | implemented | `--config`/`--migrate-from` → 5, use legacy `install` |
| `project rollback` | `integration.planProjectRollback` / `applyProjectRollback` | confirmation | implemented | whole-sidecar rc.1 rollback |
| `project update`, `project remove` | `sidecar.planProjectLifecycle` / `applyProjectLifecycle` (rc.1 `update` / `uninstall`) | confirmation | implemented (C.6D1) | remove refused while AEE owns native registrations; keeps history, ledger, journals, backups |
| `harness install\|update\|rollback\|remove\|status\|validate` | `sidecar.planGlobalHarness` / `applyGlobalHarness` / `inspectGlobalHarness` (rc.1 global lifecycle) | consent / read | implemented (C.6D1) | explicit `--root`; Codex and Claude Code |
| `harness doctor` | — | read | planned | INT-09D |
| `harness list` | `harness.HARNESS_CAPABILITIES` / `listHarnesses` | read | implemented | — |
| `harness hook list\|show` | `harness.listHarnesses` | read | implemented | entry `mission-admission`; `--scope global`/`--root` refused |
| `harness hook register\|remove` | `harness.planHarnessChange` / `applyHarnessChange` | consent | implemented | `--adopt`, `--replace-existing` (C.6D1); Codex and global scope refused |
| `agent profile list\|show\|register\|remove` | `harness.listHarnesses` / `planHarnessChange` / `applyHarnessChange` | read / consent | implemented (C.6C) | project scope, Claude Code; Codex and global refused; activation `unknown` |
| `rules list\|show\|validate\|audit` | `rules.listRules`, `showRule`, `validateRules`, `auditRules` | read | implemented | `rules show` content passes D1 redaction |
| `rules backup`, `rules restore` | `rules.backupRules`, `planRuleRestore` / `applyRuleRestore` | none / confirmation | implemented | `--scope project\|local` required; global refused |
| `rules diff`, `rules propose` | `rules.diffRules`, `proposeRuleSection` | read / none | implemented (C.6D2) | `rules diff SNAPSHOT`; `rules propose SOURCE SECTION --file FILE` (proposal only) |
| `config show\|get\|validate` | `project.resolveConfiguration`, `installation.inspectInstallation`, `recovery.listSnapshots` | read | implemented | `retention.keep` readable |
| `config set` | `configuration.planConfigSet` / `applyConfigSet`; `recovery.setRetention` | confirmation | implemented (C.6D2) | all keys through the rc.1 writer; `retention.keep` in `retention.json` |
| `config diff` | `configuration.diffConfiguration` | read | implemented (C.6D2) | defaults vs project vs effective, with source |
| `config rollback` | `recovery.planRollback` / `applyRollback`; `configuration.planKeyRollback` / `applyKeyRollback` | confirmation / consent (native) | implemented (C.6D2, C.6D3) | `--to ID` (C journal) or `--key KEY --to snapshot-ID`; native-file journals need exact `--harness claude-code --scope project` consent through `authorizeResourcePlan` (C.6D3) |
| `config snapshots list\|pin\|prune` | `configuration.listConfigSnapshots`, `recovery.setPin`, `planPrune` / `applyPrune` | read / confirmation | implemented (C.6D2) | — |
| `config snapshots unpin` | `recovery.setPin` via `snapshotUnpinInput`; dry run `recovery.listSnapshots` | consent (exact AEE resource) | implemented (C.6D3) | unpin only; other protections kept |
| `project recover` | `recovery.planRecovery` / `applyRecovery` via D2.2 `createRecoveryHandler` | confirmation / consent (native) | implemented (C.6D3) | `--transaction`, `--action revert\|accept`; global sidecars refused |
| `integration list\|status` | `integration.listIntegrations` | read | implemented | — |
| `integration prepare\|enable\|disable` | `integration.planIntegrationChange` / `applyIntegrationChange` | confirmation (`enable paseo`: refused) | implemented | `--experimental` required for Effect |
| `quota read` | `quota.readClaudeQuota`, `quota.readCodexQuota` | read (Codex: provider contact) | implemented | `--store` or default Claude dir; Codex needs `--codex-bin`; `--prefer-manual` → 5 |
| `quota record`, `quota status` | `quota.validateManualObservation`, `quota.quotaStatus` | read | implemented | — |
| `quota statusline status\|preview\|enable\|disable\|decline` | `statusline.runStatusline` (Node, in process; INT-09E.3.2) | read / consent | implemented | `--dry-run` never writes; unpreservable settings → `failed` (1), safety refusals → `refused` (3) |
| `quota statusline configure` | `scripts/statusline.mjs --interactive` (Node menu, tracked child; option A) | consent, TTY only | implemented | refused without TTY; usage error under `--json` |
| `quota statusline-hook`, `quota capture` (hidden) | `scripts/quota-snapshot.mjs claude-statusline`, `claude-capture` | none | planned | registered argv paths unchanged |
| `budget show\|validate\|check` | `budget.showBudget`, `validateBudget`, `checkBudget` | read | implemented | `check` refusal → 3 |
| `agent list\|show\|validate` | `agent.listAgents`, `showAgent`, `validateAgents` | read | implemented (C.6C) | profile `validator` or `aee-validator` |
| `workflow validate\|show` | `workflow.validateWorkflow`, `showWorkflow` | read | implemented (C.6C) | plan path relative to `-C` |
| `workflow run` | `workflow.runWorkflow` (`engine: 'programmatic'`), `prepareWorkflow` (dry run) | none, provider | implemented (C.6D3) | D2.1 signal, deadline and `reportExecution`; legacy `run PLAN.json` |
| `mission status\|begin\|admit\|gate\|close` | `mission.*` (tracked snapshot acquisition) | read / none | implemented (C.6C) | recorded admit refusal → 3 (mandatory); close not closed → 3 |
| `mission override` | — (dispatcher `authorization` gate) | authorization | implemented (C.6C) | always exit 3; service never called |
| `mission freeze` | `mission.missionFreeze` (tracked mode) | none, conditional provider contact | implemented (C.6D3) | commit candidates only; worktree-content candidates: legacy `mission freeze` |
| `mission hook` (hidden) | native `orchestration/native/mission.mjs hook` | none | planned | protocol entry point, not wrapped |
| *(no registry entry)* | `recovery.planRecovery` / `applyRecovery`, `setPin` (unpin) | — | not exposed | consent target model for unpin and recovery forms: owner decision (cli-contract §9) |
| *(adoption)* | `harness.planHarnessChange` (`adopt`) | consent | implemented (C.6D1) | `register --adopt`; `project-apply.adoptRegistrations` stays the programmatic form |

## Native reliability service additions (INT-09G.4.3)

`missionAdvance`, `missionCompleteAnalysis`, `missionAbandon`, `missionRecover` and
`missionRecordIntervention` are wrappers over the existing native lifecycle. Native helper
commands are documented in the [native guide](../../orchestration/native/README.md#native-reliability-operations-int-09g43).
No additional canonical CLI route is registered. Host execution approval remains a native host
operation; no wrapper expands permissions or substitutes technical approval for authorization.
Refused admission remains refused in the structured wrapper result.

## Proportional budget services (INT-09G.4.2)

`budgetPreflight`, `recommendBudget`, `planAllocationAdjustment` and `verifyAllocationPlan` are
pure/read-only budget projections and owner guidance. Existing show/check/report routes expose
phase limits and margins without provider acquisition. `missionApplyAllocation` requires explicit
owner authorization and revalidates the policy-bound proposal before the existing native override;
it never increases the effective ceiling, lowers original reserve floors or grants admission.
See the [quota guide](../../docs/guides/quota-admission.md#proportional-sizing-and-allocation-preflight-int-09g42).
