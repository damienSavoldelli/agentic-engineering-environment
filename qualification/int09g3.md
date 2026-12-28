# INT-09G.3 — Quality and evidence engineering

Scope: independent G.3 workstream from the qualified common baseline `4615ca6`, developed in
parallel with G.4 (G.4.4 `f33d980`, G.4.5 `c046e3e`) without touching budget evaluation,
accounting continuity, quota acquisition, deadline governance or native lifecycle transitions.
Executed in Claude Code. Native lifecycle state is private (`.aee/`, untracked); it is controlled
by the separately qualified G.4.5 helper, never by this candidate.

## Acceptance criteria

| ID | Criterion |
| --- | --- |
| G3-1 | Evidence is classified deterministically as reusable, affected, missing (criterion) or unknown from candidate/artifact identity, covered criteria, input and dependency changes, environment, provenance and validity; unknown is never reusable; history is read-only. |
| G3-2 | Verification is selected after a change: unaffected evidence is reused, invalidation follows only explicit rules, changes or identified risks; structural, security and independent gates stay mandatory; unknown applicability falls back to verification. |
| G3-3 | Validator and Reviewer contracts receive candidate identity, essential criteria and a gate-view plan reference, avoid redundant reruns and generic audits, see no peer verdicts and keep fail-closed blocking. |
| G3-4 | Mandatory criteria, blocking defects, observations, owner-accepted limitations and improvements are distinct; qualification stops at `accept` or `blocked`, never loops on non-blocking items. |
| G3-5 | Available, reused, invalidated, unknown and missing evidence, required and avoided activities, planned versus executed activities and supplied durations are reported; no invented savings; no telemetry activated. |

## Implementation

- `core/verification-plan.mjs` (new, pure): manifest validation, `classifyEvidence`,
  `planVerification`, `acceptanceDecision`.
- `services/evidence/index.mjs`: additive `plan()` resolving bounded input hashes, Git change sets
  (tracked plus untracked; failure → unknown) and the runtime environment.
- `cli/registry.json`, `cli/handlers.mjs`: read-only `aee evidence plan --file M [--gate-view]`;
  bounded manifest read refusing symbolic links.
- `core/mission-contract.mjs`: optional `verificationPlan` reference (path + SHA-256) on check
  missions only.
- Validator and Reviewer profiles (`agents/`, Claude Code and Codex copies), with evolution record
  [int09g3-provenance.json](int09g3-provenance.json); historical hashes unchanged.
- Documentation: [services](../services/README.md#verification-planning-int-09g3),
  [CLI contract](../docs/cli-contract.md#int-09g3-additions), [core](../core/README.md),
  [usage guide](../docs/guides/usage-methodology.md).

## Qualification

Deterministic fixtures in `tests/verification-plan.test.mjs` (synthetic Git repository, read-only):
reuse and selective invalidation, committed/unstaged/untracked dependency changes, unresolvable
baseline, conservative fallback for every unknown cause, explicit invalidation rules, planned
versus executed measurement, acceptance/stopping decisions, CLI gate view and usage refusals.
`tests/mission-contract.test.mjs` covers the plan reference. Results are recorded in the
completion report for the frozen candidate.

Reused, not rerun: telemetry, quota, budget, governance and native lifecycle suites (no affected
file); historical INT-07/INT-09D qualification records.

## Gates and correction

Freeze 1 (`int09g3-c1`, content `8db65e48…`): Validator and Reviewer both `blocked`
independently. Material findings, corrected in the single admitted correction cycle:

- change sets used repository-root paths from a subdirectory root, and quoted non-ASCII
  names, so changed evidence could be reported reusable → `diff --relative -z`, untrimmed;
- the gate view could expose prior verdicts through `review` results and `executed` entries →
  no `executed` results in the gate view (the neutral reason alone proved insufficient, see
  freeze 3);
- mandatory controls were counted as reused → separate `mandatory` count;
- the stopping decision accepted an empty gate list and deferred a recorded refusal → Validator
  and Reviewer always required, refusal decides at once, no candidate matches no verdict.

Freeze 2 (`int09g3-c2`, content `d4547daf…`): both gates `blocked` independently. The mission's
correction allowance was exhausted, so it closed natively as `blocked` (history preserved) and
the owner authorized successor mission `int09g3-r1` with lower hard ceilings. Corrections:

- non-canonical paths (`.`, `./x`, empty segments, backslashes, globs) never matched Git paths,
  so changed evidence could be reusable → rejected as malformed, hence `unknown`;
- in the gate view a prior review's outcome was inferable from its status → `review` evidence is
  never reused in a gate view (identical output for pass and fail);
- advisory decision: a later pass replaced an earlier refusal → any recorded refusal stands;
  `correct` was reported before any gate ran → unassessed criteria are awaited.

Regression tests cover each correction. Not changed (non-blocking): a criterion covered only by
mandatory-kind evidence is reported `missing`; non-review results of `test`/`check` evidence
remain visible as `recorded result not reusable` (they are not peer verdicts).

## Limitations

- Input hashes use the bounded UTF-8 content reader shared with `evidence verify` (1 MiB limit,
  final-component symbolic links refused → unknown; intermediate directory links are followed, as
  in `evidence verify`); invalid UTF-8 bytes decode to U+FFFD, so binary inputs
  differing only in invalid bytes can hash equal. Pin text inputs or use `watch` for binaries.
- Only `node`, `platform` and `arch` are observable environment keys; others are unknown.
- `watch` sees tracked and untracked non-ignored files only; ignored files need `inputs`. Path
  matching is case-sensitive, also on case-insensitive filesystems.
- The manifest is mission-supplied; the planner does not discover tests or infer coverage.
- `avoidedActivities` counts planned avoidance, not measured savings; durations are reported only
  from supplied executions.
- The acceptance decision is advisory reporting; native freeze, gates and closure remain
  authoritative.
- Pre-existing at baseline `4615ca6`: `tests/cli-foundation.test.mjs` "legacy option inventory
  matches the existing parsers" fails (native mission options from G.4.3), and
  `tests/cli-accounting-integration.test.mjs` "C/D advisory uses native renewed anchors" fails
  (G.4-owned renewal); neither is in G.3 scope.
