# Agentic Engineering Environment (AEE)

AEE is a modular, provider-, harness- and methodology-agnostic environment for
AI-native engineering, orchestration, context, quality, security, governance,
observability and resource optimization. Apache License 2.0; local-first,
evidence-driven, cost-aware and progressively adoptable.

## Daily use

Start with the [Quick Start and daily workflow](docs/guides/daily-workflow.md) for
Codex and Claude Code. Install the program and its stable `aee` launcher from the release archive
([installation](docs/guides/installation-configuration.md#install-the-program-and-the-stable-launcher)).
The canonical entry point `aee` / `node <kit>/cli/aee.mjs` (Node.js 22+ only)
covers installation, configuration, mission admission, execution, recovery and evidence
commands; `aee help` lists them. The installed kit resolves its own resources without a
development checkout. The legacy `python3 aee` facade remains supported (optional).

INT-08E targets operational use by January 4, 2027; qualification and live gaps (source archive: `qualification/int08e.md`)
remain explicit. INT-08A–D integration candidate `b9d211e` passed both independent gates
as reported by the owner; the historical INT-08A missing Validator reservation remains.
No demonstrated quota savings or production qualification is claimed.

## Current capabilities

| Component | Implementation and qualification scope |
| --- | --- |
| Core | Shared lifecycle, minimal mission/evidence contracts, proportional delegation and context policy |
| Orchestration | Imported ORCH-03/04 engine: direct, sequential, parallel and hybrid plans, bounded execution, persistent journals, selective invalidation and resume |
| Optional durable workflow | Experimental [Effect 4.2.2 workflow](orchestration/effect/README.md): one synthetic mission, SQLite state and reconciled recovery; no live execution |
| Harnesses | Native Codex and Claude Code subscription adapters; reusable dormant role templates |
| Optional execution backend | Paseo 0.22.4 binding implemented; operationally inactive, unqualified and fail-closed |
| Installation/lifecycle | Offline project installation, opt-in dormant global sidecars, selection migration, pinned dependency manifests and runtime capability detection; isolated local qualification |
| Methodology | Optional external AIDD Frame / Deliver / Check mapping and synthetic example |
| Agents | Explorer, Executor, independent Validator and Reviewer profiles; native operation needs no runner |
| Security/governance | Portable OPT policy and advisory templates; native controls and human Git authority preserved |
| Observability | Opt-in prospective telemetry attribution utility; partial attribution, unknowns retained |
| Extensions | Experimental external RTK and Context Mode recipes; disabled by default |

Implemented means present for its stated scope. Qualified means named checks passed
for a defined version/environment, not blanket maturity. Experimental means usable
for evaluation with explicit limits; planned means unavailable. KIT-01B evidence (source archive: `qualification/kit-01b.md`)
separates reused qualifications from new packaging checks. The 23 ORCH-03 simulated
tests, 8 ORCH-04 deterministic tests and both successful read-only native adapter
qualifications are reused, not repeated. No live AIDD end-to-end qualification,
complete native permission/model/effort verification or causal quota saving is claimed.

Initial real-world adoption (source archive: `qualification/README.md`)
established successful local installation and preservation of native configurations.
Behavioral qualification is partial; complete development workflows, effective AIDD
skills, reliable mission/agent telemetry attribution and comparative efficiency
remain to be qualified. Reported resource readings demonstrate no causal savings.

INT-01–INT-05 research and laboratory qualification inform the accepted
[integration decision](docs/adr/0004-optional-execution-and-durable-workflows.md):
Paseo 0.22.4 and Effect 4.2.2 are adopted for progressive, optional integration.
INT-06A–E are consolidated at their recorded scopes: structural backend integration,
local security/session/observability controls, shared policy/evidence contracts,
experimental synthetic-only Effect workflow and locally validated installation
lifecycle. INT-06E is closed with its 17 recorded isolated tests; no tests were rerun
for closure. See the consolidated status and reservations (source archive: `qualification/README.md`).
Paseo remains inactive and operationally unqualified, with `verifySubscription`
preserved and execution fail-closed. Effect remains experimental; live composition,
graphs and corrections are unqualified. Global configuration resources stay dormant,
and dependencies are prepared rather than installed automatically.
AEE remains autonomous, vendor-independent and usable without Paseo, Effect or
AIDD; the existing runner and direct/native modes remain available. See
[qualification limits](docs/compatibility.md#int-01int-05-laboratory-qualification)
and the [INT-06 roadmap](ROADMAP.md#int-06-progressive-integration).
INT-07 focuses on real-world adoption, native telemetry integration through existing
OPT-02/03 mechanisms and measured optimization; no efficiency or quota saving is
established by INT-06 closure.

## Use progressively

Start with [direct/native contracts](orchestration/native/README.md), then opt into
[the runner](orchestration/programmatic/README.md) only when useful. Node.js 22+ runs
the dependency-free engine; no npm install is needed. Native launches require explicit
authorization and configured subscription CLIs. Owner alone selects models and effort.
RTK/Context Mode and telemetry are independent opt-ins. Global AEE sidecars require
explicit harness/root selection; native global settings are preserved.

Install from a reviewed source checkout into a new or existing project:

```sh
mkdir -p ../demo
node cli/aee.mjs -C ../demo project init --dry-run
node cli/aee.mjs -C ../demo project init --yes
node cli/aee.mjs -C ../demo project validate
```

These commands need only Node.js 22+. The legacy facade form `python3 scripts/aee.py install
--project ../demo` (optional; Python 3.11+ and Node.js 22+) remains supported. Only `.aee/` is
managed; existing project instructions and native settings remain intact. Use
`project update --config F` (or `config set`) for configuration. Defaults require no external framework and disable all optional
integrations. See [lifecycle operations](docs/guides/operations.md),
[compatibility](docs/compatibility.md) and [release checklist](docs/release-checklist.md).
Version `0.1.0-rc.1` is the local daily-use release candidate (INT-09E.7) for the initial v0.1.0
release, supported on macOS arm64 ([scope and limits](docs/compatibility.md#release-candidate-support-scope-int-09e7));
unpublished: no tag, package or remote release.

From a source checkout (repository or source archive; the user archive omits these
maintainer checks and tests), deterministic local integration checks without model calls:

```sh
python3 scripts/check-foundation.py
python3 scripts/check-integration.py
node --test tests/integration.test.mjs
```

[Installation/configuration](docs/guides/installation-configuration.md),
[documentation index](docs/README.md), [architecture](docs/architecture.md),
[French entry point](docs/fr/README.md), contributing (source archive: `CONTRIBUTING.md`),
[security](SECURITY.md), [third-party policy](THIRD_PARTY.md) and [roadmap](ROADMAP.md).
Agent entry points: [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md); human guides stay on demand.
