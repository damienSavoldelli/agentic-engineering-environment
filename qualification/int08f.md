# INT-08F — Live qualification consolidation

## Frame and authority

Entry: branch `feat/int08f-consolidation`, baseline main
`af2411190374bd598cc6f90f3e72fc8500f86e85`, clean worktree confirmed. The native
mission contract supplied by the owner's AEE installation governs entry; no
project-local contract is selected. Claude Code native direct execution;
owner-selected model/effort unchanged. Bounded consolidation, not a new
qualification campaign: no live provider session, quota acquisition, telemetry
ingestion or declaration is performed. Local commits only; publication requires
owner approval.

## Integration

Both qualification branches were verified by identity and merged with local
non-fast-forward merges, preserving their history:

| Branch | Commit | Content |
| --- | --- | --- |
| `qual/int08f-codex` | `12575962eb65de4eec1b2f60f43c3bdda5155889` | `check-integration.py` scoped inbound links to directories removed with their contents, with a structural regression |
| `qual/int08f-claude` | `61078070b31d3fa7fab3445cd98cc9aeceb44031` | Canonical duplicate comparison in `telemetry-context.cjs`, [evolution record](int08f-provenance.json), its chain entry in `check-integration.py` and distribution registration (owner-authorized, five files) |

Both `check-integration.py` modifications merged without conflict and are retained.
Historical provenance records, the qualification worktrees and prior evidence are
unchanged.

## Targeted corrections

- **F-C01 — closure measurement interface.** The only measurement producer,
  [telemetry-measure.cjs](../scripts/telemetry-measure.cjs), declares
  `interface: aee.mission-measurement/v1`; native `close` read an absent `schema`
  field and always recorded `null`. Closure now takes the identifier from the declared
  `interface` (closure output key unchanged). An undeclared `schema` field is not
  trusted. Status, gaps and input fingerprint handling, freeze binding and candidate
  checks are unchanged. Regression in `tests/native-mission.test.mjs` binds the
  fixture to the producer's exported `INTERFACE`.
- **F-C02 — telemetry duplicate comparison.** The `telemetry-measure.cjs` integrity
  scan compared duplicate ledger rows by serialized text, so reordered-key duplicates
  became conflicts and refused the whole measurement before the corrected
  `telemetry-context.cjs` attribution read. The scan now applies the same canonical
  semantics (object keys sorted recursively, array order kept), duplicated as a
  three-line local helper rather than exported from the provenance-pinned context
  module. Regressions in `tests/telemetry-measure.test.cjs`: reordered keys
  deduplicate; nested value and array order changes still refuse; Codex source
  responses from duplicate rollouts with reordered metadata and payload keys are not
  conflicting, while a genuine source-response conflict stays visible and conflicting
  rollout metadata still fails closed.

Provenance: neither corrected file is a [provenance](provenance.json) target or in
the evolution chain, so no evolution record is required. Only this record is added
to the distribution inventory.

The F-C01 correction changes closure bodies that include a supplied measurement.
Recorded closure fingerprints remain valid for the evidence they were computed
from; re-closing the same mission state with a measurement on this candidate yields
a different fingerprint and is not a replay of the qualification closure.

## Reported live qualification results

Owner-reported results, not re-verified here: the qualification worktrees contain
code changes only, and private transcripts, raw telemetry, account identifiers and
machine-specific paths are intentionally not published.

### Codex

- Programmatic native orchestration from an ordinary macOS terminal: Deliver,
  Validator and Reviewer completed; both independent gates passed; zero correction
  cycles; three admissions, zero refusals.
- Execution window 13:17:12.088Z–13:19:59.102Z on 2026-12-27.
- Observed account quota: five-hour 59% → 63% (ceiling 8 points); weekly 9% → 10%
  (ceiling 2 points).
- Closure fingerprint
  `91b796e53f610ab404af2c8eb7cc71548ba7c406f7d24b5434ab7ea6d094d30d`.
- Native quota acquisition fails inside the Codex sandbox (app-server cannot open its
  SQLite state database); acquisition and orchestration succeeded from an ordinary
  terminal. Token attribution unavailable.

### Claude Code

- Native Deliver and two registered independent gate profiles; both gates passed on
  candidate `61078070`; zero correction cycles; five admissions, zero refusals;
  execution duration 3 minutes 36 seconds.
- Observed account quota: five-hour 4% → 6% (ceiling 10 points); weekly 20% → 21%
  (ceiling 2 points).
- Live hook activation and registered gate admission demonstrated. Native quota
  precedence demonstrated; manual-source admission not observed.
- Telemetry measured: 46 attributed rows, no reported gaps. Input 96; output 24,085;
  cache read 3,686,591; cache write 129,970; reasoning 5,213. Counters are not
  necessarily additive; final closure turns are excluded; individual role
  attribution unavailable.
- Closure fingerprint
  `2007fffd3d776fd934837f1643ee38b426f63b4ead189381cbb770fcc7fb6491`.
- The first freeze was rejected by mandatory provenance protection; an
  owner-authorized scope expansion followed. Hook removal was performed; effective
  removal after restart remains unobserved.

Quota movements are account-level, include concurrent sessions and are not mission
attribution. No comparative quota savings are claimed.

## Preserved reservations

- [Historical Q3](int07g.md#programmatic-run-q3) programmatic run failure remains
  recorded and unchanged; the Codex result above is a separate run.
- Historical INT-08A missing Validator reservation and all INT-08E limits remain.
- No Linux or Windows qualification, production readiness or demonstrated savings.

## Deferred findings

Recorded, not implemented in this mission:

- Codex sandbox quota acquisition compatibility.
- App-server stderr diagnostics.
- Codex attributed telemetry.
- Claude per-role telemetry.
- Live CLI progress and event streaming.
- Automatic provenance dependency discovery during mission preparation.
- Hook registration, restart and removal ergonomics.
- Redundant gate test execution.
- Coherent native configuration rollback.

## Check

macOS (Darwin arm64), December 27, 2026, on the consolidated candidate:

- `node --test tests/*.test.mjs tests/*.test.cjs`: **206 pass**, 7 skips
  (environment-gated Effect SDK and pinned SDK checks), no failures.
- `python3 -m unittest discover -s tests -p '*_test.py'`: **38 pass**.
- `python3 scripts/check-integration.py`, `check-foundation.py`,
  `check-distribution.py`, `git diff --check`: pass.
- With the two code corrections reverted, the F-C01 closure regression and the F-C02
  ledger regression fail; the source-response regression guards the path already
  corrected in `telemetry-context.cjs` by the Claude qualification.

Independent Validator and Reviewer gates on the frozen consolidated candidate remain
required before publication.
