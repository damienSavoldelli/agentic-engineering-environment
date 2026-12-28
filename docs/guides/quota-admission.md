# Quota observation and budget admission

Normal operating path for subscription quota observations used by the
[budget gate](../../core/budget-gate.mjs). No path generates model activity to refresh
a counter, and no observation is a provider quota guarantee: admission is a
deterministic decision on the latest available reading.

Use the canonical `aee quota read|record|status` (`node <kit>/cli/aee.mjs quota …`, Node.js only),
or the optional legacy `python3 aee quota …` (installed: `python3 .aee/kit/aee quota …`), as the
single-entry equivalent of `node scripts/quota-snapshot.mjs …`. See the
[daily workflow](daily-workflow.md#quota-observation-owner-path) for refusal actions.

## Observation states

| State | Meaning | Admission |
| --- | --- | --- |
| Fresh | Native reading captured within `maxSnapshotAgeMs` | evaluated |
| Response, unchanged | Claude reading identical to the store after the rendering session's `cost.total_api_duration_ms` advanced (a provider response arrived). A response alone does not prove the rate-limit headers were refreshed, so the capture is **not** re-dated (INT-08 integration supersedes the INT-08A refreshed-unchanged rule) | not re-dated; stale once `maxSnapshotAgeMs` passes |
| Stale | Capture older than `maxSnapshotAgeMs`; repeated renders, unchanged percentages and file times never re-date it | refused, `stale snapshot` |
| Unavailable | No store, invalid or non-private store, acquisition failure | refused, acquisition reason |
| Manual | Explicit owner reading, always `source: "manual"` | evaluated only if the policy accepts `manual` |
| Reset / discontinuity | Window reset time changed (other than an idle Codex slide), usage decreased, or the reset time passed | admission refused; eligible never-admitted missions may use native renewal below |

`aee quota statusline status --harness claude-code` (Node; legacy facade:
`python3 scripts/aee.py claude-quota status`) reports `capture.freshness`
(`fresh`/`stale`/`unavailable`), `changedAt` (last new reading, the only re-dating),
`responseAt` (last provider response seen with an unchanged reading; diagnostic only),
`lastObservation` and a `next` action. When usage is flat, the operational path is the
owner manual observation (`prefer-manual`), accepted only if the policy accepts `manual`.
A Claude reading whose reset time already passed at render is classified `expired`
and never stored: the process still shows pre-reset state.

## Normal admission path

1. Native: `snapshotCommand` `["$NODE", "$AEE/scripts/quota-snapshot.mjs", "claude", "--store", "$STORE"]`
   or `[... "codex"]`. Claude captures require the AEE status line (`aee quota statusline enable --harness claude-code --root "$CLAUDE_DIR" --yes`, with the absolute Claude Code directory, for example `~/.claude`).
2. To keep an owner fallback available without changing the lifecycle, use instead
   `["$NODE", "$AEE/scripts/quota-snapshot.mjs", "prefer-manual", "--file", "$MANUAL", "--", "claude", "--store", "$STORE"]`.
   With no `$MANUAL` file it is exactly the native command.
3. When native observation is stale or unavailable, the owner records the displayed
   reading (`/usage` for Claude: used percentage; Codex display: remaining percentage)
   with its observation time and reset time:

   ```json
   { "provider": "claude", "source": "manual", "capturedAt": "2026-12-28T09:00:00Z",
     "windows": { "fiveHour": { "usedPercent": 42, "resetsAt": "2026-12-28T12:00:00Z" } } }
   ```

   The file is used only if it is valid, for the native provider, not in the future and
   newer than the native capture (or native acquisition failed). An invalid file fails
   closed; a file claiming `native` is refused.
4. The policy must accept the source: `snapshotSources` including `manual`, or an
   appended dated owner exception `{ "at", "snapshotSources": ["native", "manual"], "reason" }`
   (`mission.mjs override --policy`). A native-only policy refuses with
   `snapshot source manual not accepted` and names that action.
5. Admit as usual (`mission.mjs admit --phase ...` or the runner). The decision records
   `source`; refusals carry `next` with one concise owner action per refusal class.

Validity is the policy's `maxSnapshotAgeMs` from `capturedAt`; scope is the provider
account. Manual readings never become native and never produce a measured consumption:
`quotaMovement` in the budget gate reports `measured` deltas only when both ends are
native, otherwise `observed` with `delta: null`. The native mission closure
(`mission.mjs close`) delegates to it, so a closure with a manual end reports `observed`.
`prefer-manual` must be part of the `snapshotCommand` given at `begin`.

## Budget semantics retained

Before replacing a declared mission after a reset, use
`node orchestration/native/mission.mjs renew --dir DIR` if it has **never** been
admitted. The helper validates eligibility and acquires through the existing
strategy. Only proven reset windows advance; unchanged-window accounting and the
original baseline remain intact. Then run the normal `admit` command separately.
Any prior successful phase admission, closure/freeze/activity evidence, missing
history, stale acquisition or uncertain reset refuses renewal. No source, policy,
deadline or strategy override is implied. See the [event and concurrency contract](../../orchestration/native/README.md#safe-quota-window-renewal-int-09d42).

- Ceilings are points consumed since the baseline; correction, validation and closure
  reserves stay mandatory, and provider capacity must hold the later reserves.
- Rounding: Claude fractions round up at both ends, so a delta may under-read by less
  than one point; admission requires `consumed < threshold`, which keeps true
  consumption below the threshold.
- Baselines persist in the mission record or runner journal; the Claude store and its
  activity record are private files and survive restarts.
- Shared accounts: concurrent sessions move the same windows. Admission stays
  conservative (all visible movement counts against the mission) and closure reports
  `missionAttribution: not-inferred`. No cross-mission reservation is coordinated.
- Owner exceptions remain appended, dated records; no override creates provider
  capacity, undoes a reset or extends a deadline.

## Claude status line path

`aee quota statusline enable --harness claude-code --root "$CLAUDE_DIR" --yes` (legacy facade: `claude-quota enable`) registers the capture from the installed global kit
(`<claude-dir>/.aee/kit/scripts/quota-snapshot.mjs`, installed by `aee harness install claude-code`) when it
supports capture. From a program version directory (an extracted archive) without that kit, enabling is
refused (INT-09E.5: the version directory disappears when that version is removed); only a development
checkout keeps the checkout fallback. `status` reports `scriptSource` (`installed-kit`/`checkout`),
`scriptStable`, and `currentScript`/`currentScriptAvailable` for the registered command. An existing activation pointing at a checkout shows
`upToDate: false`; after updating the kit, `enable --yes` moves it (consent required).
`status` also lists managed or project settings files that define `statusLine`
(`overriddenBy`), which take precedence and prevent captures.

Relative `--claude-dir` inputs are made absolute before registration. `status` adds
`nodeAvailable`, `scriptAvailable` and a prioritized `next` action: overrides, missing
runtime/resources, registration, then observation/admission. A moved installation
requires preview and explicit `enable --yes` to register the new absolute paths.
