# INT-07 — Session lifecycle automation

Status: implemented; synthetic qualification only (below).
Baseline: `8082c82d54649d3dae1ccec79584fd756ff065fe`. Date: 2026-12-27.
Branch: `feat/int07-session-automation`. Node.js 22.14.0, macOS. Mission declared
natively (`aidd telemetry task`); declaration is prospective attribution only.

## Delivered

Reuses the runner journal, lifecycle ledger, evidence reuse and closure; adds no
scheduler, store or dependency. See [session automation](../orchestration/programmatic/README.md#session-automation).

| Need | Mechanism |
| --- | --- |
| Explicit states, deterministic stop | `status`: eight derived states, one next action each |
| Event-driven waiting | `wait`: directory change events plus bounded liveness heartbeat and timeout |
| Abandoned locks, interrupted sessions | `recover`: same-host dead-owner proof, exact-content lock removal, outstanding work `unknown` only after owner attestation |
| Mandatory independent gates | `--require-gates` / `requireGates` refusal before lock or dispatch |
| Reuse of state and evidence | `incomplete` maps to rerun; existing reuse keys avoid re-dispatch |

## Checks

`node --test tests/session-automation.test.mjs`: 6/6 pass with synthetic in-process
adapters. Full `node --test tests/*.mjs`: no failures; Effect/SDK-root skips are
pre-existing environment skips. `check-integration`, `check-distribution`,
`check-applicable`, `check-foundation` and the Python lifecycle suite: pass.

## Limitations

- No native Codex/Claude session, Paseo daemon or provider observation was run.
- Orphaned detached child processes of a killed runner are not detected; recovery of
  outstanding work relies on the owner's `--stopped-confirmed` attestation.
- Liveness is pid-based on the same host; pid reuse reads as alive (blocks recovery).
- The heartbeat fallback is periodic; file events depend on the host's `fs.watch`.
- Recovery writes no journal record; its JSON output is the only receipt.
- No automatic reconciliation, resume, retry, prompt approval or remote stop exists.
- Effect workflow locks and other journal directories are not covered.
- Independent review (one cycle) blocked on a stale-lock re-check race and a
  status read-order race; both were corrected with lock re-proof, owner matching and
  lock-first reads. Race windows are fixed by ordering, not reproduced in tests.
- Untested: `blocked`/`incomplete`/truncated states and CLI argument/exit parsing.
