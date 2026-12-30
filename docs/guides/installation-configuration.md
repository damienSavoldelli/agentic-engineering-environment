# Installation and configuration

AEE v0.1.0 release candidate is an offline project-local kit. Use a reviewed checkout
or extracted archive. Node.js 22+ is the only runtime required by the canonical commands
(`aee project|harness|config|quota statusline|mission|…`), including installation and configuration
(INT-09E.3.2). Python 3.11+ is needed only for the optional legacy `python3 aee …` forms shown below
and for maintainer checks. There are no required Python/npm packages, global runtime, background
server or network calls.
INT-06E adds explicitly selected global AEE sidecars and optional dependency manifests.
See the [compatibility matrix](../compatibility.md) for measured platform scope.

The [Quick Start and daily workflow](daily-workflow.md) uses the canonical
`node <kit>/cli/aee.mjs` (installed: `node .aee/kit/cli/aee.mjs`, Node.js only); resources
resolve relative to that distribution, with no executable-bit or shell wrapper requirement.
The legacy `python3 aee` entry points used in the references below remain supported (optional;
Python 3.11+ and Node.js 22+).

## Install the program and the stable launcher

**Provenance.** No public release of AEE is published yet. The archive `aee-<VERSION>.tar.gz` (user
profile) and its `SHA256SUMS` are built locally from a reviewed source checkout; that build is a
maintainer step with its own prerequisites (Python 3.11+ for the maintainer tool and git; never
needed by users of the archive):

```sh
git status --short                       # a release build refuses a modified working tree
python3 scripts/build-archive.py build --out ../aee-dist
python3 scripts/build-archive.py verify ../aee-dist/aee-0.1.0-rc.1.tar.gz
```

`build` writes `aee-<VERSION>.tar.gz` and `SHA256SUMS` into the new or empty directory; the archive is
reproducible (same tree, same bytes). Copy both files to the machine that will run AEE.
`--profile source` builds the complete reviewed tree (`aee-<VERSION>-source.tar.gz`) for audit. The
modification time is the release commit time; to reproduce published checksums exactly, set
`SOURCE_DATE_EPOCH` to the value recorded with the release candidate. The
[SBOM](../../distribution/sbom.cdx.json), shipped in both archives, lists the separately installed
prerequisites and optional externals; no third-party code is bundled. The release candidate's supported
scope and limits are in the [compatibility matrix](../compatibility.md#release-candidate-support-scope-int-09e7).
**Platforms**: qualified on macOS (Darwin arm64) with Node.js 22.14.0; Linux is configured in CI but
not qualified, Windows is not supported yet.

To install, put the program in a directory you own and link its launcher `bin/aee` into a directory
that is already on your `PATH` (AEE never edits shell configuration). Users need only Node.js 22+:

```sh
VERSION=0.1.0-rc.1
PREFIX="$HOME/.local/share/aee"   # program versions, side by side
BIN="$HOME/.local/bin"            # a directory already on your PATH
shasum -a 256 -c SHA256SUMS       # run where the archive and SHA256SUMS are
mkdir -p "$PREFIX" "$BIN"
tar -xzf "aee-$VERSION.tar.gz" -C "$PREFIX"
command -v aee || true            # check you are not replacing another aee
ln -sfn "$PREFIX/aee-$VERSION/bin/aee" "$BIN/aee"
aee --version --json              # reports the version and data.kit.root
```

The launcher resolves its own real location through the link, runs the canonical CLI of that kit
in the same process (no shell, no working-directory or environment change) and returns its output,
signals and exit codes unchanged. It works from any directory, including paths with spaces.

- **Update the program**: extract the new version next to the old one, then point the link to it
  (`ln -sfn "$PREFIX/aee-<NEW>/bin/aee" "$BIN/aee"`). **Roll back**: point the link back to the previous
  version. **Remove**: delete the link, then the version directory.
- These program operations never touch harness resources, project installations, optional
  integrations, configuration or history. After a program update, a project installed by the
  previous version is reported as `version-skew` by `aee project init --dry-run`, and configuration
  or integration changes refuse with `version-skew` (exit 4) until its resources are updated with the
  separate `aee project update` (and `aee harness update` for global sidecars).
- Completion: `source <(aee completion zsh)` (or `bash`); add that line to your shell configuration
  yourself if you want it permanently.
- **Claude status line**: install the Claude Code harness resources first
  (`aee harness install claude-code --root "$CLAUDE_DIR" --dry-run`, then `--yes`, with the absolute Claude
  Code directory), then `aee quota statusline enable --harness claude-code --root "$CLAUDE_DIR" --yes`. The
  registered capture script is the harness kit's (`$CLAUDE_DIR/.aee/kit/scripts/quota-snapshot.mjs`), run
  with the absolute Node path, so it does not depend on Claude Code's `PATH` and survives program updates,
  rollbacks and the removal of old program versions. From a program version directory, enabling without
  those harness resources is refused (nothing changed). Removing or rolling back the harness resources
  while the status line uses them is refused on every path (canonical `aee harness remove|rollback`, the
  rc.1 lifecycle entry `node scripts/lifecycle.mjs … --global-harness`, and the legacy facade that runs it):
  run `aee quota statusline disable --harness claude-code --root "$CLAUDE_DIR" --yes` first. `aee quota statusline status` reports a registered script or Node
  executable that no longer exists (for example after a Node upgrade through a version manager, or a
  historical activation) and the consented re-enable step (`enable --yes`, with `--node ABS` to choose Node).
  When the root's `settings.json` is a symbolic link, AEE cannot inspect it safely and refuses to remove the
  harness resources (`statusline-unknown`) until it is a regular file.
- `SHA256SUMS` detects accidental corruption only; it does not authenticate the archive.

Without the launcher, every `aee …` command below is also `node <kit>/cli/aee.mjs …`.

## Quick start: new or existing project

Run from the AEE directory (checkout or extracted archive) with Node.js 22+; the project
may be new or already contain code:

```sh
node cli/aee.mjs --version
mkdir -p ../demo
node cli/aee.mjs -C ../demo project init --dry-run
node cli/aee.mjs -C ../demo project init --yes
node cli/aee.mjs -C ../demo project validate
node cli/aee.mjs -C ../demo project status
```

Legacy facade equivalent (optional; Python 3.11+ and Node.js 22+):
`python3 scripts/aee.py install|validate|status --project ../demo`. A first installation with
`--interactive` or `--config` exists only in that legacy form or in the Node lifecycle entry
`node scripts/lifecycle.mjs install --project ../demo --config F`; canonically, run
`project init`, then `project update --config F` (a relative `--config` path is resolved from
the `-C` directory; prefer an absolute path).

Omit `--interactive` for deterministic defaults: direct mode, both harness resource
sets, no methodology and all optional integrations disabled. Every mutation prints
an explicit file plan; `--dry-run` prints it without creating the project. Review
that plan before applying. Paths containing spaces must be quoted.

Installation creates only `.aee/`: `kit/` contains the explicit distribution inventory,
`config.json` the selection, `manifest.json` the version and managed SHA-256 hashes,
and `history/` private rollback snapshots. Its internal `.gitignore` ignores all contents;
do not force-add this tree. New installation directories use owner-only access;
existing project permissions are preserved. Keep private execution output outside
public version control, for example in the runner's ignored `.orchestration/` directory.

## Configuration reference

Inspect the validated installed selection with `aee config show` from the project (canonical,
Node.js only), or the legacy `python3 aee config --project ../demo`.
Use `--config requested.json` with install or update. The original seven keys are
required; only the optional `dependencies` key may be added. Invalid keys/types/values
are rejected before writes. Existing schema-1 configurations need no conversion:

```json
{
  "schemaVersion": 1,
  "mode": "direct",
  "harness": "both",
  "methodology": "none",
  "telemetry": false,
  "rtk": false,
  "contextMode": false
}
```

| Key | Accepted values and behavior |
| --- | --- |
| `schemaVersion` | Integer `1` |
| `mode` | `direct`, `native`, `programmatic`; selects the documented workflow |
| `harness` | `codex`, `claude-code`, `both`; identifies intended harnesses |
| `methodology` | `none`, `aidd`; external AIDD resources remain owner-supplied |
| `telemetry`, `rtk`, `contextMode` | Booleans; record requested resources, never activate them |
| `dependencies` (optional) | `none` (default), `paseo`, `effect`, `both`; prepares a private pinned package manifest only |

The full kit is copied for every selection; these values are declarative, not native
runtime settings. Changing them does not register agents, add hooks, grant permissions,
start servers or install dependencies. Optional recipes require separate deliberate
configuration and explicit authorization. There is no model/effort configuration.
Use `update --config` to change managed configuration; direct edits intentionally cause
hash conflicts. Keep requested configuration files free of credentials.

## Progressive adoption and instruction conflicts

For global/local selection, minimal native references, explicit overrides and
activation/update/rollback diagnostics, follow [progressive native adoption](native-adoption.md).

1. Start a scoped direct mission using `.aee/kit/templates/missions/native.md` and a
   role from `.aee/kit/agents/`. Read only the component docs needed for the mission.
2. For native multi-agent work, use the [native guide](../../orchestration/native/README.md).
   Review dormant profiles and explicitly register selected roles using your installed
   CLI's supported project settings. Registration is manual and not qualified here.
3. For programmatic orchestration, follow the [runner guide](../../orchestration/programmatic/README.md).
   Node.js and already-authorized subscription CLIs are separate prerequisites.
4. Use [AIDD](../../integrations/methodologies/aidd/README.md) only with reviewed owner-supplied
   resources; `none` supports framework-independent missions without any framework.
5. Review [telemetry](../../observability/telemetry/README.md), [RTK](../../extensions/rtk/README.md)
   and [Context Mode](../../extensions/context-mode/README.md) independently before activation.

Existing AGENTS.md, CLAUDE.md, hooks, permissions, native CLI directories, user settings
and root `.gitignore` are never edited or executed by the installer. To make instructions
discoverable, explicitly supply the kit contract in a mission, or manually add a reviewed
reference to existing instructions. Resolve contradictory policies with the project owner;
retain stricter native controls. AEE's own entry points describe this repository and must
not be copied over a project's instructions.

An existing unmanaged `.aee` blocks installation. Modified/missing managed files or
unmanaged destination collisions block all lifecycle mutations without overwriting.
Resolution options: retain the existing installation, save edits outside the kit and
restore reviewed managed bytes, or use a separate project. There is no force overwrite.
See [operations](operations.md) for updates, rollback, recovery and removal.

## Optional global Codex and Claude Code configuration

Global installation uses the same lifecycle in an isolated `.aee/` sidecar under an
explicit harness configuration root. Every global command names the harness and an explicit
**absolute** root (`harness H --root ABS`; the rc.1 lifecycle form needs both `--global-harness`
and `--global-root`, without `--project`). AEE never discovers or reads your actual home
configuration automatically. Supply the actual root yourself only after reviewing a dry-run.
For example, with disposable roots:

```sh
CODEX_ROOT="$(cd .. && pwd)/codex-config"; CLAUDE_ROOT="$(cd .. && pwd)/claude-config"
mkdir -p "$CODEX_ROOT" "$CLAUDE_ROOT"
node cli/aee.mjs harness install codex --root "$CODEX_ROOT" --dry-run
node cli/aee.mjs harness install codex --root "$CODEX_ROOT" --yes
node cli/aee.mjs harness install claude-code --root "$CLAUDE_ROOT" --dry-run
node cli/aee.mjs harness install claude-code --root "$CLAUDE_ROOT" --yes
node cli/aee.mjs harness update codex --root "$CODEX_ROOT" --dry-run
node cli/aee.mjs harness rollback codex --root "$CODEX_ROOT" --dry-run
```

The sidecar contains AEE configuration, the reviewed distribution (including OPT-01
policy, OPT-02/03 telemetry recipes and dormant harness profiles), hashes and backups.
Harness selection is fixed to the explicitly selected scope; mismatched existing
selections block. No native TOML/JSON merge, instruction replacement, profile
registration or hook installation occurs. Existing settings, credentials, permissions,
AGENTS.md and CLAUDE.md stay byte-for-byte intact. To use the global resources, supply
their mission/profile paths explicitly or manually add a reviewed reference in the
native instructions. This is dormant global configuration distribution, not automatic
harness activation. Global choices are never silently inherited by a project.

Global sidecars created with the legacy `--global-harness H --global-root R` lifecycle form
(`python3 scripts/aee.py install --global-harness …`, legacy facade) carry no scope marker and
cannot be told apart from a project sidecar. Keep managing them with that rc.1 lifecycle form,
now Node-only through `node scripts/lifecycle.mjs install|update|rollback|uninstall
--global-harness H --global-root R` (the legacy facade form remains valid), and never run
project-scope `aee` commands from a harness configuration root. New
global sidecars created with `aee harness install HARNESS --root ROOT` carry
`.aee/global-scope.json`, and project commands refuse them. See the
[restriction](../cli-contract.md#int-09c6e2-legacy-global-sidecars-operational-restriction).

INT-09Z-FIN-P2 (Z-24): a legacy global sidecar is now identified when its root is the harness's native
configuration home (`CLAUDE_CONFIG_DIR` or `~/.claude`; `CODEX_HOME` or `~/.codex`, by real path), it is a
managed sidecar for that harness and it holds no project state (`core/services/scope.mjs`); project commands
refuse it like a marked one. Its migration is prepared, not automatic: the service functions
`planGlobalAdoption` / `applyGlobalAdoption` / `rollbackGlobalAdoption` (`core/services/sidecar.mjs`) write
only an adopted `.aee/global-scope.json` (0600) after a plan precondition and consent naming harness and root,
leave every other byte of the root unchanged, and roll back only an unchanged adopted marker. The marker is
created without clobbering and the sidecar is re-verified after the write: a concurrent change fails the apply and
removes only its own marker (INT-09Z-FIN-P2b). CLI (consent-gated; review with `--dry-run` first):

```sh
node cli/aee.mjs harness adopt claude-code --root "$CLAUDE_ROOT" --dry-run
node cli/aee.mjs harness adopt claude-code --root "$CLAUDE_ROOT" --yes
node cli/aee.mjs harness unadopt claude-code --root "$CLAUDE_ROOT" --yes   # exact rollback
```

The real migration of existing installations belongs to the final installation.

Migrate a reviewed AEE selection from a project or another global sidecar using its
`.aee` directory. This imports configuration only, into the current distribution;
it leaves the source, native settings, private history and runtime data untouched:

```sh
node cli/aee.mjs harness install codex --root "$CODEX_ROOT" --migrate-from "$(cd ../demo && pwd)/.aee" --dry-run
node scripts/lifecycle.mjs install --project ../work-project --migrate-from ../codex-config/.aee --dry-run
```

Project migration has no canonical `project init --migrate-from` in this version; the rc.1
lifecycle entry above is Node-only (legacy facade equivalent: `python3 scripts/aee.py install
--project … --migrate-from …`). Replace `--dry-run` with `--yes` (canonical) or drop it (lifecycle entry) to apply. Migration also works with `update`; it cannot be combined
with `--config` or `--interactive`. Source hash conflicts block migration. The global
target's explicit harness wins; other selections, including optional AIDD and dormant
telemetry, are retained. For arbitrary existing native configurations, migration means
preserving them and installing the sidecar alongside them; automatic conversion of
personal native policy is deliberately outside this implementation.

## Optional pinned dependencies and runtime detection

Native/offline use requires neither dependency nor Node probe. To prepare optional
dependencies, explicitly select a manifest with install/update, or the configuration
key. Nothing is downloaded or started:

```sh
node cli/aee.mjs -C ../demo integration prepare both --dry-run
node cli/aee.mjs -C ../demo integration prepare both --yes
node cli/aee.mjs doctor
```

`node cli/aee.mjs doctor --node /path/to/selected/node --sdk-root "$(cd ../demo && pwd)/.aee/dependencies"`
checks the pinned package metadata; the SQLite/Effect runtime capability probe is the read-only Node
script `node scripts/runtime-capabilities.mjs` (run it with the selected Node), which the legacy facade
doctor (`python3 scripts/aee.py doctor --node … --sdk-root …`) also uses.

| Selection | Exact dependencies | Activation boundary |
| --- | --- | --- |
| `paseo` | `@getpaseo/client@0.22.4` | SDK only; no daemon, session, authentication or permission activation; disabled/fail-closed |
| `effect` | `effect@4.2.2`, `@effect/sql-sqlite-node@4.2.2` | Experimental synthetic workflow only; explicit engine selection |
| `both` | All three pins | Installation never composes or selects execution/engine ownership |

`doctor` runs only the selected Node executable (PATH Node when omitted), probes
`node:sqlite.DatabaseSync` and `backup`, and optionally reads package metadata under
the supplied SDK root. It does not import third-party packages, open a database,
change PATH/global Node configuration, launch a CLI session or repair missing features.
`effectRuntime` reports capabilities, not integration readiness. Node 22.14.0 lacks
`backup`; prior synthetic success used Node 22.22.0. Select a separately supplied
compatible executable explicitly. Metadata matches do not prove package integrity.

If the owner separately authorizes fetching dependencies, review upstream licenses,
transitive resolution and existing security reservations first. From the generated
`.aee/dependencies/` directory, use the normal package manager explicitly:

```sh
npm install --ignore-scripts --no-audit --no-fund
```

This separate command can access the network; AEE never runs it. Keep the resulting
lockfile and `node_modules` private, retain/review the lock for reproducible `npm ci`,
and supply that directory as `sdkRoot` to the existing integration. Top-level versions
are pinned; transitive versions are locked only by the owner-generated lockfile.
No package tree or upstream code is distributed. Effect's two packages have previously
recorded MIT licensing; Paseo licensing/security reservations remain those of the
existing integration records, not newly qualified by this preparation command.
Paseo remains operationally disabled and fail-closed after installation.

Switching to `--dependencies none` removes only the managed manifest. Updates and
rollback back up/restore AEE configuration and the pinned manifest, not external
packages, lockfiles, daemons or Effect databases. Reconcile any package tree/lockfile
with the restored manifest separately before use; reinstalling packages is never an
automatic rollback side effect. Existing runtime state must follow the
[Effect recovery rules](../../orchestration/effect/README.md#controlled-recovery).
