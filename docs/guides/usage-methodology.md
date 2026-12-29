# Usage and methodology

Use a [minimal native contract](../../templates/missions/native.md) for direct/native
work or adapt the [synthetic plan](../../examples/component-integration/aidd.json)
for the optional runner. State scope, authority, acceptance, essential inputs, owned
outputs, budgets and stopping rules. Apply [core lifecycle](../../core/policies/mission-lifecycle.md)
and [context/delegation policy](../../core/policies/delegation.md).

Complete the contract's entry gate first: known blockers, selected telemetry status
and minimal current evidence. Stop dependent work on unresolved prerequisites.
Use the [progressive native adoption guide](native-adoption.md) for explicit global
references, project overrides and activation diagnostics with existing native AIDD.

The initial [AIDD mapping](../../integrations/methodologies/aidd/README.md) reuses an
existing Frame, lets Executor Deliver, and gives independent Validator/Reviewer the
same frozen candidate for Check. Required external AIDD resources must be available;
otherwise block. No discovery, planner or reporting agent is launched by the example.
For framework-free work, declare methodology-independent prompts/criteria explicitly.

Prefer structured results and [one consolidated completion](../../templates/evidence/completion.md).
Reuse evidence only for unchanged covered content. Changes renew affected independent
gates; human-controlled Git actions remain separately authorized.
`aee evidence plan` lists reusable, affected, missing and unknown evidence and the required
activities; pass `--gate-view` output to independent gates (no peer verdicts).
