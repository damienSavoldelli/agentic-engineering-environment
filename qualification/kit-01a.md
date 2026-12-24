# KIT-01A foundation evidence

Status: Qualified for the structural scope below. No runtime qualification.

## Subject and scope

Uncommitted KIT-01A working tree on `chore/repository-foundation`, dated 2026-12-24.
The subject consists of the 50 artifacts declared in
[scripts/check-foundation.py](../scripts/check-foundation.py), including the unchanged
license: 48 added files and the revised README. No commit is authorized.
Runtime components remain planned and no existing laboratory campaign was repeated.

Environment: macOS / Darwin arm64, Python 3.14.0, Git 2.54.0 (Apple Git-157).
The checker uses Python 3.8-compatible standard-library facilities; execution on
Python 3.8 and other operating systems was not tested.

## Checks and outcomes

| Check or procedure | Observed outcome | Acceptance scope |
| --- | --- | --- |
| `python3 scripts/check-foundation.py` | PASS: 50 artifacts, 69 local Markdown file links, agent length limits, original license, no workflow files | Structure, navigation, concise entry points, honest CI scope |
| `git diff --check` | PASS | Tracked diff whitespace |
| Read-only Python scan of all 50 repository files, excluding Git internals: check trailing whitespace and final newlines | PASS | Includes added, untracked content |
| `git diff --exit-code -- LICENSE` plus SHA-256 comparison in checker | PASS, no license change | Apache-2.0 preservation |
| `git check-ignore --quiet --no-index` on representative paths | PASS: 12 private/generated paths ignored, 5 public/example paths visible | Ignore behavior only |
| Read-only pattern scan across all 50 files plus content review | PASS: no concrete personal paths, credential markers, session identifiers, raw telemetry, runtime databases or confidential project data found | Targeted public-repository confidentiality review |
| `git status --short --branch` and file inventory review | Requested branch; only intended foundation files changed | Local scope and handoff |
| Manual review of component responsibilities, policies, status claims and ADRs | Harnesses and methodologies separate; runtime targets planned; human merge policy and documentation routes present | Architecture and documentation acceptance |

Ignore probes covered environment files, private/cloud/harness state, session and
telemetry directories, SQLite state including WAL files, and raw qualification
output. Public probes covered a sanitized environment-example path, both agent
entry points, a harness integration README and this curated evidence record.
The content scan searched concrete personal home/temp path prefixes, private-key
headers and common credential prefixes; it is not a general secret detector.

The preserved license SHA-256 is
`c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4`.
Agent instructions contain 21 lines in AGENTS.md and 7 lines in CLAUDE.md.

## Limitations and handoff

Author self-check only; no independent review is claimed or required by this
foundation scope. No runtime, interoperability, performance or security-control
qualification. No paid API, network or remote protection check. Ignore patterns
and manual review cannot guarantee absence of all confidential content. Source
laboratories and project assets were not inspected or changed. No remote settings,
commits, pushes, pull requests or global configuration changes were made.

Ready for KIT-01B's scoped provenance, licensing and integration review. Existing
laboratory qualification must be assessed against the integrated versions and does
not transfer automatically. Future CI implementation must update the foundation
check's deliberate no-workflow invariant as part of the reviewed scope change.
