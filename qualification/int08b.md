# INT-08B — Runner reliability and safe recovery

Status: implemented and synthetically qualified; live native qualification not run
(proposed below, requires explicit owner authorization). Baseline `57d133d`. Scope:
DET15, the runner portion of DET19, G-01 and G-06. Q3 remains blocked; historical Q3
and INT-07G evidence is unchanged.

## Reused evidence

The INT-07G differential qualification diagnostic (private, untracked, SHA-256
`96304c1c05d2b9107c56e1fc7b16a09086d35980d6f76b9c991055072c80734f`) and journal
(`0a7a0f01ca33983e1e4640c2a23c5c8ee1c21fce5c260e8c476b33cd5257c441`) were re-read
read-only; both hashes still match [INT-07G](int07g.md). No native execution was launched.

## Findings and corrections

| Gap | Recorded cause | Correction |
| --- | --- | --- |
| DET15 result mismatch | Codex honored the transported schema, but `evidence` was `items: string`: it returned `"<path> SHA-256: <hash>"` and check claims. Violations: `evidence[0..3] is not a declared output`, `completed evidence omits 2 declared output(s)` | Per-mission native schema restricts `evidence` items to declared output paths (`enum`) for Codex `--output-schema` and Claude `--json-schema`; instructions state the rule. Strict validation unchanged |
| G-01 positive reconciliation | Deliver edited files that were also its inputs; reconciliation recomputed the key from the modified workspace | Edit-in-place executions journal original input fingerprints (`inputs`) on `start`/`result`; the key derives from them, never from the modified workspace. Only declared outputs matching recorded evidence may differ; other drift is refused |
| DET19 partial results | Exit 0 without a Codex final message, non-zero exits and results naming absent files left no reconcilable record or no diagnostic | Missing final message is retained and rejected; non-zero exits are recorded process completions (reconcilable only as failed); absent evidence files are rejected with a diagnostic |
| G-06 interrupted executions | A result journaled before lifecycle completion and executions without a recorded completion had no exit path; status gave no per-execution action | `reconcile --journaled`; `reconcile --failed --owner-attested` (basis `owner-attested-stopped`); single-start identity check; `status` lists each outstanding execution's recorded facts and applicable command; unverified-lock reasons. No lock removal by age, no relaunch |

Shared interfaces: `missionKey(..., inputEvidence?)` and `inputDrift` in
`core/mission-evidence.mjs` (additive; Effect workflow unchanged); `missionResultSchema`
exported by the native adapters; journal `start`/`result` rows gain an optional `inputs`
field for edit-in-place missions only; `reconcileExecution` accepts `outcome: 'journaled'`
and `ownerAttested`. Budget admission, quota acquisition, hooks and telemetry are untouched.
`distribution/files.json` and the provenance record list in `scripts/check-integration.py`
are append-only shared registries.

## Checks

- `node --test tests/runner-recovery.test.mjs`: 11 new synthetic regressions.
- `node --test tests/*.test.mjs tests/*.test.cjs`: 169 tests, 162 pass, 0 fail, 7 skipped
  (external SDK or environment not supplied).
- `python3 scripts/check-applicable.py` and `git diff --check`.

Independent gates (fresh contexts, no peer report): Validator `pass` on `a7d9e84`
(all ten criteria). Reviewer `pass` on `a7d9e84` with two low findings (reuse event key;
status options for workspace-less legacy rows), corrected in `dd3f9c5`; delta re-review
`pass` on `dd3f9c5`. Reviewer limitation, by design: `--owner-attested` relies on the
owner's attestation, which is not mechanically verified.

A synthetic pass does not establish live native qualification. Whether Codex
`--output-schema` and Claude `--json-schema` accept the per-mission `enum` is unverified.

## Proposed live qualification (not run)

One explicit owner-authorized launch in a disposable worktree, subscription login only:

1. Plan: Deliver (`codex`) edits one small tracked documentation file declared as both
   input and output; one independent check (`codex`) writes one verdict file; `maxCycles: 0`.
2. `node orchestration/programmatic/src/cli.js plan.json --require-gates` (with `--budget`
   only under INT-08A's admission policy), then `status`.
3. Pass: Deliver `result` accepted with `inputs` recorded, the check runs on the same
   candidate, closure `closed`, session `closed`. If Deliver is rejected instead,
   `status` must name the applicable `reconcile` form and the diagnostic must show
   schema-conforming evidence; that outcome qualifies diagnostics only.
4. Bounds: at most two native executions, no retry, no Q3 replay; stop on any refusal.
   A Claude variant is a separate authorization.
