# Compatibility and qualification

Initial development candidate: `0.1.0-rc.1` for the planned AEE v0.1.0 release.
No production qualification or demonstrated subscription quota saving is claimed.

| Surface | Requirement | Evidence/status |
| --- | --- | --- |
| Installer and deterministic checks | Python 3.11+ standard library | KIT-01C synthetic lifecycle suite on Darwin arm64, Python 3.14.0 |
| First real-world adoption | AEE `0.1.0-rc.1`; reported Codex `0.180.0`, GPT-6.1 Sol, medium | KIT-02A installation/dry-run/validation/status succeeded; KIT-02B behavioral qualification partial; native configurations preserved |
| Linux | Python 3.11+, Node 22 for tests | CI configured on Ubuntu; remote execution not observed during KIT-01C |
| Windows | Python 3.11+, filesystem support | Theoretical compatibility only; no Windows qualification |
| Programmatic runner | Node.js 22+, no npm install | Existing integration checks; historical ORCH evidence reused |
| Codex / Claude Code | Separately installed authenticated subscription CLIs | Historical read-only native success/resume only; current versions not requalified |
| Native profiles | Supported project-local CLI configuration | Dormant templates; registration and enforcement incomplete |
| AIDD | Reviewed external framework resources | Optional mapping; no live end-to-end qualification |
| Telemetry | Node 22+, trusted external helper interfaces for declarations | Optional partial attribution; unknowns preserved |
| RTK | External observed 1.4.0, Apache-2.0 | Experimental, disabled; no blanket filter qualification |
| Context Mode | External observed 2.2.24, Node >=24.15.0, Elastic-2.0 | Experimental, disabled; saved consultation probes only |

Historical versions are observations, not current dependency recommendations. No new
external research or dependency fetching was performed. See [KIT-01A](../qualification/kit-01a.md),
[KIT-01B](../qualification/kit-01b.md), [orchestration](../qualification/orchestration.md),
[telemetry](../qualification/opt-telemetry.md), [extensions](../qualification/extensions.md)
and [provenance](../qualification/provenance.json) for precise reused scopes.
The [KIT-02 adoption record](../qualification/README.md#kit-02-initial-real-world-adoption)
separates reported outcomes, resource observations and remaining qualifications.

Known limits include incomplete native permissions/model/effort verification, advisory
quota and human-time budgets, partial telemetry attribution, manual native registration,
no dependency activation or automatic instruction merge, and single-process lifecycle
operations with manual interrupted-write recovery. KIT-02 established first local
adoption and partial behavioral qualification. Complete native software development,
effective AIDD skills, real-world programmatic orchestration, reliable mission/agent
telemetry attribution and comparative efficiency remain unqualified. Existing native
security and runtime limits remain applicable; deterministic packaging tests do not
establish native security or efficacy.
