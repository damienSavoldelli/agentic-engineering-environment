# INT-09C.6E qualification record: live harnesses, AIDD and daily adoption

Scope: C.6E.1 (AIDD coverage assessment), C.6E.2 (legacy global sidecars),
C.6E.3–C.6E.4 (live Claude Code and daily adoption) and C.6E.3-R1 (targeted Codex/AIDD
check). The accepted implementation candidate is `b6ad9ae`; documentation checkpoint
`454ff47`. Evidence is owner-environment observation in a disposable project. Raw
transcripts, private paths and user configuration are not published.

## Environment and authentication

| Component | Observed | Evidence |
| --- | --- | --- |
| Claude Code | 2.1.326 | `claude auth status`: `loggedIn: true`, `authMethod: claude.ai` (team subscription) |
| Codex | codex-cli 0.180.0 | `codex login status`: "Logged in using ChatGPT" |
| AIDD CLI | 5.9.0 | `aidd --version`. `aidd doctor --scope user` reported nothing at user scope |
| AIDD for Codex | marketplace 5.13.0 plugins enabled (`aidd-context` 2.10.0, `aidd-pm` 2.6.0, `aidd-dev` 2.7.1, `aidd-orchestrator` 2.4.0, `aidd-refine` 3.1.2, `aidd-vcs` 2.5.0) | Native Codex plugin configuration (names and enablement only) |
| AIDD for Claude Code | absent | No AIDD plugin in the native Claude Code plugin store |

Model and effort were never changed: Claude used the owner default and Codex its owner
configuration. Paseo, Effect, RTK, Context Mode and telemetry were not activated.

## Daily-adoption path (C.6E.3–C.6E.4)

Canonical CLI in a disposable Git project. All commands exited 0 except where stated:

- `project status`; `project init` (dry run, apply); `config show`;
  `config set methodology aidd` (dry run, apply); `config diff`, which reported
  `methodology: aidd`, source `project`.
- `harness list`, `rules list`, `permissions show`, `doctor` (14 pass, 4 unknown:
  Codex sandbox and approval, Effect, integrity) and `status`. `status` reports AIDD
  as configured `yes`, installed `unknown`, `unqualified`.
- `agent profile register executor` and `harness hook register mission-admission`
  (dry run, apply; Claude Code, project scope).
- `mission begin` and `mission admit --phase execution`.
- `workflow validate`, `workflow run --dry-run`, then two live `workflow run` (Claude):
  both `completed`, with verified runner closures.
- `project remove --dry-run` exited 3 (`owned-registrations-present`). Hook and profile
  removal, then `project remove`, left the sidecar `absent` with history and evidence
  kept.
- The advisory `mission admit --phase execution --dry-run` refused with "missing or
  invalid current snapshot": the advisory check acquires none.

## Claude Code activation

| Capability | Result | Native evidence |
| --- | --- | --- |
| Registered | PASS | `.claude/agents/aee-executor.md`; PreToolUse hook in `.claude/settings.local.json` |
| Discovered and used | PASS | Two subagents with `agentType: aee-executor`, `isBuiltIn: false`, `finished: true` |
| Hook invoked | PASS | Transcript `PreToolUse:Agent` attachment and a `via: hook` admission decision |
| Control evidence | PASS | Native closure `hookObservations`: `verified: 1` (live), `unverified: 1` (synthetic probe); enforcement `hook-subagent-launch-only`, `enforced: false` |

The first live run's hook failed (`ERR_MODULE_NOT_FOUND`) because the fixture provided
only part of the kit tree. Claude Code treats exit 1 as non-blocking: the subagent
launched without admission. With the complete tree, the second run was admitted by the
hook.

## Codex and AIDD

- **Original mission `int09c6e3-codex`.** Execution was admitted. The validation
  admission was then **refused** (`fiveHour/weekly: unexpected reset`; both windows had
  reset at the provider). A native read-only Codex check was nevertheless launched. This
  was a process violation by the executing agent. That run is historical observation
  only, never qualification, and the mission remains `blocked`.
- **R1 mission `int09c6e3-r1-codex`.**
  - It started from a new native baseline: five-hour 3%, weekly 0%.
  - The execution admission returned `admit: true`, phase `execution`, with no reasons.
  - One script ran begin, admit and launch, and spawned Codex only after checking that
    structured decision.
  - One native `codex exec` (`originator: codex_exec`, `sandbox_policy: read-only`)
    returned `{"verdict":"pass","skill":".../aidd-dev/2.7.1/skills/05-review/SKILL.md","findings":[]}`.
- **AIDD procedure consumption.** In the R1 native rollout, Codex read the review skill
  `SKILL.md`, the actions `01-prepare`, `02-review-code`, `03-review-functional`,
  `04-review-relevancy` and `05-finalize`, and the references `report-contract` and
  `review-rubric`, together with the deliverable.
- **Not qualified:**
  - Codex runner-mediated execution: the runner requires declared output files, which
    the read-only sandbox cannot write;
  - a full AIDD-driven Frame/Deliver/Check: Deliver ran on Claude Code, which has no
    AIDD.

## Native missions (recorded outcomes)

| Mission | Outcome | Reasons |
| --- | --- | --- |
| `int09c6e3-claude` | `incomplete` | Candidate not frozen; validator missing |
| `int09c6e3-codex` | `blocked` | Last admission refused (unexpected reset) |
| `int09c6e3-r1-codex` | `incomplete` | Candidate not frozen; validator missing |
| Fixture `.aee/native/current` | `incomplete` | Candidate not frozen; validator missing |

There was no software candidate. No frozen candidate or independent gate was fabricated.
A runner closure (`closed`), a native mission closure and operational qualification are
distinct.

## Quota observations (account-wide, concurrent activity included, `missionAttribution: not-inferred`)

| Subscription | Before | After | Movement |
| --- | --- | --- | --- |
| Claude | 00:10:31Z — 5-hour 15%, weekly 51% | 00:15:26Z — 19%, 52% | +4 / +1 |
| Codex (original) | 00:11:15Z — 78%, 25% | 00:16:57Z — 1%, 0% | Provider reset in between; not measurable |
| Codex (R1) | 00:20:01Z — 3%, 0% | 00:21:12Z — 5%, 1% | +2 / +1 |

Not converted into tokens and no savings claimed. Claude readings are re-dated only
when they change (D4.1).

## Cleanup and preserved evidence

AEE-owned registrations were removed through ownership-aware commands and the fixture
sidecar uninstalled. The disposable project keeps its journals, runner closures and
mission records. Native transcripts remain under each harness's own storage. Residue: an
emptied `settings.local.json` hook structure and an empty `.claude/agents/`. No real
project, global installation or setting was modified.

## Acceptance matrix

| Capability | Result |
| --- | --- |
| Project init, status, configuration, diagnostics, removal | PASS |
| Claude profile and hook registration, discovery, invocation, use | PASS |
| Live Claude workflows (runner closures verified) | PASS |
| Recorded admission | PASS; advisory dry run PARTIAL (needs an available snapshot) |
| Mission lifecycle without a software candidate | PARTIAL (incomplete or blocked as recorded) |
| Codex native read-only execution, admitted (R1) | PASS |
| AIDD review skill and procedure consumption (R1) | PASS (Check, read-only scope) |
| Codex runner-mediated execution | UNVERIFIED |
| Full AIDD Frame/Deliver/Check | UNVERIFIED |

Status: **QUALIFIED WITH DOCUMENTED RESTRICTIONS** (see the
[French daily guide](../docs/fr/utilisation-quotidienne.md) and
[cli-contract §9](../docs/cli-contract.md#int-09c6e2-legacy-global-sidecars-operational-restriction)).
