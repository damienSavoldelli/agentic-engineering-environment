# Agentic Engineering Environment (AEE)

AEE is a modular, provider-, harness- and methodology-agnostic environment for
AI-native engineering, orchestration, context, quality, security, governance,
observability and resource optimization. Apache License 2.0; local-first,
evidence-driven, cost-aware and progressively adoptable.

## Current capabilities

| Component | Implementation and qualification scope |
| --- | --- |
| Core | Shared lifecycle, minimal mission/evidence contracts, proportional delegation and context policy |
| Orchestration | Imported ORCH-03/04 engine: direct, sequential, parallel and hybrid plans, bounded execution, persistent journals, selective invalidation and resume |
| Optional durable workflow | Experimental [Effect 4.2.2 workflow](orchestration/effect/README.md): one synthetic mission, SQLite state and reconciled recovery; no live execution |
| Harnesses | Native Codex and Claude Code subscription adapters; reusable dormant role templates |
| Methodology | Optional external AIDD Frame / Deliver / Check mapping and synthetic example |
| Agents | Explorer, Executor, independent Validator and Reviewer profiles; native operation needs no runner |
| Security/governance | Portable OPT policy and advisory templates; native controls and human Git authority preserved |
| Observability | Opt-in prospective telemetry attribution utility; partial attribution, unknowns retained |
| Extensions | Experimental external RTK and Context Mode recipes; disabled by default |

Implemented means present for its stated scope. Qualified means named checks passed
for a defined version/environment, not blanket maturity. Experimental means usable
for evaluation with explicit limits; planned means unavailable. [KIT-01B evidence](qualification/kit-01b.md)
separates reused qualifications from new packaging checks. The 23 ORCH-03 simulated
tests, 8 ORCH-04 deterministic tests and both successful read-only native adapter
qualifications are reused, not repeated. No live AIDD end-to-end qualification,
complete native permission/model/effort verification or causal quota saving is claimed.

[Initial real-world adoption](qualification/README.md#kit-02-initial-real-world-adoption)
established successful local installation and preservation of native configurations.
Behavioral qualification is partial; complete development workflows, effective AIDD
skills, reliable mission/agent telemetry attribution and comparative efficiency
remain to be qualified. Reported resource readings demonstrate no causal savings.

INT-01–INT-05 research and laboratory qualification inform the accepted
[integration decision](docs/adr/0004-optional-execution-and-durable-workflows.md):
Paseo 0.22.4 and Effect 4.2.2 are adopted for progressive, optional integration.
INT-06A's structural integration is accepted: explicit backend selection and a
pinned Paseo SDK binding with recorded synthetic checks. Operational qualification,
including effective subscription verification, transfers to INT-06B; Paseo execution
remains unqualified and fail-closed with `verifySubscription` preserved. See
[current evidence and closure](qualification/int06a.md). The optional
[Effect integration](orchestration/effect/README.md) is experimental and synthetic-only.
AEE remains autonomous, vendor-independent and usable without Paseo, Effect or
AIDD; the existing runner and direct/native modes remain available. See
[qualification limits](docs/compatibility.md#int-01int-05-laboratory-qualification)
and the [INT-06 roadmap](ROADMAP.md#int-06-progressive-integration).

## Use progressively

Start with [direct/native contracts](orchestration/native/README.md), then opt into
[the runner](orchestration/programmatic/README.md) only when useful. Node.js 22+ runs
the dependency-free engine; no npm install is needed. Native launches require explicit
authorization and configured subscription CLIs. Owner alone selects models and effort.
RTK/Context Mode and telemetry are independent opt-ins; no global installation occurs.

Install from a reviewed source checkout into a new or existing project:

```sh
python3 scripts/aee.py install --project ../demo --dry-run
python3 scripts/aee.py install --project ../demo
python3 scripts/aee.py validate --project ../demo
```

Python 3.11+ is required. Only `.aee/` is managed; existing project instructions
and native settings remain intact. Add `--interactive` or supply `--config` for
configuration. Defaults require no external framework and disable all optional
integrations. See [lifecycle operations](docs/guides/operations.md),
[compatibility](docs/compatibility.md) and [release checklist](docs/release-checklist.md).
Version `0.1.0-rc.1` prepares the initial v0.1.0 development release; unpublished.

For deterministic local integration checks without model calls:

```sh
python3 scripts/check-foundation.py
python3 scripts/check-integration.py
node --test tests/integration.test.mjs
```

[Installation/configuration](docs/guides/installation-configuration.md),
[documentation index](docs/README.md), [architecture](docs/architecture.md),
[French entry point](docs/fr/README.md), [contributing](CONTRIBUTING.md),
[security](SECURITY.md), [third-party policy](THIRD_PARTY.md) and [roadmap](ROADMAP.md).
Agent entry points: [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md); human guides stay on demand.
