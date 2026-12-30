# Programmatic orchestration

Status: Implemented ORCH-03/04 integration; prior qualification reused within its
scope. Native execution uses Node.js 22+ standard library only. No package installation
is required. INT-06A structural integration is accepted; its optional Paseo SDK
binding remains operationally unqualified and fail-closed, with effective
subscription verification transferred to INT-06B; see
current evidence and closure (source archive: `qualification/int06a.md`).

The imported engine is in `src/orchestrator.js`; the CLI is `src/cli.js`. Harness
mechanics live in `integrations/harnesses/`. Core scheduling has no required external
methodology. Backend resolution and execution identity extend the existing adapter
boundary; scheduling, correction limits and result validation are retained.
INT-06C extracts shared contract/result validation, correction decisions and evidence
logic into [core modules](../../core/README.md#reusable-mission-rules-int-06c).
The runner consumes those rules while retaining backend validation, scheduling,
journal persistence/recovery, lifecycle and telemetry. Its `validatePlan` and
`validateResult` exports remain available. The separate optional [Effect workflow](../effect/README.md)
is explicitly invoked for synthetic single-mission work. Both engines claim a
persistent owner in the shared journal directory and reject engine switching.
Existing legacy journals belong to this runner; native execution imports no Effect.

A plan declares `concurrency` (1–3), positive `deadlineMs` and `timeoutMs` (each at
most 2147483647), and nonempty `missions`. Each mission declares `id`, `adapter`
(`codex` or `claude`), `prompt`, nonempty `acceptance`, `dependsOn`, `inputs` and
nonempty `outputs`. Optional `executionBackend` is `native` (also the legacy default)
or `paseo`; it is independent of the Codex/Claude `adapter`. Explicit null, unknown
values and invalid injected adapters fail without fallback. Unknown fields, dependency cycles and duplicate output owners
fail validation. Use normalized workspace-relative file paths. Output parent
directories must exist. Inputs are immutable during execution; edit targets belong
in outputs. Declare all acceptance-relevant linked content/configuration as inputs.

One mission gives direct runner execution. A dependency chain gives sequential
execution; independent missions give parallel execution; a graph combines both.
`concurrency: 1` serializes eligible missions without removing independent gates.
Direct/native operation is also available [without this runner](../native/README.md).

## Authorized execution only

The following launches real native sessions, never a dry run. Inspect and adapt
[the synthetic plan](../../examples/component-integration/aidd.json), explicitly
choose the adapter and ensure required external AIDD resources exist. Owner-selected
models and effort remain in native settings. From the AEE root, only after launch
authorization:

```sh
mkdir -p .aee/demo
node orchestration/programmatic/src/cli.js examples/component-integration/aidd.json > .aee/demo/completion.json
```

This mission does not authorize running that example. The example grants no Git,
remote, paid API or global-setting authority. Missing required methodology resources
requires blocked. To use no external framework, author a plan with framework-free
prompts and acceptance; no adapter or scheduling change is necessary.

Programmatic import: `orchestrate(plan, { cwd, signal })` from
`orchestration/programmatic/src/orchestrator.js`. It returns a consolidated report.
CLI exits: 0 completed, 130 interrupted, 1 blocked/failed/configuration error.
Strict mission results are exactly `status` (`completed` or `blocked`), nonempty
`summary`, and `evidence` (declared output paths). Completed requires every output;
blocked may cite a subset. Existence/schema checks do not prove semantic acceptance.

## Optional Paseo execution

A Paseo mission additionally requires `executionConfig` containing exactly `url`
and `agentId`. The URL must explicitly name `ws://127.0.0.1:<port>/ws` without
credentials. `agentId` binds an existing owner-provisioned idle agent; each mission
must use a distinct agent. Keep actual bindings in private plans. Native missions
reject `executionConfig`, except a native `codex` mission declaring exactly
`{"sandbox": "workspace-write"}` (below). The integration never creates agents, chooses models or
effort, changes native settings, approves permissions, or starts a daemon.

## Owner-authorized Codex sandbox (INT-09E E-19)

E-19 is accepted (real Codex qualification from the user archive, both independent gates and native
closure; commit `2c7b4ca`). In the authorized sandbox mode each mission runs in a private copy containing only its
declared inputs (`integrations/harnesses/isolated-workspace.js`); the owner's project, HEAD, index and
edits are never written. Exact output bytes are received into a protected receipt (`<journal>/receipts`)
bound to contract, inputs, project and parent, then published as one protected generation
(`integrations/harnesses/generation-store.js`): a private bare store under
`AEE_STATE_DIR/generations/<projectKey>.git`, trees and manifest without commits, and one reference
`refs/aee/generations/current` updated by compare-and-swap on its expected old value. Ordinary outputs
need a per-output attestation (`executionConfig.promotion.ordinaryOutputs`:
`{path, rationale, notLoadedByPrivilegedProcesses: true}`); sensitive outputs need an owner batch
authorization bound to the receipt fingerprint (`--publication-authorization`). Publication never
authorizes execution outside the sandbox. Later missions read the pinned generation automatically: the
parent of each publication is the generation of the run's data view, advanced only by the run's own
publications, so a generation published meanwhile by another writer refuses the next mission before
launch (rerun the plan). An accepted isolated run binds the project trust set.
Output paths (INT-09Z-B2) must be NFC and must not collide under case folding or Unicode normalization,
within a receipt or against the cumulative generation; control names (`.claude`, `CLAUDE.md`, `.mcp.json`,
...) are recognized whatever their case; manifests use a locale-independent byte ordering; an unusable
`--publication-authorization` (relative, unreadable or sandbox-writable) is refused before the native
session runs. A generation published before these rules that violates them is refused fail-closed (a
non-NFC path makes it unreadable for inspection, export and use as a parent; colliding paths refuse any new
publication on top of it) until the owner resolves it explicitly; nothing is rewritten automatically.
Owner commands: `workflow generations` (inspect), `workflow publish --receipt DIR --owner-attested`
(deferred publication, `--dry-run` supported) and `workflow export --output ABS.patch [--generation OID]`
(binary Git patch of an accepted generation or its ancestry, never overwriting a file). The owner inspects
and applies it explicitly (`git apply --check --index`, then `git apply --index`); `git apply` does not
carry the atomic guarantees of generation publication, so stop concurrent checkout edits first.
On macOS the multiply linked `/usr/bin/git` shim is never trusted; when the cleaned `PATH` yields no
trusted Git, only the fixed Command Line Tools or Xcode Git locations are tried, under the same checks.

By default the Codex adapter keeps the owner's native Codex settings (`codex exec` without a sandbox
flag; usually read-only, which cannot write declared outputs). A native `codex` mission may declare
`executionConfig: {"sandbox": "workspace-write"}`; it runs only when the owner authorizes that mode for
the run: `aee -C PROJECT workflow run PLAN.json --journal-dir ABS --authorize-codex-sandbox workspace-write`.
Without the authorization the run is refused before the runner starts; the authorization never applies
to undeclared missions and never changes the global Codex configuration.

- Native scope (measured on Codex 0.180.0, `codex sandbox -P :workspace` and the `codex exec` session
  `permission_profile`): writes to the workspace, `/tmp` and `$TMPDIR`; `.git`, `.agents`, `.codex`
  and `.aws` of the workspace read-only when present; home and other paths read-only; network restricted for
  sandboxed commands. Codex's own provider traffic (the ChatGPT subscription) is not a sandboxed command.
- Restrictive session for that mode only (session flags; the owner's Codex configuration, model, effort
  and login are unchanged): `approval_policy="never"` (no escalation or approval reviewer),
  `--ignore-rules` (no user or project exec-policy rule can run a command outside the sandbox),
  `--web-search disabled` and `web_search="disabled"`, `notify=[]`, `agents.enabled=false` (no
  subagents), `sandbox_workspace_write.writable_roots=[]`, features `apps`, `plugins`, `remote_plugin`,
  `hooks`, `browser_use*`, `in_app_browser`, `computer_use`, `image_generation` and
  `skill_mcp_dependency_install` disabled, every enabled MCP server (`codex mcp list --json`) disabled.
  Undeclared missions keep the owner's native settings.
- Trust boundary for every process AEE runs outside the sandbox in an authorized run (codex calls, the
  budget snapshot command, claude missions), one mechanism (`integrations/harnesses/trusted-exec.js`):
  a cleaned environment (`PATH` limited to absolute directories none of whose traversed locations is
  sandbox-writable; code-loading variables such as `NODE_OPTIONS`, `PYTHONPATH`, `DYLD_*`, `LD_PRELOAD`,
  `BASH_ENV` removed); one trusted resolution of `codex`, `node` and `claude` whose returned path is the
  one executed; a path is trusted only if no location traversed while resolving it (every lexical prefix,
  every symbolic-link hop, recursively, and `#!` interpreters, including `env` shebangs resolved in the
  cleaned `PATH`, and the `env` interpreter itself) lies inside the workspace, `/tmp` or `$TMPDIR`, also
  after canonicalization (case, `..`); hard-linked executables and shebang path arguments are refused;
  environment values naming a sandbox-writable location are not passed on.
- Plan and workspace (conservative restrictions of this profile only, see INT-09Z): every mission of an
  authorized run, whatever its backend (Paseo included), must be a native codex mission declaring the
  sandbox; concurrency must be 1; the private mission copy must not contain project configuration loaded
  by unsandboxed processes (`.codex`, `.claude`, `.mcp.json`): the owner's configuration stays in the
  project and is never copied (a declared configuration input is refused). Before every privileged call of a sandboxed
  mission (authentication included) this is re-checked, together with Git metadata: if `.git` was absent
  at the gate, its appearance refuses the next call and is an undeclared change of the run. The process
  group of a sandboxed run is terminated after it.
- Workspace guard (one mechanism for every AEE entry that may start privileged processes in a workspace:
  `aee workflow run`/`--dry-run`, the low-level runner CLI and programmatic `runMission`, the host path of
  `aee mission freeze`, and before every privileged call of a sandboxed mission, `identity` included):
  an active quarantine refuses; a trust set (`.codex`, `.claude`, `.mcp.json`, `.agents`, and Git
  configuration, hooks, attributes and indirections) changed since the last accepted sandboxed run is
  quarantined and refuses; in a sandboxed run, project configuration or Git metadata appearing after the
  gate is quarantined and refuses. A `.git` file's `gitdir`/`commondir` targets must be trusted.
- Quarantine lifecycle: an exclusive pending record (with a run identifier) is written in the AEE state
  directory (`AEE_STATE_DIR`, absolute, default `~/.local/state/aee`, protected) before every sandboxed
  exec; any failure from the exec on (exec, final message, checks, trace) records it as rejected with its
  reason; only a verified acceptance of that same run clears it and binds the trust set. The owner
  inspects the workspace, then runs `aee -C WORKSPACE workflow release --owner-attested [--why TEXT]`
  (`--dry-run` shows the record; audited in `quarantine/audit.jsonl`; the binding is cleared too). AEE
  never deletes or restores owner files. The quarantine is keyed by the workspace real path within one
  state directory.
- Preventive protection, by the same trust rule: the program root, the journal (`--journal-dir`) with
  the runner temporary directory (`JOURNAL/tmp`: schemas and final messages), `CODEX_HOME` (configuration,
  rules, login, session traces; never swapped), the budget file and its `snapshotCommand`, which must be
  the trusted `node` followed by one absolute trusted `.mjs`/`.cjs`/`.js` script (allowlist), with absolute
  trusted path arguments, no inline code, module, preload or env-file indirection, a codex snapshot mode
  bound by `--codex-bin` to the trusted codex, and the journal as working directory; otherwise the run
  (and `--dry-run`) is refused before anything is written. Keep mission
  state and controllers outside those roots as well.
- Session declarations are read structurally, never from content the model may read: tool declarations
  (`additional_tools`), developer messages (`<permissions instructions>`, `<tools>`), turn contexts and
  world state; user messages and tool outputs are ignored. Before generation, `codex debug prompt-input`
  with the same session settings must declare exactly one complete `<permissions instructions>` item
  (`sandbox_mode` `workspace-write`, restricted network, approval `never`, writable roots limited to the
  workspace, `/tmp` and `$TMPDIR`) and no MCP, connector, web, image, browser, computer or subagent tool
  (the render shows neither code-mode nested tools nor exec-policy rules, hence the trace check); then a
  native probe (`codex sandbox -P :workspace`) must show the workspace writable and the network, home
  and protected roots denied (`EPERM`/`EACCES` only; any other error refuses). The exec run uses
  `-s workspace-write -c sandbox_workspace_write.network_access=false`, the same session flags and
  `-C PRIVATE_COPY` (never the owner's project), plus `--ignore-rules --web-search disabled`.
- After the run the adapter reads the real Codex session trace (`CODEX_HOME/sessions`, identified by its
  `cwd` and start time; it must be unique) and rejects the result unless its declarations show the same
  profile and every turn context has approval `never`, workspace-write without network, a permission
  profile with network `restricted` and write entries limited to the workspace, `/tmp` and `$TMPDIR`, and
  the world state proves `approved_command_prefixes` present and empty.
- After the run (exit recorded first) only declared outputs may have changed in the workspace and
  reported evidence must have changed during that run (rewriting identical content does not count);
  FIFOs and other special files are recorded, never opened.
- Limits: writes to `/tmp` or `$TMPDIR` are not observable by AEE; descendants that leave their process
  group are not contained. Run one sandboxed mission at a time per workspace. Manual `session reconcile
  --result` alone cannot establish isolated publication proof; use `--generation OID` for a verified
  published result, or `--failed` after inspection. The common `runMission` entry refuses unauthorized
  sandbox adapters before `start` (INT-09Z-B3); group ownership protection remains INT-09Z-B6.
- `session status|wait|recover|reconcile --journal-dir ABS` read the same journal.

Programmatic callers may supply `paseo: { sdkRoot, verifySubscription }` to
`orchestrate`. `sdkRoot` is the directory containing the explicitly installed local
package's `node_modules`; omit it only when normal module resolution already finds
`@getpaseo/client@0.22.4`. It is not a tracked machine-specific default. No dependency
is installed or imported on the native path.

**Operational limitation (INT-06B):** preserve the existing `verifySubscription`
guard. No built-in authoritative check of daemon-effective
subscription authentication is available through the inspected SDK. An independent,
trusted `verifySubscription({ client, mission, cwd, signal, timeoutMs, binding })` must verify
the actual daemon/agent credential route and absence of provider overrides, returning
exactly `true`. A local native CLI login query alone is insufficient. No production
verifier ships in INT-06A; the default Paseo path therefore fails before sending
work. Synthetic tests inject this control; their success does not qualify real
subscription routing. Do not replace it with an unconditional approval for live use.
The CLI has no verifier and cannot activate live Paseo execution in this increment.

INT-06B.1 adds a frozen, private verification target in `binding`: endpoint, agent,
provider, canonical working directory, workspace, provider session ID, observed
configuration hash and SDK version. Missing/inconsistent provider session identity
blocks verification; changing it invalidates reuse and completion. The adapter
rechecks agent and daemon configuration after verification and supplemental local
auth status. These observations are not an authentication receipt. Trusted
application injection can still defeat checks; unconditional approval remains
unsupported for production.

`paseoRuntimeEnvironment({ home, paseoHome, executableDirectories })` is an
experimental, side-effect-free preparation helper exported by the Paseo adapter.
It returns only explicit `HOME`, `PASEO_HOME`, `PATH` and fixed locale, inherits no
ambient environment, accepts no overlay/model/effort inputs, and rejects relative,
non-normalized or empty path entries. POSIX only; no launcher consumes it yet.
A future authorized launcher must use it as the entire child environment, with
owner-reviewed paths and native settings; merging it over `process.env` defeats
the control. It does not inspect files, permissions, executable identity or auth
stores and cannot establish effective subscription use. The dedicated daemon
remains a candidate; see trust model and evidence (source archive: `qualification/int06b1.md`).

Further preconditions reject daemon provider command/env/options overrides,
auxiliary metadata providers, injected MCP, enabled plugins/tools, pending turns,
background work and ambiguous permissions. Codex requires observed `read-only` or
`workspace-write` sandbox and `on-request` approval policy. Claude through Paseo
remains blocked because its permission parity is unqualified. Existing native
Claude execution is unaffected. The owner provisions mission-scoped sessions and
reviews their context; this integration does not establish filesystem isolation.

The adapter uses the pinned SDK's agent/workspace handles, refresh, subscription,
run and close/dispose facilities. Idle alone never establishes completion:
`lastMessage` must be a complete JSON AEE result and pass the original
`validateResult()`, then the runner snapshots declared evidence. Attention,
permissions, refusals, malformed output, cancellation, timeout or cleanup failure
fail closed. Client disconnection does **not** establish remote termination.
Reconcile side effects and session state manually before retry; no automatic remote
stop, resume or permission response is issued.

For synthetic tests, existing `adapters.codex` / `adapters.claude` overrides apply
only to native execution; `adapters.paseo` explicitly overrides Paseo. An own property
that is null, undefined or not a function is rejected. Trusted injection can replace
execution and security checks and belongs in test/application code, never plans.

## Independent gates and stopping

`correction` declares a Deliver ID, named independent checks and `maxCycles`.
Every check directly depends on Deliver and cannot depend transitively on a peer.
Each receives identical `candidateEvidence` paths/hashes, `inputEvidence` and its own
mission. Checks must inspect the actual candidate, never peer reports. Native
fresh sessions and prompt boundaries do not enforce filesystem isolation.

An optional plan-level `verificationPlan` `{path, sha256}` (INT-09G.6) references one
G.3 gate-view verification plan. It requires `correction`, every check must list the path
in `inputs` and no other mission may write it. Only check envelopes receive it; a changed
file at check dispatch fails the run before any check starts. It never replaces a check.

A mission may carry a `context` binding `{packet, handoff}` (INT-09G.6.1), each `{path, sha256}`, both
declared inputs written by no mission. Every dispatch and every reuse of a completed result first
re-verifies it through the G.1 [context service](../../docs/context-engineering.md) at that instant
(fingerprints, Executor role for this mission, expiry, carried evidence); a failure refuses the mission
before provider identity, admission or reservation, so changed or expired context is never consumed
through input re-fingerprinting. A bound mission must not write evidence its handoff carries.
Missions without a binding are unchanged.

Only blocked check results allow bounded corrections after all named checks finish.
Deliver gets all check feedback; it and its descendants are invalidated, then both
checks run against the new candidate. Frame and unrelated valid work remain reusable.
Zero correction cycles preserves the gates. Failures, invalid results, missing
files, denial or timeouts stop without automatic retry; fatal errors abort peers.
SIGINT/SIGTERM requests cancellation through adapter signals. Native POSIX process
groups escalate to SIGKILL after
250 ms; Windows descendants and detached processes are unqualified. Output is bounded
to 1 MiB. Deadlines do not hard-preempt hashing or journal filesystem operations.

## Budget admission

`orchestrate(plan, { budget })` or `node src/cli.js plan.json --budget budget.json`
enforces the deterministic [budget gate](../../core/budget-gate.mjs) before each
new dispatch and before any execution reservation; reused evidence needs no admission.
`budget.json` holds `policy`, an optional initial `baseline` snapshot, optional `closure`
mission IDs and `snapshotCommand`: an owner-selected argument array, absolute
executable first, printing one normalized snapshot. The runner builds in no quota
access; [quota-snapshot.mjs](../../scripts/quota-snapshot.mjs) is the delivered
acquisition command (see [native quota acquisition](#native-quota-acquisition)).

Snapshots declare `provider`, `capturedAt` and integer windows (`fiveHour`, `weekly`)
with `resetsAt`: manual Codex readings supply displayed `remainingPercent`, manual
Claude and all native readings `usedPercent`; all normalize to used points. The policy has an absolute `deadline`,
`maxSnapshotAgeMs`, `correction.maxCycles`, per-window `ceiling` and `reserve`
points (ceilings count points consumed since the baseline, never absolute provider usage;
an optional `"basis": "consumed-since-baseline"` states this, any other value is rejected), and `timeReserveMs`, each reserving `correction`, `validation` and `closure`.
Each phase is admitted only while consumption stays strictly below the ceiling minus
later reserves, and before the deadline minus later time reserves: execution leaves
correction, validation and closure capacity; correction leaves validation and closure;
validation leaves closure. Checks are validation; Deliver after a correction is
correction; other missions are execution unless listed in `closure`.

Refusal records a `budget` journal event, stops new dispatch and fails the run
with reason `budget`; missing, invalid, stale or future snapshots, provider changes,
resets or decreases (except the bounded idle Codex slide described in the
[native lifecycle](../native/README.md#native-mission-lifecycle)), expired deadlines and exhausted corrections all refuse. The
first baseline and the policy are journaled per workspace; on resume, even after plan
edits, a different baseline or changed base policy is rejected. Owner `overrides`
(`at`, `window`, `ceiling`, nonempty `reason`, optional `reserve`) may only be
appended; original ceilings and applied overrides appear in each decision. Displayed
integer percentages have unresolved rounding; reserves should absorb one point per
dispatch. Concurrent missions are admitted against independent snapshots without
reserving in-flight consumption; use `concurrency: 1` or larger reserves to bound it.

## Native quota acquisition

Example `snapshotCommand`, all absolute owner-selected paths:
`["$NODE", "$AEE/scripts/quota-snapshot.mjs", "codex", "--codex-bin", "$CODEX"]`.
It starts `codex app-server` over stdio and calls the documented JSON-RPC
`account/rateLimits/read` with Codex's own sign-in (no secret read, no API billing).
Windows are identified by declared duration (300 min `fiveHour`, 10080 min `weekly`);
used percentage and reset epoch are required, the account identifier is dropped and
`capturedAt` is the receipt time. A reached-limit type, spend control or
`ordinaryUsageAllowed: false` sets `limitReached`. Any error, timeout, unknown window
or missing reset exits non-zero, so the runner refuses admission.

Claude Code's supported quota interface is the documented status line input
(`rate_limits.five_hour`/`seven_day`, used percentage and reset epoch), present only in
interactive subscriber sessions after a first response and only when the owner
registers a status line command. `claude-statusline --file F` converts a saved copy
of that input (fractions rounded up) with the file's modification time as `capturedAt`,
so an unrefreshed copy goes stale; AEE registers nothing and writes no such file. The Agent SDK usage request is
marked experimental and is not used; no programmatic Claude acquisition is supported.

With the canonical CLI (`aee` = the stable launcher installed per the
[installation guide](../../docs/guides/installation-configuration.md#install-the-program-and-the-stable-launcher),
or `node <kit>/cli/aee.mjs`), `aee quota statusline enable --harness claude-code --root "$CLAUDE_DIR" --yes`
(absolute Claude Code directory; the interactive `aee quota statusline configure --harness claude-code
--root "$CLAUDE_DIR" --yes` needs a terminal and is refused without one; legacy facade:
`python3 scripts/aee.py claude-quota enable --yes`) registers the
AEE capture command as the owner's Claude Code `statusLine`, after preview and consent;
it refuses an existing custom status line unless `--replace-existing`, backs up the
settings file privately and `disable --yes` restores the previous value. The capture
(`quota-snapshot.mjs claude-capture`) keeps only the converted snapshot in a private
(0700/0600) store, written atomically and only when the reading carries new
information (higher usage or a newer window): unchanged or lower renders, for example
from another idle session, never re-date it. Use
`["$NODE", "$AEE/scripts/quota-snapshot.mjs", "claude", "--store", "$STORE"]` as
`snapshotCommand`; it returns the stored `capturedAt`, so `maxSnapshotAgeMs` refuses
stale captures (`--max-age-seconds` refuses them at acquisition too).
`manual --file F` re-emits an owner-recorded display snapshot labelled `manual`.

Native snapshots carry `source: "native"` and `usedPercent` for both providers;
manual and legacy snapshots keep display semantics. Optional policy `snapshotSources`
(`native`, `manual`) restricts accepted sources; absent keeps any source including
legacy `unspecified`. An appended override `{at, snapshotSources, reason}` is the
owner's dated fallback exception; it applies to baseline and current snapshots and
stays in force until a later exception. Switching source mid-mission also requires
identical reset times, so a manual fallback normally needs a new baseline (new
workspace) under a policy accepting `manual`. Besides ceilings, every decision refuses when the
provider reports a reached limit, a window's reset time has passed, or used points
plus the later phases' reserves reach 100, so validation and closure capacity is
kept in the provider window itself. Decisions record the source and, per window, `basis`,
absolute `baselineUsed` and `used`, incremental `consumed` and `threshold`, absolute
`stopAtUsed` (`baselineUsed + threshold`, the usage at which the phase is refused) and reset.

## Deterministic mission closure

After every run the runner closes the mission with the
[closure rules](../../core/mission-closure.mjs), without any dispatch or model call.
Closure aggregates this run's records, rechecking evidence hashes and reuse keys,
the independent gate verdicts on the current Deliver candidate, journaled budget
decisions and journal usage receipts of the same plan and workspace (budget and
usage include earlier runs of that plan, including superseded executions). Status is `closed` only when the run completed,
every mission is completed and current and every declared gate passed; `blocked`
when a result or gate is blocked, execution is unreconciled or the run stopped on
budget/failure; otherwise `incomplete` (missing, stale or interrupted). Reasons are
explicit. Plans without gates may close, with that recorded as a reason.

Usage receipts are separated into `execution`, `validation` (gate missions),
`coordination` (runner context) and `unattributed` (missions outside the plan);
each is `unavailable` without receipts, as with the delivered adapters; the runner
emits no runner-context receipts, so `coordination` is currently always unavailable.
Content has no timestamps, run identifiers, local paths or free-text result summaries
(summaries remain in the report and journal) and is fingerprinted, so identical
evidence produces the same closure. `<journal>/closure/<fingerprint>.json` and
`.md` are immutable history written atomically; `latest.json` is replaced
atomically. A rerun reuses valid evidence without re-dispatch and reuses an
identical record; a conflicting record fails closed (`report.closure.status:
error`). Interrupted writes leave only ignored temporary files; rerun to recover.
The report carries `closure` (status, fingerprint, reasons, files); the CLI prints
the summary on stderr and exits 0 only when closed: a completed run whose closure
cannot be persisted now exits 1. Each new budget decision (for example a repeated
refusal) changes the closure and adds a history record. Acceptance is attested by
structured results, evidence hashes and gates; semantic acceptance is not re-judged.

## Integrated launch (INT-07F)

A plan launch (`node src/cli.js plan.json [--budget budget.json] [--require-gates]
[--recover-abandoned]`, or `runMission(plan, options)` from `src/lifecycle.js`) runs
the existing components as one path; no other command is needed for a normal run:

1. Session admission: `status` is derived first. `active`, `locked-unverified`,
   `abandoned` and unreconciled executions of this plan's missions refuse before any
   lock, snapshot or dispatch (`status: refused`, `dispatched: false`, next action).
   `--recover-abandoned` runs the existing `recover` only for a provably dead same-host
   owner and never attests stopped children: outstanding executions still refuse
   (`recover --stopped-confirmed` stays an explicit owner command).
2. Budget: without a supplied or journaled `baseline`, `orchestrate` (CLI or direct
   caller) takes one serialized snapshot at the first admission and journals it as the
   baseline (`acquired: true`) only if that snapshot would itself be admitted; other
   concurrent admissions snapshot after it settles. No manual capture is needed. An
   unavailable, stale, unaccepted or incomplete snapshot journals nothing and refuses
   admission; the next run retries. Reused evidence needs no admission or snapshot.
3. Runner: role-specific envelopes, gates, bounded corrections, lifecycle ledger and
   reuse are unchanged.
4. Closure, then final `session` (state, next action) in the same report and as one
   stderr line; exit codes are unchanged (refusal exits 1).
5. `measurement`: journal usage availability per closure category and the run window
   (`from`/`until`) for a separately authorized native-ledger measurement
   ([telemetry-measure](../../observability/telemetry/README.md)); `nativeLedger.state`
   is `not-run`. Nothing is collected, zero-filled or produced by a model call.

Admission is a pre-check, not a lock: the runner's own journal lock still decides.

## Session automation

`node src/cli.js status | wait [--timeout-ms N] | recover [--stopped-confirmed]`
(from the workspace) and the `session.js` exports operate on the existing private
journal directory. None dispatches, resumes or retries work, answers permission or
security prompts, or changes settings. `--require-gates` (option `requireGates`)
refuses before any lock or dispatch a plan without declared independent checks; with
gates the runner already proceeds from Deliver to every check automatically.

`status` derives exactly one state and next action from locks, the lifecycle ledger,
journal and latest closure: `idle` (launch), `active` (wait), `locked-unverified`
(verify owner), `abandoned` (recover), `reconciliation-required` (reconcile),
`incomplete` (rerun, reusing valid evidence), `blocked` (owner review) and `closed`
(stop). For `reconciliation-required` (and `abandoned` with outstanding work),
`executions` lists each outstanding execution with its recorded facts (start,
process completion, rejection, journaled result, prior reconciliation) and the
exact `reconcile` form that applies, or `owner-review` when none does; a
`locked-unverified` state carries the reason. Options are advice; nothing runs. Locks now record the owner pid and host. Only a same-host owner whose pid no
longer exists is provably dead; foreign hosts, unparsable or legacy journal locks and
a lifecycle lock without a journal lock remain unverified. A reused pid reads as alive
(safe direction). Truncated metadata is never interpreted.

`session reconcile PLAN.json --mission ID --generation OID --journal-dir DIR` recovers an isolated
execution whose outputs were published but whose result was not journaled. It requires one recorded
process completion, the original contract and execution key in the protected published receipt,
matching current input/dependency evidence and an unchanged generation view at the final check.
It appends a result and reconciliation under the existing lock before completing lifecycle state;
a repeated interrupted reconciliation never appends them twice. Publication may have happened in
the run or through owner-attested `workflow publish`; an unpublished or legacy unbound receipt
refuses. No model is dispatched and owner files are not changed. `--generation` is mutually exclusive
with `--failed`, `--journaled` and `--result`; dry-run does not acquire a data view or write evidence.
The low-level runner CLI accepts the same mode in its current-directory journal.

`wait` re-inspects only on directory change events and returns at the first non-active
state; a heartbeat (default 30 s) covers owners killed without any file event. Exit 0
means `closed`, 3 timeout (default one hour), 1 any other stop. `recover` acts only on
`abandoned`: it atomically moves aside the exact stale journal lock, holds a fresh one,
re-proves the owner dead on the exact content, removes the lifecycle lock only when it
names the same dead pid and host (or is legacy-empty) and releases. A lock changed
meanwhile is restored without replacing a new lock, or kept aside and reported. Native
children are detached process groups and can outlive a killed runner; with outstanding
executions recovery therefore refuses unless the owner attests with
`--stopped-confirmed` that the runner and its children stopped. Those executions then
become `unknown`, never terminal, so the next run still blocks them until exact
reconciliation. Recovery adds no journal record; orphaned child processes are not
detected automatically.

## Journal, selective invalidation and recovery

The default private `.orchestration/journal.jsonl` persists starts, outcomes,
evidence hashes and correction budgets; it contains local paths/run identifiers
and must never be published. An exclusive lock prevents concurrent journal users.
Rerunning an unchanged plan reuses completed results only when contracts, declared
input hashes, dependency keys and output hashes match. Changed contracts/inputs
invalidate affected work; scheduling-only changes can retain valid results.
Workspace-less legacy records reuse only their exact plan; workspace-scoped native
records retain their original per-mission reuse keys. Paseo keys add backend/version
and hashes of the binding and observed relevant configuration. Switching backend
or configuration invalidates that mission and dependencies flowing from it, while
unrelated valid missions remain reusable. Paseo preflight also runs before reuse;
backend unavailability cannot be hidden by a cached completion. Native settings/models/tool versions
and undeclared inputs are not automatically fingerprinted.

A durable start invalidates an older completion. The
[session lifecycle ledger](../../core/session-lifecycle.md) reserves execution
before submission and blocks unfinished work before adapter preflight, including
legacy unfinished starts. Errors and interruptions remain uncertain until explicit
exact-execution reconciliation; cancellation intent does not confirm termination.
No automatic retry or resume of uncertain work is allowed. Interrupted missions can
have side effects: review partial files and reconcile actual execution before any
authorized retry. There is no native or Paseo remote reconciliation probe; native
executions can be reconciled from runner-recorded evidence (below).
This is evidence-based reuse, not exactly-once execution or rollback. Do not edit
the workspace concurrently.
Verify a previous runner and its children are stopped before manually removing a
stale lock. Corrupt/truncated journals fail closed; preserve a private copy and
recover only a reviewed complete prefix. Do not delete journals or edit correction
policies to evade exhausted budgets. See reused evidence (source archive: `qualification/orchestration.md`).

## Rejected results and reconciliation

Four facts are journaled separately per `executionId`: process completion
(`process-exit`: a native CLI exit was observed, with its code, or an injected adapter
returned; a Codex exit 0 without a final message is retained empty and rejected as
`final message missing`), result
acceptance (`result`, or `result-rejected` with content-free `violations` such as
`unexpected property (3)` or `evidence[1] is not a declared output`), output
verification (the declared-output snapshot on rejection, evidence hashes on
acceptance) and reconciliation (`reconciliation`, plus the lifecycle transition).
The strict result contract is unchanged. A rejection writes a private diagnostic,
`.orchestration/diagnostics/<executionId>.json` (0600, never overwritten), holding
the violations, the declared-output snapshot and the final provider message (first
256 KiB, with its full SHA-256 and size; for Claude, the envelope's `subtype`,
`is_error`, `result` and `structured_output`, not raw stdout). A Claude-reported
error records `process-exit` but no diagnostic. The execution stays unknown and every
relaunch refuses it (`duplicate-prevented`); nothing is retried automatically.

Native result schema (INT-08B): each mission's schema, passed to Codex
`--output-schema` and Claude `--json-schema`, restricts `evidence` items to that
mission's declared output paths (`enum`), and the instructions state that evidence
lists declared paths verbatim. This removes the INT-07G cause (free-text path/hash
and check claims as evidence) at the source; strict validation is unchanged and still
decides acceptance. A result whose declared evidence files do not exist is rejected
(`declared evidence missing or unreadable`) with a diagnostic, never accepted.

Edit-in-place missions (a declared input that is also a declared output) journal the
original input fingerprints on `start` and on the accepted `result` (`inputs`). The
mission key is computed once from them and never regenerated from the modified
workspace. After execution, at reuse and at closure an input may differ only if it is
a declared output whose current hash equals the recorded evidence; any other input
change is drift and is refused. Records without `inputs` keep the previous check.

```sh
node src/cli.js reconcile plan.json --mission ID --failed
node src/cli.js reconcile plan.json --mission ID --result result.json
node src/cli.js reconcile plan.json --mission ID --journaled
node src/cli.js reconcile plan.json --mission ID --failed --owner-attested
```

Reconciliation is owner-invoked, takes the journal and lifecycle locks, and applies
only to a stopped (`unknown` or `cancel-requested`) execution with exactly one
recorded process completion; `running` executions first need `recover`. `--failed`
records failure: a later launch re-dispatches as a journaled `retry`, so first
review the files the rejected run wrote. `--result` accepts an owner-supplied result
for a native execution only when there is exactly one rejection with an unaltered
diagnostic, the contract and mission key (recorded original inputs when journaled,
otherwise current inputs; dependencies) are unchanged, no input drifted outside the
declared outputs, every
declared output still matches the rejection snapshot, and the result passes the
strict contract as `completed`. It then journals an ordinary `result` record, so the
next launch reuses it and continues to the independent gates. Missing, ambiguous or
changed evidence refuses and leaves the execution unknown; legacy starts without an
`executionId` cannot be reconciled this way. The owner result is an attestation
recorded with its basis, not a provider result. Reconciliation is idempotent:
if interrupted after its journal append, rerunning the same outcome only completes
the lifecycle update; a different outcome, or `--failed` after an accepted result
for that execution, is refused. Exactly one `start` must exist for the execution
(otherwise the identity is ambiguous and refused).

`--journaled` completes an execution whose accepted `result` was journaled before the
lifecycle completion was written (runner killed in between): it requires that single
result for the execution's key and contract and records basis `journaled-result`.
`--failed --owner-attested` is the only path for an execution with no recorded process
completion (transport loss, runner killed mid-execution): the owner attests that the
execution stopped and its side effects were reviewed; it records basis
`owner-attested-stopped` and is refused when a completion exists. Neither relaunches
anything; a later launch is an explicit owner action journaled as `retry`.

### Owner recovery procedure

1. `status`. `active`: `wait`. `abandoned`: verify the runner and its children
   stopped, then `recover` (`--stopped-confirmed` when executions are outstanding).
2. `locked-unverified`: a lock whose owner cannot be proved dead is never removed
   automatically. Verify from the lock content (pid, host) that no runner, reconciler
   or child is running, then move the lock aside (keep it) and run `status` again.
3. `reconciliation-required`: run the `executions[].options` command; for `--result`
   first review `.orchestration/diagnostics/<executionId>.json` and the outputs.
4. `owner-review` options (legacy start without lifecycle record, ambiguous identity,
   multiple completions) have no command: preserve the directory privately and
   recover only a reviewed complete prefix, as for truncated journals.
5. Relaunch only after `status` reports `incomplete`, `blocked` or `idle`.

Provider session identity: Claude `--output-format json` returns `session_id`; only
its SHA-256 is journaled in `process-exit` (`claude-json-session_id`). Plain `codex
exec` emits none (`--json` would emit a thread identifier, but its event stream
counts against the 1 MiB output cap and is not used), so Codex identity is `null`.
Identity is evidence for correlation only and never becomes the lifecycle
`providerSessionId`, which is fixed at reservation.

Claude `-p` cannot prompt for approval. The adapter passes `--allowedTools` with one
`Edit(./OUTPUT)` rule per declared output (edits only; reads follow native defaults)
and refuses outputs that cannot be expressed as such a rule. It never passes a
permission mode or bypass flag; Codex sandboxing remains the owner's configuration.
Neither change is live-qualified.

## Local execution metrics

INT-06B.4 attaches allowlisted correlation and monotonic elapsed measurements to
existing journal events. New private journal directories use 0700. Existing
permissions and trusted parents remain the host's responsibility. The strict result
schema and lifecycle guarantees are unchanged. Optional trusted `roles` labels and
execution-bound async `observe(receipt)` adapter callbacks support explicit measured
receipts; await callbacks before returning. Delivered native/Paseo adapters do not
supply usage/quota receipts. [Metrics documentation](../../observability/metrics.md)
describes read-only summaries, unavailable fields, deduplication and recovery.
