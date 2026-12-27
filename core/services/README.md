# Project, harness and rules services (INT-09C.1–C.2)

Status: implemented application services with service-level tests; not yet wired
to the CLI. Registration with the command registry, `--json` envelopes, gates and
exit codes belong to the INT-09D0 foundation ([CLI contract](../../docs/cli-contract.md)).

All functions take explicit absolute paths and return structured results
(`status`, data, `errors`/`diagnostics` with stable `code`s). The read-only modules
never read the environment or the home directory. `registerProject` runs the rc.1
lifecycle with an explicit or `PATH`-resolved `python3` and the inherited environment.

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
- **Registration**: `registerProject` delegates to `scripts/aee.py install --project`.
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
  snapshots, never deletes a file created after the snapshot, and refuses when targets
  or the bytes to restore changed since the plan (our reading of "changed since the
  snapshot" in §6; owner decision pending). Snapshot manifests and blobs must be regular,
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

Tests: `node --test tests/project-services.test.mjs tests/harness-rules-services.test.mjs`
(isolated temporary fixtures built with the rc.1 lifecycle; `tests/temp-root.mjs`
provides the validated cleanup).
