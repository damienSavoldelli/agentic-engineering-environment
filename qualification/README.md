# Qualification evidence

- [KIT-01A](kit-01a.md): historical foundation structural checks.
- [KIT-01B](kit-01b.md): integration checks, independent controls and limitations.
- KIT-01C (`qualification/kit-01c.md`): historical deterministic
  installation/distribution evidence; closure record excluded from distribution.
- [KIT-02A–C](#kit-02-initial-real-world-adoption): first adoption, partial behavioral
  qualification and local documentary consolidation.
- [ORCH reuse](orchestration.md): 23 simulated tests, 8 deterministic tests and both
  native read-only adapter qualifications; no reruns.
- [OPT/telemetry](opt-telemetry.md): portable policy, prospective partial attribution
  and new packaging-only tests.
- [Experimental extensions](extensions.md): scoped RTK/Context Mode observations.
- [INT-06B.3](int06b3.md): local session lifecycle, reconciliation and runner restart guard.
- [INT-06D](int06d.md): optional synthetic Effect workflow, durable state and reconciled recovery.
- [Provenance](provenance.json): source hashes/revisions, authorization and transformations.

Only curated summaries are tracked. A pass establishes its stated scope, not runtime,
security, performance or global interoperability maturity. Raw journals, telemetry,
local/session identifiers and runtime databases remain private. Independent gates
must inspect the same frozen candidate; author self-check is not independent review.

## KIT-02: Initial real-world adoption

KIT-02C checkpoint: 2026-12-24. Version `0.1.0-rc.1` remains an unpublished
development release candidate. First adoption is demonstrated within the scopes
reported below; real-world behavioral qualification is partial.

Source: the supplied KIT-02A/KIT-02B mission handoff, consolidated here without
repeating qualification or inspecting the private adopting project. These are
curated summaries of prior outcomes, not new independent verification. Project
identity, domain, paths, operational prerequisites and session details are omitted.

### Demonstrated results reported by KIT-02A/KIT-02B

| Stage | Established outcome | Qualification boundary |
| --- | --- | --- |
| KIT-02A | Local installation, dry-run, validation and status succeeded | First real-world local adoption; no broader platform or production claim |
| KIT-02A | Native Codex and AIDD configurations, permissions, hooks and existing telemetry were preserved; no duplicated active orchestration or telemetry mechanisms | Preservation in the adopting environment; no new native security qualification |
| KIT-02B | Mission contracts, context policies, proportional delegation, evidence reuse and stopping conditions were exercised | Partial real-world behavioral qualification |
| KIT-02B | Two independent Validator/Reviewer agents passed the corrected documentary candidate | Prior candidate only; no fresh independent review of KIT-02C |
| KIT-02B | 85 existing test cases were reused without rerunning them | Evidence reuse; no new test executions or broader qualification |
| KIT-02B | Engineering implementation stopped because project-specific operational prerequisites remained unresolved | Stopping conditions exercised; no complete software development mission |

No artificial development or qualification task was created. Native harness
preservation and methodology-policy use do not establish effective AIDD skill
execution or a complete native/programmatic development workflow.

### Reported resource observations

Reported environment: Codex `0.180.0`, GPT-6.1 Sol, medium reasoning effort.
These describe KIT-02B observations, not a model or effort selection for KIT-02C.

| KIT-02B observation window | Initial reading | Final reading |
| --- | --- | --- |
| 5-hour quota | 87% | 78% |
| Weekly quota | 98% | 97% |
| Context | 45.9K | 88.7K |

Approximately 15 minutes elapsed between measurements. These readings are reported
observations only. No causal resource savings were demonstrated; reliable
mission-level telemetry attribution remained unavailable. No comparative efficiency
conclusion follows from this window.

### Evidence reuse and remaining qualification

[KIT-01A](kit-01a.md), [KIT-01B](kit-01b.md), KIT-01C (`qualification/kit-01c.md`) and the
KIT-02A/KIT-02B handoff above are reused within their original scopes. Historical
records and candidate fingerprints are unchanged; no historical tests were rerun.

Still to qualify:

- A complete real-world software development mission using native orchestration.
- Effective AIDD skill execution.
- A real-world programmatic orchestration mission.
- Reliable mission and agent telemetry attribution.
- Comparative efficiency, including any causal resource savings.

Existing [native security and runtime limitations](../docs/compatibility.md) remain
applicable. These are remaining qualifications, not newly authorized missions.
The deferred [Shared Runtime & Framework Integration](../ROADMAP.md#shared-runtime--framework-integration)
direction is research only; no implementation architecture has been approved.

### KIT-02C checkpoint scope

Documentation-only consolidation: qualification summaries, roadmap and related
public documentation. Checks are limited to documentation structure, local links,
staged diff/whitespace and targeted confidentiality review. They do not renew
runtime qualification or the prior independent verdicts. No implementation, release
status, native/global configuration or telemetry mechanism is changed.

Documentary self-checks passed: `python3 scripts/check-foundation.py` (50 required
artifacts, 149 local file links), targeted checks of all six changed Markdown files
(39 local links/anchors and packaged targets, final newlines, unchanged release
version), and a personal-path/private-key/token/session-marker scan plus manual
content review. Confidentiality checking is targeted, not exhaustive secret detection.
