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
| [resource-contracts.mjs](resource-contracts.mjs) | D2.2 recovery adapter factory and exact resource consent inputs for C-owned services |
| [result.mjs](result.mjs) | Service result shape, `CliError`, exit-code mapping, `aee.cli/v1` envelope and redaction |
| [help.mjs](help.mjs) | Root, group and action help generated from registry metadata |
| [completion.mjs](completion.mjs) | Static bash/zsh completion scripts generated from the completion model (INT-09D5) |
| [handlers.mjs](handlers.mjs) | The trusted handler table: static imports only, built by `createHandlers({home, env, managedPaths})` so tests can inject synthetic roots |
| [aee.mjs](aee.mjs) | Process entry: streams, TTY detection, signal → `AbortSignal`, output-consumer closure (EPIPE) |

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
| `consent` | `--yes` only (no prompt, contract §3.2). Native target: explicit harness, scope and applicable root. AEE target: exact resource identity and fixed project scope. A missing target is exit 2 |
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
   the foundation tests (source archive: `tests/cli-foundation.test.mjs`). Legacy commands keep
   their parsers, raw JSON output and exit codes.

Help includes conditional gates and their exact target requirements (harness, scope,
root and resource selector). Group listings flag conditional gates; action help and
its JSON model expose the conditions before any write is invoked. Static bash/zsh
completion skips the value of `-C`/`--directory` when locating the command, including
directories named like commands. It does not execute services or edit shell startup files.

Not yet implemented (INT-09D work):

- fish and powershell completion (bash and zsh are implemented, INT-09D5);
- NDJSON progress events and ANSI color (no human output uses color; `--no-color`
  and `NO_COLOR` are honoured by construction).

## Output redaction (INT-09D1)

A successful machine-readable `governance plan` preserves the literal `authorization: owner`, or
`authorization: preauthorized-adaptive` for a delegable plan (window ceilings only, no hard ceiling),
only at the root of its recognized version-1 governance-plan schema. This business enum lets the
serialized plan be reapplied; it grants no authority: apply recomputes the plan and refuses any
difference, an owner plan still requires owner attestation, and only a recomputed delegated adaptive
plan applies without it.
HTTP headers, free text, nested authorization values, unknown schemas and other values remain
redacted. Use `--json` for machine consumption; human-rendered text retains strict text redaction.

Covered output paths. Everything `runCli` and the entry point's early failures write passes through redaction:

- the JSON envelope, redacted structurally, including nested `error.details`,
  `warnings` and `next`;
- human stdout;
- every stderr line: errors, suggestions, warnings, `next`, `-v…-vvv` diagnostics,
  `--debug` stack traces.

Two layers apply:

1. **Keys.** A key is secret-bearing when its last word or words match a
   secret-bearing term. The key is split on case, `_`, `-` and `.`. Matching
   terms include:
   - `token`, `secret`, `password`, `passphrase`;
   - `credential(s)`, `cookie`, `authorization`, `auth`, `bearer`, `signature`;
   - `api key`, `private key`, `secret key`, `access key`, `client secret`;
   - `session id/key`, `dsn`, `connection string`.

   The list also includes:
   - adjacent pairs such as `authHeader`, `privateKeyPem`, `refreshTokens` and
     `apiKeys`;
   - `<word>_KEY` names. Plain names such as `sortKey` and `primaryKey` are
     excluded.
   - `pass` and `pat` count only in separator-delimited compounds (`DB_PASS`,
     `GITHUB_PAT`). They never count alone (the `pass` diagnostic counter stays
     visible) or in camelCase counters (`testsPass`).

   Under such a key, every string or number leaf is masked at any depth. Only
   explicit status fields stay visible (`status`, `state`, `present`,
   `configured`, `available`, `reason`, `source`, `kind`, `version`, `scope`,
   `updatedAt`, `expiresAt`), so `authorization: {status: "missing"}` is still
   readable. Measurement keys are never secret-bearing: plural counts
   (`inputTokens`, `cachedTokens`), `tokenCount`, and singular limits
   (`maxToken`, `minToken`). Other qualified singular keys stay secret-bearing
   (`cachedToken`, `usageToken`, `inputPassword`).
2. **Text.** Applied to every string:
   - PEM private key blocks;
   - `Bearer|Basic|Token|Digest <value>`;
   - URL userinfo passwords;
   - labelled assignments (`key=value`, `key: value`, `"key": "value"`, with
     escaped quotes handled). A separator is required, so prose such as
     "invalid session token format" is kept;
   - `--token VALUE` style flags, including at the start of a string;
   - secret URL query parameters (`?key=`, `&token=`, …);
   - well-known token shapes (`sk-…`, `ghp_…`, `github_pat_…`, `xox?-…`,
     `glpat-…`, `npm_…`, `AKIA…`, `AIza…`);
   - JWTs.

Limitations:

- This is pattern-based defense in depth, not universal secret detection.
- An unlabeled secret with no known shape in free text is not recognized.
  Examples: `mysql -pVALUE`, or an `authorization: VALUE` header with no scheme.
- Uncaught errors that Node itself prints before the CLI starts are not
  redacted.
- A value labelled with a secret-bearing word (for example `token: missing`) is
  masked even when it is harmless.
- Services remain responsible for never returning secrets.

## Failure results with data (INT-09D1)

`fail(code, message, details, next, warnings, data)` may carry a report (with
`kind` and `version`) whose outcome is a failure. Example: `doctor` or
`permissions check` with failed checks exits 1 with `data` populated and
`error.code` `failed`. This is additive to `aee.cli/v1`. In human mode the
report is rendered on stdout as well.

## Execution supervision (INT-09D2)

| Phase | Behavior |
| --- | --- |
| Stop request | The first SIGINT, SIGTERM or deadline expiry aborts `context.signal` with `{reason: 'signal', signal}` or `{reason: 'deadline'}`. A stop before the handler starts, including one during a TTY prompt, executes nothing (`executionStarted: false`). |
| Acknowledge | The dispatcher waits up to `graceMs` (2 s) for the handler to settle. |
| Children | Every `ChildProcess` registered with `context.track(child, {group})` gets SIGTERM, a bounded wait, SIGKILL and a bounded wait. Termination is confirmed only by an observed `exit`. A tracked child still running after a normal completion is cleaned up the same way. |
| Second signal | Skips the grace period and SIGKILLs tracked children immediately. The exit code of the first stop is kept. |
| Result | Exactly one terminal result. Exit codes: SIGINT 130, SIGTERM 143, deadline 3, all with `error.code` `interrupted`. |

`error.details.cancellation` carries `{requested, executionStarted, acknowledged, inProcess, children: {tracked, confirmed, unresolved}, termination, retry}`, where:

- `inProcess` is `stopped` when the handler settled, `terminated-by-exit` when
  the entry ended the process after writing the result, or `unresolved` in
  library mode.
- `termination` is `confirmed` only when in-process work stopped or ended with
  the process, and no tracked child is unresolved. Otherwise it is `unresolved`,
  `retry` is `blocked until reconciled`, and `next` points to
  `aee session status`.

Deadlines:

- `context.deadline` is absolute epoch milliseconds, or `null`. It comes from
  `resolveDeadline`, which takes the earliest candidate and never extends an
  existing deadline.
- A handler entry with `ownsDeadline: true` (for example `session wait`, whose
  deadline is a result with exit 3) gets only a backstop at deadline + grace.
- Without `--timeout`, `session wait` keeps the legacy one-hour default.

Process signal listeners are installed only while a command runs. Timers and
listeners are released after the result.

Guarantees and limits:

- Confirmed termination covers in-process work and tracked children.
- In group mode (`track(child, {group: true})`, INT-09D2-R1), a group is
  signalled only while it is still owned:
  - **Owned:** while Node has not observed the leader's exit. The leader is not
    yet reaped, so the OS cannot reallocate its pid, which is also the PGID.
  - **Exit checkpoint:** when the leader's exit is observed, the group is probed
    once, synchronously:
    - empty → `gone`, permanently invalidated;
    - members present and a termination already requested → one SIGKILL to the
      group in the same step, then `released`;
    - members present and no termination requested → `released` with no signal.
      Descendants are never killed merely because their leader exited.
  - **After the checkpoint:** only signal-0 probes are sent, because a PGID that
    exists is not proof of ownership. A group that has disappeared is confirmed.
    A group still present is reported `unresolved`. At normal completion this
    adds a result warning and sends no signal.
  - **Residual OS race:** the group could empty at the instant the leader is
    reaped, and its PGID could be reallocated to a new group leader before the
    synchronous checkpoint probe. The window is one event-loop callback, and only
    during an active termination.
- `terminated-by-exit` means the entry ends the process immediately after
  writing the single result.
- Races resolve conservatively. A stop observed while a handler completes is
  reported `interrupted`, so success is never claimed after a stop.
- `retry: blocked until reconciled` is advisory at the CLI layer. Enforcement
  comes from the runner journal: outstanding executions block a restart.
  `workflow run` (INT-09C) must keep relying on it.
- These remain `unresolved` rather than guessed:
  - untracked or detached processes;
  - remote or provider-side work;
  - anything with no observed exit.
- No provider-specific cancellation is claimed.

## Workflow deadline and cancellation contract (for INT-09C)

The `workflow run` handler must:

1. Pass `context.signal` to `runMission`/`orchestrate`. The orchestrator already
   records interruptions in the lifecycle journal (`cancel-requested`/`unknown`)
   and blocks a restart while executions are outstanding.
2. Compute the run deadline with
   `resolveDeadline({start, inherited: context.deadline, workflowDeadline, missionTimeoutMs: plan.timeoutMs})`.
   The earliest deadline wins.
3. Track every child it spawns directly with `context.track`, using
   `{group: true}` for children spawned `detached` that start subprocesses.
   For INT-09C, `{group: true}` is suspended until a corrected termination contract is
   accepted ([cli-contract §9](../docs/cli-contract.md#9-int-09c-reconciliation-c6a-c6b-c6c)).
   Ownership rules as above: descendants that outlive an untracked leader exit
   are reported, not killed. The native adapters' own children stay under the
   runner's existing termination.
4. Never retry or replay after an interruption. Recovery stays `session recover`
   and `session reconcile`.

Recording `deadline` as an additive journal reason needs a change to the
provenance-pinned orchestrator. That change is reserved for C/D arbitration.

## Structured interruption contract (INT-09D2.1)

`error.details.cancellation` keeps every D2 field and adds the following:

| Field | Meaning |
| --- | --- |
| `handler` | `returned`, `threw` or `pending`: how the handler settled, or that it had not settled at shutdown. |
| `directChildren` | Tracked direct children `{tracked, confirmed, unresolved}`. Same value as the legacy `children`. |
| `descendants` | `{state, boundary, reason, runnerManaged}`, where `state` is `confirmed`, `unresolved`, `unobserved` or `not-applicable`. |
| `termination` | `confirmed` only when in-process work stopped, no tracked direct child is unresolved, and descendants are `confirmed` or `not-applicable`. |
| `reconciliation` | `{required, command?, reason?}`. When required, `next` carries the reported reconcile command, or else `aee session status`. |

How descendant evidence is gathered:

- Handlers report evidence about boundaries the dispatcher cannot observe
  (runner-managed missions, app-server descendants) with
  `context.reportExecution({descendants, reconcile})`.
- The call is synchronous and validated: unknown or malformed fields are
  dropped, and a state is never upgraded. A `confirmed` claim with unresolved
  runner-managed descendants becomes `unresolved`.
- **Transition invariant (INT-09D2.1-R2, `transitionEvidence`).** Once evidence
  is `unresolved` or `unobserved`, only a `confirmed` report can resolve it, and
  only if all of the following hold:
  - its counts are valid, strictly positive, internally consistent and fully
    confirmed (`tracked > 0`, `confirmed === tracked`, `unresolved === 0`);
  - it covers the same named boundary;
  - it tracks at least as many executions as the previous report.

  Uncertainty accumulates. Successive uncertain reports merge their boundaries,
  keep the highest tracked count and keep the strongest state; several
  boundaries, or an unnamed one, can never be resolved. A required
  reconciliation stays required.
  None of the following erases established uncertainty: `not-applicable`;
  absent, zero, partial or invalid counts; a different or missing boundary.
  A first report is validated on its own: zero counts establish nothing, and a
  legitimate initial `not-applicable` is kept.
- `not-applicable` while a direct child was tracked becomes `unobserved`.
- The last valid report is read at shutdown without waiting.
- A direct-child exit never implies descendant termination: with tracked
  children and no report, `descendants.state` is `unobserved` and termination is
  `unresolved`.

Exit codes (130, 143, 3), first-reason precedence, bounded shutdown, a single
result and redaction are unchanged.

Through the dispatcher, `context.track(child, {group: true})` throws. Process-group
mode stays disabled until SEC-02. `allowGroupTracking` is a test-only injection
that the entry never sets.

**INT-09C integration:**

- Snapshot acquisition (`mission begin`, `admit`, `close`): keep
  `context.track(child)`. On interruption, call `context.reportExecution`, for
  example `{descendants: {state: 'unobserved', boundary: 'codex app-server', reason: 'descendant exit not observable'}}`.
  If you do nothing, the default rule already yields `unobserved` and `unresolved`.
- `workflow run`, once wired: pass `context.signal` to the runner. A dispatcher
  deadline is journaled as `run.stopReason: 'deadline'`. Report runner-managed
  outcomes in `descendants.runnerManaged`, and the reconcile command in
  `reconcile`.
- Registry: set `providerContact: 'conditional'` on C's `mission begin`, `admit`
  and `close` entries, and keep `provider: true` (`required`) on `quota read`.
  This is classification only and grants nothing.


Generation maintenance uses `aee workflow maintain --owner-attested --writers-stopped --dry-run`.
Review its exact plan and stop concurrent writers before applying with the returned `--plan-sha256`.
See [bounded generation maintenance](../docs/generation-maintenance.md).
`aee workflow quarantine inspect` reports a current inspection fingerprint; an explicit
`workflow quarantine rebind --owner-attested --why REASON --inspection-hash SHA` refuses stale inspections.
These operations do not start providers or release unidentified live writers.


## Registry reference and compatibility

[CLI reference](../docs/cli-reference.md) is generated deterministically from the
registry with `node scripts/cli-reference.mjs`. CI/review can detect drift with
`node scripts/cli-reference.mjs --check`; this does not execute handlers.
Conditional gate predicates and reasons are included.

The current 0.x release is the silent legacy alias phase. No legacy form is
removed or newly deprecated here. The future 1.x stderr notice policy in
[the contract](../docs/cli-contract.md#7-compatibility-deprecation-and-migration)
is a release requirement, not an implemented current-release notice claim.
NDJSON remains a separate undecided protocol, not a supported surface.

`telemetry status --store PRIVATE [--rollout FILE --worktree ROOT]` diagnoses
local prerequisites without executing helper code. It does not evaluate native
consent, ingestion or collection completeness. `telemetry declare --store PRIVATE
--rollout FILE --worktree ROOT --task TASK` delegates to the existing native
utility and requires an explicitly selected authorized helper installation,
actual current-thread identity and native consent. It writes prospective private
attribution only. Dry run diagnoses prerequisites and never declares or grants
consent. Neither command activates or ingests telemetry.
