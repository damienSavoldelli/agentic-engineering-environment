# Architecture overview

AEE separates engineering intent and policy from execution mechanics. Components
are directories with explicit ownership of concerns, not a dependency graph of
implemented services. KIT-01A defines no adapter protocol or runtime abstraction.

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
| Operations | Repository checks, future installation and maintenance scripts | `scripts/` |
| Learning and verification | Sanitized examples, tests and scoped qualification evidence | `examples/`, `tests/`, `qualification/` |
| Human documentation | Guides, decisions and selective translations | `docs/` |

Core policies must not depend on a particular model provider, harness or external
methodology. A harness executes; a methodology organizes engineering work. Neither
implies the other. Orchestration may use harness-native features or explicit local
programs, with their permission and evidence boundaries documented at integration.
Profiles express intent; harness-specific syntax belongs in harness integrations.

Codex and Claude Code are initial harness targets. AIDD is an initial methodology
target. All are currently planned integrations. Future alternatives and use without
an external methodology must remain possible without speculative adapter APIs.

Local-first means local execution is the default design direction, not a claim
that a harness never contacts its provider. Each future module must disclose network,
credential, storage, permission and cost requirements before use. Adoption is opt-in
per module; optional extensions must not become core prerequisites implicitly.

Raw execution state stays outside tracked content. Only curated, sanitized evidence
enters qualification records. Runtime implementation and qualification are separate
states; see the [README status definitions](../README.md#current-status).
