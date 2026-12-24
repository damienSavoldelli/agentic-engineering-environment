# Troubleshooting, upgrades and maintenance

Status: Foundation operations only; component lifecycle scripts planned.

If the foundation check reports a missing artifact, restore the intended file or
review whether a deliberate architecture change requires updating the contract.
For a broken relative link, resolve it from the containing Markdown file and fix
its target. A license mismatch requires investigation; do not replace the baseline
hash to conceal a license change. Run the check again after a correction.

Use `git status --short` and `git diff --check` to inspect the working tree; review
untracked files too. If a branch operation is blocked by sandboxing, use the normal
approval mechanism instead of bypassing controls. These checks do not diagnose
Codex, Claude Code or AIDD runtimes, which are not integrated yet.

There is no AEE upgrade/uninstall command or release migration path at this stage.
Future upgrades must identify source/target versions, compatibility, configuration
migration, backup, rollback and post-upgrade checks. Installation and removal must
preserve user-owned data and state their side effects before execution. Remove
private runtime data according to a documented retention policy, never automatically
as part of a structural repository check.
