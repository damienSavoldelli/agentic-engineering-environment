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
Future alternatives remain unimplemented without speculative adapter APIs.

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
[provenance](../qualification/provenance.json) and [integration evidence](../qualification/kit-01b.md).

KIT-01C distribution: `scripts/aee.py` copies the explicit `distribution/files.json`
inventory into a private project-local `.aee/kit/`. Declarative configuration and
hash manifests govern its lifecycle; no native settings are registered or modified.
The kit remains separate from harness execution and optional methodology resources.
