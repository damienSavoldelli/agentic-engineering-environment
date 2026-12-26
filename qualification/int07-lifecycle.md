# INT-07F — Programmatic orchestration integration

Status: implemented; synthetic qualification only (below). Live operational
qualification belongs to INT-07G.
Baseline: `154ccccd8fb8d55673097f9f85c4f2ee55d94202`. Date: 2026-12-27.
Branch: `feat/int07-programmatic-integration`. Node.js 22, macOS. Mission declared
natively (`aidd telemetry task`) after initial exploration; the declaration is
prospective attribution only and does not cover the earlier part of the session.

## Delivered

One launch connects existing components; no scheduler, collector, store, command or
dependency is added. See [integrated launch](../orchestration/programmatic/README.md#integrated-launch-int-07f).

| Capability (accepted evidence reused) | Integration |
| --- | --- |
| Admission, prerequisites ([session](int07-session.md)) | Derived session state refuses unsafe launches before lock, snapshot or dispatch; opt-in dead-owner recovery without attestation |
| Quota, budget, reserves ([quota](int07-quota.md), [Claude quota](int07-claude-quota.md)) | One serialized first-admission snapshot journaled as baseline only if itself admissible; otherwise refusal, nothing journaled; reuse skips admission |
| Contracts, evidence reuse ([context](int07-context.md)) | Unchanged runner envelopes and reuse keys |
| Execution, lifecycle, waiting, recovery ([session](int07-session.md)) | Final report carries session state and next action; `wait`/`recover --stopped-confirmed` stay explicit |
| Gates, bounded corrections | Unchanged; `--require-gates` refuses before admission |
| Measurement, reconciliation ([observability](../observability/telemetry/README.md)) | Journal usage availability and run window for an authorized native-ledger measurement; never collected or zero-filled |
| Closure | Unchanged deterministic closure, no model call |

Manual operations for a normal budgeted, gated run: before, capture a baseline
snapshot, edit `budget.json`, `status`, launch, `status`; now one launch.
After a crashed owner without outstanding work: before, `status`, `recover`, launch;
now launch with `--recover-abandoned`.

## Checks

- `node --test tests/mission-lifecycle.test.mjs`: 9/9 pass (synthetic adapters and
  snapshots, including `concurrency: 2` with out-of-order snapshot resolution).
- With affected suites `budget-gate`, `session-automation`, `mission-closure`,
  `integration`, `session-lifecycle`, `mission-contract`: 42/42 pass.
- `check-integration.py`, `check-distribution.py`: pass.
- A–D qualification suites were not repeated.

## Independent review (one cycle)

Frozen candidate (source diff SHA-256 `65105791…eb38`) was blocked on one confirmed
race: concurrent first admissions could fix the baseline from a later-resolving
snapshot and refuse an earlier one (`snapshot clock invalid`), fail-closed but with a
false budget stop. Corrected by a single serialized acquisition with later snapshots
taken after it settles. Non-blocking findings also corrected: a self-refused snapshot
is no longer journaled as the permanent baseline; budget options are validated before
any recovery; baseline documentation updated. Regression tests added; no second
review cycle was run.

## Limitations

- No native Codex/Claude session, quota interface or provider observation was run.
- Session admission is a pre-check; the runner journal lock remains authoritative.
- An acquired baseline is taken at the first admission, so consumption before it
  (including other sessions) is outside the mission budget; supply an explicit
  `baseline` to start earlier.
- Usage receipts remain unavailable from delivered adapters; native-ledger
  measurement needs separate authorization and attribution stays prospective.
- The measurement window is the latest workspace run read after the lock release; a
  runner starting in between could be reported instead (reviewer, non-blocking).
- Reconciliation of uncertain executions has no CLI; it stays programmatic and
  owner-driven, and the launch refuses until it is done.
