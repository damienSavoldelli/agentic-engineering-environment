# Agentic Engineering Environment (AEE)

AEE is a modular environment for AI-native software engineering, agent orchestration,
context engineering, quality engineering, security, governance, observability and
resource optimization. It is a public open-source project under the
[Apache License 2.0](LICENSE).

AEE is provider-, harness- and methodology-agnostic, modular, secure by design,
evidence-driven, cost-aware, local-first and progressively adoptable.

## Current status

KIT-01A establishes repository structure, policies, documentation and templates.
There is no installed runtime, working adapter or qualified runtime capability yet.
Codex and Claude Code are the initial execution harness targets; AIDD is the initial
methodology target. Their integration belongs to KIT-01B. Mistral Vibe, OpenCode,
alternative methodologies and operation without an external methodology remain
future candidates, with no implementation commitment.

| Status | Meaning | Current scope |
| --- | --- | --- |
| Implemented | Present and usable within its stated scope | Foundation documents, templates and local structural check |
| Qualified | Passed named checks for a defined version and environment, with evidence | Foundation structural checks only; see [evidence](qualification/kit-01a.md) |
| Experimental | Implemented for evaluation, without qualification claims | None |
| Planned | Intended or candidate work; unavailable | Runtime components and integrations |

Qualification is scoped evidence, not a blanket maturity label. External laboratory
results do not qualify this repository's future integrations automatically.

## Start here

- [Documentation index](docs/README.md) and [architecture](docs/architecture.md)
- [Installation and configuration](docs/guides/installation-configuration.md)
- [Usage and methodology](docs/guides/usage-methodology.md)
- [Contributing](CONTRIBUTING.md), [security](SECURITY.md) and [roadmap](ROADMAP.md)
- [French documentation entry point](docs/fr/README.md)

For this foundation, the only executable check is local and uses Python's standard
library: `python3 scripts/check-foundation.py`. It installs nothing and makes no
network calls. There is no AEE installer yet.

Agent entry points are [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md).
Human guides are read on demand, not mandatory agent startup context.
