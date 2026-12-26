# INT-07E — Native orchestration integration

Status: implemented; synthetic qualification plus one live native admission (below).
Baseline: `154ccccd8fb8d55673097f9f85c4f2ee55d94202`. Date: 2026-12-27.
Branch: `feat/int07-native-integration`. Node.js 22.14.0, macOS. Mission declared
natively (`aidd telemetry task INT-07E`); declaration is prospective attribution only.

## Delivered

[mission.mjs](../orchestration/native/mission.mjs) and the
[native lifecycle](../orchestration/native/README.md#native-mission-lifecycle) connect
existing components to direct native sessions; no collector, scheduler, dependency
or configuration change. The programmatic runner is untouched.

| Need | Reused component |
| --- | --- |
| Entry prerequisites, baseline | Budget policy validation, `quota-snapshot.mjs` (native Codex / Claude status line store) |
| Admission and stop conditions | `admitDispatch` per phase, recorded refusals, append-only overrides |
| Independent gates | Verdicts bound to one frozen candidate (`candidate.py` or commit) |
| Closure and measurement | `budgetSummary`, quota movement since baseline, `telemetry-measure.cjs` summary |
| Enforcement where supported | Opt-in Claude Code `PreToolUse` hook (exit 2), not registered by AEE |

## Checks

PENDING
