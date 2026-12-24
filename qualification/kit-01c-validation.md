# KIT-01C independent validation

Date: 2026-12-24. Verdict: **PASS within the deterministic local acceptance scope**.

The final candidate is 109 files, verified with `python3 scripts/candidate.py verify`:
manifest SHA-256 `46a292ca13e597882097bcb86cd64c1ebae5035c7487aca7e7a9cc146a96194d`.
Release version: `0.1.0-rc.1`. This record is explicitly excluded from the candidate
and public distribution inventories. No implementation file was edited by Validator.

The Validator independently inspected the installer, lifecycle tests, public inventory,
candidate/distribution checks, CI workflow and relevant installation/operations guidance.
No peer verdict was read. Validation used the same host and filesystem as the author;
temporary project directories provided fixture separation, not a sandbox boundary.
No native LLM session, network access, external lab rerun, commit or model/effort change
was performed.

## Environment and checks

Measured locally on Darwin arm64, Python 3.14.0, Node.js v22.14.0. All listed repository
checks were rerun successfully against the final frozen candidate:

| Check | Result and measured scope |
| --- | --- |
| `python3 scripts/candidate.py verify` | 109 files; final manifest hash above |
| `python3 scripts/check-foundation.py` | PASS; 50 required artifacts, 140 local Markdown file links, original license and concise entry points |
| `python3 scripts/check-integration.py` | PASS; 191 local Markdown links, 18 JSON/TOML files, provenance and dormant-extension/model-selection invariants |
| `python3 scripts/check-distribution.py` | PASS; 109 exact public files, safe paths, local links, release metadata and disabled defaults |
| `python3 -m unittest discover -s tests -p '*_test.py'` | PASS; 10 synthetic lifecycle tests |
| `node --test tests/integration.test.mjs` | PASS; 3 synthetic integration tests; no native CLI invocation |
| `git diff --check` | PASS |

Additional independent standard-library/subprocess probes used disposable temporary
projects. On the final candidate, the complete 18-case product of three modes
(`direct`, `native`, `programmatic`), three harness choices (`both`, `codex`,
`claude-code`) and two methodology choices (`none`, `aidd`) passed. Every case requested
all three optional resources as `true` and verified:

- Dry-run install created no installation; update, rollback and uninstall dry runs
  preserved all fixture bytes and history.
- Installation recorded the exact requested configuration and correct SHA-256 hashes;
  identical installation retained all bytes and its rollback pointer.
- Existing project mode and user/native file modes and bytes were preserved, including
  root instructions, root ignore rules, Codex config, Claude settings and existing hooks.
  New `.aee` directories had mode `0700`. No files outside `.aee` were added or modified.
- Uninstall, rejected update of an uninstalled state, dry-run reinstall, explicit-config
  reinstall, rollback to the absent state and default-config reinstall all succeeded
  with the expected state transitions.

The repository tests additionally covered clean/default and interactive installation,
unmanaged `.aee` refusal, modified-file conflicts blocking every lifecycle mutation,
symlink refusal, unmanaged destination collisions, installed-copy use, corrupt rollback
history rejection, config changes and version rollback. Eleven extra malformed/type/shape
config probes rejected requests without creating the project. A staged source-copy probe
changed the source version, then exercised actual CLI update, dry-run immutability,
managed hashes, rollback and rollback toggle in a project path containing spaces.
Those extra invalid-config and staged-version probes were run on the initial candidate;
their affected behavior was unchanged by the focused correction, and the final full
lifecycle suite renewed its config/version coverage.

Public inventory inspection found no native/private runtime tree, session/log/database,
private key file or symlink among the 109 packaged files. This is inventory/path evidence,
not an exhaustive secret scan. Installer inspection confirms its configuration remains
declarative: the full kit is copied for every selection; no native settings are registered,
dependencies installed, hooks executed, or optional integrations activated.

## Correction and candidate renewal

The initial candidate (`4598ca91d5867ab3017d5f6c94a3e7f40e38b1eb89e2dc0320da14a4316d6afc`)
passed its original nine lifecycle tests but failed the independent sequence
`install -> uninstall -> install`: the retained absent-state manifest caused installation
to read removed configuration. This was reported before a final verdict.

One focused correction changed absent-state handling, added a reinstall regression and
updated the architecture description. The final candidate fingerprint was independently
verified, all repository gates were rerun, and the 18-case independent lifecycle matrix
was renewed. The reinstall issue is resolved. No acceptance blocker remains in the
measured scope.

## Limits

This verdict qualifies offline local lifecycle and packaging, not native runtime security,
authentication, actual role registration, model/effort enforcement, performance, quota
savings or live AIDD/extension execution. Existing historical lab evidence was not rerun.
CI is configured on Ubuntu with pinned actions and read-only contents permission; remote
execution was not observed. Python 3.11 minimum, Linux and Windows were not measured here.
The installer remains single-process without locking, automatic interrupted-write recovery,
signed distribution authentication or malicious-local-user protection. Manual native
activation and interrupted-write recovery remain documented operational responsibilities.
No merge or release authorization is implied.
