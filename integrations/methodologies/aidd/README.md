# AIDD Frame / Deliver / Check

Status: Reusable workflow integration; AIDD itself remains external and optional.
No AIDD package or third-party source is redistributed. Core and harness execution
work independently of this mapping; actual native AIDD workflow execution is not
end-to-end qualified. Claude AIDD discovery remains incomplete.

| Phase | Artifact and responsibility |
| --- | --- |
| Frame | Existing scoped mission, acceptance, authority, inputs, budget and stopping rules; reuse instead of launching discovery again |
| Deliver | Executor owns the smallest change and returns structured outcome plus frozen candidate/evidence |
| Check | Independent Validator and Reviewer inspect the same candidate; consolidate verdicts and limits |

Use [the synthetic plan](../../../examples/component-integration/aidd.json) as a
portable adaptation of ORCH-04, replacing task-specific inputs and output paths.
Its existing Frame does not launch a planner. Deliver precedes both independent
checks; they can be sequential or parallel. Only blocked check results can trigger
one bounded correction. Both checks repeat against the corrected candidate.

AIDD skill/tool availability is a prerequisite when a mission explicitly requires
AIDD execution. Missing resources requires blocked; do not invent commands, install
packages implicitly or switch harness/model automatically. Read the actual installed
skill and required action instructions on demand. No fixed third-party version is
bundled or compatibility guarantee asserted. The [core policy](../../../core/policies/mission-lifecycle.md)
is not an AIDD dependency.
