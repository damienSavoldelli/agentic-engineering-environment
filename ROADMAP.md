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
| INT-06A | Structurally accepted: explicit backend selection, optional pinned Paseo binding and recorded synthetic checks; operational qualification transferred to INT-06B; execution remains fail-closed; evidence (source archive: `qualification/int06a.md`) |
| INT-06B.1 | Closed, partially qualified: controlled environment preparation and verifier/session binding implemented; 21 synthetic tests and 8 disposable experimental tests recorded; operational authentication provenance unresolved; closure (source archive: `qualification/int06b1.md`) |
| INT-06B.2 | Closed at validated local scope: exact single-use business permission decisions and synthetically verified Paseo denial routing; remote enforcement, native approvals and atomic SDK session binding remain unqualified; closure (source archive: `qualification/int06b2.md`) |
| INT-06B.3 | Closed at validated local lifecycle scope: shared-ledger duplicate prevention and runner restart protection; remote observation, resume and cancellation unimplemented; Paseo disabled and fail-closed; closure (source archive: `qualification/int06b3.md`) |
| INT-06B.4 | Closed at validated local observability scope; 37 passing tests retained: correlated journal metrics, deterministic aggregation and explicit measured receipt boundary; automatic provider usage/quota and Paseo normalization unsupported; closure (source archive: `qualification/int06b4.md`) |
| INT-06B.5 | Documentary consolidation complete; unresolved security and operational prerequisites retained without new qualification or investigation; reservations (source archive: `qualification/int06b4.md`) |
| INT-06C | Closed at validated local policy/evidence separation scope: reusable contracts, evidence keys/checks and bounded correction decisions consumed by the runner; 22 passing synthetic tests retained on Node.js 22.14.0; all INT-06B reservations preserved; no durable engine qualification; scope and checks (source archive: `tests/README.md`) |
| INT-06D | Closed at experimental single-mission synthetic scope; live execution, graphs and corrections remain unqualified; evidence (source archive: `qualification/int06d.md`) |
| INT-06E | Closed at validated local installation scope: offline global sidecars, explicit selection migration, optional pinned dependency preparation and runtime capability detection; 17 recorded isolated tests retained; scope and limits (source archive: `qualification/int06e.md`) |
| INT-07 | Partial real-world adoption; C/D entry-contract corrections, native telemetry diagnosis and global/local adoption procedures; provider correlation and comparable optimization remain open; evidence (source archive: `qualification/int07cd.md`) |
| INT-08A–D | Integrated through PR #23; candidate `b9d211e` Validator and Reviewer pass reported by owner, historical A reservation retained; provenance (source archive: `qualification/int08-integration.md`) |
| INT-08E | CLI facade, installed resource portability, quota/recovery workflow and operational documentation; bounded qualification (source archive: `qualification/int08e.md`) |
| INT-08F | Codex and Claude Code live qualifications consolidated with closure measurement and duplicate-comparison corrections; owner-reported results, reservations and deferred findings in record (source archive: `qualification/int08f.md`) |
| INT-09A/B | Closed at design scope: approved [CLI contract](docs/cli-contract.md), accepted [ADR 0005](docs/adr/0005-cli-and-runtime-architecture.md), [distribution strategy](docs/distribution-strategy.md); no implementation; [stages C–H](#int-09-cli-product-and-v10-preparation) |
| Remaining qualification | Complete native software development mission, effective AIDD skills, real-world programmatic mission, reliable mission/agent attribution and comparative efficiency |
| Shared Runtime & Framework Integration | Deferred research direction; no approved implementation architecture |
| Candidates | Mistral Vibe, OpenCode and alternative methodologies; no implementation commitment |

Core and runner do not require AIDD; framework-free missions use explicit contracts.
Project-local installation and distribution are implemented within KIT-01C's
recorded scope (historical closure: `qualification/kit-01c.md`). Broader runtime, native security
and real-world qualification remain incomplete; see the
KIT-02 adoption record (source archive: `qualification/README.md`).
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
consolidated status (source archive: `qualification/README.md`).
All unresolved operational qualifications remain open.
Shared installation research below remains deferred and is not a prerequisite for
this integration roadmap.

### INT-06A — Paseo adapter

Structurally accepted by the owner using the recorded implementation and focused
evidence. The existing adapter contract supports explicit backend selection and
fail-closed Paseo binding without implicit fallback; native execution, strict
results, evidence integrity and independent gates are preserved. Operational
qualification transfers to INT-06B. Preserve the `verifySubscription` guard and
unqualified, fail-closed operational status; see closure (source archive: `qualification/int06a.md`).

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
remains NO-GO. See closure and reservations (source archive: `qualification/int06b1.md`).

INT-06B.2 is closed at its validated local scope: harness-independent
allow/deny/require-owner decisions for explicit single-use operation scopes, with
native restrictions authoritative. The optional pinned SDK denial routing is
synthetically verified; remote enforcement, atomic native-session binding and
acknowledged remote denial remain unqualified. It never sends an automatic allow.
Production execution and `verifySubscription` remain unchanged and fail-closed.
All existing evidence is reused. See closure and reservations (source archive: `qualification/int06b2.md`).

INT-06B.3 is closed at its validated local lifecycle scope: a reusable ledger with stable opaque identities,
validated transitions, private metadata persistence, duplicate reservations and
explicit exact-execution reconciliation. The runner blocks uncertain retries before
preflight and distinguishes cancellation intent from confirmation. Native execution
and existing authentication/permission guards are preserved. Shared-ledger duplicate
prevention and restart protection do not implement remote observation, resume or
cancellation. No Paseo lifecycle mutation, automatic uncertain retry/resume or
Effect Workflow is implemented. Paseo remains operationally disabled and
fail-closed. All recorded evidence and reservations are preserved without rerunning
tests or reopening investigations. See closure and reservations (source archive: `qualification/int06b3.md`).

INT-06B.4 is closed at its validated local observability scope, preserving all
37 passing tests without rerunning them. It implements local observability using
the existing runner journal and lifecycle ledger: opaque execution correlation, role/harness separation, elapsed
time, reuse/prevention/retry events, and deterministic sanitized mission summaries.
Explicit measured receipts support tokens, quota snapshots, decisions and human
intervention events; no delivered adapter yet supplies those receipts. No quota
savings or remote coverage is claimed. See closure and recorded checks (source archive: `qualification/int06b4.md`).

INT-06B.5 is consolidated as documentary evidence only. The unresolved effective
subscription route, containment/mutation protection, native permission enforcement,
Claude parity, exact-execution remote lifecycle evidence, provider telemetry and
dependency/isolation requirements remain reservations, not completed capabilities.
Paseo stays optional, operationally disabled and fail-closed. No investigation,
experiment or operational activation is reopened by this closure. See the
consolidated prerequisites (source archive: `qualification/int06b4.md`).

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
The 22 directly affected checks (source archive: `tests/README.md`)
cover the shared boundary and runner compatibility. No Effect implementation or
live qualification is included. All INT-06B reservations remain unchanged.

### INT-06D — Optional Effect Workflow integration

Implemented at the smallest synthetic scope using Effect 4.2.2 and the reusable
policy/evidence, lifecycle and telemetry modules. Focused checks (source archive: `qualification/int06d.md`)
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
native merge or dependency-tree/database rollback is provided. INT-06E evidence (source archive: `qualification/int06e.md`)
records 17 passing isolated deterministic tests and limitations, retained without
rerunning tests for closure. Offline native installation
remains dependency-free; Paseo remains disabled and fail-closed. No shared runtime
architecture or operational activation is introduced.

## INT-07: Real-world qualification

Observability/readiness delivery (source archive: `qualification/int07-readiness.md`) verifies one
partial post-consent Codex capture and adds read-only missing-response coverage
to the existing telemetry report. The [A/B/C benchmark protocol](observability/benchmark-protocol.md)
is prepared, not executed. Full telemetry (including closure and child task
attribution), warning impact, trusted quota snapshots, isolated arm instruction
scopes and comparable real tasks remain acceptance blockers. No savings are claimed.

INT-07C/D adds a blocker-first native mission contract and practical global/local
adoption procedures reusing INT-06E. The native AIDD telemetry diagnosis and targeted
checks are recorded in INT-07C/D (source archive: `qualification/int07cd.md`). This does not close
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
INT-06B.5 reservations (source archive: `qualification/int06b4.md`) and
existing OPT evidence (source archive: `qualification/opt-telemetry.md`).

## INT-09: CLI product and v1.0 preparation

INT-09A/B delivers the design package only: [CLI contract](docs/cli-contract.md),
[ADR 0005](docs/adr/0005-cli-and-runtime-architecture.md) (accepted) and
[distribution strategy](docs/distribution-strategy.md). No runtime change,
dependency, publication or global configuration change is included. INT-08
evidence is reused; Paseo stays disabled and fail-closed, Effect experimental,
RTK and Context Mode optional. The adopting project's B2.4 remains NO-GO; B2.5 is
not authorized.

| Stage | Depends on | Acceptance criteria |
| --- | --- | --- |
| A — CLI architecture & command standards | INT-08 | Contract approved: grammar, inventory, options, exit codes, JSON envelope, mapping, deprecation (this package) |
| B — Technical architecture & runtime strategy | INT-08 | ADR 0005 accepted or amended by the owner; unresolved decisions assigned |
| C — Daily adoption & project integration | A, B; D0 for canonical wiring | See contract below |
| D — Reliability, observability & diagnostics | A, B (D0 first) | See contract below; D0 foundation implemented ([cli/](cli/README.md)) |
| E — Packaging & release engineering | C, D; ADR 0005 decision 3 (runtime option 3) | Canonical Node entry passes the legacy black-box suites; reproducible archive, checksums, SBOM and provenance produced in CI; signed prerelease built without publication; publication only after owner authorization |
| F — Distribution & cross-platform support | E | Linux and Windows qualified on recorded versions; channels selected in the distribution strategy pass install/upgrade/rollback/uninstall checks; standalone artifacts only where justified |
| G — Agentic performance & quota optimization | D (telemetry/output), INT-07 open items | Comparable measurements per the benchmark protocol before any optimization or quota-saving claim; model/effort never auto-selected |
| H — SDK, MCP & extensibility | C, D services; E for publication | SDK and MCP adapters call the same application services as the CLI with identical results and authorization boundaries; typed declarations generated; extension points versioned |

**D0 — shared contracts (first D deliverable, merged before C canonical wiring):**
JSON command registry with a minimal schema (domain, action, arguments, options,
conflicts, gate class, stability, aliases, exit codes, examples) and loader;
dispatcher skeleton routing canonical forms to services; result → exit-code and
envelope mapping; service result shape `{ok, data, warnings, next, error}`. The
option table, exit codes, gate classes and envelope `aee.cli/v1` come from the
[CLI contract](docs/cli-contract.md). Later changes need review by both workstreams.

**January 4 objective:** progressive daily adoption on owner projects through the
reviewed source distribution and existing legacy commands, plus any C increments
merged by then. It does not require E or F.

### INT-09A/B acceptance reservations

Final Validator and Reviewer on candidate `ec539b5`: pass with non-blocking
reservations. Resolve each in the stage named, through a reviewed contract update,
before the dependent implementation:

| Reservation | Resolve in / before |
| --- | --- |
| Gate class per mutating action and complete legacy option list (or existing usage strings declared normative) in the registry | D0 |
| Consent target rule: explicit harness and scope, plus `--root` for writes outside the project; `quota statusline` `--claude-dir` as `--root` alias; legacy default-directory consent kept only through 1.x | D0, before C registration |
| No authorization gate is satisfiable through the v1.0 CLI (including TTY prompts); refuse with exit 3 and an owner `next` | D0 |
| Prefix-abbreviation ban applies to canonical forms only; legacy argparse parsing kept until removal | D0 |
| Exit code per §6.1 refusal cause; exit-3 row and envelope (`interrupted`, reason `deadline`) for the `workflow run` deadline | D0 |
| Hook/profile registration: refuse name/matcher collisions with foreign entries unless `--replace-existing`; per-entry drift in structured native files; `aee-unrecorded` classification and explicit `register --adopt` for prior manual registrations | Before C registration |
| Snapshot retention mechanics: configuration key, prune after recorded apply only, automatic pinning rules, consent-gated unpin, `rollback --to ID` and snapshot listing | Before C rollback work |
| `workflow run --timeout` vs plan `timeoutMs` (earlier expiry wins; `deadline` additive journal reason; signal during deadline shutdown); orchestrator change owned by D, reviewed by C | Before D deadline work |
| `enable effect` (not `prepare`) requires `--experimental`; `harness hook`/`agent profile` in the new-commands mapping row; §6.1 section placement | D0 |
| TypeScript evaluation owned by D (adoption, if justified, in E); stage B/E acceptance wording for owner decisions; retention wording "default five, configurable" | Next roadmap edit |

D0 disposition (implemented, see [contract §8](docs/cli-contract.md#8-int-09d0-implementation-clarifications)).

Resolved in D0:

- gate class per mutating action;
- the legacy option inventory, with the usage strings declared normative;
- the consent target rule and the `--claude-dir` alias;
- no authorization through the v1.0 CLI;
- the canonical-only abbreviation ban;
- exit codes for §6.1 refusal (3) and conflict (4), and for the `workflow run`
  deadline (3, `interrupted`/`deadline`);
- `enable effect` requires `--experimental`;
- the new-commands mapping row and the integration-row wording.

Still open:

- the remaining "next roadmap edit" editorial items;
- the INT-09C registration and rollback reservations;
- the INT-09D deadline-precedence reservation.

INT-09D1 (security, integrity and diagnostics): resolves the D0 follow-ups for
JSON and sensitive-key redaction and for duplicate registry keys. It also adds
read-only `status`, `doctor` and `permissions` diagnostics. Handler interruption
enforcement remains INT-09D signal/deadline work.

INT-09D2 (session lifecycle and execution reliability):

- `session status|wait|recover|reconcile`;
- deterministic SIGINT/SIGTERM and deadline supervision, with confirmed versus
  unresolved termination;
- the workflow deadline and cancellation contract for INT-09C.

Still open: the journal reason `deadline` in the pinned orchestrator (C/D
arbitration) and `session list`.

INT-09C.1–C.5 (application services, fixture-qualified) and C.6A (integration
baseline with D0–D2): services in `core/services/`; command wiring is C.6B–E.
C.6B–C.6D2 wired the daily, orchestration, lifecycle and configuration commands, and
C.6D3 converged with INT-09D2.1/D2.2: `workflow run`, `mission freeze`, `project
recover`, native `config rollback` and `config snapshots unpin` (cli-contract §9).
C.6E closed INT-09C:
- the AIDD coverage assessment (minor gaps);
- the legacy global-sidecar operational restriction;
- live Claude Code qualification, with an admitted Codex read-only AIDD check;
- the [French daily guide](docs/fr/utilisation-quotidienne.md).

**INT-09C — accepted with documented operational restrictions**
(record (source archive: `qualification/int09c6e.md`)).

Follow-ups (not opened as missions):
- **INT-09D:** read-only runner output and evidence contracts (Codex read-only
  execution through the runner); a deterministic admission-to-execution binding;
  hook dependency readiness checks in `doctor`; an operational-qualification
  lifecycle without a software candidate.
- **INT-09E:** adoption or migration of legacy global sidecars (explicit, consented);
  emptied native-settings residue after removal.
- **INT-10:** generic skill discovery and procedural execution, reusing the observed
  AIDD `05-review` procedure evidence; real-project AIDD Frame/Deliver/Check
  end-to-end qualification.

INT-09D3 (evidence engineering): `evidence list|show|verify|provenance`, which
separate integrity from applicability and expose deterministic selective
requalification over the existing provenance records and native mission records.

INT-09D4.1 (quota acquisition and freshness reliability) separates observation
receipt (`observedAt`), value change (`changedAt`), established measurement
(`capturedAt`) and the provider measurement time, which is unavailable for both
providers. Its `claudeFreshness` states drive `doctor` and stale reads. Claude
still exposes no measurement time, so automatic native freshness for unchanged
readings is **not** solved; the supported recovery is the owner manual
observation. D4.2 implements native renewal for never-admitted missions with
independent per-window anchors and append-only evidence; see the
D4.2 qualification record (source archive: `qualification/int09d4-2.md`). Acquisition strategy
changes remain open (D4.3).

INT-09D2.1 (execution contract) resolves the four INT-09C.6C dependencies:

- the structured interruption envelope;
- the `deadline` journal reason, through owner-authorized provenance evolution;
- `providerContact` classification;
- unobserved descendant termination for interrupted acquisitions.

Process-group tracking stays refused (SEC-02).

INT-09D4 priority requirements, recorded by the owner on 2026-12-27 during
INT-09D3 admission:

1. Native Claude quota freshness when the observed values remain unchanged.
2. Safe quota baseline renewal across provider window resets, for missions that
   have never been admitted: implemented and synthetically tested in D4.2;
   [native contract](orchestration/native/README.md#safe-quota-window-renewal-int-09d42).
3. Supported, auditable changes to the snapshot acquisition strategy, without
   manual modification of persisted state.
   - Priority D4.3 item: `preferManual` compares a manual reading with the native
     reading only for windows whose `resetsAt` strings are identical. Compare
     reset instants with a defined tolerance instead, so that an approximate or
     differently formatted owner reset time cannot bypass the lower-bound check.

Before operational INT-09C integration: core `snapshotFreshness` labels every
fresh native Codex read `unchanged-fresh`, even when values changed. Its
semantics and name, for example a fresh explicit query, must be corrected
before C's `quota status` consumes it. It has no production caller yet.

### INT-09C contract — Daily adoption & project integration

- Owns: registry entries (including help text, examples, legacy aliases) and
  service functions for `project`, `harness`, `config`, `rules`, `integration`,
  `agent`, `quota`, `budget`, `workflow` and the canonical `mission` forms; the
  explicit-path parameters `-C` needs in the runner and mission helpers; daily
  workflow and French guide updates.
- Delivers: canonical forms per the [mapping](docs/cli-contract.md#5-mapping-from-implemented-commands)
  with every legacy form unchanged in output and exit code; `rules` read-only
  actions, `audit`, `backup`/`restore` and `propose` (no automatic rewriting);
  `integration prepare` writes pins only and `integration enable paseo` is
  refused fail-closed; `harness install` never installs an external harness;
  `harness hook` and `agent profile` list/show/register/remove per
  [contract §6.1](docs/cli-contract.md#61-native-hook-and-agent-profile-registration-t),
  opt-in; rollback retention of five configurable snapshots with pinned recovery evidence.
- Must not: change model/effort/permissions defaults, alter global configuration
  outside an explicit `--root`, or let `--yes`/non-interactive mode bypass
  authorization or mandatory controls.
- Acceptance: existing Python lifecycle and CLI suites pass unchanged; service-level
  tests (parallel with D) then, after D0, tests for each canonical/legacy pair, dry-run plan equality, symlink and drift
  refusals, rules restore drift refusal, hook/profile register/remove (dry-run,
  consent, AEE-owned-only removal, precedence and drift refusal), snapshot
  pruning that preserves pinned evidence, and no-write guarantees of read-only verbs;
  isolated project and harness-root checks on macOS; independent Validator and
  Reviewer on the same frozen candidate.

### INT-09D contract — Reliability, observability & diagnostics

- Owns: D0; registry-driven dispatcher, global options, help, suggestions,
  completion and generated docs; output layer (streams,
  `--json` envelope, NDJSON events, color, verbosity, `--debug`, redaction);
  exit-code mapping; signal/interruption handling and `--timeout`; `aee status`,
  `aee doctor`, `harness doctor` aggregation; `permissions`, `evidence`,
  `telemetry`, `session` (including `--timeout` with `--timeout-ms` alias);
  `workflow run --timeout` deadline handling; reference-doc drift check;
  evaluation of `typescript` as a dev-only checking dependency; startup-time measurement of entry points.
- Delivers: the stream, exit-code and signal rules of the
  [contract](docs/cli-contract.md#4-output-exit-codes-and-interaction) for
  canonical forms; doctor checks with `pass/warn/fail/unknown` and one `next`;
  version-skew and interrupted-write detection; completion for Bash, Zsh, Fish and
  PowerShell from the registry.
- Must not: invoke an LLM or generate provider activity in help, version,
  completion, parsing or diagnostics; let verbosity change model, effort or
  behavior; infer telemetry bindings or effective rules; change legacy outputs.
- Acceptance: tests for each exit code, stdout purity under `--json` (single
  envelope on success, failure and usage error), conflict rules, SIGINT/SIGTERM
  on wait and run paths (journal preserved, 130/143), timeout semantics including
  the `workflow run` total deadline (exit 3, `deadline` journal reason, no retry),
  completion scripts generated deterministically and in sync, no network or
  provider process spawned by deterministic commands; independent gates as for C.

**Parallelism:** D0 is small and merges first. D owns the registry loader,
dispatcher, generation and output/exit modules; C contributes only registry entries
and services for its domains. C services and their tests proceed in parallel with
D0; C canonical wiring and pair tests follow D0; the rest of C and D run in parallel. Each
workstream uses its own worktree, branch and candidate.

### INT-09E milestones — Packaging & release engineering

| Milestone | Status | Scope |
| --- | --- | --- |
| E.1 / E.1-R1 | E.1 incomplete (history kept); R1 closed | Reproducible local release archive and strict verification ([contract](docs/distribution-strategy.md#release-archive-contract-int-09e1-e2)) |
| E.2 / E.2-R1 | E.2 blocked (history kept); R1 closed | `user`/`source` profiles from one inventory, canonical byte-stream conformance, bounded verification |
| **D/E convergence** | closed (`84903d3`) | INT-09D (D4.3, D4.4, D5) merged into E; D runtime (`core/services/telemetry.mjs`, `cli/completion.mjs`) in the `user` profile, D tests and qualification records source-only; `aee status` `qualified.recordScope`; `mission freeze` refuses as unavailable from a kit without repository checks, before any candidate record |
| E.3 / E.3.2 | E.3 closed (`82518eb`); E.3.2 closed (`7d924fe`, after R1/R2) | Project and harness lifecycle, configuration apply (E.3) and Claude status line configuration (E.3.2) ported once to Node (`core/services/lifecycle.mjs`, `core/services/statusline.mjs`), qualified differentially, by the Python suites as black-box tests and from the `user` archive with no Python: Node.js 22+ is the only AEE runtime prerequisite of supported canonical user paths |
| E.4 | closed (`a533255`) | Stable `aee` launcher on `PATH` (implemented: `bin/aee` in the user archive, owner-linked; program update/rollback by link) ([contract](docs/distribution-strategy.md#python-responsibilities-and-node-consolidation-int-09e2-e3)) |
| E.5 | closed (`42f6ee4`) | Dependencies by category; status line capture bound to the harness kit (survives program versions); archive provenance documented; no channel beyond the local archive |
| E.6 | closed (`e27aae7`) | Integrated qualification of the distributed archive on macOS (record (source archive: `qualification/int09e6.md`)); consolidated register of E reserves |
| E.6.1 | closed (`86a9140`) | Remediation & stabilization: E-08…E-12, E-14…E-17, E-20 resolved (E-12 by a real owner session, 2026-12-28); E-18 hand-off to INT-09D/G (blocking for daily adoption on host projects); E-19 deterministic part qualified (register (source archive: `qualification/int09e6.md`)) |
| E/G convergence | closed (`e65fa53`, native closure `6c12a6a1`) | Qualified INT-09G foundation (`0714084`) merged into the E branch: both freeze guards kept (G lifecycle guards, E user-kit refusal before any Git child or record), two-parent provenance record for `agents/validator.md` (record (source archive: `qualification/int09eg-convergence-provenance.json`)), G runtime modules shipped in the `user` profile, G measurement scripts kept in the source distribution only. E-13, E-18 and E-19 unchanged and out of scope |
| E-18 | closed (`14e0dde`, native closure `1f40fb86`) | Host-project native lifecycle from the user kit: `aee -C PROJECT mission freeze --check FILE` (Git top-level root distinct from the program, declared committed JavaScript check run by Node, recorded identity, candidate and check re-verified), qualified begin → admit → freeze → gates → `closed` (register (source archive: `qualification/int09e6.md`)). E-19, E-13, E.7 unchanged |
| E-19 | closed (`2c7b4ca`, native closure `c5e3a83f`; R4: isolated private copies, protected receipts and Git generations; real Codex qualification passed) | Real Codex runner from the user archive and stable launcher with an owner-authorized per-run `workspace-write` sandbox (`--authorize-codex-sandbox`, `--journal-dir`), preventive protection of critical state, native probe and declared-output acceptance; R4: missions run in private copies, accepted outputs become protected Git generations consumed by dependent missions, owner routes `workflow generations`/`publish`/`export` (register (source archive: `qualification/int09e6.md`)); E-18 reserves addressed. E-13, E.7 unchanged |
| E.7 | this increment | Local daily-use Release Candidate `0.1.0-rc.1`, macOS arm64 scope ([support scope](docs/compatibility.md#release-candidate-support-scope-int-09e7), record (source archive: `qualification/int09e7.md`)): dependencies confirmed from existing evidence, initial SBOM, reproducible user and source archives from the release commit, install/update/rollback/removal documentation, INT-09Z capitalization. Release engineering only; no tag, package or remote release. E-13 stays open (INT-09F) |

**Dependency status at E.7 (2026-12-29, verified by commit ancestry).** G.4.4 (`f33d980`, integrated
through the G.4.4/G.4.5 convergence `035b6cf`), G.1 (`fb4ce76`), G.1/G.3 convergence (`609fce4`),
G.6/G.6.1 (`0714084`), E/G convergence (`e65fa53`), E-12 (`12669c2`), E-18 (`14e0dde`) and E-19
(`2c7b4ca`) are qualified and reachable from the E.7 candidate. The unresolved-dependency statements in
the transmission and checkpoint paragraphs below are historical.

**INT-09E.6.1 transmission to INT-09G (owner-validated, 2026-12-28).** Reference: register (source archive: `qualification/int09e6.md`), candidate `86a9140`.

- **E-18 — host-project mission lifecycle: P0 dependency on INT-09G**, on the INT-09D native mission
  contract (`orchestration/native/mission.mjs`, `services/orchestration`, `mission freeze` registry option).
  Blocks INT-09E.7 as a daily-use Release Candidate. Cause: `freeze` defaults its root to the kit and the
  canonical CLI never sets another (`freezeRoot` is test-only); the check it runs is the kit's
  `scripts/check-applicable.py`; `requireFreeze` blocks `gate pass` and `close`. From a user kit the refusal is
  already explicit and writes nothing (`freeze unavailable`, exit 3); G adds the host-project path, reusing the
  native mechanisms (no second mission engine). **Acceptance criterion:** from the extracted user archive with
  the stable launcher, on a host project that is a Git worktree, `mission begin` → `admit` → `freeze` (candidate
  root = the host project, a project-declared structural check recorded with the freeze, content binding
  verified) → independent `gate pass` → `close` ends with native status `closed`, candidate integrity and gate
  independence preserved; extend journey C of `tests/integrated_test.py` to assert it.
- **E-19 — distributed workflow:** deterministic part qualified from the user archive (`workflow validate`,
  `workflow run --dry-run`); the real Claude Code run is covered by INT-09C.6E. **Remaining real
  qualification: the Codex runner** (one real `aee workflow run` with the Codex adapter from the distributed
  launcher after convergence); a real Claude Code run from the launcher stays optional.
- **E-20 — window identity: fixture defect, product behaviour conforming.** The E.6 test recomputed `resetsAt`
  at every simulated observation; the native window-identity check correctly refused an unproven reset. The
  test now keeps one window identity and asserts a real budget refusal. For INT-09G.4.4: keep stable window
  identities in fixtures; no common product cause is implied.
- Priorities unchanged: finish G.4.4, unblock G.1, integrate Budget Governance & Owner Control, place E-18
  before the daily-use Release Candidate, then complete E-19 evidence. Not transferred to INT-09Z.

**RETEX for INT-10 (recorded during INT-09E.3.2-R1, not opened).** A technically advanced migration
needed several validations because of data-preservation defects (lossy settings decoding and number
rewriting) and residual documentation contradictions. Improve deterministic candidate preparation,
acceptance-criteria coverage (data preservation, affected claims in shipped documentation) and
verification of the statements a change makes stale, without adding sub-agents or gates by default.

**Quota acquisition incident, INT-09E.3.2 (2026-12-28).** The execution admission was refused
(`stale snapshot`): the native Claude reading was unchanged for more than 15 minutes, so it was not
re-dated (a new occurrence of the INT-09D freshness limit already in the INT-09Z registry). The owner
resolved it with a dated `/usage` observation, an appended `snapshotSources` override and an
`acquisition-strategy` change to `prefer-manual` (baseline, ceilings, reserves and
`maxSnapshotAgeMs` unchanged). Findings and destinations (no corrective work in E.3.2):

| Finding | Destination | Resolution criterion |
| --- | --- | --- |
| Recurrence: unchanged native Claude readings expire during long missions | INT-09Z (acquisition), with the existing freshness entry | Fresh admissible native evidence without owner action, or a documented bounded alternative |
| `docs/guides/quota-admission.md` and `orchestration/native/README.md` recovery step 3 still say a begun mission's strategy cannot change, which INT-09D4.3 `strategy` superseded | INT-09D follow-up (documentation), before INT-09Z | Guide describes `strategy --to prefer-manual` as the recovery for begun missions |
| Manual acquisition needs two owner operations (policy override, then strategy change), the first refused by the canonical CLI by design | INT-09Z (owner recovery UX) | One audited, owner-authorized recovery operation with the same guarantees |
| E-19: the low-level runner CLI (`orchestration/programmatic/src/cli.js`) refused an unauthorized sandboxed mission inside the adapter after the `start` event | INT-09Z | Resolved by INT-09Z-B3: `runMission` (common to the low-level CLI, the programmatic API and `aee workflow run`) refuses, before session admission, any native mission declaring a Codex sandbox whose adapter lacks the owner-authorized identity hook; tests prove no journal and no `start` event. Remaining Z-38 items (identity/pin proof and drift check before publication, reconciliation without upstream rerun, deferred-publish redispatch) stay open |
| E-19: writes by a sandboxed Codex mission to `/tmp` and `$TMPDIR` are allowed natively and not observable by AEE | INT-09Z | A native per-session option removing `/tmp`/`$TMPDIR` from writable roots, or a private per-run TMPDIR verified in the trace, with a real qualification |
| E-19: processes started by a sandboxed mission that outlive Codex are not observed after the post-run check | INT-09Z | The adapter verifies no descendant survives (process-group or native signal) before accepting the result |
| E-19-R3 conservative restriction (sandbox profile only): concurrency > 1 is refused (concurrent sandboxed missions could reach each other's privileged calls through workspace configuration and would see each other's outputs as undeclared) | INT-09Z | Daily adoption: sandboxed Codex plans run sequentially. Resolution: per-mission isolated workspaces or per-mission attribution plus configuration binding, qualified with a real concurrent run |
| E-19-R3: a rejected, interrupted or failed sandboxed run quarantines the workspace until an owner-attested release; owner inspection is manual | INT-09Z | Daily adoption: a manual inspection step after a failed sandboxed mission. Resolution: an AEE-assisted inspection report (undeclared paths with fingerprints, configuration and Git diffs) supporting the owner decision, without automatic deletion or restoration |
| E-19-R3: after an accepted sandboxed run, the workspace trust set (`.codex`, `.claude`, `.mcp.json`, `.agents`, Git configuration/hooks) is bound; any later change, legitimate or not, quarantines the workspace for every AEE run | INT-09Z | Daily adoption: an owner editing project configuration after a sandboxed run must release the workspace. Resolution: an owner-attested rebind command with a diff of the trust set, or per-file provenance distinguishing owner edits |
| E-19-R3: the quarantine is keyed by the workspace real path within one `AEE_STATE_DIR`; moving the workspace or changing the state directory starts from a clean state; `audit.jsonl` is append-only but not hash-chained | INT-09Z | A workspace identity independent of its path (e.g. a protected marker bound to the Git root) and a hash-chained, tamper-evident audit |
| E-19: `session reconcile --result` cannot reuse a sandboxed mission result (its key includes the adapter identity) | INT-09Z | Reconciliation recomputes the key with the recorded adapter identity; test with a sandboxed journal |
| E-19: Codex 0.180 marks `-c` deprecated; the profile depends on `-c` settings | INT-09Z | Dedicated flags or a session permission profile replace `-c`; the anchored and trace checks stay mandatory |
| E-18: same-privilege TOCTOU between the host check verification and its execution; local Git filters apply to `git status` | INT-09Z | Resolved by INT-09Z Codex f3a1e19/d553068 (verified committed bytes executed from memory for .mjs/.js/.cjs host entries, root Git filter drivers disabled; residual same-user OS limits stay documented): Execute the verified bytes (e.g. from a private copy bound to the blob) and run status without local filter drivers, with tests |
| E-18: four unexplained transient `not ok` in `tests/mission-closure.test.mjs` under a full parallel run | INT-09Z | Cause identified and fixed, or reproduction shown impossible with evidence |
| E-19-R2: a descendant of a sandboxed run that leaves its process group (`setsid`, daemonization) survives the post-run group termination | INT-09Z | Native containment of all descendants (Codex process tree or OS job), verified by a real escape attempt |
| E-19-R2/R3: Codex protects `.git`/`.codex`/`.agents` only when present (`missing_path_behavior: skip`); AEE refuses `.codex`/`.claude`/`.mcp.json` at the gate and before each call, watches an absent `.git` (refused before the next call, undeclared change of the run) and quarantines the workspace, but cannot prevent their creation during a run | INT-09Z | Native per-session protection of absent project-configuration and Git paths, verified in a real run |
| E-19-R2: environment cleaning combines a name deny-list and value checks; unknown variables that load code without an absolute path value would pass | INT-09Z | An allowlisted environment for unsandboxed children, qualified with Codex, node and the snapshot script |
| E-19-R2: the restrictive profile depends on Codex 0.180.0 flag semantics measured once | INT-09Z | A version-pinned capability check (render and trace) re-run when Codex changes, refusing unknown versions |
| E-19-R2/R3 conservative restriction (sandbox profile only): an authorized run refuses plans mixing declared sandboxed codex missions with claude, Paseo or undeclared missions | INT-09Z | Daily adoption: multi-harness workflows cannot use the sandboxed Codex profile yet. Resolution: per-mission workspaces or post-mission verification and restoration of project configuration, so claude and undeclared missions can follow sandboxed ones safely, qualified on a real mixed plan |
| E-19-R2 conservative restriction (sandbox profile only): the workspace must not contain `.codex`, `.claude` or `.mcp.json` — resolved by E-19-R4: sandboxed missions run in a private copy that never contains configuration; owner configuration stays at source, verified unchanged by the real run | resolved (E-19-R4) | Daily adoption: already configured real projects cannot use the sandboxed profile without moving legitimate configuration. Resolution: bind the existing configuration (fingerprint at the gate, read-only for the sandbox or verified unchanged before each unsandboxed launch) instead of requiring its absence, qualified on a configured project |
| E-19-R2 conservative restriction (sandbox profile only): the budget snapshot command must be the trusted node plus one absolute script | INT-09Z | Daily adoption: custom snapshot tools (shell, Python) are excluded from sandboxed runs. Resolution: a declared, fingerprinted snapshot executable contract (any interpreter, protected cwd and environment) |
| E-19-R2 conservative restriction (sandbox profile only): hard-linked executables are refused | INT-09Z | Daily adoption: package managers using hard-linked stores (e.g. pnpm) may provide refused codex/node binaries. Resolution: accept a hard link when every other link of the inode is proven outside writable roots (inode-wide check) |
| Repeated owner interventions for quota freshness across consecutive missions | INT-09Z (operations) | Measured reduction of owner interventions in the final qualification |
| E-19-R4: a normal provider-window reset blocks an already admitted mission; native renewal refuses admitted missions, forcing an artificial episode closure and owner-authorized fresh baseline | INT-09Z (governance correction required after E-19 acceptance; do not implement during E-19) | Implement and qualify in-mission per-window accounting continuity: retain historical consumption and refusals, audit each new window anchor and renewed admission, preserve reserves and fail closed on ambiguous identity; ordinary proven resets require neither artificial closure nor systematic owner intervention |
| Need for a simpler, safe and auditable recovery path | INT-09Z (owner recovery UX), with the two previous items | Recovery path documented, tested and journaled end to end |
| E.7: provider-window renewal inside one mission (recurrence of the E-19-R4 entry above): E.7 could not start on the remaining 75 % of an expiring five-hour window without risking an artificial closure, and waited for the reset | INT-09Z (governance) | Same resolution as the E-19-R4 entry; a mission started late in a window completes without owner supervision of the reset |
| Continuity and cost of transitions between harnesses (Codex episode refused on capacity, resumed as a Claude episode with a hand-off, re-reading and fresh admission) | INT-09Z (operations) | A documented, audited cross-harness resume reusing preserved evidence with bounded re-reading cost, measured on a real transition |
| Static per-provider reserves: correction, validation and closure reserves are fixed per mission instead of adapting to the remaining provider capacity and phase | INT-09Z (governance) | Dynamic reserves per provider and window, recomputed at each admission, qualified with real readings |
| Native quota acquisition still needs owner interventions (unchanged Claude readings are never re-dated; screenshots used to confirm Codex resets) | INT-09Z (acquisition), with the freshness entries above | Fresh admissible native evidence for both providers without owner action in ordinary missions |
| Context and gate consumption: long missions consume much of the context window, and each independent gate re-reads the change scope (about 140 k to 210 k tokens per gate in E-19) | INT-09Z (operations) | Measured context budget per phase and gate briefs bounded to the change scope and hashed evidence, without weakening independence |
| E-19: the private generation store only grows (packs refused, `gc.auto=0`, `guard()` walks all loose objects and refuses beyond 80,000 entries; an interrupted `update-ref` leaves `current.lock`); `readGenerationFile` revalidates the whole generation per file | INT-09Z | Bounded growth (owner-controlled pruning or verified packing), a documented lock recovery, and per-run validation cost measured on a large generation |
| E-19: private copies, receipt directories and per-copy quarantine records accumulate in the isolation root and `AEE_STATE_DIR` (setup also runs when a journaled result is reused); a rejected private-copy record is never released by the project release | INT-09Z | Owner-visible inventory and audited cleanup of residues, no setup work for reused results |
| E-19: control-name and configuration comparisons in generations and private copies are case-sensitive (`agents.md`, `.Codex/` on case-insensitive APFS); generation manifests sort with `localeCompare` | INT-09Z | Case-folded comparisons on case-insensitive volumes and binary ordering, with tests |
| E-19 gate observations: the probe message reports a writable root for any non-denied result (`error:*` included) and the raw native probe is not kept; a deferred `workflow publish` is not reconciled with the journal (rerun redispatches the upstream mission); a relative `--publication-authorization` is refused only at publication after a Codex run; the guard accepts an isolated binding without `trustSet` (current writers always add it); a programmatic sandboxed adapter without `viewGeneration` has no pinning; publication happens before the orchestrator's second drift/key check | INT-09Z | Each addressed or explicitly accepted, with tests where behaviour changes |

**Methodological lessons (E-19, capitalized for INT-09Z).** (1) Fix a vulnerability class at its common
cause (here: environment-controlled resolution and final-target-only checks) instead of each reproduced
instance: three successive partial corrections were refused before the class was named. (2) For every
security option, verify availability, then effect on the real session (render and trace); an accepted
flag proved nothing (`--disable multi_agent`). (3) Read security declarations structurally from the
producer's own records, never by scanning text the model can influence. (4) Prefer allowlists for anything
executed outside a sandbox; deny-lists of flags were bypassed twice. (5) Make regression tests
deterministic and host-independent; conditional tests hide gaps. (6) Name every unsandboxed process of a
sandboxed run before designing the boundary.

## Shared Runtime & Framework Integration

Deferred research direction: explore a shared, versioned AEE installation serving
multiple projects, with lightweight project-local configuration and modular
integration with AIDD, other methodologies or no methodology framework. Keep native
execution-harness integration separate from methodology integration.

Objectives are to avoid component duplication, simplify updates and preserve
reproducibility, security and project independence. This is not an approved
implementation architecture or authorization for research or implementation.
The existing project-local installation remains the implemented model.


### INT-09G priority and E dependency checkpoint

G.4.5 — Budget, Time & Owner Control is P0 before daily adoption. It extends the existing
G.4.2/G.4.3 mechanisms; qualification is scoped to its final bound candidate and private
mission evidence. G.4.4 remains blocked and unchanged until a separately qualified
controller and explicit owner-authorized maintenance permit continuation. Its frozen
candidate, unaffected tests and independent reports remain reusable only where applicable;
the two changed paths require targeted regressions and renewed gates.

Owner-reported E checkpoint: E.1–E.6.1 qualified at `86a9140`, documentation `46eabf1`,
Validator PASS, native closed, 77 Python and 146 Node tests PASS; no remote operation,
E.7 not started. The evidence reference is `qualification/int09e6.md` on
`feat/int09e-packaging-release`; that worktree has not been inspected or changed here.
E-20 corrected a fixture that regenerated reset identity, not a demonstrated product
defect or explanation of the G.4.4 provider observation.

Sequence: qualify G.4.5; complete G.4.4 using preserved evidence; prepare controlled
E/G integration; resolve E-18 host-project lifecycle; resume G.1 and subsequent G work;
finish E-19 actual distributed Codex runner qualification; prepare E.7 after dependencies.
E-18 must qualify host-root freeze, declared structural checks, binding, independent
gates and closure through the extracted stable launcher. E-19 reuses unaffected Claude
qualification. Neither is implemented by G.4.5.

Integration proposal, requiring separate owner authorization: create a local convergence
branch from the chosen qualified E checkpoint, apply qualified G commits in dependency
order, and reconcile shared lifecycle/CLI contracts explicitly. Regenerate the distribution
inventory from the combined file set; retain E launcher and extracted-archive behavior.
Review structural-check/root selection and documentation together, then run only affected
regressions plus E-18/E-19 acceptance scenarios and independent gates on one combined
candidate. Extend `integrated_test.py` scenario C there. Do not copy runtime mission
records, claim unchanged gates cover changed code, modify original worktrees or merge
without owner control. Z-13/14 receive the final policy/measurement contracts; known
functional defects remain with their responsible G/E work package.
