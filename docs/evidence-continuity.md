# Technical evidence continuity

`createEvidenceHandoff` and `verifyEvidenceHandoff` in
[the continuity module](../core/evidence-handoff.mjs) bind a selected technical
manifest to explicit source and target mission/candidate identities. The receipt
records its creation time prospectively, the source manifest fingerprint, exact
technical evidence and an acyclic declared lineage. An optional preceding receipt
must bind the next source candidate. Missing predecessors, changed manifests or
foreign targets refuse verification. The existing G3 planner resolves current
input hashes, watched changes, environment and clock; a receipt alone cannot make
old evidence applicable. Structural controls remain mandatory.

Only test, check and structural evidence is carried. Review, gate, acceptance and
unknown evidence payloads cannot be selected. Admissions, budget decisions and
independent qualifications are never transferred. Content digests establish
identity, not authenticity. The source mission association is explicitly declared
by the caller, not retroactively reconstructed from a native journal. Preserve the
original source manifest and all receipts; never rewrite source history.

Call the API with a source manifest, distinct `sourceMission` and `targetMission`,
a full `targetCandidate` commit, `evidenceIds`, a bounded `reason`, and optional
`previous`. Verification requires the original source manifest, exact target and
fresh G3 observations (`files` and `changes` maps, `environment`, and `now`).
A result of `verified` describes receipt integrity; inspect its `plan` before
reusing any evidence. No result grants execution or closes a mission.


For multi-hop verification, pass the immediate `previous` receipt and all remaining
`ancestors` through the root; missing or fabricated ancestor references refuse.
Lineages are bounded to 100 missions. These are integrity links, not retrospective
native attestations. Source risks are preserved in current G3 planning; additional
`currentRisks` may tighten applicability, while conflicting risk IDs refuse. A receipt
cannot remove a risk to make affected evidence reusable.
