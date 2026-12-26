# INT-07 — Claude Code native telemetry attribution

Status: implemented and qualified on one live Claude Code mission; scope below.
Baseline: `772a950301964e97494569b9639e4e90b5871598`. Date: 2026-12-26.
Branch: `feat/int07-claude-native-telemetry`. AIDD CLI 5.9.0, Node.js 22.14.0, macOS.

## Supported mechanisms identified

Inspected behavior only in the installed AIDD bundle; nothing was copied or patched.
Claude Code transcripts are ingested natively (main, `isSidechain`/`agentId` →
`subagent`, advisor iterations). `aidd telemetry task` binds the runtime
`CLAUDE_CODE_SESSION_ID` in `bindings/sessions.jsonl`; carries live in
`carries.jsonl`. AEE now reads these read-only via `--native-bindings`; the Codex
actual-thread declaration path is unchanged.

## Live qualification (this mission's Claude Code session)

| Step | Result |
| --- | --- |
| Entry | `aidd telemetry status`: clone measured since 2026-12-26 (consent present) |
| Declaration | Native `aidd telemetry task` on the feature branch: session and branch bound |
| Ingestion | `aidd telemetry ingest --quiet` exit 0; repeated ingests added no rows |
| Reconciliation | Session usage keys before the cut-off: 26 transcript, 26 ledger, 0 missing either side, 0 duplicates |
| Attribution | Rows before declaration `unknown` (14); after it `declared` to the mission task |
| Coverage | Declared window: all rows `declared`; all six counters valid; per-field sums reported |
| Subagent | Independent reviewer subagent: 4 subagent transcript keys, 4 ledger rows (0 missing/extra), all `declared` via the parent session; main 18 rows `declared` |

Identifiers, paths, raw rows and transcripts remain private; only aggregates are recorded.

## Checks

`node --test tests/telemetry-*.test.cjs observability/test/portability.test.cjs`:
20/20 pass (4 new synthetic Claude tests). Full `tests/*.test.{cjs,mjs}` suite passes. `python3 scripts/check-integration.py`: pass.

## Limitations

Prospective only: pre-declaration usage stays unknown. No individual subagent
identity in the ledger; validation versus other delegated work is separable only
across separately declared sessions. No subscription quota or API cost is measured.
Collection completeness is not proven beyond the reconciled session. No retroactive
carry; native report may differ there. Qualification covers one session on one host.

## Independent review

One independent Reviewer subagent inspected the uncommitted candidate: one blocking
documentation gap (missing subagent evidence, now recorded above) and non-blocking
items fixed (semantic tie comparison, coverage scope label, missing-session count,
native key description). The same reviewer confirmed the corrections: ACCEPT.
