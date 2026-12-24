# KIT-01C completion evidence

Status: complete within deterministic development-candidate scope; ready for KIT-02
real-world validation. KIT-02 was not started. Version `0.1.0-rc.1` prepares the initial
AEE v0.1.0 development release; no release was published.

## Candidate and deliverables

Local branch: `feat/installation-distribution`. Final [candidate manifest](kit-01c-candidate.json)
contains 109 files, SHA-256
`46a292ca13e597882097bcb86cd64c1ebae5035c7487aca7e7a9cc146a96194d`.
The manifest and three KIT-01C closure/verdict records are explicitly excluded from
its fingerprint and the distributable inventory to avoid self-reference. Historical
KIT-01A/KIT-01B records remain unchanged and retain their original scope.

- Offline standard-library Python installer provides interactive/non-interactive
  install, plans/dry-run, configuration validation, status, version, update, uninstall
  and one-step rollback. Private project-local managed files have version/hash manifests
  and history. Native instructions, hooks, permissions and settings are never edited.
- Direct/native/programmatic, Codex/Claude/both and AIDD/none selections are declarative.
  Optional telemetry/RTK/Context Mode default off; no external dependency is activated.
  Conflicts block mutation and explain preservation/restoration/separate-project options.
- Consolidated English installation and operations guides, useful French main guides,
  architecture alignment, compatibility matrix, release checklist, VERSION and changelog.
- Exact public distribution inventory, packaging checks and deterministic read-only
  GitHub Actions job. Branch protection and release policy remain proposed human actions.

## Checks and controls

Environment: 2026-12-24, Darwin arm64, Python 3.14.0, Node.js v22.14.0.

| Control | Result |
| --- | --- |
| Foundation | PASS: 50 required artifacts, 140 local file links, original Apache-2.0 license, concise agent entry points |
| Integration checker | PASS: local documentation links, JSON/TOML validity, provenance hashes and dormant-extension/model-selection invariants |
| Distribution | PASS: exact 109-file package, safe paths and packaged links, release metadata/defaults |
| Lifecycle suite | PASS: 10 tests in isolated synthetic temporary workspaces |
| Existing synthetic integration suite | PASS: 3 Node tests, no native CLI/LLM calls |
| Public-content review | PASS: whitespace/final newlines and targeted personal-path/private-key marker scan; not exhaustive secret detection |
| Final fingerprint | PASS: unchanged after independent controls and closure |

[Independent Validator](kit-01c-validation.md): PASS on the final fingerprint, including
an additional 18-case configuration/lifecycle matrix, native/user permission preservation,
malformed configuration rejection and actual CLI version update/rollback probes.
[Independent Reviewer](kit-01c-review.md): PASS on the same fingerprint; no unresolved
blocking findings. Separate fresh contexts shared the host/filesystem; no sandbox isolation
is claimed. Neither control read the peer verdict before its own conclusion.

One focused correction addressed reinstall after uninstall, identified independently by
both controls. It added absent-state handling and a regression; only affected candidate
controls were renewed. No model or reasoning-effort selection/change occurred.

## Evidence reuse and limitations

Reused without rerun: [KIT-01A](kit-01a.md), [KIT-01B](kit-01b.md),
[ORCH](orchestration.md) (23 simulated, 8 deterministic and read-only native adapter/resume
observations), [OPT/telemetry](opt-telemetry.md) (partial attribution with unknowns) and
[extensions](extensions.md) (scoped experimental observations). [Provenance](provenance.json)
and imported implementation hashes remain unchanged. No external lab was revisited.

Only Darwin arm64 with the recorded versions was measured for this lifecycle. Linux CI
is configured, not remotely observed; Windows and the Python 3.11 minimum are unmeasured.
Native registration remains manual; native security/model/effort qualification is incomplete.
AIDD end-to-end execution, full RTK filter outcomes and causal subscription quota savings
remain unqualified. Lifecycle is single-process with no locking, signed distribution or
transactional crash recovery; interrupted writes require reviewed manual restoration.
See the [matrix](../docs/compatibility.md) and [operations](../docs/guides/operations.md).

No network/paid API, nested real LLM session, global configuration change, external repository
modification, commit, push, PR, tag, release, deployment or remote setting change occurred.
Human review and authorization still control merge/publication. Stop at this handoff.
