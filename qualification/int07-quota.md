# INT-07 — Native subscription quota acquisition

Status: implemented; Codex qualified live on one host, Claude Code limited (below).
Baseline: `2b13787d327824fcb7338ab5c0faeaea123203b3`. Date: 2026-12-26.
Branch: `feat/int07-native-quota`. Codex CLI 0.180.0, Claude Code 2.1.326,
Node.js 22.14.0, macOS. Mission declared natively (`aidd telemetry task`).

## Supported mechanisms identified

| Provider | Interface | Interactive | Programmatic | Used |
| --- | --- | --- | --- | --- |
| Codex | `codex app-server` JSON-RPC `account/rateLimits/read` (schema from `generate-json-schema`): `usedPercent`, `windowDurationMins`, `resetsAt`, reached-limit state | n/a | yes, own sign-in | yes |
| Claude Code | Documented status line stdin `rate_limits.five_hour`/`seven_day` (`used_percentage`, `resets_at`) | only with an owner-registered status line, after a first response | no | converter only |
| Claude Code | Agent SDK `get_usage` control request | — | named `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` | no (unstable) |
| Claude Code | `rate_limit_event` stream messages | — | only on change, one window per event, consumes a prompt | no (incomplete) |

The Codex app-server command is itself labelled experimental by the CLI; its
schema is versioned with the CLI and is re-checked by failing closed on any shape change.
No terminal output was scraped, no credential read and no private endpoint called.

## Live qualification (actual Plus subscription data)

| Step | Result |
| --- | --- |
| Acquisition | `quota-snapshot.mjs codex`: exit 0; five-hour 97% used, weekly 38% used, resets in the future, `limitReached` false, no account identifier |
| Failure | Missing binary and absent Claude `rate_limits`: exit 1 with explicit reason |
| Admission | Runner with the live command as snapshot reader, native-only policy: execution admitted at 97% with 1 later reserve point |
| Refusal | Same with 3 later reserve points: `fiveHour: execution provider capacity exhausted (97% used, 3 reserved)`, journaled `source: native`, nothing dispatched |

Adapters were synthetic; no model mission was dispatched. Raw responses stay private.

## Checks

`node --test tests/quota-snapshot.test.mjs tests/budget-gate.test.mjs`: 12/12 pass
(6 new). Full `tests/*.test.{mjs,cjs}`: 105 tests, 98 pass, 0 fail, 7 pre-existing
environment skips (Effect/SDK roots unset). `check-integration`, `check-distribution`,
`check-applicable` and `check-foundation`: pass.

## Limitations

Claude Code quota acquisition is not automated: no supported programmatic interface
exists in the installed version, and status line capture requires an owner settings
opt-in that this mission did not make. Use `manual --file` (owner-recorded `/usage`
reading) or `claude-statusline --file` on an owner-saved status line document,
whose modification time is the capture time, so an unrefreshed copy is refused as stale.
Integer Codex percentages and rounded-up Claude fractions keep display rounding.
Concurrent consumption by other sessions on the same account is visible but not
attributed. Single host, one live Codex account; Claude live quota unqualified.
The status line document must be written by the owner's status line command itself;
copying or touching it refreshes its modification time and defeats staleness.

## Independent review

One independent Reviewer subagent inspected the frozen candidate: one blocking gap
(status line conversion time used as capture time) and non-blocking items (manual
baseline under exceptions, app-server termination, JSON-RPC response matching,
exception duration) were fixed. The same reviewer confirmed the corrections: ACCEPT.
