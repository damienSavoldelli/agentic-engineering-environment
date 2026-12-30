# Daily workflow: Codex and Claude Code

The canonical entry point is `node <kit>/cli/aee.mjs`, which needs only Node.js 22+
(INT-09E.3.2); `node <kit>/cli/aee.mjs help` lists the canonical form of every example below.
Later examples abbreviate it as `aee` (defined further down). The optional legacy `python3 aee help` facade and
`python3 scripts/aee.py` remain supported for existing scripts. The facade routes
argument arrays to existing implementations without a shell, implicit decisions,
retries or cwd changes. Delegated routes replace the facade process so native signal
handling, process identity, JSON stdout and exit codes are retained. Run session
commands from the project whose private journal you intend to inspect.

## Quick Start

From an extracted AEE archive or a reviewed checkout, with Node.js 22+ only (`<kit>` is its path):

```sh
cd ../demo
node <kit>/cli/aee.mjs project init --dry-run
node <kit>/cli/aee.mjs project init --yes
node .aee/kit/cli/aee.mjs config show
node .aee/kit/cli/aee.mjs status
node .aee/kit/cli/aee.mjs help
```

The legacy equivalent `python3 aee install --project ../demo` (Python 3.11+ and Node.js 22+)
remains supported for existing scripts.

No menu is required. Defaults disable optional integrations. Installation does not
activate native instructions, profiles, hooks, telemetry or trust. Supply the
installed `templates/missions/native.md` contract explicitly to Codex or Claude Code;
review project instructions, scope, prerequisites and owner decisions first. Native
authentication, model, effort, permissions and worktree trust remain owner-controlled.
See [native adoption](native-adoption.md) for deliberate registration and per-worktree
configuration. Direct work needs no runner or quota activity generated for setup.

For subsequent examples, `aee …` abbreviates the canonical `node .aee/kit/cli/aee.mjs …` from the
project root (Node.js 22+ only); once the stable launcher is installed
([installation](installation-configuration.md#install-the-program-and-the-stable-launcher)), plain `aee`
on `PATH` is the same CLI. From elsewhere,
invoke that entry point by its quoted path. The optional legacy facade `python3 .aee/kit/aee …`
(Python 3.11+ and Node.js 22+) keeps the rc.1 first words. No PATH or global installation is
modified. `aee help [domain]` lists the commands.

## Choose the existing workflow

| Work | Command | Owner action / evidence |
| --- | --- | --- |
| Configure | `aee config show`; `aee project update --config requested.json --dry-run`, then `--yes` | Read validated installed selection; review plan, then omit dry-run. [Reference](installation-configuration.md#configuration-reference) |
| Runtime capabilities | `aee doctor` | Read-only Node/package probe; distinct from native configuration diagnostics |
| Native configuration | `node .aee/kit/orchestration/native/mission.mjs doctor --project . [--dir .aee/mission]` (native helper) | Resolve configuration issues, restart requirements and native trust personally; no automatic repair |
| Prepare budgeted native mission | `aee mission begin --dir .aee/mission --budget B.json --task TASK --gates validator,reviewer --telemetry unavailable --telemetry-reason TEXT` | Supply actual budget, telemetry status/reason and authorized snapshot command; baseline acquisition can refuse |
| Admit execution / progress | `aee mission admit --dir .aee/mission --phase execution`; `aee mission status --dir .aee/mission` | Stop on refusal (exit 3); status has one lifecycle `next` action |
| Renew a reset window | `aee mission renew --dir .aee/mission` (never-admitted missions only) | One tracked acquisition; renews only proven resets; never admits, so run `admit` next |
| Execute a programmatic plan | `aee workflow run PLAN.json --budget B.json --require-gates` | Real dispatch requires mission authorization and configured native CLIs; existing runner owns admission, execution and closure |
| Inspect / wait | `aee session status`; `aee session wait --timeout 30s` | Read journal state; timeout is not completion |
| Recover | `aee session recover` | Only provably abandoned locks; never restarts work. Use `--stopped-confirmed` only after personally confirming runner and children stopped |
| Reconcile | `aee session reconcile PLAN.json --mission ID --journaled` | Reuse recorded accepted evidence; use `--result RESULT.json` for a rejected result with matching provenance, or `--failed [--owner-attested]` for verified/attested failure. [Recovery rules](../../orchestration/programmatic/README.md) |
| Run a Codex mission that writes outputs | `aee -C PROJECT workflow run PLAN.json --journal-dir ABS --authorize-codex-sandbox workspace-write` | Only missions declaring `executionConfig: {"sandbox":"workspace-write"}`; journal, program and budget outside the project, `/tmp` and `$TMPDIR` ([details](../../orchestration/programmatic/README.md#owner-authorized-codex-sandbox-int-09e-e-19)) |
| Inspect or release a quarantined workspace | `aee -C PROJECT workflow release --dry-run`; after inspection `aee -C PROJECT workflow release --owner-attested --why TEXT` | A rejected, interrupted or failed sandboxed Codex run (or a trust-set change after an accepted one) quarantines the workspace for every AEE run; AEE never deletes or restores files; audited in `AEE_STATE_DIR/quarantine/audit.jsonl` |
| Inspect, publish or export protected generations | `aee -C PROJECT workflow generations`; `aee -C PROJECT workflow publish --receipt DIR --owner-attested [--publication-authorization ABS] [--dry-run]`; `aee -C PROJECT workflow export --output ABS.patch [--generation OID] [--dry-run]` | Sandboxed missions never write the project: outputs become a protected generation that later missions read. Export writes a new binary Git patch; inspect and apply it yourself (`git apply --check --index`, then `git apply --index`) after stopping checkout edits ([details](../../orchestration/programmatic/README.md#owner-authorized-codex-sandbox-int-09e-e-19)) |
| Freeze a host-project candidate | `aee -C PROJECT mission freeze --dir PROJECT/.aee/missions/M --check checks/structure.mjs` | PROJECT is the Git top level; clean committed HEAD; the declared check is a project-relative JavaScript file committed in the candidate, run by Node; structural check and validation admission run before independent gates |
| Freeze AEE development candidate | `aee mission freeze --dir .aee/mission --base main` | Use the candidate AEE checkout's own `aee`, clean committed HEAD; structural checks and validation admission run before independent gates |
| Record independent gates | `aee mission gate --dir .aee/mission --role validator --verdict pass --candidate SHA` | Record actual verdict; repeat for reviewer on the same frozen SHA, without sharing peer reports |
| Native closure | `aee mission close --dir .aee/mission --candidate SHA --admit` | Exit 0 only when closed; inspect private `closure.json`, `candidates.jsonl`, `decisions.jsonl`, `gates.jsonl` |

E-19 is accepted: real Codex qualification from the user archive, both independent Validator/Reviewer
gates and native closure (commit `2c7b4ca`).

Without `--check`, native `freeze` checks the AEE helper's own worktree (an installed kit refuses
as unavailable). With `--check FILE` (INT-09E E-18) it freezes the host project selected by `-C`
(default: the current directory), which must be the top level of its Git worktree and distinct from
the AEE program: the candidate is its clean HEAD commit, and FILE is a project-relative `.mjs`, `.cjs`
or `.js` file committed in that candidate (no `..`, no symbolic link in any component), run by the
current Node without a shell, bounded by the freeze deadline and output limit. The check runs with
your effective permissions: it is the project's own code, not a sandbox. Its bytes must equal the
committed blob without Git filters or attributes; its path, SHA-256 and blob are recorded, and the
candidate and the check must be unchanged after it runs. Only the declared file is bound: modules it
imports from ignored paths or outside the project are not. The base defaults to `main` (`--base REF`
otherwise). Once bound, a mission accepts only freezes of that project root and declared check (a freeze
without `--check` is refused too); gates and closure verify that binding.
After any candidate change, renew its affected gates. Only one bounded correction
cycle is allowed where the mission specifies it; never erase journals to reset budgets.

Commit candidates are compared against raw Git object bytes at freeze, gates and
closure, including files hidden by index flags. Tracked and untracked non-ignored
files are in scope; ignored files and private mission state remain outside it.
Stable symlink parents are recorded as boundaries without reading through them;
leaf links remain bound by their target. Malformed binding hashes fail closed.
These checks are detection, not OS isolation: a process with the same privileges
can race filesystem checks and reads (TOCTOU). Technical read-only controls do not
isolate ignored runtime state, environment variables, or another process with
write access. Independent gates still inspect the same frozen candidate.

## Quota observation: owner path

`aee quota statusline status --harness claude-code` (legacy facade:
`python3 .aee/kit/aee claude-quota status`) diagnoses Claude capture, Node/script availability,
installed-kit versus checkout resolution, overrides, and one prioritized `next`.
Use `preview` before `enable --yes`; existing custom status lines require explicit
`--replace-existing`. Enabling is a separate authorized native settings change.
Re-enable with consent after moving an installation or changing the Node path;
absolute quoted statusline paths cannot follow a moved directory automatically.
Project/managed overrides must be resolved at their source. No provider activity
should be generated to make an unchanged reading fresh.

For Codex, `aee quota read --harness codex --codex-bin "$CODEX_BIN"` reads the native interface.
For Claude, `aee quota read --harness claude-code --store "$STORE"` reads the private native capture. Admission
still checks freshness independently. When either is unavailable or stale, read
the provider's official usage display (`/usage` in Claude), record the actual time,
window reset and used percentage in a private owner file, then validate it:

```sh
aee quota record --file "$MANUAL"
node .aee/kit/scripts/quota-snapshot.mjs prefer-manual --file "$MANUAL" -- claude --store "$STORE"
```

(`prefer-manual` has no canonical `aee quota` form in this version; the snapshot script above is
Node-only. Legacy facade: `python3 .aee/kit/aee quota manual|prefer-manual …`.)

Use the [manual schema and policy procedure](quota-admission.md#normal-admission-path).
Codex display **remaining** percentage must be converted to **used** percentage.
`prefer-manual` belongs in the budget's `snapshotCommand` before `begin`; it accepts
only a newer owner reading (or failed native acquisition), never relabels provenance,
and refuses invalid files. Configure the policy to accept `manual` explicitly, or
append a dated, reasoned owner exception. For example, the command array can use the
absolute Node executable, the absolute installed `scripts/quota-snapshot.mjs`, `prefer-manual`,
`--file`, the absolute owner file, `--`, `claude`, `--store`, and the absolute store (Node only).
A legacy array starting with an absolute Python executable and the installed `aee` facade also
remains valid (optional).

| Refusal | Next action |
| --- | --- |
| Native observation unavailable / unchanged Claude observation stale | Supply a fresh official owner observation through the preconfigured fallback; accept manual source explicitly in policy |
| Reserve threshold / remaining capacity | Stop new work; preserve correction, Validator, Reviewer and closure reserves. Inspect the decision; do not restart to evade consumption |
| Reset or usage discontinuity | Preserve the old mission evidence; after a fresh post-reset observation begin a new mission and baseline in a new directory |
| Deadline or correction allowance exhausted | Stop and report; no automated retry |
| Unknown session, native trust or permission refusal | Owner verifies stopped processes / trust / permission in the native tool; diagnostics grant no authority |
| Configuration issue versus execution failure | Use `mission doctor` for native setup; `session status` and recorded rejection diagnostics for runner recovery |

Manual observations never establish measured quota consumption. Concurrent account
use remains included; no mission-specific quota savings are demonstrated.

## Canonical daily adoption (INT-09C)

French equivalent: [utilisation quotidienne](../fr/utilisation-quotidienne.md). Evidence
and limits: INT-09C.6E record (source archive: `qualification/int09c6e.md`). The exact syntax is
in the [CLI contract](../cli-contract.md) and `aee help`. The observed environment
(Claude Code 2.1.326, codex-cli 0.180.0, AIDD 5.9.0, macOS) is not a universal
compatibility guarantee.

Status labels used below:
- **implemented:** fixture-qualified;
- **live:** observed with a subscription-authenticated harness;
- **native only:** no AEE command;
- **unsupported:** refused by AEE;
- **experimental;**
- **unverified.**

The optional legacy facade `python3 aee` keeps its rc.1 meaning for `install`, `status`,
`config`, `doctor`, `mission` and other first words. The canonical forms below use the Node CLI:
`alias aee='node /reviewed/aee/cli/aee.mjs'`, or `node .aee/kit/cli/aee.mjs` inside an
installed project. Run `--dry-run` before every write, then `--yes`. `--yes` never
satisfies a business authorization.

| Task | Canonical commands | Status and restrictions |
| --- | --- | --- |
| Global sidecar | `aee harness install codex --root "$CODEX_ROOT" --dry-run`, then `--yes`; `aee harness status codex --root "$CODEX_ROOT"`; `aee harness update …` | Implemented. Writes `.aee/global-scope.json`; project commands then refuse that root |
| Project setup | `aee project status`; `aee project init --dry-run`, then `--yes`; `aee project validate`; `aee project update --dry-run` | Live. Adds only `.aee/`; user and native files untouched |
| Configuration and diagnostics | `aee config show`; `aee config get mode`; `aee config set methodology aidd --dry-run`, then `--yes`; `aee config diff`; `aee status`; `aee doctor`; `aee permissions show\|check` | Live. One key per `config set`; `version-skew` → `aee project update`; `unknown` doctor checks are not failures |
| Rules | `aee rules list\|audit`; `aee rules show claude-code:project:CLAUDE.md`; `aee rules list --scope global --harness claude-code --root "$CLAUDE_ROOT"`; `aee rules backup --scope project`; `aee rules diff SNAPSHOT`; `aee rules propose SOURCE SECTION --file FILE --dry-run` | Implemented. Read-only; proposals only under `.aee/rules/proposals/`; restore is fingerprint-bound |
| Claude Code profile and hook | `aee agent profile register executor --harness claude-code --scope project --dry-run`, then `--yes`; `aee harness hook register mission-admission --harness claude-code --scope project --yes`; `aee agent profile list`; `aee harness hook list` | Live: registration, discovery, `aee-executor` use and hook invocation observed |
| Quota and admission | `aee quota read --harness claude-code`; `aee quota status`; `aee mission begin --dir DIR --budget B.json --task TASK --gates validator,reviewer`; `aee mission admit --dir DIR --phase execution` | Live. A refusal (exit 3) forbids execution |
| Workflow | `aee workflow validate\|show plan.json`; `aee workflow run plan.json --dry-run`; `aee workflow run plan.json --timeout 15m`; `aee session status` | Live with Claude (explicit programmatic engine). Each mission declares output files; Claude gets only `Edit(./<output>)` |
| Missions and evidence | `aee mission status\|freeze\|gate\|close --dir DIR …`; `aee evidence list`; `aee evidence verify` | Implemented. Canonical freeze accepts clean commit candidates only |
| Snapshots, rollback, recovery | `aee config snapshots list\|pin ID\|unpin ID\|prune`; `aee config rollback --key KEY --to snapshot-ID`; `aee config rollback --to TRANSACTION [--harness claude-code --scope project]`; `aee project rollback`; `aee project recover --transaction ID --action revert\|accept` | Implemented. Native files need exact `--harness claude-code --scope project`, including dry runs; drift, stale plans and corrupt journals refuse |
| Removal | `aee harness hook remove mission-admission --harness claude-code --scope project --yes`; `aee agent profile remove executor --harness claude-code --scope project --yes`; `aee project remove --dry-run`, then `--yes` | Live. Refused while AEE owns registrations; keeps history and evidence. Leaves an emptied `settings.local.json` hook structure and an empty `.claude/agents/` |

Operational restrictions:

- **Legacy global sidecars.** Sidecars created by `--global-harness` carry no marker and
  cannot be identified. Manage them only with the rc.1 lifecycle form, `node scripts/lifecycle.mjs
  install|update|rollback|uninstall --global-harness H --global-root R` (Node only; legacy facade
  equivalent `python3 scripts/aee.py …`). There is no
  automatic migration. Never run project commands, or point `-C`, at a harness
  configuration root.
- **Claude mission-admission hook.**
  - It needs the complete kit runtime tree at the project root (`orchestration/`,
    `core/`, `observability/`, …), and reads `.aee/native/current`.
  - A failing hook (exit 1) is non-blocking: the subagent still launches, without
    admission.
  - Registration is not activation, and activation is not enforcement. Enforcement
    stays advisory and limited to subagent launches.
- **Codex.**
  - AEE hook and profile registration for Codex is unsupported; use native
    `AGENTS.md`, plugins and skills.
  - The native read-only sandbox of an untrusted project is never bypassed.
  - Runner-mediated Codex execution is unverified, because the runner requires
    declared output files.
  - A native read-only `codex exec` can be admitted separately (live).
- **Admission.**
  - Check the structured decision (`admit: true`, no reasons) and bind it to execution
    in one conditional step; never chain admission and launch with `;`.
  - After an unexpected window reset, begin a new mission with a new baseline; there is
    no renewal.
  - `mission admit --dry-run` is advisory and needs an already available valid
    snapshot.
- **AIDD.**
  - `methodology: aidd` is declarative, not activation.
  - Resources are per harness: installed for Codex and absent for Claude Code in the
    qualified environment. Discover them natively (`aidd doctor`, `aidd plugin list`).
  - Live: a read-only Check using `aidd-dev` `05-review` consumed its procedure.
  - Unverified: a full AIDD-driven Frame/Deliver/Check.
  - AEE never installs or changes AIDD.
- **Other options.** Paseo is disabled and fail-closed; Effect is experimental; RTK,
  Context Mode and telemetry are optional and inactive by default. There are no
  automatic model or reasoning-effort changes, and subscription authentication is the
  only qualified mode.
