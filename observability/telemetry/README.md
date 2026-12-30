# Opt-in telemetry attribution

Status: Implemented portable entry point; attribution is prospectively qualified
only within the inherited scope (source archive: `qualification/opt-telemetry.md`).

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

Sandboxed sessions (for example Codex `workspace-write`) can deny writes or mode
changes outside their writable roots; INT-07G recorded `EPERM` from the native
declaration there. `declare` turns any `EPERM`/`EACCES`/`EROFS` into an explicit
result `{"state":"unavailable","reason":"permission-denied",...}` with exit code 4,
without retry, widening or a partial record (directories created before the denial
may remain; a lock cleanup error never masks the original failure); record it as the mission's
`--telemetry unavailable` prerequisite. Least-privilege path: a private `--store`
inside the declared workspace (writable in `workspace-write`); the consent ledger is
only read. If the owner's helper installation itself needs writes outside the
workspace, enabling that is an owner prerequisite (sandbox writable root); AEE
changes no sandbox or global configuration.

Missing or incomplete helpers are typed too: `declare` returns
`{"state":"unavailable","reason":"helpers-unavailable","detail":...}` with exit code 4
(`helper-directory-not-configured`, `helper-directory-missing`, `helper-file-missing`,
`unsupported-helper-interface`); nothing is discovered, installed or substituted.
Before declaring, the read-only preflight diagnoses each prerequisite without loading
helper code or writing anything:

```sh
AEE_AIDD_TELEMETRY_LIB="$AIDD_HELPERS" node scripts/telemetry-context.cjs preflight --rollout "$CODEX_ROLLOUT" --worktree "$TASK_WORKTREE" --store .aee/telemetry/context-bindings.jsonl
```

It reports `ready` (exit 0) or `unavailable` (exit 4) with per-check `ok`, `warn`, `fail`
or `not-checked`: `helpers` (configured absolute directory with `telemetry-dir.cjs`,
`git.cjs`, `consent.cjs`), `thread-identity` (`CODEX_THREAD_ID`), `rollout` (under the
Codex sessions directory, matching identity), `store` (writable nearest directory, no
leftover lock; `warn` outside the workspace), `native-consent-ledger` (readable, native
telemetry not disabled) and `native-telemetry-writes` (`warn` when the native telemetry
directory, resolved by the documented precedence, is outside the workspace: native
`aidd telemetry task` writes bindings there and a `workspace-write` sandbox denies it
unless the owner configured a writable root). Access checks cannot observe sandbox
policy: `ready` is a diagnosis, not a permission qualification, and `declare` remains
fail-closed.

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

## Availability diagnosis

Check layers in order with bounded, local metadata reads. Use the actual installed
AIDD version's procedures; do not assume a hook registered for one harness fires
in another. Diagnostic read authorization does not authorize ingestion or consent
changes. Keep paths, identities, consent records and raw usage private.

| Layer | Required evidence and failure distinction |
| --- | --- |
| Installation | Native AIDD CLI/helper version and supported interface; copied AEE telemetry resources are not a collector |
| Activation | Applicable native hook/explicit ingestion entry point and selected harness; hook presence alone does not establish invocation |
| Consent | Native project consent/configuration resolves to the actual clone identity; do not grant, repair or bypass it implicitly |
| Ingestion | Native reader supports the observed event format and has consumed eligible events; roots/offset metadata alone is not a ledger receipt |
| Ledger availability | Resolved native ledger directory, UTC partition/date, existing rows and covered interval; absence is unavailable, not zero |
| Attribution | Actual-thread prospective declaration and matching response evidence; successful declaration does not create usage rows |

For a missing ledger, distinguish an uninvoked hook from a reader that ran but
produced no eligible rows. Inspect only relevant configuration, native ingestion
code and bounded metadata before assigning ownership. If diagnosis cannot establish
why an invocation failed, retain that uncertainty instead of blaming a provider or
changing AEE. Reuse native ingestion under separate authorization; never replace it
with an AEE collector, fabricate a partition or backdate declarations.

At mission entry record available / unavailable / not authorized with evidence and
the exact external action needed. If telemetry is an acceptance prerequisite,
stop that qualification; independent authorized work can continue with the gap
explicit. The INT-07C/D diagnosis (source archive: `qualification/int07cd.md`) records the
observed installed-version findings without extending earlier attribution claims.

## Native consent and post-usage verification (AIDD 5.9.0)

From the intended checkout, `aidd telemetry status` is the read-only entry check.
The owner can run `aidd telemetry on` interactively and confirm, or explicitly
approve `aidd telemetry on --yes` for non-interactive use. Do not enable it from a
diagnostic authorization. Consent applies to this clone and its linked worktrees,
not all clones. It writes the clone-specific `aidd.telemetry` Git-local token and
an interval in the private native `ledger/consents.jsonl`; it is not committed.
Pre-consent calls are excluded. Identity choice is separate: `--anonymous` can
refuse an already configured identity; never remove a global identity implicitly.

Default storage is `$HOME/.config/aidd/telemetry/`, including UTC daily ledger
partitions, consent/root/cursor metadata and bindings. Resolution precedence is
`AIDD_TELEMETRY_DIR`, then `AIDD_USER_CONFIG_DIR/telemetry`, then
`XDG_CONFIG_HOME/aidd/telemetry`, then the default. These local private files can
contain paths, session/repository identities, task labels, model/version and token
counters. Anonymous person labeling does not remove those identifiers. Native source
transcripts remain private; no raw transcript export is needed for qualification.
`aidd telemetry off` stops future measurement but retains previous data. A machine-wide
forget operation has broader impact and is not a clone-specific rollback procedure.

After owner consent, declare native work using `aidd telemetry task <name>` when
selected, and retain the actual-thread AEE declaration for Codex. In the inspected
version the native command can bind a branch while reporting no Claude session;
that is not proof of Codex session attribution. Each child needs its own supported
prospective binding. After recorded usage, explicitly authorized
`aidd telemetry ingest --quiet` must exit successfully and produce matching eligible
rows. Native `aidd telemetry report` also triggers ingestion; it is not read-only.
Neither consent nor a successful empty ingest proves complete measurement.

## Window coverage without another collector

Both `report` and `coverage` require exactly one ledger input: `--ledger FILE`
for the existing single-file mode, or `--ledger-dir DIRECTORY` for native daily
partitions named `YYYY-MM-DD.jsonl`. For example:

```sh
node scripts/telemetry-context.cjs report --ledger-dir "$NATIVE_LEDGER_DIR" --rollout "$ROOT_ROLLOUT" --store "$PRIVATE_DECLARATIONS" --from 2026-12-24T10:00:00Z --until 2026-12-27T00:00:00Z
node scripts/telemetry-context.cjs coverage --ledger-dir "$NATIVE_LEDGER_DIR" --rollout "$ROOT_ROLLOUT" --store "$PRIVATE_DECLARATIONS" --from 2026-12-24T10:00:00Z --until 2026-12-27T00:00:00Z
```

Directory mode reads every UTC date intersecting `[from, until)`. An exclusive
midnight end does not require that next day's partition. Rows are still filtered
by their event timestamps, including the start and excluding the end, and duplicate
tool/response keys are reconciled across partitions. Each ledger and rollout file is
read up to its size at open; a final unterminated line that does not parse is an
in-progress native append and is excluded and counted (`coverage.incomplete`, `report`
stderr), never treated as a row; a malformed terminated line still fails closed. Rollout
usage records are matched by their top-level type independent of key order; a rollout
holding only legacy `token_count` events counts as `unsupportedRolloutFormats`; rows of
tools other than Codex and Claude Code count as `unsupportedToolRows`. Conflicting
duplicates fail closed. A missing required partition fails explicitly with its UTC date. An
existing empty partition is valid and supplies no rows for that day; it does not
prove complete collection or zero consumption. Inputs are never changed. Keep
all supplied files stable during the read; no atomic multi-file snapshot is claimed.

The existing report was ledger-driven: emitted source responses absent from the
ledger produced no output. This demonstrated stale-ingestion failure mode now has
an explicit read-only diagnostic in the same utility:

```sh
node scripts/telemetry-context.cjs coverage --ledger "$NATIVE_LEDGER" --rollout "$ROOT_ROLLOUT" --rollout "$CHILD_ROLLOUT" --store "$PRIVATE_DECLARATIONS" --from 2026-12-26T10:00:00Z --until 2026-12-26T11:00:00Z
```

`report` output remains unchanged. `coverage` emits aggregate counts only: supplied
Codex source/ledger responses, missing joins in both directions, conflicting source
identities, declared/unknown/ambiguous task attribution and valid/unavailable/invalid
native counter fields. Zero is valid; null/missing is unavailable. It reuses the
same evidence parser, boundaries and duplicate handling without an additional
coverage scan, and neither collects nor adds ledger rows or totals. Keep inputs stable during
reporting; no atomic multi-file snapshot is claimed. Native conflicting duplicate
rows still fail closed. All supplied ledger rows in the interval are considered;
unrelated sessions appear as ledger-without-source, so provide matching scoped
private inputs or interpret them separately. Non-Codex rows are counted separately,
not qualified by the Codex source join.

This diagnoses coverage of supplied inputs, not discovery of every thread, counter
arithmetic correctness or complete native collection. The summary therefore always
marks collection completeness unqualified. Unknown task attribution and automatic
native helper threads must not be hidden. For repeatable snapshots, predeclare all
eligible threads, freeze `[from, until)` and private inputs, ingest after final usage
and reconcile again after closure where authorized. See the
[benchmark protocol](../benchmark-protocol.md) and
INT-07 readiness evidence (source archive: `qualification/int07-readiness.md`).

## Claude Code native session attribution

AIDD 5.9.0 already ingests Claude Code transcripts into the same ledger (`tool`
`claude-code`, key `message.id:<requestId|sessionId>`, normalized `input`, `output`,
`cache_read`, `cache_write`, `cache_write_1h` ⊂ `cache_write`, `reasoning`) and
binds tasks per session: `aidd telemetry task <name>` run inside Claude Code records
the runtime `CLAUDE_CODE_SESSION_ID` in native `bindings/sessions.jsonl` (plus the
branch). AEE adds no Claude declaration or collector; it only reads those files:

```sh
node scripts/telemetry-context.cjs coverage --ledger-dir "$NATIVE_LEDGER_DIR" --native-bindings "$NATIVE_BINDINGS_DIR" --store "$PRIVATE_DECLARATIONS" --from 2026-12-26T00:00:00Z --until 2026-12-27T00:00:00Z
```

With `--native-bindings`, `report` attributes each `claude-code` row by its own
`session_id` to the latest native declaration at or before the row (`declared`),
a `--none` declaration (`unattributed`), a native session carry (`session-carried`),
no declaration (`unknown`) or equal-time disagreement (`ambiguous`). Invalid
binding lines fail closed. Without it, Claude rows remain native pass-through.
Declarations are prospective; branch bindings are not used as session evidence.
Native report may apply a carry earlier than AEE; AEE does not backdate it.

Native subagent and advisor usage is recorded in the parent session (`agent`
`subagent`/`advisor`), so it follows the parent session's declaration with
`parent_session_id` set. The ledger keeps no individual subagent identity
(`subagent_identity: unavailable`); separating validation from other delegated
work inside one session is therefore not supported. A separately declared session
remains separable. `coverage` adds aggregate `claudeCode` counts: rows, sessions,
attribution states, valid/unavailable/invalid counters, per-field measured sums and
per-role sums. Null is unavailable, never zero. No cross-field total is computed.
Codex fields gain the same `measured` sums. `subscriptionQuota` is `unavailable`
and `estimatedApiCost` is `not-computed`: ledger tokens are neither. Native `foldUsage`
and ledger-key deduplication prevent double counting; conflicting duplicates fail.
See the INT-07 Claude Code qualification (source archive: `qualification/int07-claude.md`).

## Canonical mission report (INT-09D4.4)

`aee telemetry report --dir MISSION_DIR [--ledger-dir L --native-bindings B --until ISO [--from ISO]]`
([service](../../core/services/telemetry.mjs)) composes one read-only view (`aee.telemetry.report`,
inside the `aee.cli/v1` envelope; human summary without `--json`). It reads only the native mission
journals (validated, lock-free) and, when a ledger is explicitly supplied, calls the measurement
interface below. It never ingests, declares, changes consent, acquires quota, contacts a provider or
writes; without a ledger nothing beyond the mission directory is read.

| Field | Source and scope |
| --- | --- |
| `duration.execution` | Mission begin to recorded closure (wall clock); `unavailable` while open |
| `duration.humanSupervision` | Always `unavailable`: no supervision-time instrument exists |
| `phases`, `overhead` | Decision, candidate and gate journals: admissions per phase, freezes, verdicts, corrections used/allowed |
| `budget` | Latest recorded decision: phase, admission outcome, decision time/source, phase deadline, account-level window consumption, threshold, ceiling and correction/validation/closure reserves. Missing fields are null; missing decisions/windows are explicitly unavailable. No earlier decision or current policy fills missing historical values. |
| `quota` | Recorded closure `quotaMovement`: `account-level`, `missionAttribution: not-inferred`, concurrent sessions included |
| `tokens`, `agents` | Only the mission measurement (input/output/cache/reasoning per tool and native `agent` role); `not-supplied`/`refused` otherwise. Identities and duplicates are owned by the measurement interface |
| `cost` | `estimatedApiCost: not-computed`, `actualBilling: not-available`; subscription quota is not billing |
| `acquisition` | Strategy per decision (`unknown` for decisions recorded before INT-09D4.4, never reconstructed) and the strategy change journal (sequence, time, authorization, hash) |
| `evidence.reuse`, `interventions` | `unavailable`: not recorded in mission state |

Unavailable values are `null` with a status and reason, never zero. An open mission with a ledger
requires an explicit `--until` (no clock read). `telemetry status` and `declare` remain planned.

Budget values are historical observations in percentage points, not a fresh quota reading or a
new admission. `recordedAt` is the decision time; measurement capture time is not retained in
decision records and `observationCapturedAt` remains unavailable. The threshold already reflects
the phase's protected reserves according to the existing budget gate; the report does not
recalculate it or predict remaining work. Account-level movement includes concurrent sessions.
Correction usage and allowance remain in `overhead`. Human output includes the same compact budget view.

## Mission measurement interface

[telemetry-measure.cjs](../../scripts/telemetry-measure.cjs) turns the same native
evidence into one deterministic, read-only mission measurement
(`aee.mission-measurement/v1`) for later lifecycle and closure integration. It
reuses `report`/`coverage`; it does not ingest, declare, collect or call a model.

```sh
node scripts/telemetry-measure.cjs --task "$TASK" --ledger-dir "$NATIVE_LEDGER_DIR" --native-bindings "$NATIVE_BINDINGS_DIR" --until 2026-12-27T12:00:00Z [--from ISO] [--store FILE] [--rollout FILE]... [--max-lag-seconds N] [--quota-snapshot FILE]...
```

Library: `require('scripts/telemetry-measure.cjs').measure({ task, ledgerDir,
nativeBindings, store, rollouts, from, until, maxLagSeconds, quotaSnapshots })`.

- Window: `--until` is always explicit (no clock read). Without `--from`, the start is
  the earliest prospective native or AEE declaration of the task (`window.source`).
- Partitions: every UTC date intersecting the window is listed as present, empty or
  missing. Missing partitions make the result `incomplete`; available ones are still measured.
- Integrity: malformed lines, rows outside the window, exact duplicates (deduplicated)
  and conflicting duplicates. Malformed or conflicting input returns `refused` without consumption.
- Attribution: rows are `mission`, `otherTask`, `unattributed`, `unknown`, `ambiguous`
  or `notEvaluated`, with unresolved reasons. Only `mission` rows are consumed.
- Roles: per tool, by native ledger `agent` (`main`, `subagent`, `advisor`, `unknown`);
  Codex rows without it fall back to supplied rollout evidence.
  Coordination is `not-separable` and subagent identity `unavailable`; none is invented.
- Counters: invalid mission counters add `invalid-counters` and make it `incomplete`.
  Each per-tool field states `availability`: `measured`, `partial`, `unavailable` or
  `no-rows` (Codex fields exclude `cache_write_1h`), so a missing counter is never zero.
  A mission row with no valid counter, or a tool whose `input` or `output` is unavailable on
  every mission row, adds `unavailable-counters` (`consumption.counterGaps`) and makes the
  result `incomplete`; partly available fields remain an `availability` signal.
- Incomplete input: an unparsable unterminated final partition line adds
  `incomplete-partition-tail` and makes the result `incomplete`, not refused (the partition
  state is `incomplete` only when it has no complete row); incomplete rollout tails and
  legacy rollout formats (`incomplete-rollout-tail`, `unsupported-rollout-format`) also make
  the result `incomplete`; unsupported tools add `unsupported-tool-rows` (`unsupported` counts).
- Freshness: last mission row time and lag to `until` (ledger-wide last row reported
  separately); `stale`/`no-rows` make it `incomplete`.
  Without `--max-lag-seconds` freshness is `unevaluated`.
- Quota: supplied budget-gate snapshots are validated and positioned relative to the
  window as account-level context; `missionAttribution` is always `not-inferred`.
- Status: `measured`, `measured-with-gaps`, `incomplete` or `refused`, with sorted `gaps`.
  `inputFingerprint` hashes every supplied input; equal inputs give byte-identical output.
  `collectionCompleteness` remains `unqualified` and `estimatedApiCost` `not-computed`.

AIDD writes no partition for an idle day, so a missing partition cannot be told
apart from lost evidence and keeps the result `incomplete`. Partitions are scanned,
then attributed once (rows and coverage from the same read). Afterwards every fingerprinted
input is revalidated against digests taken before any read: ledger partitions (changed, removed
or newly present), native session bindings, the declaration store, rollouts and quota
snapshots. A changed, added, removed or replaced input adds `inputs-changed-during-measurement`;
an input that can no longer be read adds `inputs-unverifiable`; both make the result
`incomplete`. `inputConsistency` reports categories and counts only, never paths. Nothing is
retried. Output contains counts, the task label and timestamps only — no session identity,
path, branch or model — but stays private by default. Native ingestion must have run
after final usage (`aidd telemetry ingest`, separately authorized) for rows to exist.

## Native lifecycle friction (INT-09G.4.3)

The existing canonical report adds `lifecycle` from validated private lifecycle events.
`nativeApprovalRequests` and `manualTerminalInterventions` are separate `recorded-partial`
counts, as are recovery episodes. No events means unavailable, rather than a measured zero.
An instrumented interval without a category records zero only within that partial coverage.
`preparation` sums explicitly declared milliseconds when supplied; missing preparation and
human supervision remain unavailable. Event processing duration is local process time, not
human attention. No ingestion, consent change or native quota acquisition occurs during reporting.
Recovered episodes expose a sealed source fingerprint; the current quota delta covers only the
new authorized episode, with earlier consumption/refusals retained in the source.
See [native reliability operations](../../orchestration/native/README.md#native-reliability-operations-int-09g43).

## Recorded budget margins (INT-09G.4.2)

The existing budget view adds derived `headroom`: signed distance to the recorded strict threshold
and additional whole integer points before refusal. Missing historical fields stay unavailable.
For validation decisions, `correctionAfterValidation` illustrates the correction threshold from
that decision's own ceiling/reserves; it is not a new admission or freshness claim. Human output
shows the same margin and warns that validation admission does not guarantee a later correction.
Budget and partial friction fields continue to coexist; neither report acquires quota or infers
mission attribution. See [allocation preflight](../../docs/guides/quota-admission.md#proportional-sizing-and-allocation-preflight-int-09g42).
