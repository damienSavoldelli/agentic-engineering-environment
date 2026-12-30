# Integration checks

State isolation (INT-09Z-FIN-P1): under `node --test`, a process without an explicit `AEE_STATE_DIR` never
resolves the user's default AEE state; it gets a private directory under the git-ignored `.aee/test-state/`
(`tests/test-state-isolation.test.mjs`); a test file run directly (`node tests/<name>.test.mjs`) is covered too.
Clean old private roots with `node scripts/clean-test-state.mjs` (dry run) then `--yes`.

`node --test tests/integration.test.mjs` exercises packaging, the portable synthetic
plan with in-process fixtures, and runner/harness/methodology separation. It invokes
no real CLI, LLM or prior lab suite. Telemetry packaging has its own already-recorded
[3-test result](../qualification/opt-telemetry.md); rerun only when that scope changes.

`python3 scripts/check-integration.py` checks local links, JSON/TOML templates and
provenance hashes. See [KIT-01B evidence](../qualification/kit-01b.md) for commands,
results and limitations. Do not equate packaging success with native qualification.

`python3 -m unittest discover -s tests -p '*_test.py'` exercises installation plans,
defaults, existing files, conflicts, idempotency, invalid configuration, version/config
update, rollback, uninstall and symlink refusal in synthetic temporary projects.
No actual native CLI or laboratory campaign is launched.

INT-06E extends that same suite with isolated Codex/Claude global sidecars, explicit
global opt-in, byte-preserved native settings/policies/hooks, source-preserving AEE
selection migration, AIDD selection, exact optional package pins, unmanaged/edited
manifest conflicts, external package-tree preservation, rollback and dry-run metadata
preflight. It checks private new-file permissions and probes only the existing Node
runtime plus synthetic package metadata (without importing packages). Run only this
affected suite with `python3 -m unittest discover -s tests -p lifecycle_test.py`.
No owner global configuration, package installation or agent session is involved;
see [INT-06E evidence](../qualification/int06e.md).

`node --test tests/integration.test.mjs tests/paseo.test.mjs` runs focused INT-06A
checks with synthetic SDK clients, auth queries, signals and temporary workspaces.
It covers legacy/native compatibility, strict backend and injection resolution,
structured results, conservative security rejection, cleanup, selective reuse,
legacy journals, configuration identity and independent candidate gates. No daemon,
real CLI execution, LLM session or historical qualification suite runs. See
[INT-06A evidence](../qualification/int06a.md).

`node --test tests/session-lifecycle.test.mjs` checks stable identities, serialized
reservations, persistence recovery, exact-execution reconciliation, uncertain and
inconsistent observations, cancellation intent, legacy unfinished-start blocking
and native guard preservation using private temporary files and synthetic adapters.
See [INT-06B.3 evidence](../qualification/int06b3.md) for affected runner checks.

`node --test tests/session-automation.test.mjs` checks derived session states and
next actions, mandatory-gate refusal, event-driven waiting and timeout, live/foreign/
unparsable lock refusal, dead-owner recovery with and without outstanding executions,
and that recovery never resumes uncertain work. Synthetic in-process adapters and a
short-lived local Node process (for a provably dead pid) only; no native CLI or LLM.

`node --test tests/runner-reconciliation.test.mjs` checks precise content-free result
violations, private rejection diagnostics, separate process-exit/rejection events,
relaunch refusal, reconciliation as succeeded (gates then run on reused evidence) or
failed (explicit retry), refusal on changed, missing or ambiguous evidence, hashed
Claude session identity and output-scoped Claude permission rules. Synthetic
adapters and injected CLI runners only; no native CLI or LLM.

`node --test tests/runner-recovery.test.mjs` (INT-08B) checks the INT-07G result
mismatch regression (exact recorded violations, per-mission native schema transport),
edit-in-place completion, reuse and reconciliation from recorded input provenance,
refusal on input drift, legacy or ambiguous identity and fabricated evidence, partial
artifacts (missing evidence files, missing Codex final message, non-zero exit),
`--journaled` completion, owner-attested failure without relaunch, and unverified
locks left in place. Synthetic adapters and injected CLI runners only; no native CLI or LLM.

`node --test tests/mission-lifecycle.test.mjs` checks the integrated launch: session
admission refusals, opt-in abandoned recovery without attestation, journaled baseline
acquisition and refusal without a snapshot, gates to closure, reuse without admission,
interruption, final next action, explicit measurement availability and CLI refusal.
Synthetic adapters and snapshots only; no native CLI, quota interface or LLM.

`node --test tests/observability.test.mjs` checks deterministic correlation and
receipt deduplication, unavailable/zero/partial values, quota/context separation,
private sanitized projections, journal recovery, evidence reuse, duplicate
prevention, reconciliation, retry and cancellation intent using synthetic adapters.
No provider, daemon or native CLI is launched. See
[INT-06B.4 evidence](../qualification/int06b4.md).

## INT-06C: Policy and engine separation

Recorded local checks on Node.js 22.14.0: 22 passing synthetic tests, using only
temporary workspaces and injected adapters. Commands:

```sh
node --test tests/mission-policy.test.mjs tests/integration.test.mjs
node --test --test-name-pattern='legacy and explicit|unknown and malformed|SDK absence|backend changes invalidate|workspace-scoped|effective Paseo configuration|candidate tampering|provider session binding' tests/paseo.test.mjs
node --test --test-name-pattern='runner|lifecycle preserves' tests/session-lifecycle.test.mjs
node --test --test-name-pattern='runner|uncertain execution|cancellation remains' tests/observability.test.mjs
```

The new 5-test shared-boundary suite covers independent gates, strict results,
bounded correction decisions, descendant invalidation, native key compatibility,
declared-input/backend/dependency invalidation, path containment, corrupt evidence,
candidate tampering and correction-budget persistence across restart. The other
17 selected tests cover existing runner/backend, journal, lifecycle, native guard
and telemetry behavior. Unaffected adapter, permission, ledger and metrics unit
tests were not rerun. No native session, daemon, authentication investigation,
remote operation, Effect dependency or durable workflow qualification is included;
INT-06B reservations remain unchanged.

## INT-06D: Optional synthetic Effect workflow

Supply `AEE_EFFECT_SDK_ROOT` pointing to an existing installation containing
`effect@4.2.2` and `@effect/sql-sqlite-node@4.2.2`, then run:

```sh
AEE_EFFECT_SDK_ROOT="$EFFECT_INSTALLATION" "$NODE_EXECUTABLE" --test tests/effect-workflow.test.mjs
```

The executable must support `node:sqlite.backup`; recorded success used Node
22.22.0 in Node-only mode. No dependency is installed. Without the installation
variable, six optional integration tests skip explicitly; two dependency/ownership
checks still run. The eight-test qualified run has no skips and uses only synthetic
activities, temporary workspaces and a disposable child process. It covers durable
fresh-process reuse, process death, lock ownership, exact reconciliation, receipt
recovery without a repeated side effect, input/evidence integrity, cancellation,
strict results and native independence. See [INT-06D evidence](../qualification/int06d.md)
for affected native checks, runtime limitations and exclusions.

## INT-07 window coverage

`node --test tests/telemetry-coverage.test.cjs` runs five new deterministic cases
for the existing native-ledger report's aggregate coverage mode: missing joins,
UTC boundaries, deduplication/conflicts, counter availability and unknown task
attribution. It checks read-only behavior and preserves the default report result.
No native helper, consent, ingestion, provider or historical campaign is invoked.

## INT-07 budget admission

`node --test tests/budget-gate.test.mjs` runs six deterministic cases: provider
normalization, the observed B overrun (validation refused at 8/8), phase reserves and
time reserves, invalid/stale/reset snapshots and correction allowance, owner overrides,
and actual runner refusal before reservation/dispatch with journaled baseline reuse.
Synthetic snapshots and adapters only; no quota, provider or native CLI is queried.

`node --test tests/quota-snapshot.test.mjs` covers native Codex rate-limit and Claude
status line conversion (duration-keyed windows, rounding, reached limits, identity
removal, unreliable inputs), manual fallback labelling, provider-capacity reserves,
passed resets, owner source restrictions and dated exceptions, and the acquisition
command against a fake app-server driving a runner refusal. No provider is contacted.
It also covers the Claude store update rule and the status line capture/read modes
(private atomic writes, identity removal, no re-dating, staleness and permission refusal).

`python3 -m unittest discover -s tests -p claude_quota_test.py` covers `aee.py claude-quota` (black box
of the Node service `core/services/statusline.mjs` since INT-09E.3.2)
on temporary Claude directories: consent, preview, idempotent enable, exact restoration,
unrelated-setting preservation, custom/owner-changed conflicts, interactive choices,
decline, symlink/invalid settings refusal and concurrent native writes.

## INT-07 deterministic mission closure

`node --test tests/mission-closure.test.mjs tests/budget-gate.test.mjs` covers
automatic runner closure from verified results and gate verdicts, idempotent rerun
without re-dispatch, preserved history after evidence changes, blocked gates,
failures with unreconciled execution, incomplete/stale aggregation, budget refusal
summaries, usage separation from synthetic receipts and fail-closed persistence.
Synthetic adapters only; no model call generates the closure.

`node --test tests/mission-contract.test.mjs` checks the deterministic compact runner
envelope: single candidate fingerprint, excluded harness fields, preserved mandatory
instructions and schema embedding only when not natively enforced. See
[INT-07 context](../qualification/int07-context.md).

`node --test tests/native-mission.test.mjs` checks the native lifecycle helper with a
synthetic snapshot command in private temporary directories: baseline/blocked entry,
per-phase admission and recorded refusals, acquisition failure, staleness, deadline,
correction allowance, append-only overrides, candidate-bound closure determinism,
Claude Code hook exit codes (pass-through, refusal, fail closed), CLI exit codes,
transcript-verified versus manual or ambiguous (repeated) hook observations, and
`freeze` (structural check failure kept across re-freezes, commit candidate must be the
clean HEAD, circular-evidence refusal, required freeze evidence, `close --admit`).
G1 cases cover exact registered gate-profile hook phase selection (`hookPhase`, never
prompt text) and idle Codex window slide accepted in admission and closure.
INT-08C cases: a gate profile name keeps the execution threshold unless registered in
the project, declared by the mission and launched once per role on a frozen candidate.

`node --test tests/native-doctor.test.mjs` checks the read-only native lifecycle
diagnostics with temporary projects, Claude configuration directories and transcripts
(synthetic, not live qualification): configured versus observed hook state, removal
during a session (`undetermined`/`stale-active`, never inactive), restart requirements,
duplicate/user-scope/cross-worktree/broken registrations, advisory role classification
(missing, look-alike, unregistered, undeclared, unfrozen, repeated), instruction scope
and linked worktree preflight without trust approval, `nextAction` per lifecycle state
and the `doctor` CLI. See [INT-08C](../qualification/int08c.md).
No native CLI, hook registration or model call is involved.

`node --test tests/int08-integration.test.mjs` checks the INT-08 cross-workstream
corrections: core quota movement in closure, binding-checked per-freeze validation
claims, commit freeze re-check, unreadable settings/observations kept `undetermined`
and `nextAction` owner actions. See [INT-08 integration](../qualification/int08-integration.md).

`node --test tests/telemetry-declare.test.cjs` checks with synthetic helpers that a
declaration permission denial is typed, reported as `unavailable` (exit 4) without
partial state, that a lock cleanup error does not mask the original failure, and that
an in-workspace private store succeeds.

INT-08E adds `cli_test.py` to the Python discovery campaign: installed entry points
after source removal and relocation, configuration update/rollback, installed routing,
manual provenance, missing Node, integrity refusal, delegated PID/SIGTERM handling
and disposable Claude statusline
registration/relocation with consent. No provider, real global installation or live
mission is exercised. Existing A–D test evidence is reused outside the affected scope.

`node --test tests/project-services.test.mjs` checks the INT-09C.1
[project and configuration services](../core/services/README.md): rc.1 schema parity,
read-only discovery (whole-fixture byte/metadata comparison), collisions, explicit
adoption, per-entry drift, provenance, ambiguity, plan preconditions and idempotency.
Fixtures are built with the rc.1 lifecycle in one canonical temporary root that is
removed only after validation of its location and prefix. No dispatcher, provider or
owner configuration is involved.

`node --test tests/harness-rules-services.test.mjs` checks the INT-09C.2 harness
registration, rules and transaction services: consent and scope, collisions and
fingerprint-bound replacement, adoption, per-entry drift, preserved unrelated settings,
symlink refusal, fault-injected rollback, locks and interrupted journals, rules
backup/diff/restore/proposals and rc.1 lifecycle compatibility. It uses the shared
validated temporary root in `tests/temp-root.mjs`.

`node --test tests/recovery-integration-services.test.mjs` checks the INT-09C.3 services:
transaction rollback (consent, byte-identical restore, drift and snapshot tampering),
the owner's rule-restore decision, interrupted-transaction recovery outcomes, pins,
retention and pruning protection, and integration selection through the rc.1 lifecycle
including Paseo fail-closed and Effect experimental gating.

`node --test tests/quota-budget-services.test.mjs` checks the INT-09C.4 quota and budget
services against synthetic Claude stores, a fake Codex app-server and native mission
files: capture states and provenance, parity with `scripts/quota-snapshot.mjs`, manual
observations, dry admission refusals without bypass, and advisory versus hook-configured
admission.

`node --test tests/workflow-mission-services.test.mjs` checks the INT-09C.5 agent,
workflow and mission services with synthetic adapters: plan validation, explicit engine
selection, verified completion, reuse and invalidation on resume, cancellation versus
interruption, budget refusals before dispatch, Effect gating and native mission
lifecycle refusals.

`node --test tests/cli-foundation.test.mjs` checks the INT-09D0 CLI foundation with
synthetic registries and spy handlers:

- registry integrity and rejection of malformed definitions;
- parsing, help, gates, consent targets, `--root` and dry-run;
- JSON envelope purity and exit-code mapping;
- facade routing that leaves legacy forms unchanged;
- drift between the legacy option inventory and the existing parsers.

No provider, LLM or network is involved.

`node --test tests/cli-diagnostics.test.mjs` checks INT-09D1 with synthetic
secrets and synthetic home and project roots:

- redaction on every output path;
- duplicate-key and malformed-registry rejection;
- status capability states;
- doctor and permissions outcomes and exit codes;
- read-only behavior (the file tree is unchanged after each command);
- no subprocess, write or network use in the diagnostics services.

`node --test tests/cli-session.test.mjs` checks INT-09D2 with synthetic journals
and bounded child processes:

- session states and commands;
- recover and reconcile refusals;
- cooperative, ignoring and child-process cancellation;
- SIGKILL escalation and second-signal forcing;
- deadlines and the backstop;
- prompts interrupted by a signal;
- release of listeners and timers;
- real SIGINT/SIGTERM through the entry point.

`node --test tests/cli-evidence.test.mjs` checks INT-09D3 with a synthetic Git
repository, synthetic provenance records and a real native closure:

- discovery and inspection;
- malformed and missing records;
- supersession chains;
- unrelated versus relevant changes;
- candidate identity (applicable, content-identical, requalify);
- historical verdicts;
- closure tampering (exit 4);
- symlink and traversal refusal;
- read-only access and redaction.

`node --test tests/quota-freshness.test.mjs` checks INT-09D4.1 with deterministic
clocks and synthetic observations:

- the INT-09D3 incident as a regression scenario;
- receipt vs measurement;
- unusable and legacy records;
- Codex query vs manual source;
- unchanged fail-closed admission;
- capture receipt throttling;
- doctor states;
- purity (no polling, timer or subprocess).

`node --test tests/execution-contract.test.mjs` checks INT-09D2.1 with synthetic
processes:

- structured interruption evidence;
- direct child stopped with unobserved descendants;
- confirmation only with sufficient evidence;
- bounded shutdown;
- redaction;
- provider contact classification rules;
- the process-group restriction.

`node --test tests/execution-deadline.test.mjs` checks the INT-09D2.1 deadline
journal mapping through `orchestrate`, with in-process adapters only.

`node --test tests/execution-evidence.test.mjs` checks the INT-09D2.1-R1 descendant
evidence rules in memory: no upgrade to `not-applicable`, coherence with a
tracked child, and preserved legitimate cases.

`node --test tests/execution-transition.test.mjs` checks the INT-09D2.1-R2 evidence
transition invariant with a 360-case table-driven matrix (previous state ×
incoming state × counts × boundary) against an independent oracle, plus coverage
and end-to-end reconciliation cases. Runs in memory.

`node --test tests/delegation-plan.test.mjs` checks INT-09G.2 execution-mode decisions on
[synthetic scenarios](fixtures/delegation/scenarios.json) (simple, dependent, independent,
higher-risk, hybrid), conservative fallback, gate preservation, owner-field rejection and
real runner dispatch with in-process stub adapters. No model call.

`node --test tests/final-convergence.test.mjs` checks INT-09G.6 delegation inputs: G.3 planner
states, recorded G.4 decisions (real native begin/admit over a synthetic Claude store), verified
G.1 handoffs, the runner `verificationPlan` contract and `workflow plan` scenarios, and INT-09G.6.1
runtime context bindings (valid, modified, expired, wrong-role and foreign handoffs at dispatch and reuse). No model call.
