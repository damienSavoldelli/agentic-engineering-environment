# Troubleshooting, upgrades and maintenance

Use the installer from a retained, reviewed source checkout or its installed copy
(`python3 ../demo/.aee/kit/scripts/aee.py ...`). Keep that checkout through uninstall.
There is no self-download, remote version lookup or automatic migration.
Explicit `--migrate-from` copies an intact AEE selection without moving native
settings or runtime state; see [installation](installation-configuration.md).

```sh
python3 scripts/aee.py status --project ../demo
python3 scripts/aee.py validate --project ../demo
python3 scripts/aee.py update --project ../demo --dry-run
python3 scripts/aee.py update --project ../demo
python3 scripts/aee.py rollback --project ../demo --dry-run
python3 scripts/aee.py rollback --project ../demo
python3 scripts/aee.py uninstall --project ../demo --dry-run
python3 scripts/aee.py uninstall --project ../demo
```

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

INT-06E global sidecars use the same commands and protections: replace `--project`
with both `--global-harness codex|claude-code` and `--global-root <reviewed-root>`.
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
