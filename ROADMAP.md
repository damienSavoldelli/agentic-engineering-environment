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
| INT-06A | Structurally accepted: explicit backend selection, optional pinned Paseo binding and recorded synthetic checks; operational qualification transferred to INT-06B; execution remains fail-closed; [evidence](qualification/int06a.md) |
| INT-06B.1 | Closed, partially qualified: controlled environment preparation and verifier/session binding implemented; 21 synthetic tests and 8 disposable experimental tests recorded; operational authentication provenance unresolved; [closure](qualification/int06b1.md) |
| INT-06B.2 | Closed at validated local scope: exact single-use business permission decisions and synthetically verified Paseo denial routing; remote enforcement, native approvals and atomic SDK session binding remain unqualified; [closure](qualification/int06b2.md) |
| INT-06B.3 | Closed at validated local lifecycle scope: shared-ledger duplicate prevention and runner restart protection; remote observation, resume and cancellation unimplemented; Paseo disabled and fail-closed; [closure](qualification/int06b3.md) |
| INT-06B.4 | Closed at validated local observability scope; 37 passing tests retained: correlated journal metrics, deterministic aggregation and explicit measured receipt boundary; automatic provider usage/quota and Paseo normalization unsupported; [closure](qualification/int06b4.md) |
| INT-06B.5 | Documentary consolidation complete; unresolved security and operational prerequisites retained without new qualification or investigation; [reservations](qualification/int06b4.md#int-06b5-documentary-consolidation) |
| INT-06C | Closed at validated local policy/evidence separation scope: reusable contracts, evidence keys/checks and bounded correction decisions consumed by the runner; 22 passing synthetic tests retained on Node.js 22.14.0; all INT-06B reservations preserved; no durable engine qualification; [scope and checks](tests/README.md#int-06c-policy-and-engine-separation) |
| INT-06D | Closed at experimental single-mission synthetic scope; live execution, graphs and corrections remain unqualified; [evidence](qualification/int06d.md) |
| INT-06E | Closed at validated local installation scope: offline global sidecars, explicit selection migration, optional pinned dependency preparation and runtime capability detection; 17 recorded isolated tests retained; [scope and limits](qualification/int06e.md) |
| INT-07 | Partial real-world adoption; C/D entry-contract corrections, native telemetry diagnosis and global/local adoption procedures; provider correlation and comparable optimization remain open; [evidence](qualification/int07cd.md) |
| INT-08A–D | Integrated through PR #23; candidate `b9d211e` Validator and Reviewer pass reported by owner, historical A reservation retained; [provenance](qualification/int08-integration.md#reported-final-integration-gates) |
| INT-08E | CLI facade, installed resource portability, quota/recovery workflow and operational documentation; [bounded qualification](qualification/int08e.md) |
| INT-08F | Codex and Claude Code live qualifications consolidated with closure measurement and duplicate-comparison corrections; owner-reported results, reservations and deferred findings in [record](qualification/int08f.md) |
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
separates validated laboratory behavior from integration risks. INT-06A is
structurally accepted; INT-06B.1 is closed as partially qualified. Operational
Paseo authentication provenance remains unresolved and execution stays disabled
and fail-closed. INT-06B.2 is closed at its validated local decision scope, with
remote enforcement unqualified. INT-06B.3 is closed at its validated local lifecycle
scope described below. INT-06B.4 is closed at its validated local observability
scope and INT-06B.5 consolidates documentary evidence only. INT-06C implements the
reusable policy/evidence boundary within its focused synthetic checks. INT-06D
implements an experimental synthetic-only workflow; INT-06E implements the bounded
installation lifecycle described below and is closed at its validated local scope.
INT-06A–E closure preserves all implementations, recorded evidence and qualification
reservations; it adds no operational qualification or activation. See the
[consolidated status](qualification/README.md#int-06ae-consolidated-closure).
All unresolved operational qualifications remain open.
Shared installation research below remains deferred and is not a prerequisite for
this integration roadmap.

### INT-06A — Paseo adapter

Structurally accepted by the owner using the recorded implementation and focused
evidence. The existing adapter contract supports explicit backend selection and
fail-closed Paseo binding without implicit fallback; native execution, strict
results, evidence integrity and independent gates are preserved. Operational
qualification transfers to INT-06B. Preserve the `verifySubscription` guard and
unqualified, fail-closed operational status; see [closure](qualification/int06a.md).

### INT-06B — Security, session management and observability

Own effective subscription authentication verification and operational Paseo
qualification transferred from INT-06A. Prioritize qualifying an AEE-managed,
dedicated Paseo daemon with controlled environment, provider configuration and
session launch context. Do not assume this approach is sufficient until
demonstrated for the effective provider session; local native CLI login alone is
insufficient. Preserve fail-closed behavior and the `verifySubscription` guard.
No Paseo fork or dependency modification is introduced at this stage.

INT-06B.1 is closed as partially qualified. Deterministic environment preparation
and private verifier/session binding are implemented; the 21 passing synthetic
tests, 8 passing disposable experimental tests and both containment failure records
are preserved. Operational authentication provenance remains unresolved. Paseo
0.22.4 remains adopted as an optional backend, operationally disabled and
fail-closed; native execution is independent. The containment failures are local
profile/execution-environment limitations, not a Paseo incompatibility. Activation
remains NO-GO. See [closure and reservations](qualification/int06b1.md).

INT-06B.2 is closed at its validated local scope: harness-independent
allow/deny/require-owner decisions for explicit single-use operation scopes, with
native restrictions authoritative. The optional pinned SDK denial routing is
synthetically verified; remote enforcement, atomic native-session binding and
acknowledged remote denial remain unqualified. It never sends an automatic allow.
Production execution and `verifySubscription` remain unchanged and fail-closed.
All existing evidence is reused. See [closure and reservations](qualification/int06b2.md).

INT-06B.3 is closed at its validated local lifecycle scope: a reusable ledger with stable opaque identities,
validated transitions, private metadata persistence, duplicate reservations and
explicit exact-execution reconciliation. The runner blocks uncertain retries before
preflight and distinguishes cancellation intent from confirmation. Native execution
and existing authentication/permission guards are preserved. Shared-ledger duplicate
prevention and restart protection do not implement remote observation, resume or
cancellation. No Paseo lifecycle mutation, automatic uncertain retry/resume or
Effect Workflow is implemented. Paseo remains operationally disabled and
fail-closed. All recorded evidence and reservations are preserved without rerunning
tests or reopening investigations. See [closure and reservations](qualification/int06b3.md).

INT-06B.4 is closed at its validated local observability scope, preserving all
37 passing tests without rerunning them. It implements local observability using
the existing runner journal and lifecycle ledger: opaque execution correlation, role/harness separation, elapsed
time, reuse/prevention/retry events, and deterministic sanitized mission summaries.
Explicit measured receipts support tokens, quota snapshots, decisions and human
intervention events; no delivered adapter yet supplies those receipts. No quota
savings or remote coverage is claimed. See [closure and recorded checks](qualification/int06b4.md).

INT-06B.5 is consolidated as documentary evidence only. The unresolved effective
subscription route, containment/mutation protection, native permission enforcement,
Claude parity, exact-execution remote lifecycle evidence, provider telemetry and
dependency/isolation requirements remain reservations, not completed capabilities.
Paseo stays optional, operationally disabled and fail-closed. No investigation,
experiment or operational activation is reopened by this closure. See the
[consolidated prerequisites](qualification/int06b4.md#int-06b5-documentary-consolidation).

Remote lifecycle qualification and event-driven waiting remain planned.
Automatic provider usage normalization and persistence when daemon data disappears
remain unsupported. Address relevant dependency audit and isolation
risks, including the unqualified Claude permission parity. Acceptance requires
targeted evidence for these controls; laboratory demonstrations alone are insufficient.

### INT-06C — Separation of reusable AEE policies, evidence logic and orchestration engine

Closed at validated local policy/evidence separation scope: [core policy and evidence helpers](core/README.md#reusable-mission-rules-int-06c)
are consumed by the existing runner. Contract/result validation, candidate snapshots,
reuse keys, record validation and bounded correction decisions are reusable without
importing a harness or engine. Scheduling, durable journal writes/replay, lifecycle
and telemetry remain in the runner. Native execution remains independent of optional
backends; existing public validation exports and journal key shapes are retained.
The [22 directly affected checks](tests/README.md#int-06c-policy-and-engine-separation)
cover the shared boundary and runner compatibility. No Effect implementation or
live qualification is included. All INT-06B reservations remain unchanged.

### INT-06D — Optional Effect Workflow integration

Implemented at the smallest synthetic scope using Effect 4.2.2 and the reusable
policy/evidence, lifecycle and telemetry modules. [Focused checks](qualification/int06d.md)
cover SQLite persistence, process death, external receipt reconciliation, controlled
new attempts and engine exclusion. No failed-activity reset or automatic retry is
used. Graphs, candidate gates and correction policies are rejected; their existing
runner guarantees are retained. Live backend composition and broader unstable API
qualification remain outside this increment.

### INT-06E — Installation, distribution and lifecycle

Closed at validated local scope using KIT-01C lifecycle tooling: opt-in Codex/Claude global AEE sidecars,
project initialization/update with or without AIDD, explicit selection migration,
optional pinned dependency manifests and read-only Effect runtime capability detection.
Native configuration stays intact and global resources remain dormant until manually
referenced. Installation of external packages is a separate owner action; no automatic
native merge or dependency-tree/database rollback is provided. [INT-06E evidence](qualification/int06e.md)
records 17 passing isolated deterministic tests and limitations, retained without
rerunning tests for closure. Offline native installation
remains dependency-free; Paseo remains disabled and fail-closed. No shared runtime
architecture or operational activation is introduced.

## INT-07: Real-world qualification

[Observability/readiness delivery](qualification/int07-readiness.md) verifies one
partial post-consent Codex capture and adds read-only missing-response coverage
to the existing telemetry report. The [A/B/C benchmark protocol](observability/benchmark-protocol.md)
is prepared, not executed. Full telemetry (including closure and child task
attribution), warning impact, trusted quota snapshots, isolated arm instruction
scopes and comparable real tasks remain acceptance blockers. No savings are claimed.

INT-07C/D adds a blocker-first native mission contract and practical global/local
adoption procedures reusing INT-06E. The native AIDD telemetry diagnosis and targeted
checks are recorded in [INT-07C/D](qualification/int07cd.md). This does not close
INT-07: effective provider correlation, complete development missions, Claude Code
operational compatibility and comparable quota measurements remain unqualified.
The adopting project's B2.4 remains NO-GO; B2.5 is not authorized.

Focus on real-world adoption, native telemetry integration and measured optimization.
Evaluate quality, security, reliability, subscription quotas, execution time and
human supervision on representative native/programmatic missions, with optional
AIDD assessed only when selected. Establish comparable measurements before claiming
optimization. Record versions, environments and limits; no production readiness or
causal quota saving is established today. Outstanding INT-06 security and operational
reservations remain prerequisites within the selected scope, not completed features
or authorization to reopen investigations during this closure.

Native provider telemetry integration is an INT-07 real-world qualification
objective. Reuse existing OPT-02/03 native collection, consent, ledgers and explicit
prospective declarations; do not introduce a competing collector or infer child
bindings. Qualify exact response-to-mission/execution/agent correlation and safe
receipt normalization into existing summaries. Preserve unavailable/zero and
measured/estimated distinctions, overlapping token categories, context-window versus
cumulative usage, and tokens versus explicitly available subscription snapshots.
Delivered adapters do not yet provide those receipts. Comparative efficiency and
quota savings require actual comparable evidence; the earlier documentary
closure granted no implementation, live-session or activation authorization. The
current readiness record states its separate owner-authorized measurement scope. All
outstanding security and operational prerequisites remain applicable. See the
[INT-06B.5 reservations](qualification/int06b4.md#int-06b5-documentary-consolidation) and
[existing OPT evidence](qualification/opt-telemetry.md).

## Shared Runtime & Framework Integration

Deferred research direction: explore a shared, versioned AEE installation serving
multiple projects, with lightweight project-local configuration and modular
integration with AIDD, other methodologies or no methodology framework. Keep native
execution-harness integration separate from methodology integration.

Objectives are to avoid component duplication, simplify updates and preserve
reproducibility, security and project independence. This is not an approved
implementation architecture or authorization for research or implementation.
The existing project-local installation remains the implemented model.
