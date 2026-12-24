# KIT-01B integration evidence

Status: Complete within the documented qualification scope; ready for KIT-01C. No commit, push, PR,
remote operation or KIT-01C work is authorized in this mission.

## Candidate, provenance and rights

Local `feat/component-integration` started from synchronized local main
`f4634e9` (matching the existing local origin/main ref; no fetch/pull). No model or
reasoning effort was selected or changed. Selected original engineering assets
are redistributed under the owner's explicit Apache-2.0 authorization. The existing
license is unchanged. [Provenance](provenance.json) pins source/target hashes,
revisions where available, transformations and external dependency treatment.

ORCH source has no committed revision; exact working files are authoritative.
Pea-tracker source revision is `8e597120b9606f48adac8919bd353cd8673d40c6`;
RTK lab `99b459e0a400db3864f58269106fe2ce5c2124c9`; Context Mode lab
`21d9811215ca881029cc86310cd7b3aef1cec4e2` plus selected working-file hashes.
No financial data, credentials, personal configuration, raw sessions/telemetry,
runtime databases, private allowlists or privileged installation were copied.
No third-party implementation is bundled. External dependency licenses remain theirs.

## Delivered and reused evidence

- ORCH-03/04 engine, native Codex/Claude adapters, direct/sequential/parallel/hybrid
  plans, deterministic transitions, bounded concurrency/time/corrections, cancellation,
  journals, evidence-based resume and selective invalidation. The engine's only
  text change removes unconditional AIDD wording; adapters/CLI are byte-identical.
- Runner-free native contracts; Explorer/Executor/Validator/Reviewer profiles,
  minimal context, conditional inheritance/rereading, event-driven waits where
  available and consolidated closure. Models/effort are owner-exclusive.
- Optional external AIDD Frame / Deliver / Check mapping and synthetic example,
  retaining independent Validator and Reviewer on identical candidate hashes.
- Portable advisory OPT policies and dormant configuration templates. Native controls,
  technical/business authorization separation and human Git authority preserved.
- Optional telemetry attribution with explicit external helper trust/private sidecar,
  unchanged attribution algorithm and unknown/ambiguous states preserved.
- RTK/Context Mode external, experimental and separately dormant. Exact RTK recall,
  sensitive-operation exclusions, versioned local indexing, consultation-only tools,
  private storage and no automatic hooks/Gateway/arbitrary execution exposure.

Reused without rerun: [ORCH](orchestration.md) records 23 simulated tests,
8 deterministic tests and both successful read-only native adapter/resume qualifications;
[OPT/telemetry](opt-telemetry.md) records existing governance observations, 6 synthetic
tests and prospective 6/8 attributed calls with 2 earlier calls correctly unknown;
[extensions](extensions.md) records scoped RTK policy/test-source and saved Context
Mode probe observations. A complete saved RTK outcome report was not located in the
targeted scope; no blanket RTK filter pass is asserted. Historical raw records stay
in source repositories and are not republished.

## New targeted checks

Environment: Node.js 22.14.0, Python 3.14.0, Darwin arm64, 2026-12-24.
No native CLI/model sessions, ingestion, API calls or prior lab suites were run.

| Check | Result and scope |
| --- | --- |
| `python3 scripts/check-foundation.py` | PASS: 50 required foundation artifacts, 135 local file links, license, concise entry points, no workflow files; recorded before final evidence closure |
| `python3 scripts/check-integration.py` | PASS: 93 artifacts, 158 local Markdown links, 14 JSON/TOML files, target provenance hashes and dormant-extension/model invariants at packaging checkpoint |
| `node --test tests/integration.test.mjs` | 3 passed: relocated export bridge/portable plan, synthetic adapted plan gates plus unchanged packaged resume, framework-free mission envelope |
| `node --test observability/test/portability.test.cjs` | 3 passed: explicit sidecar, external helper boundary, read-only packaging/counters/unknown attribution; see opt-telemetry record |
| `node --check` on imported engine, CLI and native-adapter module; Python AST parse | PASS: syntax only |
| Direct byte/text comparisons against selected source | PASS: exact CLI/adapters; engine differs by the single documented instruction sentence |
| Read-only selected-source SHA-256 comparison | PASS: 28 selected source files unchanged at packaging checkpoint |
| Targeted public-content scan of 93 artifacts and ignore probes | PASS: no concrete personal paths/credential markers; private journal/demo/sidecar paths ignored; not comprehensive secret detection |
| `git diff --check` | PASS: tracked diff whitespace |

## Independent controls and limitations

The stable integration candidate is frozen by `scripts/candidate.py`. Its
manifest includes all non-ignored repository files except its own manifest and
these explicit closure/verdict records, to avoid self-reference. Validator and
Reviewer inspect that same candidate independently with fresh contexts and no peer
report. This closure record is not a substitute for their actual candidate inspection.

Native permission enforcement, effective model/effort verification, Claude AIDD
discovery and native end-to-end AIDD execution remain incomplete. Shared-workspace
candidate hashes are integrity checks at verification points, not immutable access
isolation. Attribution is partial; no full child lifecycle inference, causal quota
savings, invoice-cost or human-supervision measurement is established. Executable
runner time/concurrency/correction/output limits are distinct from advisory token,
quota, API-cost and human-time policies. Windows descendant cancellation and other
platforms remain unqualified. RTK and Context Mode remain experimental.

No new framework research, paid usage, global configuration, privileged installation,
source edit, remote operation, commit, push, PR or native nested LLM qualification.
Independent controls below passed. Ready for KIT-01C; KIT-01C not started.

## Packaging correction and renewed controls

Initial independent Validator and Reviewer both found that the foundation's broad
`telemetry/` ignore rule excluded the public telemetry guide/activation template.
The original 92-file candidate was blocked. The correction explicitly includes
only those two curated public artifacts while keeping uncurated telemetry and
runtime state ignored. The integration checker now requires public-artifact
membership and rejects local links to existing but ignored files.

Affected checks only were renewed:

- `python3 scripts/check-integration.py`: PASS at the correction checkpoint,
  98 artifacts, 161 local file links, 16 JSON/TOML files, provenance and opt-in invariants.
- Ignore probes: both public telemetry artifacts visible; uncurated telemetry,
  journal and private attribution sidecar still ignored.
- Isolated synthetic packaging regression: an existing ignored Markdown target
  linked from README is rejected, with no native execution or laboratory access.
- `git diff --check`: PASS. Runtime and telemetry implementations did not change;
  their previously completed packaging tests were reused rather than rerun.

Renewed manifest `kit-01b-candidate.json`: 94 files, SHA-256
`16d7ee641209f47225d173c320afd32151c93541fd3aad76b20b89fecc2db78b`.
The same four explicit manifest/closure/verdict exclusions apply. Both independent
controls renewed their affected inspection against this exact candidate and passed.
Initial blocked findings and resolution are retained in the final records.

## Final independent gates and handoff

- [Validator](kit-01b-validation.md): PASS on the 94-file candidate, manifest SHA-256
  `16d7ee641209f47225d173c320afd32151c93541fd3aad76b20b89fecc2db78b`.
- [Reviewer](kit-01b-review.md): PASS on the identical candidate, no remaining
  actionable findings within the recorded scope.
- Both used fresh independent contexts, inspected the actual candidate, read no
  peer report and verified unchanged manifest content before/after. Unchanged
  runtime checks were reused; only the affected packaging control was renewed.
- Final targeted public-content scan covered 98 distributable artifacts, and the
  original license plus all 28 selected-source integrity hashes remained unchanged.
  Source repositories were read-only throughout; pre-existing untracked lab assets
  were neither imported wholesale nor altered. No clean-source-tree claim is made.

The manifest excludes only its own bytes and the named closure/verdict records.
This final closure consolidates evidence without altering the frozen implementation,
contracts or public guides. Human review/publication remains separately controlled.
KIT-01B stops here; no commit, push, PR, remote setting change or KIT-01C execution.
