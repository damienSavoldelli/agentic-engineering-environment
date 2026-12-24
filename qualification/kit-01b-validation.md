# KIT-01B independent validation

Final verdict: **PASS** for the corrected frozen 94-file candidate. Validation date:
2026-12-24. Manifest SHA-256:
`16d7ee641209f47225d173c320afd32151c93541fd3aad76b20b89fecc2db78b`.

Initial verdict: **BLOCKED** for the original frozen 92-file candidate.
Manifest: `qualification/kit-01b-candidate.json`; SHA-256:
`0fc148747370ac3490141636dd49afff88a65b9b0efc65a6590c23e396f6df47`.

The candidate was independently inspected against the assigned criteria. No
Reviewer report, including previous-cycle reports, was read. No candidate file,
external source repository, native configuration or model setting was changed.
Only this excluded verdict record was written.

## Initial required correction (resolved)

**V1 — Telemetry adoption artifacts are absent from the distributable candidate.**
The unanchored `telemetry/` rule in `.gitignore:22` ignores both
`observability/telemetry/README.md` and
`observability/telemetry/activation.example.json`. Neither appears in the frozen
manifest. Five candidate documents link to the missing README:
`observability/README.md`, `scripts/README.md`, and the installation/configuration,
observability/FinOps and operations guides. The ignored README contains the concrete
helper trust, declaration identity, explicit sidecar, invocation, consent and
recovery instructions; the ignored JSON is its dormant activation template.
These local files cannot establish delivery of the portable opt-in integration.

Evidence: manifest membership inspection; `git check-ignore -v
observability/telemetry/README.md` identifies `.gitignore:22`; direct inspection of
both local files. A read-only manifest-relative Markdown link inventory found the
five missing-target links above. The existing integration link check accepts
`target.exists()` on the working filesystem, allowing ignored local files to mask
this packaging defect. Its recorded PASS therefore does not prove portable links.

Smallest correction: include the intended telemetry documentation/template while
retaining runtime telemetry exclusions; make the packaging check reject links to
unpackaged local files (with explicit closure-record exceptions where necessary).
Then renew the affected targeted packaging evidence, freeze a new manifest and
renew independent gates. Do not remove private telemetry protections wholesale.

## Criterion verdicts

| Criterion | Verdict and inspected evidence |
| --- | --- |
| Existing ORCH-03/04 integrated without rewrite | PASS within recorded integration scope: engine, CLI, export bridge and native-adapter code agree with the documented boundaries and target hashes in `provenance.json`; source-byte comparisons and the single engine instruction adaptation are reused from `kit-01b.md`. No outside source access repeated. |
| Direct, sequential, parallel and hybrid modes; deterministic scheduling, bounds, cancellation, journals and selective evidence resume | PASS within recorded scope: inspected `validatePlan`, scheduler, process termination, strict results, journal replay, dependency/input/output keys, correction invalidation and final evidence validation. Historical 23 simulated and 8 deterministic checks plus both native read-only/resume records are reused from `orchestration.md`; recorded limits remain explicit. |
| Independent Validator/Reviewer on the same candidate | PASS as implemented contract: direct dependency/peer independence validation and identical Deliver `candidateEvidence`; role profiles prohibit peer reports. This validation identifies the exact manifest. Actual peer verdict is deliberately unobserved and must be consolidated by the principal. Hash checks are not immutable filesystem isolation. |
| Core independent of harness and AIDD | PASS: inspected core lifecycle/delegation policies, runner envelope, native adapters and optional AIDD mapping. Framework-free synthetic integration check is reused. |
| Runner-free contracts, four reusable profiles, proportional context/delegation/waits/stopping | PASS: inspected native mission template, generic role contracts, Codex/Claude role templates, native operation and delegation policies. Host limitations and advisory native budgets are stated. |
| Portable OPT policies, native permissions, business authority, human Git and owner-exclusive model/effort | PASS as advisory policies: inspected OPT policy/configuration, AGENTS, native adapters and profile formats. No launcher or enforcement claim is imported; model/effort selection stays with owner. |
| Opt-in telemetry, unknown states and distinct token/quota/time/cost semantics | PASS after V1 resolution below; initially BLOCKED for delivery. Inspected script and candidate observability policy preserve explicit helper/store selection, unknown/ambiguous attribution, supplied counters and resource distinctions. The 3 portability checks and inherited 6 tests/6-of-8 prospective result are reused, without broadening attribution claims. |
| Experimental external RTK/Context Mode, disabled recipes, exact evidence, sensitive-operation exclusions, versioned consultation and no execution/hooks/Gateway | PASS as dormant recipes: inspected both extension READMEs and JSON/TOML templates. Codex is disabled; Claude requires deliberate copy/activation and restrictive permissions. Consultation exposes search/stats; ingestion remains separate. Exact-evidence and version/source checks, exclusions and experimental qualification limits are explicit. |
| Provenance/licensing/public confidentiality | PASS within curated recorded scope: owner authorization is supplied by the mission and documented in provenance/THIRD_PARTY; third-party implementations remain external. Manifest and inspected public artifacts contain curated relative references rather than raw journals/telemetry. Reuse of the targeted public-content scan does not claim comprehensive secret detection. |

## Checks reused and limits

Reused the completed foundation/integration packaging checks, 3 integration tests,
3 telemetry portability tests, syntax checks, source comparisons and targeted
confidentiality/whitespace checks recorded in `kit-01b.md`, plus the scoped evidence
in `orchestration.md`, `opt-telemetry.md` and `extensions.md`. No historical suite,
completed new test, native CLI/LLM, API, installation or external research was rerun.
The additional manifest-link inspection addresses the newly observed packaging gap.

Native permission enforcement, effective model/effort, live AIDD/Claude discovery,
full lifecycle attribution, quota/cost savings, Windows descendant termination and
general extension isolation remain unqualified as already documented. They are not
silently promoted by this verdict. The RTK saved full outcome report is unavailable;
its limited experimental claims are appropriately bounded. Source rights and
historical outcomes are accepted from the authorized supplied records, not freshly
reconstructed from laboratories.

Initial `python3 scripts/candidate.py verify` passed before inspection and after
the initial report: 92 files, the original manifest SHA-256 above. Candidate content
stayed unchanged during that inspection.

## V1 resolution and affected validation renewal

The principal corrected `.gitignore` and `scripts/check-integration.py`, then froze
the corrected candidate. Independent renewed inspection confirmed:

- The manifest now includes both `observability/telemetry/README.md` and
  `observability/telemetry/activation.example.json`. Their actual content supplies
  explicit helper trust, authorization, consent, identity, sidecar and recovery
  instructions, plus a disabled advisory activation record.
- The ignore exceptions admit only these two curated artifacts. Read-only ignore
  probes confirm unreviewed content under that directory, root telemetry runtime
  data, the private sidecar and orchestration journal remain ignored.
- The checker explicitly requires both public artifacts in Git's nonignored file
  inventory and rejects local file links outside that inventory even when they
  exist on disk. This resolves the original false-positive mechanism.
- The renewed passing packaging check and isolated ignored-link regression recorded
  in `kit-01b.md` are reused; no runtime test or historical campaign was repeated.

The engine, native adapter and telemetry script manifest hashes match those inspected
in the initial round. Unchanged criterion inspections and scoped completed checks
above remain applicable. This renewal is limited to the packaging correction; no
peer report was read and no broad audit or outside source inspection was performed.
V1 is resolved with no remaining required correction in this validation scope.

`python3 scripts/candidate.py verify` passed before renewed inspection and after
this report update: 94 files, manifest SHA-256
`16d7ee641209f47225d173c320afd32151c93541fd3aad76b20b89fecc2db78b`.
Only this excluded validation record was edited. Final validation is PASS within
the unchanged qualification limits above; the principal must separately consolidate
the actual independent Reviewer verdict and retain human publication/Git authority.
