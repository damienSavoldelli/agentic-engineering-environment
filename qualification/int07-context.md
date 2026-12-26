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
