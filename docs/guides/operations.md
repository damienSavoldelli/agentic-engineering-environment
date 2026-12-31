# Troubleshooting, upgrades and maintenance

Use the canonical `node <kit>/cli/aee.mjs` (Node.js only; installed copy:
`node ../demo/.aee/kit/cli/aee.mjs ...`); the examples below use it. Each block also names the
equivalent optional legacy facade form (`python3 aee`, installed `python3 ../demo/.aee/kit/aee`;
Python 3.11+ and Node.js 22+) where one is shown. No development checkout is needed for
installed operations. Retain an external reviewed distribution through uninstall:
the installed entry point is removed by uninstall. See the [daily workflow](daily-workflow.md).
There is no self-download, remote version lookup or automatic migration.
Explicit `--migrate-from` copies an intact AEE selection without moving native
settings or runtime state; see [installation](installation-configuration.md).

```sh
node cli/aee.mjs -C ../demo project status
node cli/aee.mjs -C ../demo project validate
node cli/aee.mjs -C ../demo project update --dry-run
node cli/aee.mjs -C ../demo project update --yes
node cli/aee.mjs -C ../demo project rollback --dry-run
node cli/aee.mjs -C ../demo project rollback --yes
node cli/aee.mjs -C ../demo project remove --dry-run
node cli/aee.mjs -C ../demo project remove --yes
```

Legacy facade equivalents (optional; Python 3.11+ and Node.js 22+):
`python3 scripts/aee.py status|validate|update|rollback|uninstall --project ../demo [--dry-run]`.

Update uses the invoking kit's VERSION and inventory, preserves installed configuration
unless `--config` is supplied, checks hashes and retains the prior managed files. Obtain
and review a new source distribution separately before updating. Repeated installation
with identical bytes/configuration is a no-op and retains the previous rollback point.
Rollback restores the preceding completed mutation, including configuration and version;
a second rollback toggles back. Uninstall removes only unchanged managed files. It keeps
unrelated files, empty directories, the private-tree ignore rule, manifest and history; rollback can restore an
uninstall. Full private-history deletion is a separate manual owner action after checking
for unrelated files. There is no purge command.

## Diagnostics and failure recovery

For activation versus installation and global/project selection diagnostics, use
the [native adoption procedure](native-adoption.md#diagnose-before-qualification).
For missing native daily ledgers, use the [telemetry availability diagnosis](../../observability/telemetry/README.md#availability-diagnosis)
before attributing any consumption or changing configuration.

| Symptom | Action |
| --- | --- |
| Invalid configuration | Use exactly the keys and types in the [reference](installation-configuration.md); booleans are JSON booleans |
| Managed file changed/missing | Preserve edits externally and restore reviewed bytes before retrying; no force option |
| Existing unmanaged `.aee` | Keep it, explicitly relocate it, or choose another project |
| Symlink or destination collision | Inspect it; the installer refuses symlinked managed paths and never follows them for writes |
| Missing CLI/auth/AIDD | Supply separately authorized prerequisites; installation does not diagnose native authentication |
| Provenance/link failure | Run [checks](../../scripts/README.md); do not rewrite license/hash baselines to conceal changes |
| Interrupted write or disk failure | Stop mutations, preserve the entire `.aee` privately, inspect its manifest and `history/`; manually restore a complete reviewed snapshot before validation |

Lifecycle operations are single-process, trusted-local-user operations. Do not run them
concurrently, from a source being edited, or while another process changes managed paths.
There is no whole-tree transactional crash recovery, concurrency lock, signed manifest,
malicious-local-user protection or multi-generation history selection UI. Snapshots detect
ordinary corruption but do not authenticate distributions. Check the source's provenance.
Keep enough disk space for the kit and a complete snapshot per changed operation.

Global sidecars use the same protections through `aee harness install|status|validate|update|rollback|remove
codex|claude-code --root <absolute-root>` (canonical). Unmarked sidecars created by the INT-06E legacy form
are managed with the rc.1 lifecycle form `node scripts/lifecycle.mjs … --global-harness H --global-root R`
(legacy facade: `python3 scripts/aee.py` with the same options).
No global root is inferred. All lifecycle operations, including uninstall and
rollback, stay inside that root's `.aee/`; manually added native references require
separate reviewed removal. New managed files and snapshot directories use 0600/0700;
existing permissions are retained. Dry-run checks metadata destinations as well as
managed-file conflicts before reporting a plan.

Optional dependency preparation manages only `dependencies/package.json`. Backups,
conflict detection and rollback cover that manifest, configuration and the kit.
External `node_modules`, package locks and private execution databases are preserved
and never installed, migrated or rolled back by AEE. Reconcile them manually with
restored pins before reuse; package compatibility does not imply database migration
compatibility. A Node capability or dependency mismatch requires an explicitly
selected compatible runtime/package installation, never a global Node change or an
implicit fallback. Preserve private execution state and unresolved work throughout.

For execution failures, use the runner's [recovery guide](../../orchestration/programmatic/README.md)
and private journal; never delete a journal to evade budgets. Telemetry attribution requires
explicit trusted external helpers and private paths. Empty reports do not prove zero use.
Extensions remain disabled until separately configured; uninstall does not remove manually
registered native hooks, profiles or external tools. Revert those through reviewed native
configuration changes, preserving existing project settings and private data.

## Reproduce an isolated lifecycle

Use disposable directories, including disposable global roots; never substitute an
actual global configuration during qualification. From a reviewed source distribution (Node.js only):

```sh
scratch=$(mktemp -d); mkdir -p "$scratch/demo"
node cli/aee.mjs -C "$scratch/demo" project init --dry-run
node cli/aee.mjs -C "$scratch/demo" project init --yes
node "$scratch/demo/.aee/kit/cli/aee.mjs" -C "$scratch/demo" project validate
node cli/aee.mjs -C "$scratch/demo" project update --dry-run
node cli/aee.mjs -C "$scratch/demo" project update --yes
node cli/aee.mjs -C "$scratch/demo" project rollback --dry-run
```

Legacy facade equivalent (optional; Python 3.11+ and Node.js 22+): the same steps with
`python3 aee install|validate|update|rollback --project "$scratch/demo" [--dry-run]`.

An identical update is a no-op, so the rollback pointer above still refers to the
initial absent installation. To exercise update rollback, supply a reviewed changed
configuration with `--config "$PWD/requested.json"` on both update commands, or invoke the
update from a reviewed newer distribution. Inspect the dry-run, then apply rollback
and validate. Preserve this distinction rather than assuming every command creates
a snapshot. The automated CLI tests (source archive: `tests/cli_test.py`) check source removal,
relocation, replication, changed-configuration update and rollback in temporary roots.

Moving the kit preserves its internal resource lookup. Owner-authored budget commands,
native registrations and Claude statusline commands can still contain absolute paths.
After a move, diagnose them and re-register only with explicit consent; the installer
never rewrites native settings. Keep the chosen Node executable stable or preview and
re-enable with `--node` after an authorized runtime change.
