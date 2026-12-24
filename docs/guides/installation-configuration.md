# Installation and configuration

AEE v0.1.0 release candidate is an offline project-local kit. Use a reviewed checkout
or extracted source archive. Python 3.11+ is required for installation and checks;
Node.js 22+ is required only for the programmatic runner and its tests. There are
no Python/npm packages to install, global runtime, background server or network calls.
See the [compatibility matrix](../compatibility.md) for measured platform scope.

## Quick start: new or existing project

Run from the AEE source directory; the project may be absent or already contain code:

```sh
python3 scripts/aee.py version
python3 scripts/aee.py install --project ../demo --dry-run
python3 scripts/aee.py install --project ../demo --interactive
python3 scripts/aee.py validate --project ../demo
python3 scripts/aee.py status --project ../demo
```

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

Use `--config requested.json` with install or update. All keys are required, additional
keys and invalid types/values are rejected before writes:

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

The full kit is copied for every selection; these values are declarative, not native
runtime settings. Changing them does not register agents, add hooks, grant permissions,
start servers or install dependencies. Optional recipes require separate deliberate
configuration and explicit authorization. There is no model/effort configuration.
Use `update --config` to change managed configuration; direct edits intentionally cause
hash conflicts. Keep requested configuration files free of credentials.

## Progressive adoption and instruction conflicts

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
