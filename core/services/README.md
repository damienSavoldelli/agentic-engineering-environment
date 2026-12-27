# Project and configuration services (INT-09C.1)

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

Tests: `node --test tests/project-services.test.mjs` (isolated temporary fixtures
built with the rc.1 lifecycle).
