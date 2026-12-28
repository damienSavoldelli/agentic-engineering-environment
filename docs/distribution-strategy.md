# Distribution strategy

Status: **target strategy (INT-09B)** under [ADR 0005](adr/0005-cli-and-runtime-architecture.md)
for INT-09E/F; items marked [R] remain evaluations. Nothing here authorizes a
registry publication, remote release, package installation or global
configuration change. Implemented today [I]: reviewed source tree, offline
project/global sidecars, hash manifests and single-level rollback
([installation guide](guides/installation-configuration.md)). Runtime basis:
[ADR 0005](adr/0005-cli-and-runtime-architecture.md).

## Principles

One product, one source repository, one version, one public CLI contract. Every
channel ships the same release artifact content; channels differ only in
delivery. No channel installs or configures Codex, Claude Code or any external harness.

## Five separate lifecycles

| Lifecycle | Command (target) | Writes | Rollback |
| --- | --- | --- | --- |
| Program install/upgrade | channel tool (`brew`, `npm`, archive) | program files only | channel's own downgrade |
| Harness resources | `aee harness install\|update\|rollback\|remove H --root R` | AEE sidecar in that harness root | sidecar snapshot |
| Project initialization | `aee project init\|update\|rollback\|remove` | `.aee/` in the project | sidecar snapshot |
| Optional integration preparation/activation | `aee integration prepare\|enable\|disable X` | sidecar selection, pinned optional dependencies | snapshot; disable |
| Configuration | `aee config set`, `--config F` | `config.json` through plan/apply | snapshot |

- [T] Upgrading the program never updates installed resources; `aee status` and
  `aee doctor` report program/resource version skew and the exact `update` command.
- [T] Native registrations (status line, hooks, agent profiles) are separate,
  consented operations with explicit register/inspect/remove commands
  ([contract §6.1](cli-contract.md#61-native-hook-and-agent-profile-registration-t)),
  recorded with their backup. [I] Only the Claude status line has a command today.
- [T] **Coherent rollback**: each mutating command records one transaction (sidecar
  snapshot + backups of the native files it touched). `rollback` restores the whole
  transaction or refuses with exit 4 when any touched native file drifted since it was
  recorded; it never partially restores. Current single-level `previous` pointers
  remain readable.
- [T] Retention: five rollback snapshots per sidecar by default, configurable
  (minimum one) through `aee config`. Pruning removes the oldest unpinned snapshot
  only; snapshots referenced by an incomplete or interrupted transaction, or pinned
  as recovery evidence, are never pruned automatically and do not count toward the limit.

## Channels

| Channel | Assessment | Recommendation |
| --- | --- | --- |
| Release archive (tar.gz/zip) + checksums | Matches current reviewed-source model; channel-independent | **First release** (source of truth for all channels) |
| npm / `npx` | Natural once the Node entry is canonical; `npx` enables trial without install | **First package channel** after INT-09E. Preferred name `agentic-engineering-environment`, subject to availability verification before publication |
| Homebrew (macOS, Linux) | Formula on the release archive with a `node` dependency; own tap first | Second; tap before homebrew-core |
| PyPI via pipx / uv | Only sensible while Python is the entry point; would ship Node code in a wheel | **Defer**; reconsider only if convergence is not accepted |
| WinGet / Scoop | Need a stable Windows story (signals, paths) and preferably a standalone binary | INT-09F after Windows qualification |
| Standalone executables (Node single-executable) | Removes the runtime prerequisite; larger artifacts, per-platform signing | INT-09F where Windows or runtime-less users justify it |

No package channel is required for the [January 4 objective](../ROADMAP.md#int-09-cli-product-and-v10-preparation).

## Release archive contract (INT-09E.1)

The archive is the single artifact every channel repackages; npm and Homebrew add
delivery metadata only, never logic.

- [I] **Content**: exactly `distribution/files.json` (already checked against public
  files by `check-distribution.py`), under one `aee-<VERSION>/` root. Built locally by
  `python3 scripts/build-archive.py build --out DIR` (DIR new or empty, outside the
  source tree) as `aee-<VERSION>.tar.gz` plus `SHA256SUMS`. A release build refuses a
  working tree with tracked or untracked changes; `--dev` explicitly allows one and is
  reported as `release: false`. No network, publication, tag or installation.
- [I] **Reproducible**: sorted members, mode 0755 for `aee` and `cli/aee.mjs` and 0644
  otherwise, uid/gid 0 without names, `SOURCE_DATE_EPOCH` (default: last commit time)
  for entries and the gzip header.
- [I] **Private exclusion**: inventory plus a refusal list (`.aee`, `.git`, `.claude`,
  `.codex`, `node_modules`, `.env*`, keys, databases, logs) for every inventory entry
  and every archive member, files and directories, at build and verify.
- [I] **Verification** (`verify ARCHIVE`) separates three properties:
  - *Structural conformance*: the embedded `distribution/files.json` is mandatory, a
    sorted unique JSON list of safe, non-private paths including `VERSION`, `aee` and
    `cli/aee.mjs`; members must be exactly the root, the inventory's parent directories
    and its files, in build order, with no duplicate, link, device or other type, no
    path outside the root, and a root named after `VERSION`.
  - *Reproducibility metadata*: one timestamp for every member and the gzip header, no
    optional gzip header fields, owner 0 without names, no extra PAX fields, contract
    modes. The timestamp is the archive's own; it is not compared with any external
    `SOURCE_DATE_EPOCH`, which a verifier cannot know.
  - *Integrity*: `SHA256SUMS` (for example `shasum -a 256 -c SHA256SUMS`) detects
    accidental corruption of a downloaded archive.
  - *Authenticity* is **not** provided: checksums and the embedded inventory travel
    with the artifact and can be regenerated by anyone. Origin requires a separate trust
    mechanism (signing or provenance, evaluated as [R] below).
- [I] **Entry points**: `aee-<VERSION>/cli/aee.mjs` (canonical, Node.js 22+, as enforced
  by the entry itself and CI) and `aee` (Python 3.11+ shim for legacy lifecycle forms).
  No `node_modules` is shipped or needed; optional integrations keep their own pinned,
  explicitly prepared dependencies.
- [I] **Resource resolution**: every resource path is resolved from the module location
  (`import.meta.url`, `__file__`), never from the working directory or the originating
  checkout; the working directory only selects user targets. Tested from an extracted
  copy, another directory and paths containing spaces.
- [I] **Versions**: `VERSION` is the program version; `aee --version --json` also
  reports the CLI contract, registry and resource schema.
- [T] Not yet decided: a runtime-minimal profile (tests, qualification records and
  maintainer scripts are shipped today because the reviewed tree links to them), a
  stable `PATH` launcher, zip/Windows layout, and how installed `.aee/kit` copies
  relate to an archive install. Existing installations are untouched.

## Versions and channels

- [T] SemVer for the program; the CLI contract (`aee.cli/vN`), configuration
  `schemaVersion` and resource manifest versions are versioned independently and
  reported by `aee --version --json`.
- [T] Release channels: `stable` and `prerelease` (`-rc.N`); npm dist-tags
  `latest`/`next`; Homebrew stable only. No nightly channel.
- [T] Compatibility window: program N reads resources and configuration of N−1
  minor; contract deprecation follows the [CLI contract](cli-contract.md#7-compatibility-deprecation-and-migration).

## Supply chain and CI/CD (INT-09E)

- Immutable, tag-addressed artifacts; republishing a version is forbidden.
- `SHA256SUMS` for every artifact; verified by channel manifests.
- Signing and provenance: [R] evaluate Sigstore keyless signing and GitHub Actions
  artifact provenance attestations from CI OIDC (npm provenance on publish) in
  INT-09E; identity and verification procedure recorded before the first release.
- SBOM (CycloneDX [R]) per artifact, including optional pinned dependencies as optional.
- Reproducible builds: archives from `distribution/files.json`, sorted entries,
  normalized permissions/owners, `SOURCE_DATE_EPOCH` timestamps; CI rebuilds and
  compares hashes.
- CI matrix: macOS, Linux, Windows × Node 22 LTS and current LTS; Python 3.11+
  for the optional shim and maintainer tooling through 1.x. Existing `deterministic` check stays required.
- Publication jobs run only on a human-approved tag and protected environment;
  the [release checklist](release-checklist.md) and independent gates remain mandatory.
