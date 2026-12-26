# INT-07 context and mission contract optimization

Status: implemented and locally checked; no native model session, benchmark or quota
measurement was run for this change.

## Changes

- `core/mission-contract.mjs` builds the runner prompt deterministically. The mission
  projection keeps `id`, `prompt`, `acceptance`, `outputs`; `inputs`/`dependsOn` are
  carried once by `inputEvidence`/`dependencyResults`; harness fields (`adapter`,
  backend, Paseo configuration) stay out of the prompt. Dependency results send
  status, summary and path + SHA-256 evidence once; a check references the candidate
  as `candidateEvidence` instead of repeating it. Empty `correctionFeedback` is
  omitted. The result schema is embedded only when not enforced by the native Codex
  (`--output-schema`) or Claude (`--json-schema`) CLI adapter; injected adapters and
  Paseo still receive it. Mission keys, journals and reuse are unchanged.
- Runner instructions are preserved and add the Git attribution rule.
- Shared role rules are stated once in [agents/README.md](../agents/README.md#shared-role-rules)
  and referenced by each profile. Self-contained Codex/Claude harness profiles keep
  embedded rules and gain the Git attribution rule.
- [Delegation policy](../core/policies/delegation.md): reference shared instructions,
  no AEE/AIDD/native duplication, evidence references, and targeted session reuse
  that never reuses an author session for an independent check.
- [Native mission template](../templates/missions/native.md): budget/session reuse/stop
  and evidence-reference fields.

## Measurement

`node scripts/measure-contracts.mjs` (deterministic; output SHA-256
`e88ca3a655a3eaa496e46dd1265970d2d341e36a03eac5c189ea22aaa7457d9a` on two runs)
serializes the packaged [AIDD example](../examples/component-integration/aidd.json)
with synthetic fixed hashes/summaries. The baseline is the e077b72 envelope shape.

| Envelope (4 scenarios) | Before bytes | After bytes | Reduction |
|---|---:|---:|---:|
| Native Codex/Claude | 12,254 | 10,271 | 16.2% |
| Paseo (schema embedded) | 12,254 | 11,119 | 9.3% |

Per scenario (native): deliver 2,648 → 2,225; validator 3,278 → 2,708; reviewer
3,274 → 2,705; correction deliver 3,054 → 2,633. Content is ASCII, so characters
equal bytes. Figures include the added attribution instruction (+117 bytes each).

Profiles (`wc -c`): the four role profiles plus README fall from 4,066 to 3,267
bytes (19.7%). A single role read with the README rises from 1,541 to 1,816 bytes
(executor), mainly the new mandatory attribution rule. Harness profiles grow by
119 bytes each for the same rule.

Tokens were not measured: no tokenizer or model session was used. Existing
[INT-07 readiness](int07-readiness.md) and [INT-07C/D](int07cd.md) evidence is reused
unchanged. Prompt size reductions do not establish subscription quota savings.

## Checks and limitations

Targeted Node tests, `scripts/check-integration.py`, `check-foundation.py` and
`check-applicable.py`; one independent reviewer. Native telemetry was not collected:
the supported AIDD binding reports no Claude Code session in the inspected version.
The programmatic runner keeps fresh sessions (no resume). Native session reuse is a
policy instruction, not an enforced mechanism.

## Optimization increment (baseline 8082c82)

Status: implemented and locally checked; no native model session or tokenizer used.

- [Delegation policy](../core/policies/delegation.md) sections name their readers.
  [Shared role rules](../agents/README.md#shared-role-rules) send roles only to the
  sections addressed to them; the principal still applies the whole policy.
- New instruction-layer rule separates global (harness-loaded, never copied), project
  (`AGENTS.md`, entry points, relevant component docs) and mission (mission-specific
  facts plus mandatory restrictions the executor may not load). A narrower layer may
  restrict, never relax; conflicts resolve to the more restrictive instruction.
- Runner check envelopes (`aee-mission/3`) reference the candidate by evidence only and
  withhold the author's summary: less context and no author self-report in independent
  checks. Correction feedback and non-candidate dependencies are unchanged.
- Evidence reuse: [provenance record](int07-optimization-provenance.json) chains the
  policy hash; earlier figures and RTK/Context Mode records are reused, not reopened.

`node scripts/measure-contracts.mjs` (deterministic, output SHA-256
`cb0379a0236afd401594deecf700f85870050cda259b484d2daa55854badb8f3` on two runs):

| Measure (bytes) | Previous | Current | Reduction |
|---|---:|---:|---:|
| Native envelopes, 4 scenarios | 10,271 | 10,039 | 2.3% |
| Paseo envelopes, 4 scenarios | 11,119 | 10,887 | 2.1% |
| Validator/Reviewer native envelope | 2,708 / 2,705 | 2,592 / 2,589 | 4.3% |
| Policy read by Explorer/Executor | 2,702 (whole file) | 1,420 | 47.4% |
| Policy read by Validator/Reviewer | 2,702 (whole file) | 1,943 | 28.1% |

Versus the legacy envelope, native totals fall 18.1% (12,254 → 10,039). The policy
file grows to 3,756 bytes for the principal (headings and layer rule). Previous policy
size is `wc -c` at 8082c82; current per-role sizes are computed by the script. Bytes
are serialized size only: tokens and subscription quota were not measured, and no
quota saving is claimed. Role section scoping is an instruction, not an enforced read limit.
The policy rows above are incremental: delegation policy bytes only (denominator
2,702). Every role also reads `agents/README.md`, which grows 289 bytes (1,399 →
1,688). Full net role reading, policy plus role rules (denominator 4,101): 24.2% less
for Explorer/Executor (4,101 → 3,108) and 11.5% less for Validator/Reviewer
(4,101 → 3,631).
