# INT-08A — Quota reliability and operational admission

Status: implemented; verified with synthetic fixtures only. Base: `57d133d`.
Date: 2026-12-27. Branch: `feat/int08a-quota-admission`. Claude Code 2.1.326,
Node.js 22, Python 3.14, macOS. Mission declared natively (`aidd telemetry task INT-08A`).
No live LLM activity was generated for quota refresh or testing; real Claude settings
were read (statusLine only) and not modified.

## Reservations addressed

| INT-07 reservation | Change |
| --- | --- |
| Flat Claude usage never refreshed the store, so low-consumption missions were refused `stale snapshot` (INT-07G integration) | `claudeObservation` re-dates an identical reading only when the rendering session's `cost.total_api_duration_ms` advanced since its previous render; repeated renders, file times and unchanged percentages alone never re-date |
| Pre-reset readings could be stored after the window ended | readings whose reset time passed at render are `expired`, never stored |
| Manual reading admittable after `begin` only through the internal `admit` function | `prefer-manual --file M -- <native mode>` fixed at `begin`; the owner writes `M` at any time; source stays `manual`, policy decides |
| A fixed manual reading reported as a measured 0 delta at closure | core `quotaMovement`: `measured` only native→native; otherwise `observed`, `delta: null` |
| Refusals lacked an action | admission decisions add `next` (one action per refusal class) when refused |
| Status line pointed to a development checkout; higher-precedence statusLine undetected | `claude-quota` prefers `<claude-dir>/.aee/kit` when it supports capture, reports `scriptSource` and `overriddenBy` |

Evidence for the refresh rule (installed 2.1.326, read-only inspection): status line
`rate_limits` are built from process-wide utilization state updated from
`anthropic-ratelimit-unified-*` response headers; `cost.total_api_duration_ms` is the
session's accumulated API duration.

## Checks

`node --test tests/*.test.mjs tests/*.test.cjs`: 164 tests, 157 pass, 0 fail,
7 pre-existing environment skips (6 new quota tests). `python3 -m unittest discover -s tests -p '*_test.py'`:
pass (2 new). `check-distribution`, `check-integration`, `check-foundation`,
`check-applicable main`: pass. Historical labs and qualification suites not replayed.

## Limitations

- Refresh evidence is an inference from the installed version's behaviour: a response
  without rate-limit headers would re-date an unchanged reading; `capturedAt` is the
  render time, up to one render interval after the response.
- Native idle-to-active qualification (Claude and Codex) remains unresolved: no natural
  observation was available and none was generated.
- The native mission closure (`orchestration/native/mission.mjs`) still uses its local
  `quotaMovement`; it must delegate to the core `quotaMovement` (same signature, additive
  `baselineSource`, `observed` status) to stop labelling manual deltas as measured.
  Not changed here: orchestration engines are outside this worktree's scope.
- Shared-account concurrency is not coordinated: all visible movement counts against
  the mission (conservative) and attribution stays `not-inferred`.
- Status line lock: two renders may both judge a lock abandoned (pre-existing); writes
  stay atomic, at most one render of refresh evidence is lost.
- The live activation still points to the development checkout until the owner updates
  the global kit and runs `claude-quota enable --yes`. No provider quota guarantee.

## Independent review

One independent Reviewer judged candidate `ea93a6d`: `fail`. The blocking finding was
that the kit selection accepted a pre-INT-08A kit, which would have wired the status
line to capture code without refresh evidence. The candidate had also omitted this
record from `distribution/files.json` (`check-distribution` failed). Corrections, all in
one cycle: the kit is selected only when its script and its core module carry the
INT-08A markers; `preferManual` keeps native when a newer manual reading is lower in the
same window or native reports a reached limit; the native failure reason goes to stderr;
`next` wording now covers a manual baseline and requires `prefer-manual` at `begin`; the
dead acquisition pattern is gone; the docs state that native closure delegation is
pending; the inventory lists this record. Unchanged by design: the `older` label for
fewer windows (never written) and the pre-existing lock race (listed above).
