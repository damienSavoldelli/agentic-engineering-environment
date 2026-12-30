# Budget, time and owner control

G.4.5 extends the existing budget gate, native mission lock, policy override history
and configuration transactions. It introduces no collector, scheduler or alternative
admission engine. Subscription availability, user reserve, mission allocation and phase
allocation are different quantities; concurrent account activity affects availability.

## Explicit policy contracts

Existing policy files keep their strict decisions and mandatory deadlines. Omitting
`policy` in a new native budget file selects `defaultBudgetPolicy()`: version 2,
advisory estimates, no hard deadline. `snapshotCommand` and genuine fresh observations
are still required. An explicitly supplied policy is never silently converted.

Version 2 accepts `budgetMode`, `deadline` (ISO timestamp or null), optional
`phaseDeadlines`, `timeTargetsMs`, `userReserve` and `allowAdaptiveAllocation`.
Time targets are estimates, not deadlines. Phase target elapsed time is unavailable
unless separately measured; it must not be inferred from total mission elapsed time.
`timeReserveMs` remains the protected allocation subtracted from a hard mission deadline.
An explicit phase deadline and the derived mission deadline both apply; the earlier wins.
Version 3 (INT-09Z-Q.5) adds the strict-only `requireVerifiedCeiling` (default off).
The correction allowance is adjustable by a dated, reasoned owner record
(`{ at, correction: { maxCycles }, reason, authorizedBy: "owner" }`, planned with the
governance change key `correctionMaxCycles`, INT-09Z-A1); admission uses the allowance
in effect at its clock, and used corrections and earlier refusals are never reset.

| Policy | Mission estimate exhausted | Explicit hard ceiling | Evidence/security controls |
| --- | --- | --- | --- |
| strict | Refuse at equality | Refuse at equality | Mandatory |
| adaptive | Warn inside prior owner hard envelope | Required for every window; refuse at equality | Mandatory |
| advisory | Warn | Optional; refuse at equality when selected | Mandatory |

Hard ceilings are `windows.<window>.hardCeiling`; the existing `ceiling` is the
allocation estimate, and remains a hard limit in strict mode. Phase reserves protect
later phases against hard ceilings and provider capacity in all modes. User reserves
are additional account percentage points. Neither reserves nor estimates guarantee
future account capacity or correction admission after validation. Integer observations,
strict equality and concurrent consumption require headroom. There is no exclusive
mission attribution or demonstrated quota saving.

Freshness, accepted sources, provider identity, reset continuity, usage regression,
limit reached, correction allowance, candidate binding, structural checks and independent
gates remain mandatory. Advisory budget policy does not make these controls advisory.
This work does not change the native continuity rules or repair G.4.4.

## Owner adjustment and agent prompts

CLI and agents use the same `core/services/governance.mjs` operations. To prepare an
adjustment, supply a JSON request with `changes` and a bounded `reason`, then:

```sh
aee governance plan --dir MISSION --file REQUEST.json --json
aee governance apply --dir MISSION --file SAVED_PLAN.json --dry-run --json
aee governance apply --dir MISSION --file SAVED_PLAN.json --owner-attested --json
```

Save the returned plan data object, not the CLI envelope. The plan binds the complete
current policy fingerprint, exact changes and reason. Application reconstructs it under
the existing mission lock, rejects stale/tampered plans and terminal missions, and
writes a hash-chained authorization intent before the atomic dated policy replacement. An intent does not claim application; policy history fingerprints establish completed changes. Audit append failure leaves policy unchanged; failed policy replacement retains only a truthful intent. No historical policy,
baseline, observation, refusal, candidate or gate is rewritten. Admission is never
granted by applying an adjustment. A fresh ordinary admission is required afterward.

`changes` may select mode, deadline, phase deadlines, time targets, user reserves,
observation sources, adaptive authority or window allocations/hard caps. Partial maps
preserve other selected constraints. Original mandatory phase reserve floors cannot be
lowered. An owner may explicitly remove an optional hard cap using null, except while
adaptive mode requires it. Security and accounting controls are not adjustable here.

Agents present the exact proposed changes, protected capacity and reason to the owner,
then apply only authorized changes. `--owner-attested` records a declaration of an
existing owner decision; it is not authentication or a substitute for that decision.
Generic `--yes`, native execution approval and environment variables do not authorize
business changes. The generic CLI authorization gate remains unchanged. These specific
governance commands implement the reviewed exact-plan owner path at the service layer.
Preauthorized adaptive allocation may omit owner attestation only when the current
owner policy explicitly enables it, no hard cap/source/time/authority changes occur,
all reserve floors remain and the allocation stays inside the prior hard envelope.

## Persistent explicit configuration

`aee governance policy --user-policy U.json --project-policy P.json --mission-policy M.json`
resolves defaults and explicit layers, returning content fingerprints as provenance.
Policy patches may also configure the existing `timeReserveMs` floors for new missions. There are no implicit home reads or global writes. More specific layers may tighten
inherited controls, but cannot silently broaden sources, increase hard limits, lower
reserves or remove deadlines. A reviewed owner plan is the adjustment path for an
already established mission. Put the resolved policy in the existing budget file for
`mission begin`; resolution alone neither starts a mission nor acquires quota.

`aee governance config --dir CONFIG_ROOT --file governance.json --config INPUT.json
--expected SHA_OR_absent --owner-attested` persists a policy patch through the existing
sidecar transaction. CONFIG_ROOT must already have a valid `.aee` sidecar. Explicit user,
project and mission roots use the same path. Writes are private, preconditioned and
journaled; dry-run does not mutate. No installation or global activation is implicit.

## Independently controlled maintenance

Blocked or expired missions may receive an owner-authorized prospective policy
adjustment without admission solely for that administrative mutation. Historical
refusals remain authoritative at their original timestamps. Closed, analysis-complete
and abandoned missions remain terminal. Frozen candidate bindings and latest gate
stamps are preserved, not re-attested; changing code still requires affected checks,
a fresh freeze and independent qualification under the existing contract.

Use a separately qualified immutable controller for actual maintenance and admission.
Candidate code may run deterministic fixtures, but must never authorize its own
implementation. G.4.5 itself is controlled by the unchanged qualified G.4.2 helper.
After qualification, an owner can select this qualified controller to extend G.4.4's
deadline prospectively, retain its authorized sources/ceilings/reserves, obtain genuine
fresh admission and finish its two preserved corrections. Accounting ambiguity still
refuses; an adjustment is not an evidence exception or permission bypass.

Reporting retains historical verdicts and mode/warnings at decision time, exposes the
current effective policy separately, and distinguishes instrumented authorization intents from distinct policy changes verified in retained policy history.
Unknown preparation, supervision and uninstrumented approvals remain unknown. Manual
observations remain explicitly manual; they do not establish native measured consumption.
