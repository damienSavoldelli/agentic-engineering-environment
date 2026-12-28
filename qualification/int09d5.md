# INT-09D5 — CLI reliability and developer experience

Scope: the final INT-09D increment, from baseline `f13a030` (INT-09C and D through D4.4
merged). Output reliability, human/JSON consistency, registry-generated completion and help.
Executed in Claude Code; accepted evidence is reused, not requalified. Native freeze,
admissions, verdicts and closure are private and recorded after the candidate commit.

## Acceptance criteria and invariants

| Invariant | Rule |
| --- | --- |
| Delivery honesty | A closed stdout consumer never yields an unhandled exception, a stack trace, a second result or exit 0; one stderr diagnostic; non-zero exit codes (usage, refusal, 130/143) are kept. |
| Single result | While stdout is open, `--json` still writes exactly one `aee.cli/v1` envelope; diagnostics stay on stderr. |
| Value states | Zero, unknown, unavailable and not applicable stay distinct in human and JSON output. |
| Redaction | Harmless labels ("Token counters") are not masked; Bearer/Basic/Digest, labelled secrets, flags, known credential shapes and JWTs remain masked. |
| Registry authority | Help and completion derive only from the registry; completion offers implemented, non-hidden commands, executes nothing and edits no shell file. |
| Legacy | Facade routing and legacy entry points are unchanged. |

## Implementation

- `cli/aee.mjs`: stdout/stderr `error` handlers; guarded writer; after the single result, a flush
  determines delivery. Baseline reproduction: `node cli/aee.mjs --json help` with a closed reader
  crashed with `Unhandled 'error' event … write EPIPE` and a stack trace.
- `cli/result.mjs`: the `Token` scheme rule requires a credential-shaped value (a digit or token
  symbol, or 20+ characters); the other scheme rules are unchanged.
- `core/services/telemetry.mjs`: a closure without quota renders `unavailable (<status>[: reason])`.
- `cli/completion.mjs` + `completion` handler and registry entry (implemented): bash 3.2+ case
  tables (no associative arrays) and zsh through `bashcompinit` using the same generated functions.
  `fish`/`powershell` → `unavailable` (exit 5) with a next action.
- `cli/help.mjs`: listings tag `consent required` / `owner authorization` / `refused` gates beside
  planned/experimental; the root help prints the completion installation line.

## Output modes and progress (assessment)

Quiet, verbose (`-v`…`-vvv`), `--debug` (stack traces), non-interactive detection (TTY,
`--non-interactive`, `--json`, `AEE_NON_INTERACTIVE`) and color resolution (`--no-color`, `NO_COLOR`,
non-TTY, `--json`) already exist in `parse.mjs`/`run.mjs` and are unchanged. No human output emits ANSI
styling. No approved contract requires structured progress events, so none were added (no competing
protocol, no polling). Deprecation notices and NDJSON progress remain unimplemented.

## Development-time checking decision

Keep `// @ts-check` with JSDoc types in CLI and service modules. A `tsc --noEmit` gate would require a
TypeScript dependency, so it is not adopted now. Revisit only if INT-09E introduces a development
dependency set. No TypeScript runtime migration and no build system.

## Targeted evidence

New [cli-reliability.test.mjs](../tests/cli-reliability.test.mjs) (7 tests):
- consumer closure for human, JSON, quiet and completion output, plus a usage error;
- single-envelope integrity and exit codes on an open channel;
- the redaction matrix, including credentials that must stay masked;
- telemetry quota rendering for zero, unknown and unavailable;
- completion derived from the registry: runnable-only, deterministic, intact after redaction, executes
  nothing, the system bash 3.2 and zsh functional, no startup file created;
- help reflecting availability, experimental status and gates, and a planned command exiting 5.

Affected suites: cli-reliability, all eleven other `cli-*` suites, telemetry-report and quota-freshness
(117 passed after updating the implemented-command inventory and the help assertion for
`completion`), plus the legacy facade `tests/cli_test.py` (7 passed, unittest). No full historical
suite was run: only CLI entry, redaction, help and telemetry rendering changed.
Applicable structural checks run through `scripts/check-applicable.py`.

Reused: INT-09D0–D4.4 and INT-09C qualification records within their scope.

## Newly identified issues

| Issue | Severity | Evidence | Destination |
| --- | --- | --- | --- |
| The Claude status line can lag the provider: `/usage` showed weekly 57% while the stored native reading stayed 56% | Medium (under-reports account consumption; admission remains conservative only within freshness) | Owner observation during this mission versus `claude.json` | INT-09Z (acquisition) |
| Admission can stall for tens of minutes while the Claude reading is unchanged; the recovery needs two owner records | Low (friction, fail-closed) | Two stale refusals at mission entry | INT-09G (lifecycle friction) |
| `Basic` and `Digest` scheme rules can still mask prose such as "Basic checks" | Low (over-redaction only) | Unchanged rule, by design | INT-09Z (SEC-01 follow-up) |

## Limits

- fish and powershell completion are not implemented.
- There are no generated reference docs or drift check beyond runtime generation from the registry.
- An EPIPE result is reported on stderr only; with stderr also closed, only the exit code remains.
