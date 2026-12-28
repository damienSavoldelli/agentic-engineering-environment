# INT-09G final convergence and operational qualification (INT-09G.6)

Pre-gate implementation record. Independent verdicts and native closure are recorded in the
private mission state after freezing; this file does not attest those later events.

## Scope and retained evidence

Local integration of qualified G.2 `aab55dc393edefe1ead72f3c71b45781a2b91a93` into the qualified
intermediate convergence `609fce4e4b7360c4176734ded0b941dbf6f308bb` (G.1, G.3/G.3.6, G.4) on
`feat/int09g-final-convergence`. Controller: independently qualified `035b6cf`, exported privately;
the candidate never governs its own mission. Executed in Claude Code; model and effort unchanged.
No push, publication, merge into main, optional integration (G.5 RTK, Context Mode), telemetry
activation or paid API. Original branches, worktrees, records and mission histories are unchanged.

Reused without rerun, within their unchanged scopes: G.1 context measurements, G.2 simulated and
stub-runner measurements ([INT-09G.2](int09g2.md)), G.3 planner classifications and G.4 controller
qualification. The G.2 policy provenance record is appended after G.3 in `check-integration.py`;
historical hashes and role-addressed policy bytes are unchanged.

## Integration changes

- **Shared contracts.** Distribution inventory merged by union (sorted); `core/README.md` and the
  native mission template keep both workstreams. No other G.2 file overlapped the baseline.
- **G.1 → G.2.** [delegation-inputs.mjs](../core/delegation-inputs.mjs) turns a handoff verified on
  receipt (`verifyContextHandoff`: fingerprints, freshness, current evidence) into `{path, sha256}`
  inputs: the Executor packet, the handoff and every evidence reference the handoff carries, so the
  runner's dispatch and reuse fingerprints cover them. Only exact duplicate references are merged
  (no context body is copied); a conflicting fingerprint refuses, and a failed, expired or
  non-Executor handoff refuses planning. Instruction and security content stays in the packet. The CLI
  supplies no recipient session, so natively attested packets refuse and must be rebuilt inline.
- **G.3 → G.2.** Item `criteria` map to a gate-view plan's criterion states (weakest wins:
  `reusable` → qualified, `requires-verification` → partial, `missing` → missing). Mandatory evidence
  never covers a criterion, and gates still follow mandatory controls and risk, never evidence. A plan
  with acceptance or executed results is refused as gate input.
- **G.4 → G.2.** `delegationAdmission` reads the mission's journals through the existing validated
  reader and maps the recorded decisions: latest refusal (any phase) → refused; absent or older than
  the policy's `maxSnapshotAgeMs` → unknown; admitted with a recorded `budget exhausted` warning
  (advisory/adaptive estimate reached) or zero whole-point headroom before a recorded refusal limit
  (strict threshold, explicit hard ceiling or provider-capacity limit, net of reserves, via
  `strictHeadroom`) → constrained;
  otherwise admitted. No evaluator, threshold or mode semantics are added; unreadable evidence refuses.
- **Runner.** (Provenance evolution [int09g6-provenance.json](int09g6-provenance.json).) A plan-level `verificationPlan` (validated by `validateMissionPlan`, required on every
  check's inputs, written by no mission) is delivered only to check envelopes through the existing
  `buildMissionEnvelope` field and bound by the single dispatch fingerprint; a changed file fails the
  run before any check. `toRunnerPlan` emits it for gated plans.
- **CLI.** `aee workflow plan SPEC.json` ([contract](../docs/cli-contract.md#int-09g6-additions)),
  read-only and planning only, registered under the planner's owner `INT-09G.2`; a refused admission
  exits 3 with a `stopped` decision. Without `--dir`, a spec-declared budget is accepted and labelled
  `declared in spec` (the G.2 path), never presented as derived.
- **Test adaptation.** The G.2 stub-runner test rebinds its placeholder verification-plan fingerprint to
  the placeholder file it writes: the runner now binds that reference and correctly refused the
  mismatch. Drift refusal is covered in the new suite.

## Execution modes: what is operational

| Mode | Planning | Execution path | Qualified here |
| --- | --- | --- | --- |
| direct | `workflow plan` | native principal | this mission (real native, see below) |
| sequential, parallel | `workflow plan --harness` | projected plan → `workflow run` (existing runner and lifecycle) | real runner, stub adapters |
| hybrid | `workflow plan` | native principal + role missions by stage; runner refuses principal work by design | decision only (fixtures) |
| stopped | refused or unreadable admission | none | real native journals (synthetic store) |

Planning never dispatches, acquires quota or grants admission. Real live-model runner execution of
delegated missions was not performed in this mission.

## Checks

Environment: macOS (darwin), Node.js 22.14.0, Python 3.14.0. No provider or model calls in fixtures.

- New suite `tests/final-convergence.test.mjs`: 7/7. It covers evidence reuse and invalidation (real
  planner), recorded admission mapping (all states, strict/advisory), context handoff integrity
  (verification, deduplication, conflict, drift, expiry, role), runner plan delivery and drift refusal,
  and `workflow plan` scenarios over real native begin/admit journals: simple direct, dependent
  sequential with projection, independent parallel, hybrid with a higher-risk item and a verified
  handoff, constrained serialization and hard-ceiling refusal with gates `not-started`; plus re-dispatch
  of a projected mission when a handoff-carried file changes.
- Consolidated full Node campaign (32 s): first candidate 531 tests, 523 pass, 7 skipped, 1 fail (the
  G.2 placeholder case above, corrected). After correction cycle 1 (one rerun, 32 s): 532 tests,
  525 pass, 7 skipped, 0 fail.
- G.2 baseline failures: G.2 recorded 31 *non-passing* tests (519 − 488: failures plus 7 skipped),
  without names. A pristine `aab55dc` export fails 25 test points outside Git (one is the freeze test
  that needs a Git worktree) and 24 inside a Git repository (renewal/anchor continuity and legacy
  option inventory, including subtests); 24 + 7 skipped = 31. All of them pass on the candidate; the
  7 skips are unchanged.
- Python suites (`claude_quota`, `cli`, `lifecycle`, `structural_checks`): all pass after the record
  and inventory were complete (an intermediate run failed only on the then-missing record file).
- Structural: `check-integration.py` (320 artifacts, provenance chain including the new evolution),
  `check-distribution.py` (316 files) and `git diff --check` pass; the native freeze reruns the
  applicable set through `scripts/check-applicable.py`.

## Independent gates and correction

Freeze `INT09G6-C1` (worktree content, 320 files): Validator **pass**; Reviewer **blocked** on B1:
deduplication removed handoff-carried evidence from runner inputs, so after a carried file changed the
runner reused the stale result (reproduced by the Reviewer). Correction cycle 1 (of 2): carried evidence
stays a runner input with exact-duplicate merging only, plus a regression in which a changed carried
file re-dispatches only its mission. Also corrected: provider-capacity headroom in `constrained`,
malformed-packet verification as a structured refusal, the 31-failure accounting, the declared-budget
fallback and command ownership wording.

## Harness execution policy (G.4.3)

- **Static integration: present.** The policy text is identical in `agents/README.md`, the repository
  native mission template, all Claude Code and Codex role profiles and both harness READMEs. No
  duplicate was added.
- **Effective loading, Claude Code direct session: defect outside the repository.** The owner's
  global instructions route direct missions to the installed kit template. That kit (and the Codex
  kit) predates G.4.3 (`3948fd8`) while reporting the same version string, so the policy and the
  budget/time paragraph are absent there. `aee update --global-harness claude-code --global-root
  ~/.claude --dry-run` (and the Codex equivalent) lists the stale template and profiles; applying it
  changes global configuration and was not authorized here. Installation inspection compares files
  only to the installed manifest, so this source drift is not detected.
- **Actual Claude behavior:** no sandbox-blocked authorized operation occurred in this mission, so
  spontaneous application was not exercised; nothing was handed to the owner for manual execution.
  One local candidate commit was denied by the native permission classifier (a permission decision,
  not a sandbox restriction); it was not retried or worked around, and freeze used the supported
  worktree-content candidate instead.
- **Actual Codex behavior:** not exercised (no Codex execution); Claude-only evidence cannot establish
  it. The underlying Codex SQLite sandbox limitation is not resolved and no evidence was produced.

## Limits

Handoff freshness (`expiresAt`) is verified at planning, not rechecked at dispatch; the runner instead
re-fingerprints every carried reference, so changed content re-dispatches. Sizes, risk, criteria and
handoff selection are declared inputs. The admission view is advisory and
stale by construction between observations; every launch still needs its own native admission.
Gate-view plans are fixed at planning time; their applicability is G.3's, re-planned by the caller.
Hybrid execution is native and advisory. Simulated units and stub wall times are not live durations,
tokens, quota or cost. Existing G.1, G.3 and G.4 limitations are unchanged.
