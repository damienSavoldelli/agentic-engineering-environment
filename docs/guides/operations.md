# Troubleshooting, upgrades and maintenance

For structural/link/license problems, use [local checks](../../scripts/README.md)
and fix the affected contract or file. Never update the license baseline to conceal
an unintended change. Review untracked files as well as tracked diffs.

For execution failures, inspect the runner's consolidated report and private journal.
[Runner recovery](../../orchestration/programmatic/README.md) covers stale locks,
corrupt/truncated journals, partial side effects and explicit resume. A missing native
CLI/auth/AIDD prerequisite blocks the affected mission; do not install or change
provider/model/settings automatically. Never delete a journal to evade budgets.

Telemetry needs explicit private paths and trusted external helper interfaces for
declarations; read-only reporting does not ingest missing native rows. See its
[guide](../../observability/telemetry/README.md). Empty output does not prove zero use.
Extensions are disabled by default; remove only deliberately added project-local
entries and stop their servers. Data deletion needs owner authorization.

No release migration, upgrade/uninstall automation or global lifecycle script is
provided. Future distribution must preserve user configuration, declare side effects,
review external versions/licenses and define backup, rollback and post-upgrade checks.
KIT-01C is not started by this mission.
