# Native mission contract

## Entry gate — before exploration or delegation

- Check supplied blockers and required operational prerequisites using the smallest
  current evidence. Record ready / blocked / unknown, source revision and next action.
- If a required prerequisite is blocked or unknown, stop dependent work immediately;
  return the blocker and exact corrective action. Continue only explicitly independent
  authorized work. Do not manufacture an implementation task to keep working.
- For selected telemetry, check authorization, native consent, ingestion and ledger
  availability separately. When supported and authorized, declare the actual thread's
  task/worktree at entry using the [existing utility](../../observability/telemetry/README.md).
  Record declared / unavailable / not authorized with reason. A declaration is
  prospective attribution, not proof of collection; no retroactive or parent binding.
- Select only relevant current sections. Bound reads/search output by section or line
  range; narrow truncated reads rather than replaying a whole document. Reuse accepted
  decisions and unchanged fingerprinted evidence within their recorded scope.

## Scoped execution

- Outcome and authorized scope:
- Harness selected explicitly by owner; model/effort remain owner-controlled:
- Role: direct / Explorer / Executor / Validator / Reviewer:
- Execution mode (direct / sequential / parallel / hybrid) and reasons, per the
  [execution-mode rules](../../core/policies/delegation.md#execution-mode--principal-int-09g2):
- Essential inputs and current fingerprints:
- Context: fresh or inherited, with reason and host limitations:
- Acceptance criteria and mandatory independent controls:
- Owned outputs and candidate identifier; evidence as path + SHA-256 references, not
  repeated reports:
- Budget, concurrency, deadline, correction, session reuse and stop conditions (runner budget
  admission: [budget gate](../../core/budget-gate.mjs); owner overrides need reasons):
- Git/remote, data, cost and other business authorizations:
- Structured result and limitations:

For budgeted missions, run the [native lifecycle](../../orchestration/native/README.md#native-mission-lifecycle)
(`begin`, `admit` at each phase boundary, `gate`, `close`); admission is advisory
unless a native hook enforces it. Use [profiles](../../agents/README.md) directly in a native session or native
multi-agent mission. The programmatic runner is optional. No field grants authority.
Independent checks receive the same frozen candidate and no peer report.
Entry checks do not replace applicable independent Validator/Reviewer gates. Reuse
native AIDD entry/workflow instructions when selected; record their outcome here
instead of duplicating them or starting a second orchestration/telemetry mechanism.

## Autonomous execution within native controls

Prefer authorized execution within existing permissions. When a known sandbox restriction blocks an authorized operation, proactively use the supported native approval mechanism when available; request only the necessary approval rather than asking the owner to run the command. Use owner terminal execution only when no supported authorized execution mechanism is available. Apply this across the full mission lifecycle. Never bypass security restrictions, automatically expand permissions, treat technical approval as business authorization, or repeat a known failing execution path. Distinguish native approval requests from manual terminal interventions.

## Budget and time decisions

Use the [existing governance plan/apply path](../../docs/budget-owner-control.md) for owner-authorized budget, reserve and deadline changes. Report estimates separately from explicit hard limits and account availability. Never infer authorization from a technical approval or apply candidate governance to its own mission. Reuse an exact approved plan; obtain fresh admission afterward. Keep historical refusals and protected reserves.
