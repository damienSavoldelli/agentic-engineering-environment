# Orchestration efficiency: measured figures and adopted practices (INT-09Z Z-33, lot 1)

This guide reports what was measured during the INT-09Z campaigns of 2026-12-30 and the simple practices kept as a result. The figures do not, by themselves, show that any consumption was avoidable. Nothing here is a new engine or a new dependency.

## 1. Measured figures

### Owner-supplied statistics for the night Claude session (account tooling, not AEE)

| Measure | Value |
|---|---|
| Main requests | 640 |
| Cache reads | 336.9 M tokens |
| Cache writes | 5.5 M tokens |
| Output | 1.3 M tokens |
| Input served from cache | 99 % |
| Re-cached after idle periods | about 400.9 k tokens |
| General-purpose sub-agent share | 28 % |
| API time / total duration | 4 h 06 / 10 h 52 |

### From AEE native journals and the six-metric report (Z-14)

- **Gate latency.** One freeze record to its verdict takes up to 5.4 minutes per verdict. B1 had 6 verdicts over 3 freezes, 26.5 minutes in total. The two gates run in parallel, so their latencies overlap.
- **Per-gate sub-agent cost**, from the harness notifications of the day missions:

  | Measure | Range |
  |---|---|
  | Tokens | 39 k to 94 k |
  | Tool calls | 2 to 26 |
  | Wall clock | 16 s to 4.6 min |

  Validators cost more than reviewers: they rehash the tree and run the full suite.
- **Phase consumption.** A freeze with two gates cost 1 to 3 five-hour points. See the [reserve calibration](quota-freshness-and-reserves.md).
- **Waits.** One provider-reset wait of 3 852 s (B1). It was a local `sleep`, with no polling and no model call.

## 2. Practices adopted (simple, measurable)

1. **Deterministic operations stay in the main session, as commands.** This covers mandatory checks, freeze, verdict recording, closure, controller pinning and evidence copies: native CLI calls, never delegated. Their outputs go to files, and only the summary lines are read back.
2. **Bounded, structured gate briefs.** Each brief is about 2 to 3 k characters and states:
   - the role file to apply and the files not to open;
   - the read-only rules;
   - the frozen candidate SHA and the exact `git diff` range;
   - the criteria file with its SHA-256;
   - the previous verdict file, on a refreeze;
   - the mandatory checks;
   - the probe themes;
   - a word limit for the report.

   File contents are never pasted into the brief.
3. **Evidence reuse without verdict reuse.**
   - A refreeze brief limits the delta to the change since the previous freeze, and asks for reuse of evidence on unchanged content.
   - Every freeze still gets two fresh, independent verdicts.
   - A verdict is stamped with its freeze, so it is never carried over to another candidate.
4. **Division of gate work.**
   - The validator owns integrity, the mandatory checks and the full suite.
   - The reviewer reasons over the delta with targeted probes and does not rerun the full suite.
   - The same suite therefore does not run twice per freeze.
5. **Compact, resumable progress log.** The log keeps one line per event and a checkpoint (branch, head, open mission, next command). A context compaction or a new session resumes from it without re-reading earlier files.
6. **Checkpoint before a long idle wait.** A wait longer than the prompt-cache lifetime re-caches the conversation context; about 400.9 k tokens were observed after idle. Before such a wait, write the checkpoint so that a compacted or fresh context can resume. Then wait with a local background command, never with polling.
7. **Six metrics, recorded and not reconstructed.** Since this lot:
   - mandatory freeze checks record their duration (metric 3, measured-partial);
   - decisions record the account-level cumulative API time of the Claude sessions in the status-line activity record (metric 2, observed, account-level, never mission-attributed).

   The run time of sub-agents and of tools outside the freeze checks remains unavailable.

## 3. Not adopted, and why

- **No reduction of mandatory gates or verdicts.** Independence and the two-verdict rule take priority over cost.
- **No change of model, effort or caching configuration.** These remain owner decisions, outside AEE.
- **No new scheduler or context engine.** The gains above come from how existing commands and briefs are used.

## 4. Technical evidence for gates (Z-33, lot 2)

The author already runs the full suite before every commit, through the gated chain. Before Z33b, the validator ran it again on the same frozen commit. The baseline below covers the first freezes of seven lots on 2026-12-30.

| Gate | Tokens | Tool calls | Duration |
|---|---|---|---|
| Validator | 76 k | 19 | 142 s |
| Reviewer | 60 k | 11 | 92 s |

On this machine the suite takes about 32 s. The share of the rerun in the validator cost cannot be separated from the rest.

From now on:

1. **Evidence at freeze** (AEE source checkout only: this maintainer script is not in the user archive). `node scripts/freeze-evidence.mjs --candidate SHA --suite-log .aee/…/suite.tap --suite-exit 0 --duration-ms N --check-exit 0 --out DIR` writes a G.3 evidence manifest bound to the frozen commit. It records:
   - the author's suite run: kind `test`, candidate scope, observable environment, duration, and the log hashed as an input;
   - the author's mandatory structural check result (always required again from the gate);
   - a watch scope covering every top-level entry of the candidate tree, so any later change invalidates the evidence.

   It also writes the gate-view verification plan, using the existing `planVerification`.
2. **Brief.** The validator brief carries the plan path and its SHA-256, as `agents/validator.md` already provides. The validator:
   - confirms the candidate;
   - runs the required activities (the structural check, which is always mandatory);
   - runs its own criterion probes and the tests targeted by the delta.

   It reruns the full suite only when the plan requires it or when it finds the evidence insufficient, for example a failing log, a different environment, content changed since the freeze, or a material risk. It states why.
3. **What is never reused.**
   - Verdicts: no verdict is recorded in the manifest.
   - Review evidence in a gate view.
   - Mandatory controls.

   Both independent gates remain mandatory.

**Limit.** The author's run is evidence supplied by the author. It is verifiable (log hash, candidate binding, environment), not independently re-executed. That is why the validator keeps the right to rerun the suite, and does so whenever the plan or its own judgement requires it.
