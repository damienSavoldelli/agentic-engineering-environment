# Architecture overview

AEE separates engineering intent and policy from execution mechanics. Directories
have explicit ownership of concerns. KIT-01B imports the existing engine and
concrete native adapters without a speculative universal abstraction.

| Boundary | Responsibility | Location |
| --- | --- | --- |
| Core | Shared lifecycle, policy and adoption principles | `core/` |
| Orchestration | Task coordination through native or programmatic mechanisms | `orchestration/` |
| Execution harness | Tool invocation, native permissions and execution environment | `integrations/harnesses/` |
| Methodology | Engineering workflow, artifacts and framework-specific conventions | `integrations/methodologies/` |
| Agent profiles | Reusable role intent and constraints | `agents/` |
| Missions and evidence | Human-reviewable work definitions and records | `templates/` |
| Security | Trust boundaries and confidentiality controls | `security/` |
| Governance | Review, decision and repository administration policy | `governance/` |
| Observability and AI FinOps | Sanitized measurement and resource accounting | `observability/` |
| Extensions | Optional capabilities with explicit prerequisites | `extensions/` |
| Operations | Offline project-local lifecycle, distribution inventory and repository checks | `scripts/` |
| CLI and application services | Registry-driven canonical CLI and adapter-neutral services | `cli/`, `services/` |
| Learning and verification | Sanitized examples, tests and scoped qualification evidence | `examples/`, `tests/`, `qualification/` |
| Human documentation | Guides, decisions and selective translations | `docs/` |

Core policies must not depend on a particular model provider, harness or external
methodology. A harness executes; a methodology organizes engineering work. Neither
implies the other. Orchestration may use harness-native features or explicit local
programs, with their permission and evidence boundaries documented at integration.
Profiles express intent; harness-specific syntax belongs in harness integrations.

Codex and Claude Code are initial harness targets. AIDD is an initial methodology
target. Their concrete adapters and optional workflow mapping are integrated. Core
and runner do not require AIDD; framework-free missions are explicit contracts.
INT-06A adds explicit execution backend selection and an optional Paseo 0.22.4 SDK
binding behind the existing adapter contract. Its structural integration is accepted;
operational qualification, including effective subscription verification, transfers
to INT-06B. Operational execution remains unqualified and fail-closed with the
`verifySubscription` guard preserved; see closure (source archive: `qualification/int06a.md`).
INT-06D adds an experimental [optional Effect workflow](../orchestration/effect/README.md)
for one synthetic mission, reusing core policy/evidence, lifecycle and telemetry.
Each private journal store has one engine owner; native operation remains independent.
Live Effect/backend composition and graph/correction workflows remain planned.

## Accepted integration architecture

[ADR 0004](adr/0004-optional-execution-and-durable-workflows.md) records the
INT-01–INT-05 decisions, ownership boundaries and execution safeguards. It retains
AEE governance and native capabilities while allowing an optional Paseo execution
backend and optional Effect durable workflow engine. AIDD remains a separate,
optional methodology. INT-06A implements backend resolution and evidence identity
without changing the orchestration engine ownership or quality gates.
Implementation stages and acceptance boundaries are in the
[INT-06 roadmap](../ROADMAP.md#int-06-progressive-integration); laboratory results
and their limits are in [compatibility](compatibility.md#int-01int-05-laboratory-qualification).

## Existing implementation

Local-first means local execution is the default design direction, not a claim
that a harness never contacts its provider. Each future module must disclose network,
credential, storage, permission and cost requirements before use. Adoption is opt-in
per module; optional extensions must not become core prerequisites implicitly.

Raw execution state stays outside tracked content. Only curated, sanitized evidence
enters qualification records. Runtime implementation and qualification are separate
states; see the [README status definitions](../README.md#current-capabilities).

KIT-01B implementation: runner under `orchestration/programmatic/src/`; native
adapters under `integrations/harnesses/`; optional telemetry under `observability/`
and `scripts/`; dormant external extensions under `extensions/`. See
provenance (source archive: `qualification/provenance.json`) and integration evidence (source archive: `qualification/kit-01b.md`).

KIT-01C distribution: `scripts/aee.py` copies the explicit `distribution/files.json`
inventory into a private project-local `.aee/kit/`. Declarative configuration and
hash manifests govern its lifecycle; no native settings are registered or modified.
The kit remains separate from harness execution and optional methodology resources.

INT-09A/B target CLI and runtime direction: [CLI contract](cli-contract.md),
[ADR 0005](adr/0005-cli-and-runtime-architecture.md) (accepted) and
[distribution strategy](distribution-strategy.md). The facade above remains the
implemented interface for legacy forms. The INT-09D0 [CLI foundation](../cli/README.md)
(registry, dispatcher, results) serves canonical forms.
