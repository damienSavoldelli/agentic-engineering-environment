# KIT-01B independent review

Final verdict: **PASS** for the renewed candidate below. Initial R1 is resolved;
no unresolved required changes or additional actionable findings in the scoped review.

Final candidate: `qualification/kit-01b-candidate.json`, SHA-256
`16d7ee641209f47225d173c320afd32151c93541fd3aad76b20b89fecc2db78b`,
94 files. Read-only manifest verification passed before and after the renewed
packaging review. The unchanged covered implementation inspection is reused.

Initial verdict: **BLOCKED** for the historical candidate: `qualification/kit-01b-candidate.json`, SHA-256
`0fc148747370ac3490141636dd49afff88a65b9b0efc65a6590c23e396f6df47`,
92 files. Read-only `python3 scripts/candidate.py verify` passed before inspection
and after writing this excluded verdict record, with the same digest and file count.

## Initial finding R1 — public telemetry artifacts excluded from distribution

Priority: P2. `.gitignore:22` contains the unanchored directory pattern `telemetry/`.
It ignores `observability/telemetry/README.md` and
`observability/telemetry/activation.example.json`; neither occurs in the frozen
manifest or the tracked-file listing. `git check-ignore -v` attributes both paths
to that exact rule. The files exist only as ignored workspace content.

`observability/README.md:7` and `docs/guides/observability-finops.md:3` link to that
README. Its declaration/report usage, explicit helper trust and private-sidecar
instructions, plus its linked dormant activation record, would be absent from a
clean checkout/distribution. Thus the current optional telemetry integration is
incompletely packaged despite passing local link checks.

Minimum correction: preserve private runtime ignores while explicitly admitting
these two public documentation/template files, or relocate the public files and
update their links. Include the intended artifacts in a renewed candidate. Verify
repository-local links target packaged candidate artifacts, rather than merely
files present on disk, so ignored residue cannot satisfy packaging checks. Renew
affected independent controls after the candidate changes.

## R1 resolution and affected renewed inspection

R1 is resolved in final candidate `16d7ee641209f47225d173c320afd32151c93541fd3aad76b20b89fecc2db78b`.
The appended `.gitignore` exception opens the public directory, immediately ignores
its contents, and admits only `README.md` and `activation.example.json`. Both files
are now manifest members. Independently repeated read-only membership/ignore probes
confirmed both public artifacts are visible while representative unreviewed content,
nested private content, root telemetry, journal and attribution sidecar paths remain
ignored. No private runtime data was opened.

Inspected the actual amended `scripts/check-integration.py`: it requires both public
artifacts in the Git inventory and rejects existing local file-link targets outside
that inventory. This closes the original filesystem-residue gap. Inspected both newly
packaged public artifacts: the guide documents external helper trust, native consent,
explicit prospective declaration/private sidecar and read-only report semantics; the
activation template is disabled and advisory. The content adds no automatic activation,
new dependency, global setting or paid operation.

Reused the affected packaging check and isolated ignored-link regression results
recorded in `qualification/kit-01b.md`; did not repeat runtime tests or laboratory
campaigns. The renewed scope is the ignore/checker/public-documentation delta only.
No peer report was read. Initial inspection and retained limitations follow.

## Inspection and evidence

Inspected the actual programmatic engine/CLI/export bridge, native adapters,
portable synthetic AIDD plan and inputs, generic/native role profiles, direct
native contracts, shared lifecycle/delegation policies, telemetry implementation
and portability tests, dormant RTK/Context Mode recipes/templates, relevant public
entry points, ignore rules, candidate/integration check scripts and licensing/
provenance records. No source laboratories or private configuration were accessed.
No Validator report, including any previous-cycle report, was read.

The native adapter and CLI target hashes equal their source hashes in provenance;
the recorded engine source/target difference is confined to the stated generic
methodology instruction. Source files were not re-opened: exact original-byte
comparison and prior tests are reused from the recorded integration evidence.
The relocated export bridge resolves to the harness module. Generic core policies
remain independent of harness and AIDD. The adapted plan declares curated linked
inputs, supplies both independent checks the Deliver candidate, forbids peer-report
reads, and bounds correction. Native/manual operation requires no runner.

Optional external helper execution is explicit; attribution keeps unknown and
ambiguous states and supplied counters. Enforced runner process/time/concurrency/
correction bounds are distinguished from advisory token/quota/cost/human-time
policies. Extensions remain external, dormant and experimental, with consultation
restrictions, private storage/versioned sources and no automatic hooks or Gateway.
Owner redistribution authorization and external dependency licenses are recorded;
no vendored third-party implementation was identified in the inspected candidate.

Reused without rerun: `qualification/orchestration.md` (23 simulated and 8
deterministic tests, successful Codex and Claude read-only native qualifications
and resume), `qualification/opt-telemetry.md`, `qualification/extensions.md`, and
the targeted integration checks recorded in `qualification/kit-01b.md`. The
concrete new packaging concern was checked through read-only ignore/tracked-file
inspection; no qualification campaign was repeated.

## Limits and residual risks

This review is implementation/package inspection, not fresh native execution or
proof of permission enforcement. Native sandbox/write boundaries and real denial,
effective model/effort, Claude AIDD discovery and native AIDD end-to-end execution
remain unqualified. Shared-workspace hashes establish integrity only at verification
points, not immutable access isolation. Telemetry attribution is partial; no causal
quota saving, inference-only time, supervision or invoice cost is established.
Windows descendant cancellation and other platforms remain unqualified. Extension
native restriction enforcement and live operation remain experimental/unqualified.

No candidate edits, model/API calls, extension activation, global settings changes,
remote operations, commit, push or PR. Only this excluded review record was written.
