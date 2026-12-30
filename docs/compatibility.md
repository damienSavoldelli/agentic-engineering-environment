# Compatibility and qualification

Local release candidate: `0.1.0-rc.1` for the planned AEE v0.1.0 release (INT-09E.7, unpublished:
no tag, package or remote release). No production qualification or demonstrated subscription quota
saving is claimed.

## Release candidate support scope (INT-09E.7)

| Item | Supported in this candidate |
| --- | --- |
| Platform | macOS on Apple silicon (Darwin arm64). Linux is configured in CI but not qualified; Windows is not supported |
| Runtime | Node.js 22+ (qualified with 22.14.0); no npm install; Python 3.11+ only for the optional legacy facade and maintainer tools |
| Distribution | Local archives `aee-0.1.0-rc.1.tar.gz` (user) and `aee-0.1.0-rc.1-source.tar.gz` (source) with `SHA256SUMS`, reproducible from the release commit; [SBOM](../distribution/sbom.cdx.json) lists prerequisites and optional externals, none bundled |
| Installation | Program directory plus owner-linked stable launcher `bin/aee`; project and harness lifecycles with dry-run, update, rollback and removal ([installation](guides/installation-configuration.md), [operations](guides/operations.md)) |
| Native missions | Claude Code and Codex CLI installed and authenticated separately (subscriptions); host-project freeze, gates and closure (E-18); owner-authorized sandboxed Codex runner with protected generations, qualified with Codex CLI 0.180.0 (E-19) |
| Optional integrations | Paseo, Effect, RTK and Context Mode stay disabled and external |

Known limits of the candidate: E-13 stays open and belongs to INT-09F (outside this macOS arm64
scope); the reserves transferred to INT-09Z in the [roadmap](../ROADMAP.md) apply, notably advisory
quota admission, a provider-window reset inside an admitted mission, sequential sandboxed Codex
missions only, unobserved `/tmp` writes and escaped descendants of a sandboxed run.

| Surface | Requirement | Evidence/status |
| --- | --- | --- |
| Canonical user paths (INT-09E.3.2, current) | Node.js 22+ only; Python 3.11+ optional (legacy `python3 aee` facade, maintainer checks) | Extracted `user` archive with only `node` on `PATH`, isolated HOME: lifecycles, configuration, Claude status line, status/doctor; Darwin arm64, Node 22.14.0 |
| Installer and deterministic checks (KIT-01C, historical) | Python 3.11+ standard library (historical; now maintainer checks only) | KIT-01C synthetic lifecycle suite on Darwin arm64, Python 3.14.0 |
| INT-08E CLI / portability (historical) | Python 3.11+; PATH Node 22+ for delegated routes (historical requirement) | Portable resource lookup; isolated macOS checks and live gaps in INT-08E (source archive: `qualification/int08e.md`). No Linux or Windows qualification added |
| INT-06E lifecycle (historical) | Python 3.11+; Node only for explicit `doctor` probe (historical requirement) | Isolated Codex/Claude global sidecars, selection migration and pinned manifest lifecycle; record (source archive: `qualification/int06e.md`) |
| Effect runtime detection | Explicit Node with `node:sqlite.DatabaseSync` and `backup` | Capability detection only; Node 22.14.0 lacks backup; prior INT-06D synthetic runtime success on 22.22.0 remains separate |
| First real-world adoption (KIT-02, historical) | AEE `0.1.0-rc.1`; reported Codex `0.180.0`, GPT-6.1 Sol, medium | KIT-02A installation/dry-run/validation/status succeeded; KIT-02B behavioral qualification partial; native configurations preserved |
| Linux (KIT-01C, historical) | Python 3.11+, Node 22 for tests (historical requirement) | CI configured on Ubuntu; remote execution not observed during KIT-01C |
| Windows (KIT-01C, historical) | Python 3.11+, filesystem support (historical requirement) | Theoretical compatibility only; no Windows qualification |
| Programmatic runner | Node.js 22+, no npm install | Existing integration checks; historical ORCH evidence reused |
| Codex / Claude Code | Separately installed authenticated subscription CLIs | Historical read-only native success/resume only; current versions not requalified |
| Native profiles | Supported project-local CLI configuration | Dormant templates; registration and enforcement incomplete |
| AIDD | Reviewed external framework resources | Optional mapping; no live end-to-end qualification |
| Telemetry | Node 22+, trusted external helper interfaces for declarations | Optional partial attribution; unknowns preserved |
| RTK | External observed 1.4.0, Apache-2.0 | Experimental, disabled; no blanket filter qualification |
| Context Mode | External observed 2.2.24, Node >=24.15.0, Elastic-2.0 | Experimental, disabled; saved consultation probes only |

Historical versions are observations, not current dependency recommendations. No new
external research or dependency fetching was performed. See KIT-01A (source archive: `qualification/kit-01a.md`),
KIT-01B (source archive: `qualification/kit-01b.md`), orchestration (source archive: `qualification/orchestration.md`),
telemetry (source archive: `qualification/opt-telemetry.md`), extensions (source archive: `qualification/extensions.md`)
and provenance (source archive: `qualification/provenance.json`) for precise reused scopes.
The KIT-02 adoption record (source archive: `qualification/README.md`)
separates reported outcomes, resource observations and remaining qualifications.

## INT-01–INT-05 laboratory qualification

The following records the validated closure summary supplied for this documentation
mission, without repeating research or experiments. Versions identify the evaluated
targets, not currently installed AEE dependencies. These are laboratory observations.
Subsequent integration evidence is separate: INT-06A (source archive: `qualification/int06a.md`)
and the synthetic-only INT-06D workflow (source archive: `qualification/int06d.md`). This historical summary adds no new
environment, command-level evidence or qualification beyond the supplied results;
historical evidence is preserved.

| Evaluated target | Demonstrated laboratory behavior | Limits and integration implications |
| --- | --- | --- |
| Paseo 0.22.4 | Codex and Claude Code execution using subscription authentication; independent Codex review and deterministic validation; SDK session creation, idempotency, events, targeted permission denial/approval and Codex session recovery | Dependency audit reported 17 vulnerabilities; remediation and applicability remain to assess. Claude isolation and permission parity remain unqualified. Usage information may disappear after daemon restart. |
| Effect 4.2.2 | Sequential and parallel activities, SQLite persistence, idempotency, crash recovery, durable signals, cancellation and failure persistence, without LLM execution | Workflow and cluster APIs are marked unstable. External side-effect reconciliation and failed-activity retry semantics require targeted integration controls. |
| VirtusLab Orca 0.2.3 | Functional execution and workflow recovery | Implicit auxiliary LLM calls, Git lifecycle side effects and permission limitations make direct adoption unsuitable at this stage. Reference only. |
| T3 Code platform 0.1.17 | Deterministic durable workflow qualification passed | Codex execution blocked on approval and timed out. Programmatic approval handling was not demonstrated. Deferred. |

No causal subscription quota savings or production readiness have been established.
Laboratory permission and recovery demonstrations do not establish AEE integration
parity or complete native security qualification. Decisions are recorded in
[ADR 0004](adr/0004-optional-execution-and-durable-workflows.md); the
[roadmap](../ROADMAP.md#int-06-progressive-integration) defines planned integration
and subsequent real-world qualification.

## Remaining qualification limits

Known limits include incomplete native permissions/model/effort verification, advisory
quota and human-time budgets, partial telemetry attribution, manual native registration,
no dependency activation or automatic instruction merge, and single-process lifecycle
operations with manual interrupted-write recovery. KIT-02 established first local
adoption and partial behavioral qualification. Complete native software development,
effective AIDD skills, real-world programmatic orchestration, reliable mission/agent
telemetry attribution and comparative efficiency remain unqualified. Existing native
security and runtime limits remain applicable; deterministic packaging tests do not
establish native security or efficacy.
