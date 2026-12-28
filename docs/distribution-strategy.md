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

## Release archive contract (INT-09E.1, E.2)

The archive is the single artifact every channel repackages; npm and Homebrew add
delivery metadata only, never logic.

- [I] **Profiles from one inventory**: `distribution/files.json` stays the only list.
  [`distribution/profiles.json`](../distribution/profiles.json) derives each profile by
  exclusion rules that must each match a file and may never remove `VERSION`, `aee`,
  `cli/aee.mjs` or the inventory. `user` (default, `aee-<VERSION>.tar.gz`) is the installable
  program; `source` (`aee-<VERSION>-source.tar.gz`) is the full reviewed tree. A profile archive
  embeds its own filtered inventory, so `verify`, installation (`.aee/kit`) and kit skew checks
  see exactly its members.
- [I] **User profile**: runtime and CLI, embedded resources (agents, templates, policies,
  harness profiles, optional integration sources), user documentation EN/FR, licences and
  metadata. Excluded: `tests/`, `qualification/`, `.github/`, `CONTRIBUTING.md` and the
  maintainer scripts `scripts/build-archive.py`, `scripts/candidate.py`,
  `scripts/measure-contracts.mjs` and `scripts/check-*.py`. The repository checks read
  qualification records, and `aee mission freeze` checks only an AEE development checkout
  ([daily workflow](guides/daily-workflow.md)): from a user kit it fails closed (structural
  check unavailable), exactly as it cannot freeze a host project today. Sizes at 0.1.0-rc.1:
  `user` 160 files, `source` 281 files (gzip sizes are reported by `build`). User documentation may
  cite source-only records (qualification, tests, contributing, repository checks); such links resolve in the
  source archive and repository, and no other link may dangle.
- [I] **Build**: `python3 scripts/build-archive.py build --out DIR [--profile user|source]`
  (DIR new or empty, outside the source tree) writes the archive plus `SHA256SUMS`. The
  archive is verified in memory, then staged and re-verified inside DIR, and only then moved
  into place: on any failure neither archive nor `SHA256SUMS` remains. The build creates
  missing directories one at a time and, on failure, removes only those it created, deepest
  first, never recursively and never when not empty; pre-existing directories are untouched. A release build refuses a working tree with
  tracked or untracked changes; `--dev` explicitly allows one (`release: false`). The
  inventory check runs against the tree being packaged. No network, publication or tag.
- [I] **Reproducible**: one canonical tar writer (PAX, sorted directories then inventory
  order, mode 0755 for directories, `aee` and `cli/aee.mjs`, 0644 otherwise, uid/gid 0
  without names) and `SOURCE_DATE_EPOCH` (default: last commit time) for entries and the
  gzip header. Byte-identical archives were observed with CPython 3.12.12, 3.13.12 and
  3.14.0 (zlib 1.2.12, macOS); other runtimes and platforms are not qualified.
- [I] **Names**: relative POSIX, NFC-normalized, no control characters (Unicode category
  `Cc`: C0, DEL and C1 U+0080–U+009F; other non-ASCII NFC characters are allowed), `.`/`..` segments
  or backslashes; no two paths equal under case folding; no path both file and directory.
- [I] **Private exclusion**: inventory plus a refusal list applied to **every path
  segment** (`.aee`, `.git`, `.claude`, `.codex`, `node_modules`, `.env*`, `*.pem`,
  `*.key`, `*.p12`, `*.sqlite`, `*.db`, `*.log`) at build and verify. No exception exists.
- [I] **Verification** (`verify ARCHIVE`) separates these properties:
  - *Structural conformance*: the embedded `distribution/files.json` is mandatory and
    valid as above; members are exactly the root, the inventory's parent directories and
    its files, in build order, regular files and directories only, root named after `VERSION`.
  - *Byte-stream conformance*: exactly one gzip member with no optional header fields, OS
    byte 255, the entries' timestamp and nothing after it; the decompressed tar stream must
    equal its reconstruction by the builder's own writer, which rejects other tar formats,
    extra blocks, padding or payload after the end marker and non-canonical headers.
    Compressed bytes are deliberately not compared, so a different deflate implementation
    or level of the same canonical tar remains conforming. Reconstruction relies on the
    stdlib `tarfile` writer, observed stable on the versions above only.
  - *Resource bounds*, enforced while reading and inflating (never after a full
    decompression): compressed 16 MiB, uncompressed tar 64 MiB, 4096 members, 8 MiB per
    member. At 0.1.0-rc.1 the source archive is 0.71 MB compressed, 3.1 MB as tar, about 340
    members, largest file 66 KB, so each bound keeps a 10–100× margin for growth.
  - *Reproducibility metadata*: one timestamp, owners, modes, no extra PAX fields. The
    timestamp is the archive's own, never compared with an external `SOURCE_DATE_EPOCH`.
  - *Integrity*: `SHA256SUMS` detects accidental corruption of a download.
  - *Authenticity* is **not** provided: binary conformance, checksums and the embedded
    inventory can be regenerated by anyone. Origin requires signing or provenance ([R] below).
- [I] **Entry points and prerequisites**: `cli/aee.mjs` (canonical, Node.js 22+, enforced
  by the entry and CI) and `aee`. **Python 3 remains a user prerequisite**: the canonical
  project/harness lifecycle, configuration application and Claude status line commands
  still run `scripts/aee.py` as a child process (matrix below). No `node_modules` is shipped.
- [I] **Resource resolution**: from the module location (`import.meta.url`, `__file__`),
  never the working directory or originating checkout. Tested from an extracted user
  archive, another directory, paths with spaces, and a full project lifecycle in an
  isolated home.
- [I] **Versions**: `VERSION` is the program version; `aee --version --json` also
  reports the CLI contract, registry and resource schema.
- [T] Open: zip/Windows layout, archive install versus existing `.aee/kit` copies
  (existing installations are untouched), stable launcher (below).
- **User-kit reserves and owners** (resolution criterion in brackets):
  - D/E convergence: `aee status` capability `qualified.record` values name source
    repository records absent from a user kit; they are references, never read [the output
    contract states they are source-repository paths, or adds availability].
  - D/E convergence: `aee mission freeze` from a user kit inside a host repository records a
    structural failure because the repository checks are absent; it fails closed but should
    refuse as unavailable before recording a candidate [explicit refusal, no candidate record].
  - INT-09E (E.3): `agents/validator.md` names `scripts/check-applicable.py`; the file is
    provenance-pinned, so rewording needs a new provenance record [source-checkout wording with
    refreshed provenance].
  - D/E convergence: `core/services/telemetry.mjs` (INT-09D4.4) joins the `user` profile;
    INT-09D tests and qualification records stay source-only [inventory and profile updated].

### Python responsibilities and Node consolidation (INT-09E.2)

| Responsibility | Current implementation | Reusable Node service | D dependency | Priority | Decision |
| --- | --- | --- | --- | --- | --- |
| Project init/update/rollback/remove, validate/status | `aee project …` → `core/services/sidecar.mjs`, `integration.mjs`, `project-apply.mjs` run `python3 scripts/aee.py` (`apply`, `preflight`, manifests) | `installation.mjs` (read side), `transaction.mjs`, `project.mjs` | Handler wiring only; services are E-owned | Critical path | Port the write path behind the Python suites as black-box tests (E.3) |
| Harness install/update/rollback/remove | `aee harness …` → `sidecar.mjs` → `scripts/aee.py --global-harness` | `harness.mjs`, `transaction.mjs` | Same | High | Port with the project path (E.3) |
| Configuration apply | `configuration.mjs` → `integration.mjs` `writeConfiguration` → `scripts/aee.py update --config` | `configuration.mjs` plan/validate | None | High | Follows the lifecycle port |
| Claude status line (status/enable/disable/menu) | `services/adoption` → `python3 scripts/aee.py claude-quota` → `claude_quota.py` | `core/quota-snapshot.mjs`, `quota.mjs` (store reading) | Adoption handler | Medium | Port after lifecycle (E.3) |
| Legacy forms (`install`, `status`, …) | `aee` → `scripts/aee.py` facade | Canonical commands | Registry aliases (D) | Low | Keep as optional shim through 1.x |
| `aee doctor` legacy flags | `scripts/aee.py doctor` | `services/diagnostics` | None | Low | Canonical already Node |
| Repository checks, candidate, archive builder | `scripts/check-*.py`, `candidate.py`, `build-archive.py` | — | `mission freeze` runs `check-applicable.py` on the AEE checkout (D contract) | Maintainer | Stay Python (ADR 0005 §5); source profile only |

No migration was performed in INT-09E.2: every user-facing responsibility above writes
manifests or native files whose formats are qualified through the Python suites, so a port
needs its own black-box qualification and exceeds this mission's budget.

**Stable launcher contract** ([T], deferred until the dispatcher converges with INT-09D): an
`aee` executable on `PATH` that resolves its own real location (following symbolic links),
executes `node <kit>/cli/aee.mjs "$@"` without a shell, changes no working directory or
environment, forwards signals and exit codes unchanged, and reports the kit path in
`aee --version --json`. Channels (archive, npm `bin`, Homebrew) only provide this launcher.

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
  for the lifecycle child process (a user prerequisite until ported, see the matrix
  above), the optional shim and maintainer tooling. Existing `deterministic` check stays required.
- Publication jobs run only on a human-approved tag and protected environment;
  the [release checklist](release-checklist.md) and independent gates remain mandatory.
