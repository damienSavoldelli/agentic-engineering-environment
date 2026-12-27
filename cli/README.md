# CLI foundation (INT-09D0)

Registry-driven canonical CLI for the [CLI contract](../docs/cli-contract.md)
(Node.js 22+, JavaScript with `// @ts-check` JSDoc, no dependencies). Legacy forms
stay on the Python facade (`python3 aee`). The facade sends only two kinds of
input here: a first token that names a registry domain or command and has no
legacy meaning (`project`, `harness`, `workflow`, `agent`, `rules`,
`permissions`, `budget`, `evidence`, `telemetry`, `integration`, `completion`),
and a root `-V`/`--version`. It uses `execv`, with no shell or environment
change. Every other input, including invalid input, keeps its legacy behavior.

| File | Responsibility |
| --- | --- |
| [registry.json](registry.json) | The single source for commands, arguments, options, aliases, handler references, availability, stability, effect/provider and gate classification, and the legacy route/option inventory |
| [registry.mjs](registry.mjs) | Strict validation (fail closed), lookup and static completion model |
| [parse.mjs](parse.mjs) | Grammar, global/contextual options, exact matching, conflicts and conditions |
| [run.mjs](run.mjs) | Dispatcher, gate enforcement, `-C`/`--root` resolution and output (one result on stdout) |
| [result.mjs](result.mjs) | Service result shape, `CliError`, exit-code mapping, `aee.cli/v1` envelope and redaction |
| [help.mjs](help.mjs) | Root, group and action help generated from registry metadata |
| [handlers.mjs](handlers.mjs) | The trusted handler table (static imports only) |
| [aee.mjs](aee.mjs) | Process entry: streams, TTY detection, signal → `AbortSignal` |

## Dispatch order

parse (exit 2) → help/version → `-C` exists (exit 5) → availability (`planned` → 5,
no handler) → `--root` validation (absolute, not a symlink; symlink → 3) → gate →
handler → one result. Help (`-h`, bare `aee`) short-circuits before all of these.
`-V`/`version` is a read command whose only handler reads `VERSION`; it passes the
harmless `-C` and availability checks and never reaches a gate or a service.
Signal listeners in `aee.mjs` abort `context.signal` while a handler runs; a
handler that ignores it is not forcibly stopped yet (INT-09D shutdown lifecycle).

| Gate | Behavior |
| --- | --- |
| `none` | AEE-local write with existing no-prompt semantics; service policy applies (for example budget admission) |
| `confirmation` | `--yes`, or a TTY prompt answered `yes`; otherwise exit 3. `--dry-run` passes with `dryRun: true` |
| `consent` | `--yes` only (no prompt, contract §3.2), together with an explicit target: `--harness` (exactly one), scope (`--scope`, or fixed by the action, for example the status line is `global`), and `--root` when the write leaves the project. A missing target is exit 2 |
| `authorization` | Always exit 3, even with `--yes`, a TTY prompt, any environment variable or `--dry-run` |
| `refused` | Always exit 3. Fail-closed, for example `integration enable paseo` |

No environment variable satisfies a gate. `AEE_NON_INTERACTIVE=1` only disables
prompts. A missing, unknown or ambiguous classification is rejected when the
registry loads, and at runtime it resolves to `refused`. These CLI gates sit on
top of the existing service checks and native harness controls; they do not
replace them.

## Integration contract for INT-09C / INT-09D

1. **Registry entry.** Keep the existing entry, or add one. When the service
   exists, set `"availability": "implemented"`. The validator then requires a
   trusted handler, and it rejects a handler that is registered while the entry
   is still `planned`. Changes to options, gates or targets are contract changes
   and need review by both workstreams.
2. **Handler.** Add `HANDLERS['<domain>.<action>'] = { run, render? }` in
   `handlers.mjs` as a static import of the service adapter.
   - `run(request, context)` receives frozen
     `request = {arguments, options, passthrough}`.
   - It also receives a frozen `context`:
     - `command`, `cwd`: the real path of `-C`; never `process.chdir`.
     - `root`: `{path, real, exists}` or `null`.
     - `dryRun`.
     - `gate`: `{class, satisfiedBy: yes|prompt|dry-run|null}`.
     - `output`: `{json, quiet, verbosity, debug, color, interactive}`.
     - `timeoutMs`, `signal: AbortSignal`, `log(level, message)` (stderr only), `registry`.
   - It returns `ok(data, {warnings, next})` or `fail(code, message, details, next)`,
     or throws `CliError`. `data` needs a `kind` and an integer `version`. Use
     `unknown(reason)` (or `null` with a reason), never `0`, for values that
     were not measured.
   - `render(data)` builds the human-readable text only.
3. **Service rules.** Services never print, prompt, read `process.argv` or exit.
   They keep their own business checks and re-validate paths when applying
   changes (the CLI's symlink and absolute-path checks are an early filter, not
   the enforcement point). Model, effort and permissions are not part of the
   context.
4. **Error codes.**
   - `usage` → 2
   - `refused` → 3. This includes registration refusals: policy, missing
     consent, or a higher-precedence managed setting.
   - `conflict` → 4. This includes registration name/matcher collisions,
     drift, and integrity or schema mismatch.
   - `unavailable` → 5
   - `failed` → 1
   - `interrupted` with `{reason: 'signal', signal}` → 130 or 143.
   - `interrupted` with `{reason: 'deadline'}` → 3. This is the
     `workflow run --timeout` deadline (contract §4.6): no retry, never success.
5. **Tests.** Add the canonical/legacy pair tests next to
   [the foundation tests](../tests/cli-foundation.test.mjs). Legacy commands keep
   their parsers, raw JSON output and exit codes.

Not yet implemented (INT-09D work):

- deadline enforcement and the signal shutdown lifecycle (D0 maps the exit codes
  and passes `timeoutMs` and `signal` through);
- completion scripts (D0 provides only `completionModel`);
- generated reference docs and the drift check;
- NDJSON events, color and deprecation notices.
