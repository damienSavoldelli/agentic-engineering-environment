# Roadmap

| Stage | Status and scope |
| --- | --- |
| KIT-01A | Completed repository foundation; historical structural evidence preserved |
| KIT-01B | Integrated existing orchestration, native adapters, profiles/contracts, AIDD mapping, OPT policy, optional telemetry and experimental extension recipes; see qualification record |
| KIT-01C | Completed deterministic installation, documentation and distribution scope; unpublished `0.1.0-rc.1`; historical evidence preserved |
| KIT-02A | Successful first real-world local adoption with native configurations preserved; see qualification record |
| KIT-02B | Partial real-world behavioral qualification; engineering implementation stopped at unresolved project-specific operational prerequisites |
| KIT-02C | Documentary consolidation of initial adoption; no extension of runtime qualification |
| INT-01–INT-05 | Research and laboratory qualification consolidated; INT-05 architectural decisions accepted in ADR 0004; historical laboratory scope preserved |
| INT-06A | Partial implementation: explicit backend selection, optional pinned Paseo binding and synthetic checks; live subscription verification and Claude permission parity blocked; [evidence](qualification/int06a.md) |
| INT-06B–E | Planned security/sessions/observability, policy/evidence/engine separation, optional Effect Workflow, installation/distribution/lifecycle |
| INT-07 | Planned representative real-world qualification |
| Remaining qualification | Complete native software development mission, effective AIDD skills, real-world programmatic mission, reliable mission/agent attribution and comparative efficiency |
| Shared Runtime & Framework Integration | Deferred research direction; no approved implementation architecture |
| Candidates | Mistral Vibe, OpenCode and alternative methodologies; no implementation commitment |

Core and runner do not require AIDD; framework-free missions use explicit contracts.
Project-local installation and distribution are implemented within KIT-01C's
recorded scope (historical closure: `qualification/kit-01c.md`). Broader runtime, native security
and real-world qualification remain incomplete; see the
[KIT-02 adoption record](qualification/README.md#kit-02-initial-real-world-adoption).
Existing lab evidence is reusable only for its covered version and behavior;
remaining limits are not new research missions.

## INT-06: Progressive integration

[ADR 0004](docs/adr/0004-optional-execution-and-durable-workflows.md) is the source
of architectural decisions and required safeguards. The
[compatibility record](docs/compatibility.md#int-01int-05-laboratory-qualification)
separates validated laboratory behavior from integration risks. INT-06A is partially implemented with explicit blockers; later stages below
remain planned. Shared installation research below remains deferred
and is not a prerequisite for this integration roadmap.

### INT-06A — Paseo adapter

Reuse the existing adapter injection interface. Define explicit backend selection
and fail-closed behavior, preserve native adapters and result validation, and keep
the existing programmatic runner available. Acceptance requires a narrowly scoped
execution contract and Paseo adapter with explicit selection and no implicit
fallback; existing native execution must remain usable.

### INT-06B — Security, session management and observability

Provide targeted programmatic permission approval and denial. Define session
identity, reconciliation before restart, cancellation and event-driven waiting.
Normalize and persist usage metadata separately from mission results, including
when daemon usage data disappears. Address relevant dependency audit and isolation
risks, including the unqualified Claude permission parity. Acceptance requires
targeted evidence for these controls; laboratory demonstrations alone are insufficient.

### INT-06C — Separation of reusable AEE policies, evidence logic and orchestration engine

Separate reusable AEE policies and evidence logic from the orchestration engine.
Preserve candidate integrity, selective invalidation and bounded corrections.
Acceptance requires reusable policy and evidence boundaries that preserve existing
runner behavior and prepare optional workflow integration without duplicate
orchestration.

### INT-06D — Optional Effect Workflow integration

Add an optional Effect workflow implementation using the reusable policies and
evidence logic from INT-06C. Preserve candidate integrity, selective invalidation
and bounded corrections. Prevent duplicate orchestration. Acceptance requires
targeted controls for external side-effect reconciliation and failed-activity
retries, and qualification against the selected unstable workflow/cluster APIs.

### INT-06E — Installation, distribution and lifecycle

Make dependency installation optional, explicit and version-pinned. Preserve
offline native installation. Cover private runtime state, configuration compatibility,
validation, update and rollback. Acceptance requires lifecycle evidence that optional
backends do not become native installation prerequisites.

## INT-07: Real-world qualification

Evaluate quality, security, reliability, subscription quotas, execution time and
human supervision on representative missions. Record versions, environments and
limits; no production readiness or causal quota saving is established today.

## Shared Runtime & Framework Integration

Deferred research direction: explore a shared, versioned AEE installation serving
multiple projects, with lightweight project-local configuration and modular
integration with AIDD, other methodologies or no methodology framework. Keep native
execution-harness integration separate from methodology integration.

Objectives are to avoid component duplication, simplify updates and preserve
reproducibility, security and project independence. This is not an approved
implementation architecture or authorization for research or implementation.
The existing project-local installation remains the implemented model.
