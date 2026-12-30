# Direct and native multi-agent operation

Status: Reusable contracts/profiles integrated. Native lifecycle helper
([mission.mjs](mission.mjs)) implemented and tested with synthetic snapshots; the
Claude Code hook adapter is opt-in and not qualified against a live registration.
No runner required.

A direct native Codex or Claude Code mission can use the
[native mission contract](../../templates/missions/native.md) and a scoped
[profile](../../agents/README.md). Delegate through the harness's own supported
agent mechanism only when independence or useful parallel work justifies it.
Do not launch a coordinator LLM merely to apply deterministic transitions.

Start with the contract's entry gate: check known blockers before broad reads or
agent launches. Record telemetry availability and any supported, authorized
prospective declaration at entry. Missing telemetry blocks telemetry-dependent
qualification, while independent authorized work can continue with the limitation
visible. Use bounded current sections and fingerprinted prior evidence; a manual
contract records obligations but does not enforce them as runtime code.

For gated work: finish Frame, deliver a frozen candidate manifest/commit, and give
independent Validator and Reviewer fresh contexts with the same candidate and
criteria. Keep reports separate; neither reads the other's report. Consolidate
both verdicts and evidence before completion. Sequential checks are still independent.
If the candidate changes, renew the affected gates. Native permissions govern actual
file access; instructions are not an access-isolation boundary.

Apply the [delegation/context policy](../../core/policies/delegation.md): minimal
contracts, conditional inheritance/rereading and event-driven native waits where
available. Owner alone selects models/effort. Preserve human Git authority.
The [programmatic runner](../programmatic/README.md) is optional for persistent
journals, deterministic transitions and executable time/concurrency/correction bounds.
A native/manual contract's budgets are advisory unless its host enforces them.

## Native mission lifecycle

[mission.mjs](mission.mjs) records one native mission in a private state directory
(0700/0600, never a symbolic link; `.aee/` is untracked). It reuses the
[budget gate](../../core/budget-gate.mjs), the runner's budget file format
(`policy`, `snapshotCommand`, optional `baseline`), the delivered
[quota snapshot commands](../programmatic/README.md#native-quota-acquisition),
the closure [budget summary](../../core/mission-closure.mjs) and, when supplied, a
[mission measurement](../../observability/telemetry/README.md#mission-measurement-interface).
It makes no model call, dispatch or network access beyond the owner-selected
snapshot command, and never changes models, effort, permissions or configuration.

| Step | Command (`node orchestration/native/mission.mjs …`, all with `--dir DIR`) | Effect |
| --- | --- | --- |
| Entry | `aidd telemetry task NAME` (Claude Code) or the [Codex declaration](../../observability/telemetry/README.md#external-prerequisites-and-explicit-activation), when available and authorized | Prospective attribution only |
| Begin | `begin --budget B.json --task NAME [--gates validator,reviewer] [--telemetry declared\|unavailable\|not-authorized --telemetry-reason TEXT]` | Validates policy, acquires the baseline (unavailable → `blocked`, exit 1), records prerequisites; refuses a restart |
| Boundary | `admit --phase execution\|correction\|validation\|closure` | Budget gate decision on a fresh snapshot, appended to `decisions.jsonl`; exit 0 admitted, 3 refused |
| Renewal | `renew` | Fresh acquisition through the recorded strategy; renews only proven reset windows of a never-admitted mission. Exit 0 renewed/unchanged, 3 refused; never grants admission |
| Candidate | `freeze [--candidate ID] [--base main] [--no-admit]` | Runs the applicable structural checks (source archive: `scripts/check-applicable.py`) (distribution inventory when paths are added or removed) and the circular-evidence check, records the result, then `admit --phase validation`; exit 0 only when ready and admitted. Default candidate: `HEAD` of a clean worktree. A kit without the repository checks (`user` distribution profile) refuses as unavailable before any record |
| Gates | `gate --role validator\|reviewer --verdict pass\|fail\|blocked --candidate ID` | Records each independent verdict |
| Override | `override --policy P.json` | Owner overrides, appended only |
| Status | `status` | Deadline remaining, last decision, recent gates, closure status and one `next` action |
| Diagnose | `doctor [--project DIR] [--session ID]` (`--dir` optional) | Read-only: mission state, hook configuration versus observed session state, instruction/worktree scope, one `next` action ([lifecycle diagnostics](#lifecycle-diagnostics)) |
| Close | `close --candidate ID [--admit] [--measurement M.json] [--no-quota]` | `--admit` records the closure admission first; fingerprinted `closure.json` plus an unfingerprinted `next`; exit 0 only when `closed` |

The canonical `aee mission freeze` (INT-09C.6D3) calls `freeze` in tracked mode
(`exec: {signal, onSpawn, timeoutMs}`): each `git` and check child is handed to the CLI
supervisor, only commit candidates are accepted, an interrupted check records nothing, and the
validation snapshot is acquired by the caller's tracked child only after a ready candidate record. The legacy command is unchanged.
With `--check FILE` (INT-09E E-18) the same `freeze` receives `hostCheck` and the `-C` project root:
root, path and symbolic links are validated before any Git child; the check must be the committed
content of the clean HEAD candidate, byte for byte without Git filters, and is run by Node; its identity
(`provenance.hostCheck`) is recorded, candidate and check are re-verified after the run, and a
host-bound mission refuses any freeze of another root or check, including one without `--check`
(`candidateChecks` also fails a foreign candidate). Freeze Git calls disable `core.fsmonitor`.

For host `.mjs` checks, freeze reads the committed blob, compares its hash with the verified check,
and supplies those bytes through a private stdin pipe to an ephemeral Node loader. The entry is
not reread from its mutable path; its original URL, relative imports and argv remain unchanged.
Candidate/check drift still invalidates the freeze afterward. Provenance records
`sourceExecution: committed-memory` for supported `.mjs`, `.cjs` and `.js` entry files. Checks are noninteractive; stdin carries the verified entry.
This path was checked on Node22.14.0/macOS; source capture is bounded to4MiB. Unsupported loader
capabilities fail closed. No loader, daemon or configuration is installed globally.

Host Git inspection reuses trusted executable/environment resolution, excludes system/global Git
configuration and disables the root repository's effective clean/smudge/process filters (including
required-driver fallback). It does not execute those drivers to establish a clean candidate.
Submodule-local configuration, imported code and arbitrary same-user host tampering are outside
this qualification; this is not a general hostile-repository or full dependency-graph guarantee.

C/D convergence retains the native transition lock throughout this tracked freeze;
its validation admission calls the internal locked path, never reacquiring the lock.
Canonical mission acquisition uses the same global/per-window split validation as
the native helper, retaining trustworthy partial observations while admission stays
strict. The synchronous, read-only canonical `checkBudget` reads the journals and
uses the native pure resolver/evaluator; it acquires nothing, writes nothing and
confers no admission. An active transition or inconsistent journal refuses that
advisory view. `renew` is also wired canonically as `aee mission renew` (INT-09D4.3).

Both readers share `requiresDecisionHistory`: a declared renewal schema or an
existing renewal journal requires a private regular decision ledger. Missing or
invalid required history refuses; a valid empty initialized ledger is permitted.
Legacy absence is permitted only under the authoritative legacy rules. Advisory
checks never create, initialize or repair evidence.

`freeze` checks the working tree; a commit candidate must be the clean `HEAD`, so the
checks see exactly that tree. `check-applicable.py` selects every affected mandatory
check (distribution inventory for added/removed paths; full integration and provenance for
provenance-pinned files, provenance records or the checker; otherwise links and JSON/TOML of
changed Markdown/JSON/TOML files plus files linking to deleted paths), runs all of them and fails
if any fails. A missing inventory entry or provenance record is reported before any
independent check starts. A failed freeze records no admission and is kept: a later
passing freeze of the same candidate does not replace it, a `pass` verdict on that
candidate is refused and closure is `incomplete` with `candidateChecks: fail`.
Missions begun with this version (`requireFreeze` in `mission.json`) also refuse a
`pass` verdict and closure for a candidate without passing freeze evidence (`candidate
not frozen`); earlier missions keep their recorded semantics. The circular-evidence check refuses a candidate whose
changed or untracked files reference this mission's own state directory (its gates or
closure): those records exist only after the candidate is judged. Candidates without freeze
evidence (for example `scripts/candidate.py`) are reported as `not-recorded`.

Each freeze captures minimal provenance at that moment (private `candidates.jsonl`):
baseline ref and merge base, effective flags (validation admission, check selector),
structural status, exit code, reason code and output hash (the raw output tail is returned
to the caller, never persisted), a hash of the project Claude Code `hooks` settings (per file:
`absent`, `no-hooks`, `invalid` or `present` + SHA-256; user/managed settings and hooks
already loaded by a running session are not observed) and the candidate binding. A commit
candidate is bound to its commit, and its label (for example a branch or `HEAD`) is
re-resolved before a `pass` verdict and at closure: a label naming another commit is
`reference-changed`. The recorded baseline ref must still give the recorded merge base,
otherwise `baseline-changed` (for example a rewritten base). Both refuse a `pass` verdict and
closure; refreeze and renew the gates. A non-commit candidate is bound to the SHA-256 of its
tracked and untracked non-ignored files (mission state excluded): a `pass` verdict and closure
are refused while the content differs (`candidate content changed since freeze`); refreeze and
renew the independent checks. Each verdict is stamped with the freeze it judged; closure counts
only verdicts on the latest freeze of that candidate (`verdicts before the latest freeze ignored`),
so refreezing changed content requires new gates. Content edited while the freeze checks run
fails the freeze. The candidate root is recorded relative to the mission directory.
Freezes recorded before this binding report `not-captured`;
provenance is never reconstructed. `freeze` outside a Git worktree fails with an actionable
error. Mission records are validated on read and before every append: a truncated,
malformed or mis-shaped line fails closed with its file and line, and nothing is repaired.
With `freeze` and `close --admit`, a two-gate mission needs `begin`, `admit
--phase execution`, `freeze`, two `gate` calls and `close` (6 commands instead of 8: the
structural check, validation admission and closure admission are no longer separate).

Admission covers the phase being started: `execution` before delegated or long
work, `validation` before independent checks, `correction` before the single
bounded correction (it consumes the `correction.maxCycles` allowance), `closure`
before closing. A refusal means stop new work and report; missing, invalid, stale
or non-native (when `snapshotSources` restricts) snapshots, provider resets, an
expired deadline or an exhausted correction allowance all refuse. Acquisition errors
are recorded as refusals. Wait for native subagent completion events; do not poll.

Closure is `closed` only when at least one admission was recorded, every declared
gate passed on the same candidate and the last admission was not refused; `blocked` on a blocked gate or a final refusal;
otherwise `incomplete`. Verdicts on other candidates are ignored and reported. It
adds account-level quota movement since the baseline (core `quotaMovement`: `measured`
only between native snapshots, `observed` with `delta: null` when an end is manual;
`missionAttribution: not-inferred`, concurrent sessions included) and, from a supplied measurement, only
its schema, status, gaps and input fingerprint. Identical evidence yields the same
fingerprint. `budget.enforced` is always `false` and `budget.enforcement` is
`advisory`, or `hook-subagent-launch-only` only when at least one hook decision is a
verified live observation: a recorded decision is evidence, not proof that anything
was blocked. The `via: hook` label is self-reported, so closure counts
`budget.hookObservations` from the native PreToolUse fields the hook keeps privately
(`tool_use_id`, `transcript_path`, `session_id`): `verified` when the transcript named
by that session under the Claude configuration directory recorded that Agent/Task tool
use at most two minutes before the decision; `ambiguous` for every row when several
hook rows name the same tool use (a live launch and a replay cannot be told apart);
otherwise `unverified` (manual invocation, synthetic input, missing or foreign
transcript). Someone able to write the transcript or replay a live input within the
window could still forge an observation; this distinguishes, it does not authenticate. A truncated
`decisions.jsonl` line (crash mid-write) makes later commands fail until the owner
removes it; the hook then refuses launches (fail safe). Example budget, with absolute owner-selected paths:

```json
{ "policy": { "deadline": "2026-12-27T01:00:00Z", "maxSnapshotAgeMs": 900000, "snapshotSources": ["native"],
    "timeReserveMs": { "correction": 300000, "validation": 300000, "closure": 120000 }, "correction": { "maxCycles": 1 },
    "windows": { "fiveHour": { "ceiling": 25, "reserve": { "correction": 4, "validation": 5, "closure": 1 } } } },
  "snapshotCommand": ["$NODE", "$AEE/scripts/quota-snapshot.mjs", "claude", "--store", "$STORE"] }
```

Window ceilings are percentage points consumed since the baseline, not absolute
usage (optional `"basis": "consumed-since-baseline"`; `absolute` or any other value is
rejected). With a 40% baseline, ceiling 8 stops execution before 48% minus later
reserves; each decision shows absolute `baselineUsed`/`used`, incremental
`consumed`/`threshold` and absolute `stopAtUsed`. Reserves are held back from the
ceiling and from the provider window's remaining capacity.
An idle Codex window at 0% reports `resetsAt` = capture time + window length, so it
slides between snapshots. When the baseline showed 0%, a changed Codex `resetsAt` is
accepted (decision field `baselineWindow: "idle-slid"`, usage counted from 0) only if it
is earlier than min(baseline `resetsAt`, baseline capture + length) + length − 1 minute:
a successor of any window open since the baseline cannot satisfy this, so a genuine
reset still refuses. No activation call is needed. Non-zero baselines, Claude snapshots,
decreases, stale snapshots, passed resets and exhausted capacity refuse as before.
Claude Code snapshots are re-dated only when the status line renders a changed reading
(a response alone does not prove an unchanged reading fresh); size `maxSnapshotAgeMs`
accordingly or use the `prefer-manual` owner observation. Codex
uses `["$NODE", "$AEE/scripts/quota-snapshot.mjs", "codex"]`.

### Quota freshness and recovery (INT-09D4.1)

What each provider evidences:

| Provider | Evidence |
| --- | --- |
| Claude Code | The documented status line input carries `used_percentage` and `resets_at`, but **no measurement time**. The stored `capturedAt` is the render that established the value. The activity record (schema 3) adds `observedAt`: the time a status line display observation was received (a UI render). It is neither a provider response nor a provider measurement, and it is kept apart from `changedAt`. |
| Codex | `account/rateLimits/read` is an explicit query, so its read time is the measurement time. |

Because of this, an unchanged Claude reading is never treated as fresh, and a
recent receipt is never turned into measurement freshness.

`core/quota-snapshot.mjs` `claudeFreshness` classifies a capture as one of:

- `fresh`;
- `unchanged-unknown`: the status line keeps receiving the same value;
- `stale`: no recent receipt;
- `native-unavailable`: recent observations are older, regressed or expired;
- `missing`;
- `invalid`.

Each state has one `next` action. Legacy activity records (schema 2) carry no
receipt time and stay conservative (`stale`). `aee doctor` reports the state
(`quota.claude.freshness`). Admission thresholds and reserves are unchanged.

**Recovery when native freshness cannot be established.** Never generate activity
to refresh a reading.

1. Diagnose with `aee doctor` (or `aee quota statusline status --harness claude-code`; legacy facade:
   `python3 aee claude-quota status`).
2. If the mission was begun with
   `prefer-manual --file M -- claude --store S` and its policy accepts `manual`
   (`snapshotSources` contains `manual`, or there is an appended owner override
   `{at, snapshotSources: ["native", "manual"], reason}`):
   1. In Claude Code, run `/usage`. Read the current session (5-hour) and current
      week percentages and their reset times.
   2. Write `M` (mode 0600) with this content:
      `{"provider":"claude","source":"manual","capturedAt":"<now, ISO UTC>","windows":{"fiveHour":{"usedPercent":N,"resetsAt":"<ISO>"},"weekly":{"usedPercent":N,"resetsAt":"<ISO>"}}}`.
   3. Validate it with `node scripts/quota-snapshot.mjs manual --file M`.
   4. Run `admit` again.

   The reading stays `source: manual`. It is never converted into a native
   reading. `preferManual` uses it only when it is newer than the native capture.
   The "not lower than the native reading" protection applies only to a window
   whose `resetsAt` matches the native one exactly, as a string. With a
   different or approximate reset time (for example one copied from `/usage`,
   or `…Z` versus `….000Z`), no lower-bound comparison happens. Copy reset
   times exactly. Broader comparison is an INT-09D4.3 requirement.
3. If the mission was begun without `prefer-manual`, one audited owner operation
   recovers it (INT-09Z-A1): `node orchestration/native/mission.mjs manual-recovery
   --dir DIR --manual-file M --reason TEXT --authorized-by owner`. Under one lock it
   appends a dated owner source exception accepting `manual` when the policy does not,
   and records the `prefer-manual` strategy (see **Strategy** below); the begun
   `snapshotCommand` is never rewritten, a manual reading stays manual and native
   observations are preferred when fresher. Then continue with steps 2.1–2.4.
   (`strategy --to prefer-manual` alone remains available when the policy already
   accepts `manual`.)
4. An invalid `strategies.jsonl` (hash chain or semantic check, INT-09Z-B4) keeps every
   admission fail-closed, even with a supplied snapshot. After inspection, the owner may
   quarantine it explicitly (INT-09Z-A3): `node orchestration/native/mission.mjs
   strategy-recover --dir DIR --reason TEXT --authorized-by owner`. Only an invalid,
   private, regular journal is accepted; it is renamed `strategies.invalid-<time>.jsonl`
   beside the mission (never deleted or rewritten), hashed into a hash-chained lifecycle
   `recovery` event, and acquisition returns to the begun command. `missionEvidence` and
   `status` list the quarantine. A valid journal or a non-owner request is refused.

In `prefer-manual` mode each decision records the configured strategy, the source actually
used (`decision.source`) and the selection reason (`acquisition.selection`: `manual-absent`,
`manual-selected`, `manual-not-newer`, `manual-below-native`, `native-limit-reached`,
`native-unavailable`), emitted by the snapshot script on a tagged stderr line (INT-09Z-A3).
Lock-free reports re-read a bounded number of times when only the last line of a journal is
incomplete (an append in flight); a persistent or other defect still fails closed.

## Acquisition reliability, strategy and window identity (INT-09D4.3)

Shared invariants: an acquisition result is either a snapshot with its own provenance
(`native` or `manual`, never converted) or a refusal; freshness comes only from the
provider's own evidence; window identity is an instant comparison; retained
consumption is the per-window high-water mark; a strategy change alters only how the
next snapshot is acquired; admission and lifecycle transitions stay fail closed.

- **Diagnostics.** The Codex app-server's stderr is kept (last 2 KiB), redacted (home
  paths, emails, bearer/API tokens, long opaque identifiers), bounded to one line and
  classified from evidence (`state-database`, `permission`, `authentication`,
  `network`, `other`, `no-diagnostic`) with one next action. The historical SQLite
  failure is reported only when stderr says so. Acquirers return a `category`:
  `acquisition-failed`, `native-unavailable`, `stale` or `invalid`. Categories are
  diagnostic only: every one is still a refusal, and nothing falls back silently.
- **Strategy.** `strategy --to native|prefer-manual [--manual-file ABS] --reason TEXT
  --authorized-by owner` appends a hash-linked `acquisition-strategy` event to private
  `strategies.jsonl`; `mission.json` (policy, baseline, begun command) is never
  rewritten. Only the delivered `quota-snapshot.mjs` command is re-targeted, between
  its native mode and its `prefer-manual` wrapper for the same provider: no arbitrary
  command, source, ceiling, reserve or deadline change. A manual reading is admitted
  only where the policy already accepts `manual`. Every acquiring reader (native and
  canonical admit, freeze, renew, close) uses the latest valid event; a tampered or
  unlinked record fails closed. The command stays native-helper only (owner authorization,
  like `override`).
- **Window identity.** `resetIdentity` compares instants. When either reading is
  manual (an approximate owner reading) a difference of at most five minutes is the
  same window, so consumption keeps accumulating against the retained high water;
  any larger difference remains `different`, which admission refuses as an unexpected
  reset and renewal accepts only with its existing elapsed-reset proof. Two exact
  readings get no tolerance. An approximate timestamp therefore never proves a new window.
- **Freshness.** `snapshotFreshness` reports a `basis`: `explicit-query` (native
  Codex: a recent read is `fresh`; `unchanged-fresh` only against a supplied previous
  query with identical windows), `value-change` (native Claude: delegated to
  `claudeFreshness`, so an unchanged reading is never re-dated) or `owner-observation`.
- **Strategy provenance (INT-09D4.4).** Each new decision row carries `acquisition`: the effective
  `strategy` (`native`, `prefer-manual`, `custom`), its `origin` (`begun` or `strategy-journal`
  with `sequence`/`hash`) and `acquiredBy` (`native-helper`, or `caller` for a tracked canonical
  acquisition that resolved the strategy before acquiring; `superseded: true` if the journal head
  moved meanwhile). A snapshot supplied without provenance records `strategy: unknown`. No command,
  path or argument is stored. Earlier rows are not rewritten and report as unknown. Accounting,
  thresholds, renewal and reserves are unchanged.
- **Canonical renew.** `aee mission renew --dir DIR` acquires once as a tracked child
  through the effective strategy, then calls the native renewal contract. Unavailable
  or interrupted acquisition records nothing; refusal exits 3; admission is never granted.

## Safe quota-window renewal (INT-09D4.2)

```sh
node orchestration/native/mission.mjs renew --dir DIR
node orchestration/native/mission.mjs admit --dir DIR --phase execution
```

These are separate transitions. `renew` accepts only `--dir`: no new budget,
baseline, source override or acquisition command. It acquires using the mission's
existing `snapshotCommand`. A valid unchanged window retains its original anchor
and consumed points; only a proven reset window receives a new anchor. Under the
default renewal contract v1, no admitted mission can renew, even if a later decision
refused. Every phase counts as admission. Contract v2 is described below.

Eligibility requires a valid original mission and decision ledger, no successful
admission, no closure/freeze/gate/validation-claim or unknown activity evidence,
and a complete fresh observation for the same provider and configured windows.
Malformed, missing, unsafe or contradictory records refuse. A reset is established
only when the prior reset instant has elapsed by capture, the new reset instant
is later and still in the future. Same-window usage and identity cannot regress
against anchors, refused decisions or observations retained in earlier renewals.
An identity compatible with the existing bounded idle Codex slide is not a
renewal, even after the initial projected reset instant has elapsed. Its original
anchor and consumption remain. No reset means
`unchanged`, with no event appended, after ordinary eligibility validation.

Renewal also requires the ordinary execution gate's source, clock, deadline,
budget and provider-capacity/reserve checks to pass against the proposed anchors.
It records no successful admission: callers must still run `admit`. Neither quota
unknowns nor receipt times are converted into zero usage or fresh measurements.

### Renewal contract v2: reconciliation separated from authorization (INT-09Z-Q.2)

`mission.json.renewalVersion` is explicit and immutable per mission: `1` (default,
the contract above) or `2`. Any other value, or an event whose version or fields do
not match the mission contract, refuses in every reader. New missions are begun with
v2 (INT-09Z-Q.3); existing v1 missions keep v1. A v1 mission without renewal events can
adopt v2 prospectively through one explicit owner event (`adopt-renewal --version 2
--reason TEXT --authorized-by owner`, lifecycle kind `renewal-policy`, sealed history and
the common position/date rule; `mission.json` is never rewritten); the advisory C/D
reader refuses an adopted mission.

- **Automatic reconciliation** (INT-09Z-Q.3): every admission (CLI `admit`, `advance`,
  freeze validation, closure admission, analysis completion, the PreToolUse hook and the
  canonical `missionAdmit`) retains its single native acquisition once, reconciles it
  under the same eligibility and rules as `renew`, then decides on the reconciled state.
  A renewal is recorded before and independently of the decision, kept when it refuses,
  and reported in the decision row (`reconciliation`: `renewed`, `unchanged` or `refused`
  with the evidence reason); history integrity errors abort the admission instead.
  Every reader (admission, renewal, closure, status, recovery, continuity adoption)
  replays under the effective contract, so an adopted mission stays replayable.
  Invalid evidence is never reconciled; the refusal's next
  action asks for a fresh observation instead of a new mission. `renew` stays available
  and idempotent with it. `status` and reports only read: they expose the effective
  contracts and, under v2, the retained cumulative accounting. The closure quota
  movement is segmented under v2 (`delta` is the cumulative consumption, with `carried`,
  `segments`, `bound` and declared `unobserved` intervals).

- **Reconciliation** (`renew`) records a legitimate reset as evidence. It validates the
  evidence only: accepted sources, freshness, provider, reset identity (prior reset
  elapsed by capture, new reset later and in the future) and no regression against
  decisions, observations or earlier renewals. It is allowed after successful
  admissions and with candidates, gates and validation claims present (all preserved,
  never rewritten); a closure or unknown mission evidence still refuses.
- **Authorization** (`admit`) is unchanged and remains the only grant. Budget, hard
  ceilings, reserves, provider capacity, deadlines and the correction allowance are
  decided there. A renewal may therefore be recorded while admission stays refused;
  only a dated owner override extends a ceiling.
- **Accounting** is segmented: a renewal closes the window's current segment at its
  observed high-water mark (an observed lower bound) and the new segment counts from
  0. Admission compares the cumulative `carried + used − base` with the unchanged
  threshold (`basis: consumed-since-baseline-segmented`). Unobserved intervals and
  possible gaps are declared, never estimated. A segmented state whose `carried` differs
  from the exact sum of well-formed, ordered closed segments is refused.
- **Events** carry `version: 2`, the active `continuityVersion` and a `segments`
  witness per renewed window (`carried`, closed segment); v2 events also bind the
  contract in their mission identity. A segment closes at the highest observed usage
  admission already counts (including the conservative Codex continuity-v2 high), so
  a renewal never lowers counted consumption. Replay recomputes the witness; any
  difference refuses.
- **Continuity contracts** of renewal events, admission decisions and accounting
  observations are resolved by one common rule: the mission contract, or the latest
  owner adoption whose recorded history counts precede the record. Dates must agree
  with positions, the adoption must still bind the exact history it sealed, and each
  declared `continuityVersion` must equal its applicable contract (absent only for
  legacy contract-1 records and v1 renewal events). Writers apply the same rule
  before appending: a transition dated before an adoption, or an adoption earlier
  than a record it seals, is refused without writing. A rehashed record contradicting
  its applicable contract is refused; a fully rewritable journal is not thereby
  authenticated.
- **Resumption** is deterministic: a repeated renewal of the same window is
  `unchanged`; an interruption after a renewal and before admission grants nothing and
  never counts a segment twice.

### Uncertainty and governance modes (INT-09Z-Q.5)

Admissions, status and closure separate the **observation** (a provider reading), the
**counted consumption** (cumulative segmented lower bound), the **authorized envelope**
(thresholds and limits), the **reserves** and the **uncertainties** (unobserved intervals,
possible skipped windows, unaccepted readings, account-level scope). Unavailable data is
`null` or `unavailable`, never zero. Under renewal contract v2:

- **Ceiling compliance** is computed per window, independently (`version: 1`):
  `verified`; `unverifiable` when a closed segment has no observation of that window
  captured strictly after its last granted admission (observations are retained, accepted
  readings dated by their snapshot capture time, never by a decision clock; work admitted
  later was not observed; nothing is estimated) or no consumption was counted; `exceeded-at-observation` when the observed
  cumulative consumption is above the mode's limit (strict: the effective ceiling;
  adaptive: the hard ceiling; advisory: the hard ceiling if any); `not-applicable` in
  advisory mode without a hard ceiling. A verified weekly window is reported as
  `coveredBy: weekly` on an unverifiable five-hour window, never as its proof. Admission
  decisions carry `ceilingCompliance` per window; existing mode semantics are unchanged.
- **`requireVerifiedCeiling`** (governance `schemaVersion: 3`, strict only, default off):
  an unverifiable window refuses admission (renewals are still recorded). The owner may
  enable or disable it through a dated governance override (`requireVerifiedCeiling`) on a
  schema-3 policy. The governance service does not migrate a schema-2 policy: it emits
  schema-2 overrides for it, so the option is refused there; only an owner-authored policy
  may carry a schema-3 override on a schema-2 base (stricter only). Schema-3 policies refuse
  governance overrides of a lower schema; unknown schemas refuse.
- **Closure axes** stay independent: technical result (gates, candidate checks), lifecycle
  (`status`), `budgetCompliance` (per window, or `unavailable` with its reason) and
  `measurementQuality` (source, bound, unobserved intervals, unaccepted observations,
  account-level scope). Neither compliance nor uncertainty changes the technical result
  or the lifecycle status.
- **Closing observations**: `status` lists `segmentClosing` hints for windows whose open
  segment holds admitted work without a later observation (take a native observation
  before the shown reset). No acquisition is scheduled automatically: the native helpers
  and runner have no scheduler, and polling is excluded; an explicit `renew` in the same
  window retains such a closing observation.
- **Journal corruption vs temporal order**: a structurally invalid decision row is
  `corrupt admission history` and aborts the transition; rows recorded out of order by
  callers with explicit clocks are accepted history: v1 still refuses renewal (`admission
  history out of order`), v2 reconciles and records `historyOrder: out-of-order` in the
  decision's reconciliation, rewriting and dropping nothing.

### Inter-mission account registry (INT-09Z-Q.4)

Concurrent missions on one provider account share a local registry
(`orchestration/native/account-registry.mjs`) under `quarantineRoot()/quotas/<accountKey>/`
(`$AEE_STATE_DIR` or `~/.local/state/aee`). It is **activated by the owner** through the CLI
(`aee quota account enable --provider claude|codex [--alias A] [--lock-wait-ms N] --yes`, which writes the
user-level `quotas/accounts.json` in 0600; `aee quota account status` and `verify` are read-only;
`disable --yes` is refused while an enrolled mission is active and never deletes journals). Activation is **per provider**
(INT-09Z-Q.8): a provider absent from `accounts.json` is not active, so enabling Claude never enrols Codex missions.
Registries stay manageable whatever the current configuration (INT-09Z-Q.9): each records its provider and
alias in a private `account.json`; `aee quota account status` also lists registries under `quotas/` whose key is
not configured (for example a provider removed from `accounts.json` while its missions still reserve, or journals
kept after `disable`), and `verify` and `release` accept `--registry-key KEY` to manage them without re-enabling
the provider; `disable` stays refused while any registry holds an active mission. A mission enrolled for a provider later removed
from `accounts.json` keeps enforcing through its frozen account with the default lock wait (the configured
`lockWaitMs` no longer applies to it). A configuration naming no provider is reported inactive. Without activation nothing is written. Test processes never reach the default state directory (INT-09Z O3
incident, fixed in INT-09Z-FIN-P1): under the Node test runner (`NODE_TEST_CONTEXT`, inherited by children) and
without an explicit `AEE_STATE_DIR`, `quarantineRoot()` resolves one private directory (0700) under the repository's
git-ignored `.aee/test-state/` (outside the sandbox-writable temporary roots), exported to the children it spawns,
and fails closed if it cannot be created. A repository test file run directly (`node tests/<name>.test.mjs`) is
covered too (INT-09Z-FIN-P1b). Old private roots are removed with the source-only maintainer script
`node scripts/clean-test-state.mjs [--older-than-minutes N] [--yes]` (dry run by default; active and symlinked
entries and the current `AEE_STATE_DIR` are kept). A v2 mission begun while the registry is active freezes its account
(`accountRegistryVersion: 1`, `account: { provider, alias, key, enrolment }`); v1 missions and missions
begun before activation are never enrolled.

- **Identity and privacy**: `accountKey` hashes provider and alias; the mission key hashes a random
  enrolment identifier with the mission start and baseline. The journal holds no secret, provider
  identifier or local path; the private `pointers.json` (0600, outside the hashed chain) maps a mission
  key to its local directory only for terminal proofs.
- **Journal** (registry version 2, INT-09Z-Q.6): append-only, hash-chained records (`enrol`, `admission`,
  `observation`, `release`) in `registry-<first sequence>.jsonl` segments rotated every 10 000 records and
  never deleted automatically. Each record seals the digest of the state it produces. `head.json` (atomic
  checkpoint) is trusted only when its sequence and hash are the last record's, the last two records
  re-hash and chain, and the digest of its state equals the last record's sealed digest (bounded read);
  otherwise the state is rebuilt by full replay, which re-checks every sealed digest. So accidental
  corruption and a falsified checkpoint are detected and never make an admission more permissive. Bounded
  validation does not see tampering in middle records, nor a last record whose sealed digest was resealed
  to match a falsified checkpoint: the full replay at every new enrolment and `aee quota account verify`
  detect both (sealed digests no longer match the events). A record rewritten consistently with its events
  (and, a fortiori, a complete consistent rewrite of the journal by the local user) is indistinguishable
  from a legitimate one: no authenticity is claimed (same limit as mission journals). The enrolment replay
  runs under the account lock: with very long journals, set `--lock-wait-ms` above the replay time (about
  1 s per 10 000 records), otherwise concurrent operations waiting for the lock refuse (fail closed). Measured on 10 000 records: admission 4.9 ms through
  the checkpoint (2.8 ms without registry), full replay about 1.0 s. Truncated, corrupt, gapped, digest-inconsistent or unknown-version journals refuse
  (version-1 registries, never activated outside tests, are refused); nothing is repaired.
- **Reservations** (policy quantities, never consumption): a mission reserves nothing until an admission
  is granted (enrolment and refused attempts carry no claim, so refused missions cannot block others);
  each admitted mission records its claim:
  protected later-phase reserves plus its remaining envelope by its own mode (strict soft threshold,
  adaptive hard threshold, advisory none), so protected + envelope never double counts. An admission
  is refused when `max(capture, account high-water of the same window identity)` is not below
  `100 − max owner reserve − own protected reserves − Σ active peers' claims`, or when its capture is
  older than the latest account observation. Windows are independent; one mission is one peer.
- **Authorization**: the registry never authorizes; it can only add refusals. Order: mission
  observation/renewal → registry record + checkpoint → mission decision (with its registry reference).
  Locks: mission then account, never the reverse; no acquisition under the account lock; bounded wait,
  never stolen or expired; a busy or invalid registry refuses the admission (`account registry
  unavailable`). A registry admission left without a mission decision grants nothing and is reported as
  `recovered` by the next admission.
- **Release**: terminal closure (`closed`, `completed-analysis`) or recorded abandonment; a terminal peer
  whose release was not written is proved from its sealed closure when it blocks; otherwise only a
  motivated owner release (`account-release --provider P --mission KEY --reason TEXT --authorized-by owner`)
  for a vanished or unreadable mission (without a private pointer the owner must add `--missing-pointer`
  after checking the mission is not active). A mission whose frozen account key does not match its provider
  and alias refuses. A v1 mission adopting v2 (`adopt-renewal`) while the registry is active freezes its
  account in the adoption event and enrols without any reservation. Expiry, inactivity or a vanished process never release. The
  programmatic runner journal has no link to native missions, so a runner stop cannot reduce a claim.
- **Observations**: only a capture the mission itself accepts enters the registry (credible: same
  provider, captured no later than the transition clock, fresh, accepted source, unexpired window; limited
  to the windows the mission accounted for); a refused or untrusted capture never does. Peers' past
  observations of the same window identity, captured before its reset, can close another mission's
  segment under the Q.5 rule; each decision records the account observations it used, and closure,
  status and the advisory preview replay the union of those recorded observations (filtered by their
  clock). Admissions and `renew` record the same windows: those the retained reading accepted. Explicit `renew` records an account observation.
- **Limits**: sessions outside AEE, old controllers, missions not enrolled and other machines are
  invisible to the registry and covered only by absolute observation; a network-mounted state directory
  is unsupported (exclusive creation is not reliable there).

### Private event schema and accounting

The original `mission.json.baseline`, policy and historical decisions are never
rewritten by renewal. New missions add `renewalVersion: 1` and initialize private
empty decision/renewal ledgers. Existing mission records are not migrated.

Each complete line in `renewals.jsonl` has:

| Field | Contract |
| --- | --- |
| `type`, `version` | `quota-renewal`, `1` |
| `sequence`, `previous` | One-based sequence and prior event hash, or null |
| `mission` | SHA-256 of stable mission identity including the original baseline and acquisition command |
| `decisions` | `{count, hash}` binding the complete decision prefix present at renewal |
| `policy` | Exact policy used; subsequent policies may only append existing supported owner overrides |
| `snapshot` | Entire original acquisition snapshot, preserving provider, source and capture time |
| `renewed` | Deterministically ordered configured window names whose resets were established |
| `at`, `hash` | Transition wall time and SHA-256 of the canonical event body, excluding `hash` |

Replay validates the chain, decision prefix and per-window eligibility before
deriving anchors. Each anchor references one actual observation; no synthetic
mixed native snapshot is created. For a five-hour-only reset, the weekly anchor
and its consumption remain intact, and vice versa. Both resets advance both.
Later admissions carry `{sequence, hash}` renewal references; missing referenced
events refuse. Admission and closure reject regressions against retained renewal
observations, including higher readings for an unchanged window.

Accounting continuity (D4.2-R1) is derived separately from raw readings. For each
window it retains its immutable accounting anchor, a high-water used value, and
the reset identity established by positive evidence. Replay orders renewal events
by their bound decision-prefix count and folds existing admission window evidence,
including trustworthy budget refusals. Lower or ambiguous readings do not replace
this effective state. Positive established identities cannot shift merely because
a provider projection changes; such observations refuse even if usage increases.
Only a validated renewal can advance the selected anchor after the latest
established reset elapsed. Zero-only projections retain the existing bounded idle
rule. Invalid/unauthorized/stale admission evidence establishes no new accounting
state; contradictory historical successful admissions fail closed. No record is
migrated, repaired or rewritten. Closure may still report cross-window usage as
`reset` (unknown), which neither establishes a new anchor nor reports zero usage.

R2 applies that same accounting transition to every mission-bound acquisition:

| Boundary | Acquisition and retention |
| --- | --- |
| `begin` | Immutable original baseline; initializes private observation journal |
| `admit` | Retains a raw observation before appending its admission decision |
| `freeze`, native hook | Use the same locked `admit` boundary |
| `renew` | Retains the acquisition even if unchanged/refused; only validated renewal changes anchors |
| `close`, combined close admission | Both acquisitions use the same retention path; a later close cannot erase a higher reading |
| `status`, `doctor`, gates, override | No acquisition; existing accounting evidence remains unchanged |

`observations.jsonl` uses the existing private append-only JSONL and transition
lock, not another accounting engine. Each `quota-observation/v1` entry retains
the complete raw snapshot, transition (`admit|renew|close`), wall receipt time,
sequence/prior hash, stable baseline identity, bound decision/renewal prefix
counts and hashes, and the window names accepted by the existing continuity
function. Invalid-schema acquisition is not retained; valid but unauthorized,
stale or ambiguous readings cannot advance effective state. Coherent windows
advance independently, even when another window refuses.

Replay interleaves observations, renewal events and decisions by their bound
prefix counts; duplicate evidence is idempotent under the high-water rule.
Only authorized renewal events change anchors. Observation chains and ordering
fail closed when inconsistent/truncated/missing. New missions add
`observationVersion: 1` and initialize the journal; legacy records are not rewritten,
and start retaining observations prospectively on their next acquisition.
Historical acquisitions without raw evidence are not reconstructed. Standalone
quota reads without a mission identity are outside this mission accounting scope.
The original combined-close admission clock limitation remains deferred to D4.3;
the new observation receipt clock is evaluated after acquisition.

R3 separates global trust from individual-window validation. `splitSnapshot`
validates the envelope and normalizes each window independently;
`accountingSnapshot` checks provider, authorized source and capture freshness
before exposing any trustworthy windows. Missing, malformed or expired peer
windows do not suppress a valid window. Global failures expose no accounting
windows. Strict `normalizeSnapshot` and required-window checks still determine
admission, independently of retention. Acquisition delivers globally valid raw
partial data to this common path; initial baselines remain strictly validated.
Journal replay uses the same split validation. A refused operation can retain
valid per-window evidence without granting admission or changing an anchor.

The budget gate accepts optional `windowBaselines` containing complete original
observations keyed by configured window. Omitting it retains legacy behavior.
Renewed window output adds `baselineSource` and `baselineCapturedAt`. Closure and
status add renewal count/hash/window metadata only when renewal occurred. Manual
anchors remain manual, require an already authorized source policy and cannot
produce measured quota deltas. Account movements remain non-attributable.

### Concurrency, interruption and compatibility

Native admission, renewal, override, freeze, gate recording and closure share an
exclusive private `transition.lock`, created with the existing `open(..., 'wx')`
primitive. Nested freeze/close admissions retain the same lock. Hook claims and
their admissions are serialized together; same-process hooks retain their existing
parallel-role semantics through a local queue. A conflicting external transition
refuses immediately, rather than racing or waiting indefinitely.

The lock is never stolen or expired automatically. Interrupted operations can
leave a lock or incomplete line: preserve that evidence and stop for owner
inspection. Complete repeated renewal against the same window is idempotent and
appends nothing. Append uses the existing native JSONL mechanism; truncated lines,
invalid chains or partial initialization are never repaired automatically.

Legacy admission remains compatible without a renewal journal. Legacy missions
with an intact private refusal ledger can renew without changing `mission.json`.
Missing decision evidence cannot establish renewal eligibility and refuses. New
missions require both initialized ledgers; no silent historical reconstruction.
All concurrent writers must use this updated native helper. The lock coordinates
cooperating native operations; it is not protection against arbitrary state editing,
old incompatible writers or unrecorded external activity. Admission remains advisory
on Codex. Broader technical immutability and evidence continuity remain GOV work.

The canonical shared CLI registry and C services are unchanged. C integration must
use the updated native exports, preserve the optional renewal evidence and expose
the native command separately if desired; no C/D operational qualification is claimed.

## Enforcement boundaries

| Control | Codex native | Claude Code native |
| --- | --- | --- |
| Budget admission at subagent launch | Advisory: the session must call `admit` | Enforceable only after the owner registers the opt-in PreToolUse hook ([harness guide](../../integrations/harnesses/claude-code/README.md#optional-budget-admission-hook)); live admission and refusal qualified in INT-07G (subagent launches only); `validation` only under the [role classification](#role-classification) rules (exact profile name registered in the project, role declared, frozen candidate, once per role and candidate), never prompt text, otherwise the stricter `execution` (the type remains model-selected: advisory) |
| Admission at other boundaries (checks, correction, closure, direct work) | Advisory (`admit`) | Advisory (`admit`) |
| Stop on refusal | Advisory | Blocked subagent launch only; the main session can continue direct work |
| Deadline / correction allowance | Decided by `admit`, advisory | Same; hook applies execution/validation thresholds |
| Quota snapshot | Native app-server read | Native status line capture; no programmatic read |
| Independent gates | Native fresh contexts; recorded verdicts | Same; subagent identity unavailable in telemetry |
| Telemetry declaration / measurement | Existing declaration and measurement utilities | Native `aidd telemetry task`; `telemetry-measure.cjs` after authorized ingestion |
| Permissions, model, effort | Native, unchanged | Native, unchanged |

Unsupported: in-flight interruption of a running subagent on budget, exact mission
quota attribution, coordination-cost separation, per-subagent usage in Claude Code,
mid-turn snapshot refresh in Claude Code, and any Codex hook enforcement (no
supported hook interface was qualified). Concurrent `admit` calls each use their
own snapshot without reserving in-flight consumption, as in the runner.
A same-named `aee-validator`/`aee-reviewer` launch that satisfies every classification
rule can still consume the correction reserve once per role and frozen candidate, never
the closure reserve; the idle Codex slide rule is covered by synthetic
regression tests only (no live idle-to-active capture recorded).

## Lifecycle diagnostics

[doctor.mjs](doctor.mjs) backs `mission.mjs doctor` (INT-08C). It is read-only: it reads
the project `.claude/settings.local.json` and `.claude/settings.json`, the user
`settings.json` under the Claude configuration directory, instruction files and the
recorded mission state; it writes nothing, never changes configuration and never
approves worktree trust. Exit 0 with a JSON report and one `next` action.

| Question | Source | Values |
| --- | --- | --- |
| Configured (next session) | AEE `mission.mjs hook` PreToolUse entries now in settings | `nextSession`: `will-register`, `will-not-register`, `undetermined` (unreadable settings) |
| Installed | Script path of each registration, `$CLAUDE_PROJECT_DIR` expanded | `installed`, `missing-script`, `unknown` |
| Effective (running session) | Hook rows recorded for `--session` (the hook input `session_id`) versus configuration time | `observed-active`, `stale-active` (observed after its registration was removed), `not-observed`, `undetermined` |
| Restart required | Session start (first transcript timestamp) versus the latest settings or `.claude/` change | `true`, `false`, `null` (unknown) |

Configuration describes the next session only: INT-07G observed a running Claude Code
session keep invoking the hook after its settings file was deleted. Absence of a
registration is therefore never reported as inactive: without a later observation the
running session is `undetermined` and the next action is to restart Claude Code. Issues
reported with a fix first: several AEE registrations (each launch admitted once per
registration, observations ambiguous), a user-scope registration (applies to every
project and worktree), a script or `--dir` outside the project/worktree, a relative
path, a missing `--dir` or script, an unexpected matcher. Managed, plugin and
command-line hook sources are not inspected. Paths containing spaces are not parsed.
An absent user `settings.json` or project `.claude/` directory (possibly deleted) leaves
configuration time unknown, so the running session stays `undetermined`. Any change under the project `.claude/`
(including native permission saves) conservatively sets `restartRequired: true`.

Instruction preflight resolves the Git root, distinguishes a `linked` worktree from the
`main` checkout, and requires `AGENTS.md` and a `CLAUDE.md` referencing it inside that
root (a symbolic link resolving outside is `outside-scope`). Ancestor `CLAUDE.md` /
`CLAUDE.local.md` files, which Claude Code may also load, are listed as warnings.
`.claude/settings.local.json` is untracked and per checkout: a hook registered in the
main checkout is not configured in a new worktree, and vice versa. Native worktree or
folder trust is reported as `native-owner-confirmation`; it is neither read nor approved.
Codex reports `hook: unsupported (admission advisory)`.

`status`, `close` and `doctor` share one deterministic `next` action: admit execution,
freeze, run the missing independent gates on the frozen candidate, single correction or
close, stop and report on a refusal or passed deadline, and after closure move the state
directory aside (removing the hook needs a restart). Hook fail-closed messages name
`doctor` as the next step.

### Role classification

Hook launches record the declared role (`subagent_type`) and a classification in the
private decision row; closure counts them in `budget.roleClassification`. `trust` is
always `advisory`: the type is model-selected and not identity or authorization.
`validation` is chosen only for `gate-profile`: an exact `aee-validator`/`aee-reviewer`
name, registered as `.claude/agents/<name>.md` with the same `name:` in the project
(`CLAUDE_PROJECT_DIR`), whose role the mission declared, when a frozen candidate exists
and no earlier hook launch of that role was classified validation for it. The once-per-role
rule is atomic: the hook takes a `validation-claim-<role>-<candidate hash>` file in the
private state directory by exclusive creation, so of parallel launches exactly one gets
`validation` and the others `repeat-gate`; a claim is kept even if the admission is then
refused, and any other claim error fails closed. Otherwise
`execution`: `missing`, `other` (for example `general-purpose`), `ambiguous` (case or
separator look-alikes), `unregistered-gate`, `undeclared-gate`, `no-frozen-candidate`,
`repeat-gate`. Uncertain metadata can only tighten the threshold. Recorded gate verdicts
remain the mandatory independent gates; a classification never records or replaces one.

### Integration boundaries

- INT-08A (admission, quota freshness, statusline acquisition): `doctor` reuses the
  existing `admit`/budget gate unchanged; after a refusal, `next` appends the gate's own
  owner action (`decision.next`). Integrated: closure quota movement is the core export.
- INT-08B (runner sessions, journals, reconciliation): untouched; runner session state
  keeps its own `status` next action.
- INT-08D (telemetry attribution/provenance): role classification, hook observations
  and `next` are exposed only through existing private decision rows and closure fields;
  no collector is added. Integrated: validation privilege requires the latest freeze to
  pass with its binding intact, the claim is per freeze, and `next` ignores verdicts
  stamped with an earlier freeze. Unreadable settings or mission state keep the running
  hook state `undetermined`.

## Native reliability operations (INT-09G.4.3)

Implemented extensions to the existing native helper and application services. Qualification
is scoped to targeted deterministic regressions and the recorded operational admission;
no blanket sandbox, recovery or cross-platform qualification is implied.

Use the harness's supported native execution approval proactively for an authorized operation
blocked by a known sandbox restriction. Request the necessary approval rather than asking
the owner to execute commands. Preserve security controls and business authorization. Fall
back to an owner terminal only when no supported authorized execution mechanism is available.
The recorded G.4.3 admission used this path successfully; sandbox SQLite access itself remains
unresolved under Z-01. Bounded/redacted acquisition diagnostics and fail-closed admission remain
the existing `scripts/quota-snapshot.mjs` mechanisms. Do not retry a known failing sandbox path.

All commands below use `node orchestration/native/mission.mjs` and explicit `--dir DIR`.
They extend the same lifecycle, lock and budget evaluator; there is no parallel engine.

| Operation | Native arguments | Contract |
| --- | --- | --- |
| Assisted entry | `advance --phase execution --budget B.json --task TASK --criteria-hash SHA256 --actor agent` | Begin only when absent, then acquire and record execution admission. Existing missions retain their policy/history. |
| Assisted validation | `advance --phase validation --candidate ID --base REF --actor agent` | Existing freeze checks and validation admission; independent gates still follow. |
| Assisted correction | `advance --phase correction --actor agent` | Existing correction admission and cycle limit; no work is dispatched. |
| Assisted closure | `advance --phase closure --candidate ID --actor agent` | Verify bound candidate and latest independent verdicts before spending acquisition capacity; then existing admitted closure. |
| Analysis entry | `begin --budget B.json --mode analysis --criteria-hash SHA256` | Explicit analysis mode, empty implementation gates. Execution admission is still required. |
| Analysis completion | `complete-analysis --evidence E.json` | Nonempty absolute path/SHA-256 references verified before and after fresh closure admission. Records `completed-analysis`, `qualified: false`; no artificial candidate. |
| Administrative abandonment | `abandon --reason TEXT --authorized-by owner` | Explicit owner authorization required. Records `abandoned`, `qualified: false`; no quota acquisition, fabricated verdict or deletion of refusals. |
| Budget recovery episode | `recover --into ABS_NEW_DIR --budget B.json --candidate ID --criteria-hash SHA256 --reason TEXT --authorized-by owner` | New authorized episode, fresh native acquisition, verified source continuity, then separate fresh phase admission. |
| Friction observation | `intervention --kind native-approval-request --actor agent` | Explicit partial event; use `manual-terminal-intervention` for an owner terminal action. Optional `--preparation-ms N` is declared, never inferred. |

`advance` never changes permissions, policy or strategy, launches work, auto-recovers a
refusal, or manufactures gate verdicts. Native assistance does not grant authorization.
An actor flag is attribution supplied by the caller, not authenticated owner identity.
The source `begin` also remains available; implementation mode keeps its mandatory gates.
Analysis completion and abandonment are terminal for hooks/admission but cannot become an
implementation-qualified closure. Evidence remains available for reporting.

### Clock and reserve protection

Implicit closure admission uses the time after acquisition; explicit clocks retain strict
future, stale and regressing checks. An admitted closure reuses its admission observation
instead of issuing a second acquisition. `closedAt` reflects completion when no clock was
explicitly supplied. The existing strict budget thresholds and phase/time reserves are unchanged.
Assisted closure refuses missing qualification prerequisites before acquiring quota.
These changes remove avoidable operations; they cannot control concurrent account consumption
or guarantee that remaining provider capacity will suffice. No zero-reserve shortcut is supplied.

### Recovery continuity and accounting

Recovery requires a blocked implementation mission, matching recorded `criteriaHash`, a currently
verified frozen candidate, unchanged project hook evidence, and passing applicable independent
gates on the latest freeze. The original acquisition strategy is retained. Missing legacy
criteria/binding evidence refuses gate reuse; it is never reconstructed from a summary.
The source mission is unchanged. Its complete mission, budget decisions, refusals, quota
observations, candidate/gate records and closure are referenced by a sealed fingerprint.
The destination retains a source link and new explicitly authorized episode baseline. Prior
consumption is neither subtracted nor claimed saved; it remains in the source episode.
Reads fail closed if source evidence changes; candidate binding is checked again for closure.
Interrupted recovery may leave a prepared directory: preserve it for owner inspection, do not
delete it to retry. Recovery returns `admission: false`; it never grants execution or closure.
The synchronous advisory budget service refuses recovered episodes when it cannot validate this
continuity; use the native lifecycle. G.4.1 has not been recovered by this implementation.

### Friction evidence and coordination

Private `events.jsonl` is hash-linked under the existing transition lock. It records assisted
transitions, explicit intervention categories, terminal outcomes and recovery links. Missing
instrumentation remains unavailable. Counts are partial; declared preparation durations and
actors are not provider measurements or authenticated identity. No consent or telemetry collection
is activated, and supervision time remains unknown.

The regression scenario measures six separate lifecycle transition calls versus three bundled
calls with the same candidate and two gates. This demonstrates command automation, not a universal
human-time reduction: shell grouping already reduces manual checkpoints. Operationally, G.4.3
entry required zero owner terminal executions, versus one G.4.1 entry terminal block; native tool
approval requests remain separate and may themselves require owner attention.

Coordinate acquisition with Z-01, freshness with Z-02, recovery with Z-03 and gate continuity
with Z-04/05. Native helper/API additions do not register new canonical CLI routes. Packaging
changes are limited to the shipped test inventory and existing distributed instruction resources;
coordinate those resources with E before integration. No other worktree is synchronized.

## Versioned owner control

See [budget, time and owner control](../../docs/budget-owner-control.md) for new advisory defaults, explicit hard limits, independent time constraints, persistent policy files and auditable maintenance. Legacy policies remain strict; owner adjustment never grants admission or waives evidence requirements.

## Native renewal and continuity contracts (INT-09G.4.4)

Renewal recognizes the mandatory reliability-version-1 `events.jsonl` through the same chain
validator as ordinary lifecycle reads. Empty instrumentation is allowed. Validated refused
execution-entry events must have a matching refused execution decision; native approval-request
instrumentation and validated prospective continuity adoption are non-execution metadata.
Other activity, ambiguous events, malformed chains, successful admissions, candidate/gate/closure
records and unknown files still refuse. Explicit analysis missions keep their empty gate contract;
implementation missions retain required gate declarations. Renewal still proves the actual reset,
keeps unchanged-window accounting and never grants admission.

### Explicit continuity versions

Contract 1 remains the default for new and existing missions: exact native positive-window identity,
with separately documented manual approximation and Codex idle-window handling. New qualified
missions may explicitly select `begin --continuity-version 2`. Contract 2 is restricted to native
Codex `fiveHour`, whose duration is mapped from the provider's 300-minute window. Other providers,
quota windows, manual readings and idle projections retain their existing separate rules.

The provider interface returns integer epoch seconds. The recorded G.1 observations differed by
one such unit while usage was stable/increasing. Contract 2 deliberately qualifies that smallest
observed metadata uncertainty; it does not assert a provider cause or a general timestamp tolerance.
Its positive-use reset anchor is fixed: raw observations within plus/minus one second may describe
the same window only while capture and admission are strictly before anchor minus one second.
At that earliest possible expiry, or for a successor identity, admission refuses. The anchor never
moves to a subsequent jittered observation; repeated variation cannot accumulate into drift.
Usage must not regress below the conservative high-water mark. No timestamp is rounded or replaced.

Contract 3 (INT-09Z-Q.7, `begin --continuity-version 3` or adoption) applies exactly the same rule to the native
Codex `weekly` window. Evidence (Codex mission B9, 2026-12-30): one second after the baseline, both windows'
`resetsAt` were reported one second earlier (12:27:45 then 12:27:44), the fiveHour identity was accepted by
contract 2 and the weekly identity refused as an unexpected reset. Contract 3 changes nothing else: same window
within plus/minus one second only with a positive-use anchor (or an established reset) and capture and decision
strictly before the fixed reset minus one second; a 2 s difference, a usage regression, a real renewal (the next
weekly identity) or a manual reading keep their existing outcomes; zero-use windows keep the idle-slide rule.

Admission, retained accounting and renewal eligibility use the same `windowContinuity` predicate (INT-09Z B9
convergence fix): during a real renewal, a window that the mission's contract still accepts as the same window
against its fixed established anchor (`quantumApplies`) is not renewed and keeps its accounting, so a genuine
fiveHour reset renews alone while the weekly window reported one provider-second off continues. The
recorded-evidence regression guard applies the same fixed anchor (a tolerated sample never becomes the anchor);
drift beyond one second, usage regression, expiry and contracts that do not cover the window keep refusing. Every new native
decision/observation records its continuity version, so historical reads retain their original rules.
Legacy reporting remains unchanged; version-aware quota reporting retains original raw observations
and labels counter movement as account-level, never exclusive mission consumption or savings.

### Prospective adoption for never-admitted missions

After qualification and separate owner authorization, the native helper supports:

```sh
node orchestration/native/mission.mjs adopt-continuity --dir DIR --version 2|3 --reason TEXT --authorized-by owner
```

The flag records explicit owner authorization; it is not an authenticated identity or permission
bypass. Adoption requires a valid never-admitted mission with no candidate/gate/closure. It appends
a hash-linked event binding the previous history prefixes, without rewriting the mission baseline,
observations, acceptance fields or refused decisions. Fresh phase admission remains mandatory.
Contract 3 may be adopted from 1 or 2 (never downgraded); credible previously rejected weekly readings then
conservatively constrain the weekly high-water mark, as fiveHour readings do under contract 2.
Historical prefixes are revalidated on use. A decision clock before adoption uses the original
contract; no past refusal becomes a pass. Existing credible rejected counter readings conservatively
raise the future high-water floor without becoming accepted observations. Lower readings never
lower that floor; unresolved out-of-interval metadata prevents adoption. Old helpers must not be
used to operate version-2 histories. The synchronous advisory budget reader refuses adopted
contexts requiring native validation instead of guessing an effective contract.

### Qualification and immutable bootstrapping

The G.4.4 implementation mission is governed only by the clean qualified baseline helper, including
candidate binding, actual provider acquisitions, every admission and closure. One real fresh native
observation is reused unchanged for its baseline and entry through existing APIs, as explicitly
authorized. Subsequent admissions retain the immutable helper's strict rules. Candidate code is
exercised only with deterministic synthetic fixtures and inspected by independent gates; it never
authorizes its own implementation. There is no automatic source exception, retry or budget extension.

Targeted cases cover empty/benign/active/malformed instrumentation, fixed-anchor variations, drift,
expiry, genuine successors, usage regression, provider/window scope, manual/idle separation,
prospective adoption and rejected-observation high-water accounting. Existing G.1 episodes are not
adopted, resumed, abandoned or altered during this qualification. Later continuation requires explicit
owner authorization, a fresh native admission and sufficient time under its existing policy.

### Controlled G.4 convergence

Owner governance authorization intents are non-execution instrumentation. Renewal accepts them only through the shared validated event chain and when their before-policy fingerprint belongs to retained policy history; an unapplied intent grants neither admission nor a policy change. Active, malformed and unbound evidence still refuses. Versioned continuity and governance adoption remain distinct, prospective owner decisions. The G.4.4 bootstrap above is historical; combined missions may use a separately qualified G.4.5 controller with explicit hard ceilings, advisory estimates and optional deadlines, preserving mandatory reserves, accounting and independent gates.

INT-09Z host-entry follow-up: committed-memory execution also binds supported `.cjs` and `.js`
entries. CommonJS relative `require`, `__filename`, `require.main` and argv are checked. For `.js`,
Node selects the module format and the loader substitutes only the captured committed source;
package metadata and imported dependencies retain their existing trust boundary. This does not
bind a dependency graph, submodule-local Git configuration or the executable bytes of Node itself.
