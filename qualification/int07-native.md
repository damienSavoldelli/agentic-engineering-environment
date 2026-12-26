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

- `node --test tests/native-mission.test.mjs`: 9/9 pass (synthetic snapshot command,
  private temporary directories). Full `node --test tests/*.mjs`: 98 pass, 0 fail,
  7 pre-existing environment skips. `check-integration`, `check-distribution`,
  `check-applicable` and `check-foundation`: pass. `core/` and the runner unchanged.
- Live native run of this mission (Claude Code, status line store, `snapshotSources:
  native`): baseline 5h 31% / 7d 7%; four admissions (execution, validation,
  correction, closure), none refused; closure quota movement +4 points (5h) and
  +1 point (7d), account-level and not attributed to the mission. Closure status
  `incomplete`: only the Reviewer gate ran (no separate Validator agent; deterministic
  checks substituted), which the closure reports rather than hides. State stays private.
- Independent review (fresh context, one cycle): changes required on a closure
  `enforced: true` overclaim, a pending evidence section, hook fail-open paths, a
  description-selected phase and closure without admission; corrected and accepted.

## Limitations

- The Claude Code hook was not registered in a live session; its exit-code contract
  is tested with synthetic input. A missing Node.js executable/script path or a stdin
  read error fails open (non-blocking exit). The phase follows a model-selected type.
- Codex has no enforcement; all non-hook boundaries are advisory and depend on the
  session calling `admit`. No in-flight interruption of a running subagent.
- Quota movement includes concurrent sessions; integer display rounding applies.
- Mission token measurement was not produced: it requires separately authorized
  `aidd telemetry ingest` before `telemetry-measure.cjs`; `close --measurement` then
  embeds its status, gaps and fingerprint only.
