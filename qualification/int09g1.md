# INT-09G.1 context engineering candidate evidence

This pre-gate record describes implementation and deterministic checks. Independent
verdicts and native closure are recorded separately after freezing the candidate;
this document does not attest those later events or consume its own closure evidence.

Baseline: `035b6cf6be29879dc90b7c12f6bd94743736d2f3`. Local environment:
Node.js 22.14.0, Python 3.14.0, macOS. No model/API execution is used by the fixtures.

Implemented: explicit bounded UTF-8 inventory with path/hash/size/authority/scope/
applicability/roles/origin; exact duplicate identification retaining every source;
five role contexts; semantics-preserving shared inline bodies; mandatory-instruction
fallback; exact caller-attested session loading; fingerprint-checked subsequent
retrieval; bounded mission-envelope continuity with candidate identity, remaining
work, decision/finding references, full acceptance and stopping criteria, freshness
and mandatory native admission reminder. Independent gate packets exclude author
decisions/reasoning and peer verdicts. Native permissions remain authoritative.

[Measurement results](int09g1-context-measurement.json) are reproducible with
`node scripts/measure-context.mjs`. Each row includes the inventory fingerprint of
explicit repository instruction/input fixtures. Thirty rows cover five roles, three
selections and fallback versus simulated exact loaded proofs. Before/after selection
within a row is identical; role selection is reported separately.

The repeated-instruction fallback selection removes exactly **5,549 UTF-8 bytes** of
redundant inline instructions per role. Every source and its authority/applicability
remains represented. Initial serialized reductions are 32.79–34.30%. Each role then
retrieves 3,238 serialized bytes of candidate input (actual content plus reference
metadata), producing the following complete-delivery results:

| Role | Before bytes | Initial packet bytes | Including retrieval bytes | Reduction including retrieval |
| --- | ---: | ---: | ---: | ---: |
| Orchestrator | 23,054 | 15,146 | 18,384 | 20.26% |
| Executor | 23,759 | 15,909 | 19,147 | 19.41% |
| Explorer | 23,681 | 15,831 | 19,069 | 19.48% |
| Validator | 23,938 | 16,088 | 19,326 | 19.27% |
| Reviewer | 23,864 | 16,014 | 19,252 | 19.33% |

The representative selection without repeated instructions removes no duplicate
bytes. Its initial 12.93–13.96% reduction defers input retrieval; complete delivery
is larger than the inline baseline. The minimal one-instruction fallback grows by
433 serialized bytes. Optimization therefore has measurable overhead and does not
guarantee smaller packets. Loaded-proof fixture rows are simulated and do not establish
native loading or native repeated-loading savings.

One local `--timings` observation measured inventory at 0.167–0.698 ms and packet
preparation at 0.005–0.084 ms. Retrieval across all rows was 0.000–0.248 ms, including
rows with no retrieval. These are bounded-operation wall times with cache/scheduling
noise, not portable performance claims. Each distinct input is read once for content
and once through the existing evidence snapshot. Host preparation and repeated native
instruction loading are unknown. No token, exclusive mission-consumption or subscription
quota savings are inferred. Optional native telemetry was not activated.

Targeted command:

```sh
node --test tests/context-engineering.test.mjs tests/mission-contract.test.mjs tests/harness-rules-services.test.mjs tests/execution-evidence.test.mjs
```

The G.1 suite covers deterministic explicit selection, duplicate semantics across
authority/scope/applicability/roles, all five roles, mandatory fallback, exact loaded
proof identity/hash/session, cross-session refusal, peer/author filtering, bounded
retrieval and handoffs, expiry/future/tampering/drift, unsafe paths/symlinks, invalid
UTF-8/markers, byte bounds, BOM preservation, deterministic measurements and negative
reductions. Existing contract/rules/evidence regressions exercise reused interfaces.
The recorded targeted run passed all 31 tests. Applicable distribution and scoped
integration checks passed, as did `git diff --check`.
Mandatory structural checks use the unchanged `scripts/check-applicable.py` and the
native freeze; distribution inventory includes every new public file.

Shared interfaces: additive `core/services/context.mjs` and
`scripts/measure-context.mjs`; [usage and contracts](../docs/context-engineering.md).
Existing rules, mission/evidence contracts, role profiles, measurement services and
native lifecycle schemas are unchanged. G.3 evidence applicability, selective
invalidation and quality gate optimization remain independently owned. G.4 governance
and historical worktrees/evidence remain unchanged; their qualified baseline evidence
is reused within its unchanged scope.

Limitations: explicit source classification and loading attestations are trusted
caller inputs; omitted obligations and misleading free text cannot be detected.
Global harness instructions are never copied. Input artifacts still require retrieval
with the instruction fallback. Fingerprints detect drift but do not authenticate an
author. Packet boundaries do not isolate the filesystem. UTF-8 only; no automatic
native harness registration, session reset, new manager or optional integration.
