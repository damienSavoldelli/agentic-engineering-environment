# INT-06D — Optional Effect workflow

Status: Implemented experimental single-mission synthetic integration; focused local
checks passed on 2026-12-26. Baseline: INT-06C closure `400e5c3`. No commit or owner
acceptance is implied by this record.

The existing [Effect qualification summary](../docs/compatibility.md#int-01int-05-laboratory-qualification)
and [ADR 0004](../docs/adr/0004-optional-execution-and-durable-workflows.md) were reused.
Only the existing installed packages were inspected and loaded; no historical lab,
new research, dependency installation, audit, live session, auth investigation,
remote operation, paid API or model/effort change was performed.

## Implemented and checked scope

[Optional workflow](../orchestration/effect/README.md) consumes shared mission policy,
evidence keys/snapshots, session reservations/reconciliation and telemetry. Effect
owns durable workflow/activity state. A directory lock and persistent engine owner
prevent switching between Effect and the programmatic runner for the same store;
legacy journals remain programmatic. The native runner adds only that ownership
check and imports no Effect package.

Eight tests in `tests/effect-workflow.test.mjs` passed without skips using an existing
Node 22.22.0 runtime bundled with the installed editor, executed in Node-only mode,
on Darwin arm64. Both optional packages were verified as 4.2.2, MIT, and reused from
the existing local installation. Command, with owner-local paths supplied outside
tracked content:

```sh
AEE_EFFECT_SDK_ROOT="$EFFECT_INSTALLATION" "$NODE_EXECUTABLE" --test tests/effect-workflow.test.mjs
```

The local bundled executable additionally required `ELECTRON_RUN_AS_NODE=1`; it
launched no editor UI or agent session. Initial Node 22.14 checks exposed missing
`node:sqlite.backup`; the final implementation explicitly rejects this runtime
before reserving work. SQLite emits its upstream experimental warning.

The eight tests cover invalid/unsupported plans, absent/wrong dependencies, legacy
and corrupt engine ownership, persisted completion reuse from a fresh process,
private storage and unavailable usage telemetry, response loss after an external
synthetic receipt, unknown reconciliation, exact reconciliation and receipt-based
retry, tampered output and input invalidation, engine exclusion/native independence,
strict results and cancellation. A child process is killed after writing a receipt;
stale locks and durable reservations block recovery. Only after confirmed child exit,
manual stale-lock removal and exact-execution reconciliation does a new attempt
recover the existing receipt without repeating the side effect. Retired attempt
messages cannot dispatch in the replacement attempt's isolated database.

Six affected existing tests also passed on Node 22.14.0:

```sh
node --test tests/integration.test.mjs
node --test --test-name-pattern='runner|lifecycle preserves' tests/session-lifecycle.test.mjs
```

These check native packaging/adapter boundaries, methodology independence, synthetic
candidate gates and reuse, uncertain execution blocking, legacy unfinished starts
and native auth/permission arguments. Unchanged permission, Paseo, metrics and
historical lab suites were not rerun. Distribution inventory and local document
links were checked with `python3 scripts/check-distribution.py`; whitespace was
checked with `git diff --check`.

## Limits

Only a single synthetic mission is supported. Graphs, corrections and live adapters
are rejected; no existing candidate gate or correction guarantee is weakened or
claimed for Effect. Recovery explicitly invokes a new attempt after reconciliation;
it does not reset a persisted failed activity. Arbitrary activity promises may
continue after cancellation; cancellation intent remains uncertain. Reconciliation
callbacks and injected activity code are trusted host code, not authorization proofs.
One private store per mission is required; alternate stores cannot enforce shared
ownership. Native controls are untouched and their prior qualification gaps remain.

Effect workflow/cluster APIs and Node SQLite remain unstable/experimental. Other
environments, live backend composition, production recovery, dependency provisioning,
database cleanup/migration, multi-process coordination beyond local locking and
INT-06E lifecycle work remain unqualified or planned. Durable completion does not
guarantee exactly-once external side effects. All INT-06B security/authentication
reservations remain in force. Raw runtime databases, identifiers and telemetry are
excluded from this curated record.
