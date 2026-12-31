# Progressive native adoption

Use the existing [INT-06E lifecycle](installation-configuration.md), without a shared
runtime or automatic native configuration merge. The same procedure distributes
Codex and Claude Code resources. Isolated installation checks do not demonstrate
Claude Code operational compatibility. See INT-07C/D evidence (source archive: `qualification/int07cd.md`).

## States and authority

| State | Evidence needed |
| --- | --- |
| Installed | `validate` passes for the selected sidecar; files and hashes exist |
| Configured | Reviewed `config.json` selects mode, harness and optional methodology/resources |
| Activated | Owner explicitly supplies the contract/profile to a native mission or reviews a native instruction reference; record the actual resource revision used |
| Operationally qualified | A representative authorized mission passes its criteria with recorded harness/version, controls, telemetry availability and limitations |

Configuration booleans record intent; they do not activate tools or consent.
Models and reasoning effort remain owner-selected. Native sandbox, permissions,
approvals, authentication and human merge control remain authoritative. AEE never
grants permission by installing a file. Resolve instruction conflicts before work;
a project override cannot weaken native controls or expand business authorization.

## Install reusable global resources

From a reviewed AEE checkout or extracted archive (Node.js 22+ only), choose each harness
configuration root explicitly. The following variables represent owner-selected absolute paths, not
automatic discovery:

```sh
node cli/aee.mjs harness install codex --root "$CODEX_CONFIG_ROOT" --dry-run
node cli/aee.mjs harness install codex --root "$CODEX_CONFIG_ROOT" --yes
node cli/aee.mjs harness validate codex --root "$CODEX_CONFIG_ROOT"
node cli/aee.mjs harness install claude-code --root "$CLAUDE_CONFIG_ROOT" --dry-run
node cli/aee.mjs harness install claude-code --root "$CLAUDE_CONFIG_ROOT" --yes
node cli/aee.mjs harness validate claude-code --root "$CLAUDE_CONFIG_ROOT"
```

Sidecars created by the legacy `python3 scripts/aee.py install --global-harness …` form (optional
facade) carry no scope marker; manage those with the rc.1 lifecycle form (`node scripts/lifecycle.mjs
… --global-harness H --global-root R`), as [installation](installation-configuration.md) explains.

Review dry-run before applying. Each command writes only `<selected-root>/.aee/`.
Native instructions, settings, hooks and AIDD installations are preserved. No new
dependency or optional backend is needed for direct/native missions.

For minimal activation, supply the selected sidecar's
`.aee/kit/templates/missions/native.md` explicitly in a mission. If recurring use
justifies it, the owner can manually add a small reviewed reference in the existing
native global instructions: Codex `AGENTS.md` or Claude Code `CLAUDE.md` in its
configured instruction scope. Use the actual installed absolute contract path;
this is an instruction reference, not a harness configuration key. Review the
installed harness's instruction discovery before relying on automatic loading.
Do not copy this repository's own AGENTS.md/CLAUDE.md over personal instructions.

Example reference text (replace the placeholder with the selected path):

> For an AEE mission, use `<selected-root>/.aee/kit/templates/missions/native.md`.
> Read only the relevant entry gate and scoped role. Apply this project's explicit
> mission scope and native permissions; resolve conflicts before execution.

Do not load the full kit, documentation tree or all role profiles at session start.
Direct operation needs no registered subagents. If a mission needs independent
roles, supply only those [profiles](../../agents/README.md); native registration
is a separate reviewed action and is not qualified by sidecar installation.

## Project-local selection and overrides

A project never silently inherits a global sidecar's selection. To reuse an intact
selection explicitly, copy it with the existing migration operation; the global
source remains intact:

```sh
node scripts/lifecycle.mjs install --project "$PROJECT" --migrate-from "$CODEX_CONFIG_ROOT/.aee" --dry-run
node scripts/lifecycle.mjs install --project "$PROJECT" --migrate-from "$CODEX_CONFIG_ROOT/.aee"
```

Project migration has no canonical `project init --migrate-from` in this version; the rc.1 lifecycle
entry above needs Node.js only (legacy facade equivalent: `python3 scripts/aee.py install …`).

For Claude Code, substitute `$CLAUDE_CONFIG_ROOT/.aee`. Alternatively install the
project with its own `--config` directly. A project can select `harness: "both"`.
Keep a full requested schema-1 configuration in a private owner-selected file,
for example native Codex with an already installed AIDD methodology:

```json
{
  "schemaVersion": 1,
  "mode": "native",
  "harness": "codex",
  "methodology": "aidd",
  "telemetry": false,
  "rtk": false,
  "contextMode": false
}
```

Use `"claude-code"` for a Claude-only selection. `"methodology": "none"` requires
no AIDD. These are full selections, not merged partial override files:

```sh
node cli/aee.mjs -C "$PROJECT" project update --config "$PROJECT_SELECTION" --dry-run
node cli/aee.mjs -C "$PROJECT" project update --config "$PROJECT_SELECTION" --yes
node cli/aee.mjs -C "$PROJECT" project validate
node cli/aee.mjs -C "$PROJECT" project status
```

For project activation, supply `.aee/kit/templates/missions/native.md` explicitly,
or manually reference it from the project's existing native instructions. Record
the chosen project contract as authoritative for that mission; do not load both
copies or merge conflicting global/project selections implicitly. The global
selection remains unchanged. Put mission-specific scope, blockers and budgets in
the mission contract rather than extending personal startup instructions.

Existing native AIDD stays in charge of its skills, hooks, consent and telemetry.
Read installed AIDD skill/actions only when selected and needed; reuse its Frame,
accepted decisions and checks through the [mapping](../../integrations/methodologies/aidd/README.md).
Do not install AIDD through AEE, duplicate its instructions or add a competing hook.
If required AIDD resources are missing, block that path and state the required
external installation/activation; do not switch harness or method silently.

## Update, deactivate and rollback

Obtain a reviewed distribution separately. From that checkout, run `update` with
the same explicit scope flags, first with `--dry-run`, then with `--yes`. Validate and
record the new kit revision. Update global and project sidecars separately; an
update never propagates into other installations. An unchanged update is a no-op.
Do not hand-edit managed kit/configuration files; hash conflicts intentionally block.

```sh
node cli/aee.mjs harness update codex --root "$CODEX_CONFIG_ROOT" --dry-run
node cli/aee.mjs harness update codex --root "$CODEX_CONFIG_ROOT" --yes
node cli/aee.mjs harness rollback codex --root "$CODEX_CONFIG_ROOT" --dry-run
node cli/aee.mjs harness rollback codex --root "$CODEX_CONFIG_ROOT" --yes
node cli/aee.mjs -C "$PROJECT" project rollback --dry-run
node cli/aee.mjs -C "$PROJECT" project rollback --yes
```

For Claude Code global operations use `harness … claude-code` and its root.
Rollback restores the preceding managed snapshot, including configuration; it
does not undo manual native references, packages, hooks, logs or runtime databases.
Before a later mission, reconcile native references with the restored kit. To
deactivate, stop supplying the contract and remove only the manually added AEE
reference/registration through a reviewed native edit. Uninstall is optional and
uses the same lifecycle flags. Preserve unrelated instructions and private data.
See [failure recovery](operations.md#diagnostics-and-failure-recovery) for conflicts
and interrupted writes; there is no force overwrite or automatic repair.

## Diagnose before qualification

1. Run `status` and `validate` with the actual explicit scope. A missing sidecar,
   hash conflict or wrong selection is an installation/configuration issue.
2. Verify which contract revision the native mission actually loaded. An installed
   file or configuration flag alone does not establish activation.
3. Check required CLI authentication and AIDD resources using their existing native
   procedures. Do not expose credentials or assume subscription authentication.
4. Apply the mission entry gate before broad exploration. Check telemetry through
   its [separate layers](../../observability/telemetry/README.md#availability-diagnosis).
   Missing daily data is unavailable, not zero usage. Declare prospectively only
   when the actual thread identity, support, consent and authorization are present.
5. Record native execution results and independent gates for the candidate. Keep
   tokens, context, quota snapshots, estimates and absent data distinct. Compare
   equivalent operational windows before claiming quota improvements.

RTK and Context Mode remain optional and disabled by default; their
existing evidence (source archive: `qualification/extensions.md`) is unchanged. Paseo remains
inactive and fail-closed. Effect remains experimental with only its recorded
synthetic scope. A Node `doctor` probe is needed only for a selected optional path;
it proves capabilities, not operational qualification. No adoption step here
authorizes new dependencies, a backend launch or a paid API.
