# INT-09G.2 — Delegation and orchestration optimization

Scope: independent G.2 workstream from the qualified baseline `da81b35`, developed while G.1, G.3
and G.4 are integrated separately. It adds no orchestration engine and does not change context
representation (G.1), evidence applicability (G.3) or budget/lifecycle governance (G.4). Executed
in Claude Code; the native lifecycle is controlled by the qualified G.4 controller `035b6cf`, never
by this candidate. Lifecycle state is private (`.aee/`, untracked).

## Acceptance criteria

| ID | Criterion |
| --- | --- |
| G2-1 | The execution mode (direct, sequential, parallel, hybrid, or stopped on refused admission) is selected deterministically from kind, size, risk, dependencies, scope, evidence state, mandatory controls, admission state and host concurrency, with recorded reasons; simple tasks are not delegated; deterministic operations never use an agent. |
| G2-2 | Delegated missions reuse the Explorer, Executor, Validator and Reviewer roles (the principal is the orchestrator) and carry objective, scope, evidence references, dependencies, deliverables, acceptance, stop conditions, inherited native permissions and admission phase; exploration is deduplicated and skipped for qualified evidence; instructions are referenced, not embedded; outputs are owned once. |
| G2-3 | Parallelism only for items with no dependency path and non-overlapping scope; overlap, constrained budget and concurrency 1 serialize with reasons; dispatch reuses the existing event-driven runner (no polling) through a validated runner plan; gates receive the G.3 verification-plan reference. |
| G2-4 | Model, effort and routing remain owner-exclusive: such fields are rejected; recommendations are advisory and never applied; no paid API or provider routing. |
| G2-5 | Equivalent scenarios (simple, dependent, independent, higher-risk, hybrid) are measured against a delegate-all comparator; simulated and stub-runner results are distinguished; no token, quota or financial saving is inferred. |
| G2-6 | Mandatory independent gates are preserved under every fallback; dependency order is correct in decisions and real runner execution. |

## Implementation

- [core/delegation-plan.mjs](../core/delegation-plan.mjs) (new, pure): `validateTask`,
  `decideDelegation`, `measureDecision`, `compareDelegation`, `toRunnerPlan` (output validated by the
  existing `validateMissionPlan`; dispatch remains the existing `orchestrate` loop).
- [Delegation policy](../core/policies/delegation.md#execution-mode--principal-int-09g2): new
  principal-only execution-mode subsection at the end of the principal section, with evolution record
  [int09g2-provenance.json](int09g2-provenance.json) registered in `check-integration.py`;
  historical hashes unchanged. Role-addressed sections are unchanged, so delegated roles load no
  additional policy bytes (`node scripts/measure-contracts.mjs`: Explorer/Executor 1420 B,
  Validator/Reviewer 1943 B, unchanged).
- [Native mission template](../templates/missions/native.md): execution mode and reasons field.
- [Scenarios](../tests/fixtures/delegation/scenarios.json), [tests](../tests/delegation-plan.test.mjs),
  [measurement script](../scripts/measure-delegation.mjs).

Unchanged: orchestrator, mission contract envelope, role profiles, CLI registry, budget gate,
verification planner and native lifecycle helper.

## Measurements

`node scripts/measure-delegation.mjs` (Node v22+, darwin). Simulated = deterministic relative units
from declared sizes (large 8, medium 3, small 1, explorer 2, gate 3, operation 1); event-driven list
scheduling identical in shape to the runner loop. Stub runner = the real programmatic orchestrator
with in-process stub adapters sleeping 20 ms per unit: real dispatch, dependency and wait behaviour,
synthetic work, **no model execution**. Values are proportionate / delegate-all.

| Scenario | Mode | Delegated missions | Coordination ops | Principal waits | Duration units | Scope conflicts | Dependencies | Gates | Stub dispatches | Stub wall ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| simple | direct | 0 / 2 | 0 / 5 | 0 / 2 | 2 / 2 | 0 / 0 | correct / correct | none | 0 (native) / 2 | — / 136 |
| dependent | sequential | 5 / 5 | 11 / 11 | 4 / 4 | 16 / 16 | 0 / 0 | correct / correct | V+R kept | 5 / 5 | 481 / 479 |
| independent | parallel | 4 / 6 | 9 / 13 | 2 / 2 | 5 / 5 | 0 / 0 | correct / correct | none | 4 / 6 | 207 / 241 |
| higher-risk | sequential | 4 / 4 | 9 / 9 | 3 / 3 | 14 / 14 | 0 / 0 | correct / correct | V+R added | 4 / 4 | 420 / 408 |
| hybrid | hybrid | 5 / 7 | 11 / 15 | 3 / 5 | 19 / 20 | 0 / 1 | correct / correct | V+R kept | not projectable | — |

Redundant activities avoided: simple 1 deterministic operation and 1 small task kept native;
independent 1 duplicate exploration merged and 1 exploration avoided by qualified evidence; hybrid
1 operation and 1 small task kept native plus 1 overlapping pair serialized (the comparator runs it
concurrently: 1 scope conflict). Where delegation is genuinely warranted (dependent, higher-risk)
the proportionate plan equals the comparator: no saving is manufactured. Coordination ops = launch +
result consumption per agent mission + one consolidation. Stub wall times include orchestrator
journal I/O and vary by a few percent between runs; dependent/higher-risk differences are noise.
Hybrid and simple decisions include principal-native work, which the runner does not dispatch by
design (`toRunnerPlan` refuses with the reason).

Not measured: real LLM execution duration, tokens, quota or cost of delegated missions; no claim
is made about them.

## Checks

- `node --test tests/delegation-plan.test.mjs`: 13/13 (scenario modes, mission fields, fallback and
  gate preservation across all scenarios × admitted/constrained/unknown, refused stop, owner-field
  rejection, cycles/unknown dependencies/nested outputs, determinism, real runner dispatch order,
  peak concurrency and gate candidate identity with stub adapters; correction-cycle regressions below).
- Directly related suites (`mission-policy`, `mission-contract`, `integration`, `verification-plan`
  with the new file): 36/36. `python3 scripts/check-integration.py` and
  `python3 scripts/check-distribution.py`: pass; `structural_checks_test.py`: 4/4.
- Full Node suite regression guard: candidate 519 tests / 488 pass (515 / 484 before correction); clean `da81b35` tree 506 / 475.
  The 31 non-passing tests are identical in both (pre-existing renewal and legacy-inventory cases
  outside G.2 scope); no new failure.
- Mandatory applicable structural checks run by the G.4 `freeze` (`scripts/check-applicable.py`).

## Independent gates and correction

Freeze `int09g2-c1` (content SHA-256 `f5a10d78…`): Validator and Reviewer, fresh contexts, same
candidate, no peer report, both **blocked** on the same defect: overlap was checked only between
delegated items, by scope alone, so principal-direct work/operations and outputs outside a declared
scope could run concurrently with an overlapping executor, and `parallelScopeConflicts` counted agent
pairs only. Correction cycle 1 (of 2 authorized):

- Overlap uses each item's footprint (scope ∪ outputs) over every pair involving delegated work,
  serializing direct work and operations too; conflicts are measured across both lanes.
- `toRunnerPlan` routes correction only to a deliver mission that integrates every executor through
  declared dependencies (serialization edges order work but transfer no ownership).
- Native operations make a delegated plan `hybrid`; refused decisions report `dependencyCorrect: null`;
  only qualified evidence of a delegated item counts as avoided exploration; merged Explorers take the
  union of scopes; the policy subsection no longer absorbs the existing context paragraph; the
  measurement script imports the module's unit table.
- Regressions: four tests reproducing each gate probe. Simulated measurements are unchanged.

## Integration requirements (final convergence)

- **G.1 (context/handoffs):** mission `inputs` are `{path, sha256}` evidence references and
  `context` is `fresh` or `fresh-bounded`; G.1's bounded handoff representation should be accepted as
  these references, and `instructions` stays "referenced, not embedded". No G.1 structure is defined here.
- **G.3 (evidence):** an item's `evidence` (`qualified|partial|missing`) should be derived from the
  `planVerification` criterion state (`reusable` → qualified, `requires-verification` → partial,
  `missing` → missing); gate missions carry the task's `verificationPlan` `{path, sha256}` as input,
  and the runner envelope's existing `verificationPlan` option should be fed from it at convergence.
- **G.4 (budget/lifecycle):** `budget.admission` is taken from the latest G.4 admission decision
  (`admit` true → admitted; reserve-only headroom → constrained; acquisition/freshness unknown →
  unknown; refused → refused). Each mission states its admission phase (`execution`, `validation`);
  the native hook/`admit` remains the only admission authority. The mapping of "constrained" to G.4
  thresholds is a convergence decision.
- **Shared files:** `scripts/check-integration.py` provenance list and `distribution/files.json`
  are appended by several workstreams; merge by union, keeping record order (G.3 then G.2).
- **CLI:** no `aee` command was added; exposing `decideDelegation` through the CLI registry is left
  to convergence to avoid concurrent registry conflicts.

## Limitations

- Sizes, risk and evidence state are declared inputs; the module does not estimate them.
- Native Claude Code/Codex delegation follows the policy and template manually; the decision is
  advisory there, as are native budgets.
- Gated runner projection needs one integrating deliver mission; multi-sink parallel work with gates
  runs natively or declares an integration item.
- `toRunnerPlan` passes input paths only (the runner contract takes strings); the `{path, sha256}`
  fingerprints stay in the decision and are re-fingerprinted by the runner at dispatch.
