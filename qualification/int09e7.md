# INT-09E.7 — Daily-use Release Candidate (macOS arm64)

Local release candidate `0.1.0-rc.1` for daily use from 2027-01-04. Release engineering only: no new
feature, no tag, package, registry or remote release. Native mission `int09e7-1` (Claude provider,
fresh acquisition and admission). Supported scope and limits:
[compatibility](../docs/compatibility.md#release-candidate-support-scope-int-09e7).

## Dependencies (existing evidence, no requalification)

Verified by Git ancestry from the E.7 base `2c7b4ca`: G.4.4/G.4.5 convergence `035b6cf`, G.1 `fb4ce76`,
G.1/G.3 convergence `609fce4`, G.6/G.6.1 `0714084`, E/G convergence `e65fa53`, E-12 `12669c2`,
E-18 `14e0dde` and E-19 `2c7b4ca` are ancestors. G.4.4 `f33d980` is not an ancestor: its content was
integrated by the convergence `035b6cf` (its 13 added continuity tests and its accounting identifiers
are present at the base). E-13 stays open and belongs to INT-09F; it does not affect
the macOS arm64 scope.

## Version

`VERSION` stays `0.1.0-rc.1`: the identifier was never tagged or published (the changelog marks it
unpublished), so the first release candidate keeps it. The candidate is identified by the version, the
release commit and the archive SHA-256 values below.

## Artifacts

Built with `scripts/build-archive.py` and `SOURCE_DATE_EPOCH=1798575071` (2026-12-29T20:11:11Z, the
commit time of `2c7b4ca`), so the archives are reproducible byte for byte from the release commit:

| Archive | Profile | Files | SHA-256 |
| --- | --- | --- | --- |
| `aee-0.1.0-rc.1.tar.gz` | user | 182 | `3b29a43a27ab08d1f3acdbaeb6f77d8c767e07d2b3a657e06e076d0f91a1c15a` |
| `aee-0.1.0-rc.1-source.tar.gz` | source | 345 | recorded in its `SHA256SUMS` and in the release report (a file inside the source archive cannot carry that archive's own checksum) |

Each archive embeds its profile inventory (`distribution/files.json`) and passes `build-archive.py verify`
(exact layout, uniform metadata, canonical byte stream). The user archive excludes qualification
records, so this record does not change it. The initial [SBOM](../distribution/sbom.cdx.json)
(CycloneDX 1.5, shipped in both archives) states that no third-party component is bundled: distributed
code imports only Node.js built-in modules; Node.js 22+ is the required prerequisite; git, the Codex and
Claude Code CLIs, the Paseo client, Effect packages, RTK and Context Mode are separately installed or
optional externals.

## Reused evidence and new controls

Reused without rerun (no relevant change): E.1–E.6.1 archive, profile, lifecycle and launcher
qualifications ([register](int09e6.md)); E-12 real status line session; E-18 host-project lifecycle;
E-19 real Codex qualification (final archive `bc56b3cc…4588`); G and E/G convergence gates. E.7 changes
documentation, the inventory, an SBOM file and one packaging test; no runtime module changed.

New E.7 controls (2026-12-29, macOS Darwin arm64, Node 22.14.0):

- Mandatory checks of the candidate: Node and Python suites, `check-distribution.py`,
  `check-integration.py`, `check-applicable.py`, `git diff --check` (results in the mission record).
- `tests/packaging_test.py`: new SBOM test (version equals `VERSION`, no bundled component or lockfile,
  SBOM present in the user archive).
- Installation from the user archive with an isolated `HOME` and only `node` on `PATH`: checksum,
  extraction, owner link of `bin/aee`, `aee --version --json` (version and kit root), project `init`
  (dry-run, apply), `validate`, `status`, `update --dry-run`, `rollback --dry-run`, `remove` (dry-run,
  apply), `rollback` restoring the removal, `validate`; program update and rollback by switching the link
  between two program directories, with the project still valid.
- Harness lifecycle on a disposable Claude root holding owner `settings.json` and `CLAUDE.md`: install
  (dry-run, apply), validate, remove; owner bytes unchanged, private history retained.
- After the release commit: rebuild both archives from the clean tree with the same epoch and compare
  checksums with the candidate archives (reported in the release report).
