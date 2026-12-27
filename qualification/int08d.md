# INT-08D — Telemetry and evidence reliability

Status: Implemented, synthetic tests only. Baseline: `57d133d`. No live declaration,
ingestion, Codex sandbox execution, model call or quota measurement was run; nothing
here is live qualification.

## Evidence reused, not rerun

- [INT-07G](int07g.md): Codex sandbox `EPERM` on the native bindings directory, missing
  owner-installed helpers (G3 unqualified), Q4 `unknown` rows from missing rollout
  evidence, manual-inventory correction, hook persistence in running sessions.
- Typed permission denial from INT-07G3 ([telemetry README](../observability/telemetry/README.md)).
- Bounded local check (counts and key names only, nothing retained): recent Codex CLI
  0.180.0 rollouts carry `token_usage_record` with `response_id`, the supported format.
  Q4 `unknown` rows are therefore consistent with rollouts not being supplied, not a
  parser gap; no live ingestion was repeated.

## Changes

| Area | Defect addressed | Change |
| --- | --- | --- |
| Ingestion | An in-progress final ledger line refused the whole measurement; a concurrent append could be read partially | Reads stop at the size at open; an unparsable unterminated final line is counted as incomplete (`incomplete-partition-tail`, `incomplete-rollout-tail`), complete rows stay measured; malformed terminated lines still refuse; declaration/binding stores still fail closed |
| Ingestion | Rollout usage lines not starting with `timestamp`/`type` were silently skipped | Top-level type matched after decoding, independent of key order |
| Formats | Legacy `token_count`-only rollouts and unknown ledger tools were indistinguishable from missing evidence | `unsupportedRolloutFormats`, `unsupportedToolRows`; measurement gaps `unsupported-rollout-format`, `unsupported-tool-rows` |
| Missing vs zero | A partly or wholly null counter summed to 0 | Per-tool field `availability`: `measured`, `partial`, `unavailable`, `no-rows` |
| Helpers | Missing helpers produced an untyped module error | Typed `helpers-unavailable` (exit 4) and a read-only `preflight` (no helper code, no writes) with sandbox-boundary warnings |
| Provenance | Freeze recorded no baseline, flags, hooks or content identity | Merge base, flags, structural output hash, project hook hashes and candidate binding captured at freeze |
| Binding | A non-commit candidate label stayed `pass` after its files changed | Content fingerprint re-verified before a `pass` verdict and at closure |
| Structural | Links/JSON were checked only when provenance-pinned files changed; invalid JSON raised | Scoped link and JSON/TOML checks for changed files and inbound links to deleted paths; parse errors reported |
| Records | Truncated mission records raised raw parse errors; appends after a truncated line could merge records | Read and pre-append validation with file and line; nothing repaired |

## Checks

Node.js 22.14.0, Python 3, Darwin arm64. Results are in the commit's closure report;
new suites: `tests/telemetry-reliability.test.cjs`, `tests/evidence-provenance.test.mjs`,
`tests/structural_checks_test.py`.

## Remaining qualification reservations

- Codex sandbox declaration permission path: unqualified (no owner-designated helper
  installation; preflight is diagnostic and cannot observe sandbox policy).
- Live delayed ingestion: the incomplete-tail path is synthetic; no live concurrent append
  was observed.
- Hook fingerprint covers project Claude Code settings only; user, managed and command-line
  settings, Codex hooks and hooks loaded by a running session are not observed.
- Content binding covers tracked and untracked non-ignored files; ignored files are out of
  scope. Candidates outside a Git worktree are refused, not bound.
- Collection completeness, subscription quota attribution and API cost remain unqualified.

## Integration requirements

- INT-08A: quota snapshots stay account-level context (`missionAttribution: not-inferred`);
  no change required.
- INT-08B: runner journal rows must remain newline-terminated JSONL; the runner's existing
  truncated-journal refusal is relied on. `telemetry.observation` usage counters must keep
  `null` for unavailable (never 0). If the runner adopts freeze-style content binding, reuse
  `core/evidence-provenance.mjs` instead of a second fingerprint.
- INT-08C: `orchestration/native/mission.mjs` changes are limited to `lines`/`append`
  (record validation), `freeze` (provenance and binding), `candidateChecks`, `recordGate`
  and `close` (binding verification). Hook, session and role classification code is
  unchanged; merge by keeping both sides. A registered hook path should not append to a
  mission state file without the validated `append`.
