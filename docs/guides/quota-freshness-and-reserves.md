# Claude quota freshness and reserve calibration

INT-09Z-A2. This guide covers two things:

- what AEE can and cannot prove about the freshness of Claude subscription readings (Z-02);
- what the INT-09Z night missions tell us about phase reserves (Z-13).

Nothing here changes admission rules or defaults.

## 1. What Claude Code exposes natively (checked 2026-12-30)

| Capability | Documented behaviour | Source |
|---|---|---|
| Status line `rate_limits` | `five_hour` and `seven_day`, each with `used_percentage` and `resets_at` (reset time, epoch seconds). Present for Pro, Max and Ultra subscribers (or behind a gateway) only after the first API response. No measurement time, age or last-response time. | https://code.claude.com/docs/en/statusline |
| Status line re-runs | Session start, each new assistant message, `/compact`, permission-mode change, `refreshInterval` timer, a rate-limit window reaching `resets_at`, warm-cache expiry; debounced 300 ms. The docs do not say whether subscriber `rate_limits` are refreshed from every API response. | same |
| Non-interactive usage read | None documented. `/usage` is interactive and may show last-known usage without a timestamp. No CLI subcommand, SDK call or OpenTelemetry metric reports plan limits. | https://code.claude.com/docs/en/costs, https://code.claude.com/docs/en/cli-reference, https://code.claude.com/docs/en/monitoring-usage |
| Hook inputs | No rate-limit or usage fields. | https://code.claude.com/docs/en/hooks |

## 2. Four times that are never confused

| Time | Meaning | Claude | Where AEE records it |
|---|---|---|---|
| Receipt time | When a status line render delivered a reading. | Available. | Activity record `observedAt` (schema 3), throttled. Diagnostic only. |
| Provider measurement time | When the provider computed the values. | **Not exposed.** | `providerMeasuredAt` is always `null`. |
| Last change | The last render whose values differed (new, changed or reset). | Available. | Store `capturedAt`, activity `changedAt`. |
| Demonstrable freshness | A reading proven current at a given moment. | Only when the reading changed or reset at that moment. | `claudeFreshness` states: `fresh`, `unchanged-unknown`, `stale`, ... |

An unchanged reading is never treated as fresh. An identical render does not prove that the provider measured again, even right after a provider response (`response-unchanged`). The documentation does not establish that subscriber limits are refreshed from every response. A `refreshInterval` timer would only re-render cached values: it would move the receipt time, never the measurement time.

**Observed on 2026-12-30 (one machine, not generalised):**

- No interactive session was open overnight. The stored capture stayed at 03:21 UTC, through a reset at 07:10.
- The first activity after the reset stored a `reset` reading at 07:27:44. Similarly, at 02:11:53 the first activity after the 02:10 reset stored one.
- During active missions, the session's own consumption moved the integer percentage regularly, so admissions found changed readings.
- The installed status line used an older kit script (activity schema 2, without `observedAt`). Updating it is an owner action on the user-level kit.

## 3. Best operational path (no added tolerance)

1. **Long missions:** keep the work in the interactive Claude session that has the AEE status line. Mission activity changes the reading, and the first render after a window reset stores the new window. Reconciliation is then automatic: observed as O1, `reconciliation: renewed`.
2. **Admission after idle time:** a stale or unchanged capture is refused. Any new response in the session refreshes a changed or reset reading. If the values stay identical, the capture remains `unchanged-unknown`. The documented fallback is then a dated owner manual observation: the mission is begun with `prefer-manual`, or switched to it by the native `manual-recovery` command (INT-09Z-A1), and the policy accepts `manual`.
3. **Keep the kit's status line script current.** It is a user-level change, so the owner performs it. A schema-3 activity record gives the receipt time for diagnostics.

**Owner decision options**

These options are not implemented and none is recommended without evidence.

- **(a) Status quo, documented:** unchanged readings stay non-fresh. This is the current behaviour.
- **(b) Bounded acceptance of `response-unchanged`:** a mission policy could accept, for a short maximum age, an identical reading delivered after an observed provider response. This would only be safe if Anthropic documents that subscriber limits are refreshed on every response. It would be a policy field with explicit owner authorization, recorded in every decision.
- **(c) Periodic owner manual observation** during very long idle-heavy missions.

## 4. Reserve calibration from the ten INT-09Z night missions (Z-13)

Data comes from Q.6, A1 and B1 to B8, all with closures verified on both windows. Each value is the observed account usage between two consecutive granted admissions, in integer percentage points of the five-hour window. It is account-level: it includes the main session's own work and any concurrent use. It is not the exact consumption of a mission phase, and a value of 0 means less than one point.

| Interval opened by | Samples | Min | Max | Mean |
|---|---|---|---|---|
| execution (implementation until freeze) | 10 | 0 | 6 | 1.1 |
| validation (two independent gates on one freeze, until the next admission) | 18 | 1 | 3 | 1.7 |
| correction (fix until refreeze) | 8 | 0 | 2 | 0.6 |
| closure | 10 | 0 | 0 | 0 |

The policies used were:

- B1 to B8: five-hour ceiling 28 with reserves correction 5, validation 6, closure 2; weekly ceiling 7 with reserves 1, 2, 1;
- Q.6: five-hour ceiling 28 with reserves 6, 7, 2; weekly ceiling 8 with reserves 2, 2, 1;
- A1: five-hour ceiling 30 with reserves 5, 6, 2; weekly ceiling 8 with reserves 2, 2, 1;
- maximum 2 correction cycles in every mission.

No refusal for capacity occurred during working hours, and no owner override was needed. The only refusal (B1, 01:08 UTC) came at 91% account usage, before a provider reset: the remaining account headroom under the owner ceiling could not cover the phase reserves. After the reset, the next admission was granted with automatic reconciliation. The weekly window moved +10 points over the whole campaign.

**Advisory guidance**

Defaults are unchanged. Owners decide per mission, and the modes, cumulative ceilings, owner reserves and provider controls are untouched.

- **Validation reserve:** about (corrections allowed + 1) × the observed maximum per freeze. That is 3 × 3 = 9 points for two corrections at the observed maximum, and about 5 at the observed mean. The reserve of 6 used overnight was sufficient because most lots needed one or two freezes.
- **Correction reserve:** 2 points per allowed cycle covered every observed correction.
- **Closure reserve:** closures never moved the integer percentage. Integer granularity still requires at least 1 point of headroom, so 1 to 2 points remains prudent.
- **Recalibrate on larger samples** before changing any default. These ten missions were short, low-diff lots in one session on one machine.
