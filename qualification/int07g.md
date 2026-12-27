# INT-07G — Operational qualification

Status: Q1 live hook admission/refusal, Q2 native Codex closure, Q3 programmatic run
blocked, Q4 measurement. Baseline: `8bee4dc`. Private sources (untracked):
`.aee/int07g/q3/evidence.json` (Q1/Q2, SHA-256 `39b5c962b15686e5759b8ae0ff672dddeed909418511bf0f0e94a5c667edd032`),
`.aee/int07g-codex2/state/closure.json` (Q2, SHA-256 `243c58c25431702030c809a8ec0ee280edcb566350233796f5d48b6536ec8dc5`),
`.aee/int07g/q3/completion.json` (Q3, SHA-256 `780e4ba535f891716db443e9593f8fe8952854817ef67a11fe066d5ab1704635`)
and run timestamps, `.aee/int07g/state/gates.jsonl` (INT-07G verdicts, SHA-256
`53d9f8a1d6969fd18ce5c60fba33f5cd87eacde92861c1bfcb3ea161ff362297`),
`.aee/int07g/state/closure.json` (INT-07G closure, SHA-256 `2952d9b03d8c35a1c81473d7fae70812c411da0d8b3188b68409b1e3a6ae4fcc`),
`.aee/int07g/measurement.json` (Q4, SHA-256 `7d405bb2a2fa58c20e621459ddfb054d862b9d6824907f3ee5fc06ee86a015cd`).

## Live hook admission and refusal (Q1)

- Claude Code hook registration was project-local and untracked, with an absolute
  Node.js path and matcher `Agent|Task`.
- One live subagent launch was admitted through the hook. A second `via: hook`
  admission came from a supervisor command-line invocation of the hook (recorded in
  evidence.json); the ledger cannot distinguish the two.
- One live launch was refused with `execution deadline expired`, induced by a
  disposable mission whose time reserves exceeded the remaining time.
- Claude Code blocked the Agent tool call (`PreToolUse` exit 2); the main session
  continued direct work. This demonstrates subagent-launch refusal only.
- The supervisor initially misconfigured INT-07G, then corrected it through an
  appended override: policy ceilings mean percentage points consumed since the
  baseline, not absolute window usage.

- The INT-07G Validator and Reviewer launches were admitted live by the hook as
  `execution`, not `validation`: their subagent type was `general-purpose` because
  AEE profiles are not registered, confirming the phase is model-selected (advisory).

## Native Codex closure (Q2)

- The first command admission refused execution with `fiveHour: unexpected reset`.
  The owner chose one trivial `codex exec` call (4,721 tokens) to start the window,
  followed by a fresh mission.
- The fresh mission closed with five admissions, zero refusals, no last refusal and
  one correction used. Enforcement was advisory (`enforced: false`).
- The first candidate received Validator `blocked` and Reviewer `pass`; the corrected
  candidate `8f44816e64aaaabbc30e132678b82a487e44ed6d` received both passes.
- Closure fingerprint:
  `4e84e64f2e7e7e0bfa2c61db09a16dcfa74094c3f1eb431447a10936316809b3`.

| Native quota at 2026-12-27T00:12:01.850Z | Baseline used | Final used | Movement |
| --- | --- | --- | --- |
| Five-hour window | 0% | 4% | +4 percentage points |
| Weekly window | 38% | 38% | 0 percentage points |

Recorded Codex tokens: executor 25,119; first Validator 16,147; first Reviewer
18,344; correction 12,058; second Validator 11,737; second Reviewer 17,519.
Reported total: 100,924 tokens. Executor duration: 72 seconds.

## Defects, findings and limitations

- An idle Codex five-hour window at 0% reports `resetsAt=now+5h`; exact reset-time
  equality in `budget-gate.mjs:122` refuses it as an unexpected reset until it starts.
- The correction was required because `distribution/files.json` is a manual
  inventory and the new public file had not been listed.
- The Codex sandbox telemetry task failed with `EPERM` on chmod of the telemetry
  bindings directory; successful telemetry declaration is not established.
- Q1 quota movement, token counts and duration are unknown from the supplied source.
  Q2 total mission duration and mission-attributed quota consumption are unknown.
- Closure reports native quota measurements with `missionAttribution: not-inferred`.
  These observations establish no causal quota saving or comparative efficiency.

## Programmatic run (Q3)

- One launch (`cli.js plan.json --budget --require-gates`), Codex adapter, 79 seconds:
  session admission and budget baseline were automatic (1 admitted, 0 refused).
- Deliver wrote its declared outputs, but its structured result was rejected
  (`invalid structured result`, strict schema in `core/mission-policy.mjs:43`); the
  adapter's final message is not retained, so the exact cause is unknown.
- The runner stopped without retry; closure `blocked` (validator and reviewer
  missing) and session `reconciliation-required`. At the Q3 run (baseline `8bee4dc`),
  reconciliation existed only as a library call requiring a trusted observation with
  a provider session identifier, which `codex exec` did not expose; no CLI path existed.
  Since G2 (`1d7f2cf`), `orchestration/programmatic/src/cli.js reconcile` exists (see
  [Rejected results and reconciliation](../orchestration/programmatic/README.md#rejected-results-and-reconciliation));
  Q3 was not re-run with it and remains blocked.
- The Deliver output was not gated by the runner, and no independent verdict is
  recorded against it. The INT-07G verdicts in `gates.jsonl` judged the commits that
  carry this record (`683f966`: Reviewer `fail`, Validator `blocked`; `07ade4f`:
  Validator `blocked`, Reviewer `pass`), while `closure.json` records INT-07G closure
  `blocked`; these cannot serve as evidence for Q3 or for this record itself.
  Q3 remains blocked.

## Measurement and closure (Q4)

`aidd telemetry ingest` then `telemetry-measure.cjs` (task INT-07G, window
2026-12-27T00:01:39.224Z to 2026-12-27T00:14:48Z): status `measured-with-gaps` (unresolved-attribution).
Attributed Claude Code rows: 61; rows `unknown`: 45 (missing rollout evidence;
attributed to Codex sessions by inference only). Measured tokens: input 126, output 39,906, reasoning 16,109,
cache read 5,601,261, cache write 81,702. Subscription quota is not derived
from tokens. Supervisor lifecycle commands and owner interventions are not captured
in a fingerprinted source; coordination cost is not separable.

## Corrective integration limitations (non-blocking)

G1 (`3900c96`), G2 (`1e43ac2`) and G3 (`17f7d67`) were integrated on this branch.
Open limitations, outside this integration's scope:

- The Claude Code status line capture stores only readings that add information
  (`claudeStoreUpdate`), so flat usage never refreshes the store and a low-consumption
  mission is refused as `stale snapshot`. Three such refusals are kept privately in
  `.aee/int07g-integration/state/decisions.jsonl` (SHA-256
  `98ea5cc1d39809dd1286924c31b1f2170144273c833ac9530c163e24f95d2614`); that attempt closed `blocked`.
- The native lifecycle fixes `snapshotCommand` at `begin`; a manual reading can be
  admitted after `begin` only through the internal `admit` function. The integration
  therefore used an owner-confirmed manual baseline under a policy accepting `native`
  and `manual` sources.
- Q3 remains blocked. The integration closure's quota delta of 0
  (`.aee/int07g-integration-2/state/closure.json`, SHA-256
  `e15cf27951d6d28eaea87020ac7dabab5caad1af8078492fa29cb421074ec67a`) came from one fixed
  owner reading and is not a measured consumption.

## Differential operational qualification (2026-12-27, candidate base `ee7a651`)

Fresh isolated state; the original Q3 run and its evidence are unchanged. Runner
evidence is private in a separate untracked worktree: completion (SHA-256
`75ce53595b718a81e4b0bd260bcd38d763d4dfeb7a528c1f109146c2617abc05`), rejection
diagnostic (`96304c1c05d2b9107c56e1fc7b16a09086d35980d6f76b9c991055072c80734f`),
journal (`0a7a0f01ca33983e1e4640c2a23c5c8ee1c21fce5c260e8c476b33cd5257c441`).

| Gap | Result | Evidence |
| --- | --- | --- |
| G1 idle Codex window to active | Unqualified | Codex five-hour window was already active (36% used); no idle window was naturally available |
| G2 real runner execution | Qualified: rejection diagnostics | One Codex-backed launch (`--budget --require-gates`), 40 s, 1 admitted, 0 refused; Deliver result rejected with content-free violations (evidence entries were free text, not declared output paths); diagnostic retained the final message, violations and output snapshot; closure `blocked`, session `reconciliation-required` |
| G2 reconciliation | Partially qualified | `reconcile --result` refused (`mission inputs or dependencies changed since execution`) because Deliver edits files it also reads; execution stayed unknown. `reconcile --failed` recorded failure (state `blocked`, next `owner-review`); a repeat `--failed` was refused (`no outstanding execution`). No relaunch |
| G3 live hook observation | Qualified | Temporary project-local, untracked PreToolUse hook (`Agent\|Task`); a live probe launch (09:45:52Z) was admitted via the hook and classified `verified` by the transcript check (0 unverified, 0 ambiguous) |
| G3 Codex sandbox telemetry permission | Unqualified | No owner-designated AIDD helper directory (`telemetry-dir.cjs`, `git.cjs`, `consent.cjs`) is installed; the declaration cannot run, so the permission path was not exercised |

Native Codex snapshot output (printed, not retained) moved from 36% to 37% (five-hour)
during the runner phase; account-level, not attributed. The hook settings file was
deleted at 09:47Z, but the running Claude Code session kept invoking the hook: the
later independent-gate launches in that session were also hook-admitted and verified.
Deleting the file restores only new sessions; a running session must be restarted. The Deliver documentation edits were accepted into
this candidate after supervisor review, not through runner gates. Positive
reconciliation of edit-in-place missions (outputs that are also inputs) is not
possible by design of the mission key; this is recorded, not changed.
