# ADR 0004: Optional execution backend and durable workflow engine

Status: Accepted for progressive integration at INT-05 closure (2026-12-26).
Integration status: Progressive delivery; see INT-06A (source archive: `qualification/int06a.md`)
and experimental synthetic-only INT-06D (source archive: `qualification/int06d.md`). No
production readiness implied; the decision and historical rationale below are unchanged.
Complements ADRs 0001–0003; does not supersede them.

## Context

Validated INT-01–INT-05 research and laboratory results support separating AEE
policy from execution/session management and durable workflow mechanics. The
closure summary supplied for this documentation mission is the basis for the
[qualification summary](../compatibility.md#int-01int-05-laboratory-qualification).
Historical evidence remains unchanged; no experiments were repeated. Laboratory
behavior does not establish integrated AEE behavior or causal subscription quota
savings.

## Decision

| Component | Disposition |
| --- | --- |
| AEE Core, mission contracts, agent profiles, delegation policies, evidence management, quality gates, direct and native modes | Keep |
| Existing programmatic runner | Keep during progressive integration |
| AIDD | Keep as an optional methodology, without duplicate orchestration |
| Paseo 0.22.4 | Adopt for progressive integration as an optional execution and session management backend |
| Effect 4.2.2 | Adopt for progressive integration as an optional durable workflow engine |
| VirtusLab Orca 0.2.3 | Reference only |
| T3 Code platform 0.1.17 | Defer |
| RTK and Context Mode | Optional / experimental |

AEE remains autonomous, vendor-independent and usable without Paseo, Effect or
AIDD. Execution harness integrations remain separate from methodology integrations.

### Ownership and mission selection

- AEE owns governance, mission contracts, delegation decisions, evidence validity,
  quality gates and business authorization.
- Effect owns durable workflow transitions when selected; it does not replace
  AEE policy or authorize business actions.
- Paseo owns agent execution and session management when selected.
- AIDD optionally provides Frame / Deliver / Check methodology.
- Each mission uses one orchestration engine and one explicitly selected execution
  backend. Effect and the existing runner must not both orchestrate the same mission.
  A methodology must not add another orchestrator.

### Required integration controls

Preserve existing native execution capabilities and the runner during migration.
Reuse the existing adapter injection interface, preserve result validation and
fail closed when a selected backend cannot execute. No implicit fallback,
automatic model selection or reasoning effort changes are allowed. Use existing
subscription authentication only; no paid API routing.

Programmatic, narrowly scoped permission approval and denial must become an AEE
capability. Technical permission handling must respect native controls and AEE
business authorization; installing a backend does not grant authorization.

Reconcile external agent sessions before restarting interrupted missions.
Durable workflow completion does not guarantee exactly-once external side effects;
integration must control reconciliation, idempotency and failed-activity retries.
Preserve candidate integrity, selective evidence invalidation and bounded
correction cycles. Normalize and persist usage metadata separately from mission
results, with private runtime state outside tracked content.

## Consequences

The [INT-06 roadmap](../../ROADMAP.md#int-06-progressive-integration) stages execution
contracts, security/session controls, separation of reusable policies and evidence
logic from the orchestration engine, optional durable workflows, and installation,
distribution and lifecycle. Optional
dependencies require explicit, version-pinned installation while offline native
installation remains supported. Laboratory limitations constrain integration
claims and require targeted qualification; they do not justify bypassing approvals.
INT-07 must establish real-world behavior before broader readiness or efficiency
claims. This decision authorizes an architectural direction, not dependency
activation, implementation or publication in this documentation mission.
