# Daily workflow: Codex and Claude Code

Use the reviewed distribution's single entry point: `python3 aee help`. The legacy
`python3 scripts/aee.py` and every Node command remain supported. The facade routes
argument arrays to existing implementations without a shell, implicit decisions,
retries or cwd changes. Delegated routes replace the facade process so native signal
handling, process identity, JSON stdout and exit codes are retained. Run session
commands from the project whose private journal you intend to inspect.

## Quick Start

From a reviewed AEE source distribution (Python 3.11+):

```sh
python3 aee install --project ../demo --dry-run
python3 aee install --project ../demo
cd ../demo
python3 .aee/kit/aee config
python3 .aee/kit/aee status
python3 .aee/kit/aee help
```

No menu is required. Defaults disable optional integrations. Installation does not
activate native instructions, profiles, hooks, telemetry or trust. Supply the
installed `templates/missions/native.md` contract explicitly to Codex or Claude Code;
review project instructions, scope, prerequisites and owner decisions first. Native
authentication, model, effort, permissions and worktree trust remain owner-controlled.
See [native adoption](native-adoption.md) for deliberate registration and per-worktree
configuration. Direct work needs no runner or quota activity generated for setup.

For subsequent examples, `aee …` abbreviates `python3 .aee/kit/aee …` from the
project root. From elsewhere, invoke that entry point by its quoted path. Node 22+
on the selected PATH is required for mission, quota and session routes and execution;
installation, configuration and help need only Python. No PATH or global installation
is modified. `aee help mission|run|session|quota` gives route synopses.

## Choose the existing workflow

| Work | Command | Owner action / evidence |
| --- | --- | --- |
| Configure | `aee config`; `aee update --config requested.json --dry-run` | Read validated installed selection; review plan, then omit dry-run. [Reference](installation-configuration.md#configuration-reference) |
| Runtime capabilities | `aee doctor` | Read-only Node/package probe; distinct from native configuration diagnostics |
| Native configuration | `aee mission doctor --project . [--dir .aee/mission]` | Resolve configuration issues, restart requirements and native trust personally; no automatic repair |
| Prepare budgeted native mission | `aee mission begin --dir .aee/mission --budget B.json --task TASK --gates validator,reviewer --telemetry unavailable --telemetry-reason TEXT` | Supply actual budget, telemetry status/reason and authorized snapshot command; baseline acquisition can refuse |
| Admit execution / progress | `aee mission admit --dir .aee/mission --phase execution`; `aee mission status --dir .aee/mission` | Stop on refusal (exit 3); status has one lifecycle `next` action |
| Execute a programmatic plan | `aee run PLAN.json --budget B.json --require-gates` | Real dispatch requires mission authorization and configured native CLIs; existing runner owns admission, execution and closure |
| Inspect / wait | `aee session status`; `aee session wait --timeout-ms 30000` | Read journal state; timeout is not completion |
| Recover | `aee session recover` | Only provably abandoned locks; never restarts work. Use `--stopped-confirmed` only after personally confirming runner and children stopped |
| Reconcile | `aee session reconcile PLAN.json --mission ID --journaled` | Reuse recorded accepted evidence; use `--result RESULT.json` for a rejected result with matching provenance, or `--failed [--owner-attested]` for verified/attested failure. [Recovery rules](../../orchestration/programmatic/README.md) |
| Freeze AEE development candidate | `aee mission freeze --dir .aee/mission --base main` | Use the candidate AEE checkout's own `aee`, clean committed HEAD; structural checks and validation admission run before independent gates |
| Record independent gates | `aee mission gate --dir .aee/mission --role validator --verdict pass --candidate SHA` | Record actual verdict; repeat for reviewer on the same frozen SHA, without sharing peer reports |
| Native closure | `aee mission close --dir .aee/mission --candidate SHA --admit` | Exit 0 only when closed; inspect private `closure.json`, `candidates.jsonl`, `decisions.jsonl`, `gates.jsonl` |

Native `freeze` intentionally checks the AEE helper's own worktree. An installed kit
inside another project cannot freeze that project's Git tree. Use that project's
explicit contract and independent evidence procedure, or the existing programmatic
plan workflow; do not record a pass against another tree or bypass freeze binding.
General external-project native freeze remains a limitation for INT-08F assessment.
After any candidate change, renew its affected gates. Only one bounded correction
cycle is allowed where the mission specifies it; never erase journals to reset budgets.

## Quota observation: owner path

`aee claude-quota status` diagnoses Claude capture, Node/script availability,
installed-kit versus checkout resolution, overrides, and one prioritized `next`.
Use `preview` before `enable --yes`; existing custom status lines require explicit
`--replace-existing`. Enabling is a separate authorized native settings change.
Re-enable with consent after moving an installation or changing the Node path;
absolute quoted statusline paths cannot follow a moved directory automatically.
Project/managed overrides must be resolved at their source. No provider activity
should be generated to make an unchanged reading fresh.

For Codex, `aee quota codex` reads the native interface. For Claude,
`aee quota claude --store "$STORE"` reads the private native capture. Admission
still checks freshness independently. When either is unavailable or stale, read
the provider's official usage display (`/usage` in Claude), record the actual time,
window reset and used percentage in a private owner file, then validate it:

```sh
aee quota manual --file "$MANUAL"
aee quota prefer-manual --file "$MANUAL" -- claude --store "$STORE"
```

Use the [manual schema and policy procedure](quota-admission.md#normal-admission-path).
Codex display **remaining** percentage must be converted to **used** percentage.
`prefer-manual` belongs in the budget's `snapshotCommand` before `begin`; it accepts
only a newer owner reading (or failed native acquisition), never relabels provenance,
and refuses invalid files. Configure the policy to accept `manual` explicitly, or
append a dated, reasoned owner exception. For example, the command array can use
an absolute selected Python executable, the absolute installed `aee` path, `quota`,
`prefer-manual`, `--file`, the absolute owner file, `--`, `claude`, `--store`, and the
absolute store. The existing absolute Node/script form also remains valid.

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
