# INT-07C/D — Operational corrections and progressive adoption

Status: AEE contract/guidance delivery; native telemetry recovery and operational
qualification remain blocked. Baseline AEE `020a2a9e91e11398f6c3cfed2eccb3882b1ddf57`.
Date: 2026-12-26. Branch: `feat/int07-operational-adoption`.

## Scope and evidence reuse

The supplied mission is the Frame: C1 diagnose native telemetry read-only, C2
correct mission entry, C3 qualify only affected contracts, D prepare progressive
global/local adoption. No adopting-project mutation, global native configuration
change, new dependency, paid API, model/effort override or external-lab visit is
authorized or performed. Human merge authority remains separate.

Reuse INT-01–INT-06 and [OPT](opt-telemetry.md), [extensions](extensions.md),
[orchestration](orchestration.md) and [INT-06E](int06e.md) evidence within their
original scopes. Prior positive/negative findings are unchanged. The adopting
project's B2.4 remains NO-GO at its supplied checkpoint; no B2.5 authorization.

## C1 — Established telemetry findings

Local read-only diagnosis inspected only relevant native configuration, consent,
ingestion utilities and bounded telemetry metadata. No raw telemetry, personal
paths, session identities, clone identity values or private configuration are
published here. Native CLI: `@ai-driven-dev/cli` 5.9.0; observed Codex: 0.180.0.

| Layer | Established finding | Ownership |
| --- | --- | --- |
| Installation | Native CLI, helpers and project hook configuration exist | External AIDD installation |
| Activation | Project registers native ingestion only on `SessionStart`; invocation for the specific mission is not proven | Native AIDD hook/project configuration |
| Consent | Native pure helper decision grants consent; log undamaged, clone identity matches, no stale intervals | Native AIDD/project consent |
| Usage emission | Nine valid `token_usage_record` events currently available for the observed mission | Codex; no demonstrated format failure |
| Ingestion | Saved cursor precedes all nine usage events; consumed prefix has zero such events | Native AIDD incremental ingestion/scheduling |
| Ledger | Current daily partition absent, historical partitions present | Native AIDD storage; unavailable is not zero |
| Attribution | A prospective AEE declaration cannot create missing native usage rows | AEE downstream enrichment |

The established proximate cause is stale ingestion relative to emitted usage.
Session-start-only scheduling does not capture later current-session usage until a
subsequent ingestion. The hook launches ingestion detached and silences failures,
so configuration presence is not proof of successful invocation. Cursor evidence
establishes earlier progress, not the responsible process or its exit status.
No current filesystem or consent failure, Codex parser incompatibility, or AEE
collector defect was demonstrated. A historically reported sandbox `chmod` failure
is retained as history and is not assigned as the current cause.

Sanitized inspected source references (external code is not redistributed):

- Project `.codex/hooks.json`, `SessionStart`; native hook
  `.codex/hooks/aidd-telemetry/ledger.cjs:10–31`, guarded detached ingest and silent exit.
- Native helper `lib/consent.cjs`: `parseConsentLog`, `identityFromStat`,
  `decideConsent`, used without the consent-closing side effect.
- Installed AIDD 5.9.0 `dist/cli.js`: `IngestUsage.keep/savePositions`
  (incremental cursor), `decodeCodexLine/decodeObject/decodeCall`
  (`token_usage_record`), `declaringSessionOf` (native declaration reads
  `CLAUDE_CODE_SESSION_ID`, a separate Codex attribution limitation).

Exact corrective action: the owner runs the existing native command from the
consented adopting-project checkout **after usage has been recorded**:

```sh
aidd telemetry ingest --quiet
```

Use the normal owner terminal, record exit status, then verify the resolved UTC
daily partition and interval contain native rows before running AEE's existing
read-only report. This writes native private telemetry storage and exceeds this
mission's read-only adopting-project authorization; it was not run. If it fails,
retain the error privately and diagnose through native AIDD rather than granting
consent, resetting cursors or bypassing sandbox controls. No current sandbox
failure is asserted. For repeated capture, use an explicitly authorized native
post-usage ingestion step; changing hook scheduling belongs to native AIDD/project
configuration and is not silently implemented by AEE.

The AEE-side correction is guidance: distinguish all six layers and record missing
collection before reporting attribution. No competing collector or native patch
is justified. AEE's own checkout currently has neither local telemetry consent nor
a project telemetry-hook directory. No declaration or ingestion was attempted for
this mission. Native task declarations do not establish Codex task attribution;
retain AEE's actual-thread prospective declaration when supported and authorized.
Earlier usage remains unattributed; do not backdate the late declaration.

## C2/D — Delivered behavior and adoption boundary

The [native contract](../templates/missions/native.md) now checks known blockers
before exploration/delegation, distinguishes selected telemetry prerequisites,
records entry declaration or unavailability, bounds reads, reuses accepted decisions
and unchanged evidence, and stops dependent work early. Applicable independent
Validator/Reviewer controls remain mandatory. These are native/manual obligations,
not a new runtime enforcement engine. Selected native AIDD instructions are reused,
not copied into a second workflow.

The [adoption guide](../docs/guides/native-adoption.md) reuses the INT-06E lifecycle
for both harnesses. It provides explicit global sidecar installation, minimal
reviewed native references, complete project-local selection/override files,
source-preserving migration, activation, update, rollback, deactivation and layered
diagnostics. Installed/configured/activated/operationally qualified are distinct.
Global selections never implicitly override local choices. Native permissions and
human authorization prevail. No actual global native file or PEA file was changed.
Claude Code operational compatibility is not demonstrated by these procedures.
RTK/Context Mode remain optional/off; Paseo inactive/fail-closed; Effect experimental.

## C3 — Targeted checks

Environment: Darwin arm64, Python 3.14.0, Node 22.14.0. No native session launch or
optional dependency is needed for this documentary/contract correction.

Author checks passed:

```sh
python3 scripts/check-foundation.py
python3 scripts/check-integration.py
python3 scripts/check-distribution.py
git diff --check
```

Results: 50 required artifacts/230 foundation links; 144 artifacts/346 integration
links/19 JSON-TOML files with unchanged provenance and dormant/model invariants;
140 exact public distribution files with valid local links and dormant defaults;
no whitespace errors. A targeted scan/manual review of changed public content found
no personal paths, raw telemetry, credentials or session identifiers; this is not
exhaustive secret detection.

A temporary standard-library Python driver exercised 28 actual offline CLI
operations, 14 for each of the Codex and Claude Code sidecar selections. In each
isolated root: global install dry-run/install/validate; project migration
dry-run/install; local native/AIDD selection update dry-run/update/validate/status;
global update dry-run/update; project rollback dry-run/rollback/validate. Assertions
checked dry-runs create no sidecar or selection change, project overrides leave
global selection unchanged, rollback restores the old selection, synthetic native
instruction/settings bytes remain intact, telemetry/RTK/Context Mode remain false,
no dependency directory appears, and the distributed contract puts the entry gate
before execution while retaining stop rules and independent controls. Temporary
roots were removed. This validates documented command composition and distribution,
not actual native instruction discovery, AIDD execution or live mission behavior.

Manual entry-contract walkthrough: a known unresolved prerequisite returns its
blocker/action before exploration; missing telemetry permits only independent
authorized work and cannot pass telemetry qualification. This is a document
inspection, not a measured runtime test or proof of enforcement.

Independent gates inspect the frozen delivery commit; closure records their exact
candidate and verdicts separately from these author checks.
The INT-06E 17-case suite and other historical runtime suites are reused, not rerun.
No new runtime behavior or complete native development workflow is qualified here.

## Operational observations and remaining acceptance

The supplied first-real-mission observations are retained separately from KIT-02B:

| Observation | Reported value |
| --- | --- |
| Harness/model/effort | Codex 0.180.0, GPT-6.1 Sol Medium; observed, not selected here |
| Five-hour quota | 99% → 97% |
| Weekly quota | 77% → 77% |
| Context | 44.8K → 61.5K |
| Assessment duration | Approximately 87 seconds, excluding final report |
| Child launches / tests rerun / implementation changes | 0 / 0 / 0 |
| Evidence reuse | 85 existing cases, within recorded scope |
| Outcome | Correct stop on unresolved operational prerequisites |
| Limitations | Late prospective declaration, absent daily ledger, broad reads with truncation/rereads; no demonstrated quota savings |

These are owner-supplied operational observations, not comparable optimization
measurements or fresh verification. This INT-07C/D mission uses one diagnostic
agent and two independent gates; current mission token/quota costs are unavailable.
Coordination itself consumes subscription/context; no saving is inferred.

Remaining INT-07 acceptance: native post-usage ingestion and verified daily rows;
reliable response-to-mission/execution/agent correlation with unknowns preserved;
entry-gate behavior in a representative real mission; complete authorized native
development and programmatic missions; actual Claude Code/AIDD operational evidence;
and comparable quality/time/quota measurements. All INT-06 security/lifecycle/Effect
reservations remain within their recorded scopes. This mission starts no successor.

## Independent closure — scoped delivery passed

Both fresh-context gates inspected delivery commit
`3bcbbcf91b8f353cc18cb170fc9470a915a203e7`; its `git archive` SHA-256 is
`10884b64981ae751b15852bd05dab449be2c15ff71d4998f75f9c03d5af6ada0`.
This closure appends verdict metadata only; it is not part of the reviewed delivery
and changes no contract, procedure, diagnosis or acceptance criterion.

| Independent gate | Verdict and evidence | Limits |
| --- | --- | --- |
| Validator | PASS C1, C2, C3 and D at scoped delivery; reproduced archive identity, structural/distribution/whitespace checks and 28 temporary-root CLI operations; no required corrections | C1 observations reused from sanitized evidence; no private telemetry reread or live qualification |
| Reviewer | PASS; no findings; inspected frozen diff, contracts and lifecycle implementation; passed structural/distribution/whitespace checks; bounded source/metadata reads confirmed SessionStart-only ingestion, consent, nine events after cursor, absent partition and native corrective command | No ingestion, recovery, live native mission or Claude operational qualification |

Neither gate read its peer report; neither changed files. Fresh contexts reduce
inherited reasoning but share filesystem/tool access; no permission isolation is
claimed. Both inspected the same frozen candidate. No correction cycle was needed.
Final closure metadata received author whitespace/confidentiality review only;
the independent verdicts apply to the identified delivery, not to their own summary.

Observed coordination: three child-agent launches (one read-only diagnosis and
two independent gates), one diagnostic locator follow-up, two gates run in parallel.
The Validator repeated the targeted 28-operation exercise for independence; the
Reviewer reused that exercise and checked relevant sources. No historical runtime
suite was rerun. Current mission token/quota snapshots and attributable usage are
unavailable; no measured coordination saving, quota saving or duration claim follows.
Git publication is authorized on this feature branch; merge remains human-controlled.
