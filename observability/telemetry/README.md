# Opt-in telemetry attribution

Status: Implemented portable entry point; attribution is prospectively qualified
only within the [inherited scope](../../qualification/opt-telemetry.md).

The dependency-free Node.js script [telemetry-context.cjs](../../scripts/telemetry-context.cjs)
reads an existing native AIDD ledger and supplied Codex usage/context events. It
does not ingest usage, patch hooks, inspect message bodies or call a model. It
keeps counters, observed context and declared context distinct, deduplicates identical
response identities, refuses conflicting duplicates and preserves unknown attribution.

## External prerequisites and explicit activation

Use Node.js 22+ and Git. Reporting needs only the supplied ledger, rollout metadata
and optional existing declaration sidecar. Declarations additionally need a trusted,
owner-installed AIDD telemetry helper directory exposing `telemetry-dir.cjs`,
`git.cjs` and `consent.cjs` with their own sibling dependencies. These third-party
helpers are external, not redistributed. Their installed version/interface must be
reviewed by the owner; no compatibility with every AIDD release is claimed.

Set `AEE_AIDD_TELEMETRY_LIB` to that directory for the single declaration process.
Loading it executes external code: trusting and authorizing the chosen installation
is a prerequisite. No automatic discovery or installation occurs. Declaration
retains native AIDD consent checks and requires the actual runtime `CODEX_THREAD_ID`
to match the supplied rollout under the configured Codex sessions directory. Do not
invent or override that identity. Each child declares for itself; switching task,
branch or worktree requires a new declaration.

Both commands require an explicit `--store`; use private untracked storage such as
`.aee/telemetry/context-bindings.jsonl`, with private directory permissions. Examples
use shell variables containing owner-selected paths; do not copy private values
into tracked documentation:

```sh
AEE_AIDD_TELEMETRY_LIB="$AIDD_HELPERS" node scripts/telemetry-context.cjs declare --rollout "$CODEX_ROLLOUT" --task SYNTHETIC-TASK --worktree "$TASK_WORKTREE" --store .aee/telemetry/context-bindings.jsonl
node scripts/telemetry-context.cjs report --ledger "$NATIVE_LEDGER" --rollout "$ROOT_ROLLOUT" --rollout "$CHILD_ROLLOUT" --store .aee/telemetry/context-bindings.jsonl --from 2026-12-24T10:00:00Z --until 2026-12-24T11:00:00Z
```

Run only after explicitly authorizing collection/consultation of those private
files. No automatic declaration or global telemetry activation is configured. The
[activation record](activation.example.json) is advisory documentation, not a loaded
runtime configuration. Check private file permissions before use; modes on newly
created files do not repair an existing permissive parent directory.

## Semantics and recovery

Declarations apply from creation onward, never retroactively. A lock refuses
concurrent declaration writers; inspect abandoned locks manually. Records contain
private identities and paths and must remain untracked. A declaration's Git context
is a snapshot, not proof of every later shell command's context or a security identity.

Reporting is read-only and uses a half-open UTC interval. Supply each relevant
rollout and its parent chain. Missing evidence is unknown; conflicting evidence is
ambiguous. Non-Codex rows pass through with a native-attribution marker. No task is
guessed from historical text, cwd or a parent's declaration. Output is private JSONL;
never check it into evidence unredacted. An empty result means no supplied ledger rows
in the interval, not zero consumption or successful attribution.

Remove activation by stopping explicit calls; no hooks or global settings were
installed. Retain/delete private sidecars according to the mission's retention
policy. Never delete or rewrite a native ledger to fix attribution.
