# INT-08 — Consolidated integration A–D

Status: integrated and synthetically tested from baseline `57d133d`. **No live
qualification** and **no demonstrated quota savings** are claimed. The workstream
records ([A](int08a-quota.md), [B](int08b.md), [C](int08c.md), [D](int08d.md)) are
historical evidence and are not modified; this record reconciles them.

## Sources integrated (local `--no-ff` merges, in order)

| Workstream | Branch checkpoint | Gate status (source) |
| --- | --- | --- |
| A quota admission | `e8daeee` | Reviewer pass: owner-reported in the integration brief, **not recorded in the repository** ([int08a-quota.md](int08a-quota.md) records only a Reviewer fail on `ea93a6d`); Validator **pending** |
| B runner recovery | `115590f` | Validator pass on the initial candidate and Reviewer pass on the corrections, recorded in [int08b.md](int08b.md); live native schema compatibility **unqualified** |
| C native lifecycle | `3eb19db` | Validator and Reviewer pass on the final checkpoint: owner-reported in the integration brief, **not recorded in the repository** ([int08c.md](int08c.md) records checkpoints up to `bdeb5bc`) |
| D telemetry evidence | `d3671b2` | Validator and Reviewer pass on the final checkpoint: owner-reported in the integration brief, **not recorded in the repository** (the commit carries no verdict) |

All four branches shared the baseline and had clean worktrees; none was modified.

## Conflicts resolved

- `distribution/files.json`: sorted union (removals on either side honoured).
- `CHANGELOG.md`, `qualification/README.md`: additive entries kept in merge order.
- `scripts/README.md`: A's quota-admission link with D's `preflight` wording.
- `scripts/check-integration.py`: provenance evolution chain keeps INT-08B then INT-08D.
- `orchestration/native/mission.mjs`: D's provenance import with C's doctor import and
  `GATE_PROFILES` re-export; other C/D hunks merged automatically and reviewed below.

## Cross-workstream corrections

| # | Interaction | Correction |
| --- | --- | --- |
| 1 | Native closure kept a local `quotaMovement` that labelled manual deltas `measured` | `close` uses the INT-08A core export: `measured` only between native snapshots, `observed` with `delta: null` otherwise |
| 2 | A re-dated an unchanged Claude reading when `cost.total_api_duration_ms` advanced; a response alone does not prove rate-limit headers were refreshed (A's own reservation) | Response evidence is diagnostic only (`response-unchanged`, `responseAt`); only changed readings re-date the store; stale snapshots keep being refused; the owner path is `prefer-manual`. Kit capability marker updated, so an installed kit with the superseded rule is not selected. C's `next` now appends the gate's own owner action after a refusal |
| 3 | C's hook granted validation to the latest passing freeze without D's binding verification; C's claim was per label while D invalidates verdicts on refreeze | Validation privilege requires the latest freeze to pass **and** its binding (content, reference, baseline) to hold; the atomic claim is per role, candidate and freeze; C's `next` ignores verdicts stamped with an earlier freeze |
| 4 | D's validated append and B's runner journal | No shared code path (native state vs runner journal); both suites pass unchanged |
| 5 | `hookState` reported `not-observed`/`stale-active` when settings were unreadable; `doctor` passed an empty history when mission state was unreadable | Unreadable settings or observations keep the running hook state `undetermined` with an explicit issue |
| 6 | A commit candidate was not re-checked after its structural checks ran; the CLI always judged the helper's own worktree | Commit freezes fail (`content-changed-during-checks`) if HEAD moved or the worktree changed during the checks; CLI `freeze` refuses to run from a different worktree than its own |
| 7 | Telemetry input consistency, incomplete measurements, null counters, privacy | D's behaviour preserved; closure copies only schema, status, gaps and fingerprint |
| 8 | Qualification records | This record; historical records and verdicts unchanged, none invented |

Regression tests: [int08-integration.test.mjs](../tests/int08-integration.test.mjs)
plus updated INT-08A quota assertions for correction 2.

## Checks (synthetic)

- `node --test tests/*.test.mjs tests/*.test.cjs`: 210 tests, 203 pass, 7 skipped
  (optional SDK installations absent), 0 fail after one deterministic assertion update
  (wording of the stale-snapshot owner action). No transient runner/closure failure
  occurred in this campaign.
- `python3 -m unittest discover -s tests -p '*_test.py'`: 30 pass.
- `check-applicable.py main`, `check-distribution.py`, `check-integration.py`,
  `check-foundation.py`: pass.

Telemetry task `INT-08-INTEGRATION` was **not declared**: the authorized mechanism
requires a Codex thread identity and AIDD helpers, unavailable in this Claude Code
session. Consent was not changed.

## Accepted residual debt (integration impact reviewed)

- Partial telemetry counters may coexist with `measured` status (D): reported, not
  inferred; closure does not upgrade it.
- Symlink and submodule content binding is by link target / gitlink only (D).
- Telemetry read errors may expose local paths in private diagnostics (D).
- Native diagnostics remain heuristic (C): restart timing, managed/plugin hook sources.
- Unstamped (pre-integration) validation decisions conservatively consume the claim.
- Test counts in workstream records are historical and now stale.
- Reserved for owner-operated qualification: live sandbox, hook lifecycle, native
  result schema compatibility (B), live Claude status line freshness under flat usage.

## Independent gates

Verdicts on the candidate that carries this record cannot be recorded inside it; they
are reported with the local integration checkpoint.

## Reported final integration gates

The owner supplied the following in the INT-08E mission brief on December 27, 2026:
INT-08A–D were integrated through PR #23, and integration candidate `b9d211e`
passed both independent Validator and Reviewer gates. This is **owner-reported
provenance**, not a newly executed gate or an independently retrieved gate artifact.
The brief also reports the existing technical evidence: 203 Node passes, 7 optional
skips, 30 Python passes and structural checks passed, matching the recorded campaign
above. Gate transcripts, execution environments and detailed gate reports were not
supplied to INT-08E. This final integration verdict does not invent the historically
missing INT-08A Validator reservation or replace the workstream evidence table.
