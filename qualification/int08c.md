# INT-08C — Native lifecycle and session reliability

Status: implemented and synthetically tested from baseline `57d133d`. Live native
restart, removal and activation behaviour is **unqualified** by this record.

## Defects addressed

The supplied identifiers (G-02, G-03, DET07, DET08 and the native aspects of DET09,
DET10, DET11, DET21, DET23, DET27) are not defined in tracked content; this record maps
them to the demonstrated defects in [INT-07G](int07g.md) and the mission scope.

| Area | Demonstrated defect | Correction |
| --- | --- | --- |
| Hook lifecycle | Hook kept running after its settings file was deleted (INT-07G G3); no way to tell configured from effective state | `mission.mjs doctor`: configured / installed / effective / restart-required, `stale-active` and `undetermined` instead of inactive, duplicate, user-scope and cross-worktree registrations reported |
| Role trust | Gate launches arrived as `general-purpose` (INT-07G Q1); a gate profile name alone selected `validation` and could consume the correction reserve | Advisory classification recorded per launch; `validation` only for a registered, declared gate profile on a frozen candidate, once per role and candidate; everything uncertain is `execution` |
| Instruction / worktree scope | No preflight for missing, out-of-scope or ancestor instructions; per-checkout hook settings not explained | Instruction preflight (linked/main worktree, `AGENTS.md`/`CLAUDE.md` in scope, ancestor warnings); trust reported as owner-confirmed, never approved |
| Session lifecycle | Fail-closed and closure outputs gave no next step | One deterministic `next` in `status`, `close` and `doctor`; fail-closed hook messages point to `doctor` |

## Evidence reused (not replayed)

- [INT-07G](int07g.md): live hook admission/refusal, persistence after removal and
  `general-purpose` classification observations.
- Existing synthetic suites for the native lifecycle and budget gate.

## Checks (synthetic)

- `node --test tests/native-doctor.test.mjs tests/native-mission.test.mjs tests/mission-lifecycle.test.mjs tests/budget-gate.test.mjs tests/mission-closure.test.mjs`: 48/48 pass after correction 2; full `node --test tests/*.test.mjs`: 131 pass, 7 skipped, 0 fail.
- `python3 scripts/check-applicable.py main`: see the commit candidate checks.

Temporary projects, configuration directories and transcripts only; no global Codex or
Claude configuration was read for tests or modified.

## Owner-operated qualification (reserved)

Minimum procedure to lift the reservations, in a disposable checkout, with explicit
owner authorization and no artificial model sessions beyond one real delegation:

1. Register the project-local hook; start a new session; run `doctor --session <id>`
   (expect `nextSession: will-register`, `restartRequired: false`).
2. Perform one real subagent launch; `doctor` should report `observed-active`.
3. Delete the registration without restarting; `doctor` should report
   `restartRequired: true` and `undetermined`; after one more real launch, `stale-active`.
4. Restart; confirm no new hook row for the new session after a real launch
   (`not-observed`).
5. Register an `aee-validator` profile in `.claude/agents/` and confirm a live gate
   launch on a frozen candidate is classified `gate-profile` and a repeat `repeat-gate`.

Reservations until observed: actual Claude Code settings reload timing, whether
`.claude/agents/` registration changes the native `subagent_type`, managed/plugin hook
sources, Codex worktree trust behaviour, and folder trust prompts in linked worktrees.
Known limits: any project `.claude/` change conservatively requires a restart, and an
absent project `.claude/` or user `settings.json` leaves the running session
`undetermined`. The once-per-role validation claim relies on exclusive file creation in
the private state directory (local filesystem semantics).

## Independent gates

Fresh-context Validator and Reviewer on the same frozen candidate, no peer reports:

| Candidate | Validator | Reviewer |
| --- | --- | --- |
| `11d1ad5` | pass | pass (minor findings only) |
| `bdeb5bc` (correction 1) | pass | fail: one major finding, deleting the project `.claude/` directory made `doctor` report `not-observed` with no restart required |

Correction 1 addressed: undated user-settings removal reported `not-observed`; `next`
reviving a candidate with an earlier failed freeze; replacement patterns and unresolved
symbolic links in project paths. Correction 2 (owner-authorized) addresses the
deleted `.claude/` directory, makes the once-per-role validation claim atomic and
corrects this table. Verdicts on the candidate that carries this record cannot be
recorded inside it (they exist only after it is judged); they are reported with the
local checkpoint.

## Integration dependencies

- INT-08A: snapshot freshness and admission messages in `next` should follow the
  updated INT-08A contract; deferred. Admission logic and quota policies are unchanged.
- INT-08B: runner sessions, transport, reconciliation and journals are unchanged.
- INT-08D: role classification and hook observations are available in private decision
  rows and `closure.budget.roleClassification`; attribution or provenance binding is
  INT-08D's decision. No collector added.
