# INT-09E.6 — Integrated qualification (macOS)

Scope: the distributed user archive (`python3 scripts/build-archive.py build`, user profile) of the
candidate, installed with the stable launcher in an isolated HOME whose path contains spaces, with a
`PATH` holding only the launcher directory, Node.js and shell utilities (no Python). Dedicated Codex and
Claude Code harness roots, a dedicated project and versioned program directories. Environment: Darwin
arm64, Node.js 22.14.0. Executable evidence: [`tests/integrated_test.py`](../tests/integrated_test.py)
(deterministic, offline, part of the Python suite). No real installation, harness CLI or provider was
touched. This record is not the global GO for INT-09E.7 or daily adoption.

## Integrated journeys

| Journey | User objective | Reused evidence | Complementary check (executed) | Result |
| --- | --- | --- | --- | --- |
| A. Installation and first use | Verify, install, use `aee` anywhere | E.4 launcher (signals, spaces, parity), E.5 provenance | `shasum -c`, extraction, link, `--version` (kit root), `help`, `status`, `doctor` (python3 optional), `completion zsh`, from another directory | pass |
| B. Harness adoption | Codex and Claude Code resources, then a project | E.3 lifecycle parity and black-box suites | Both harnesses installed (dry-run, then consent) and validated; project init; `config show/set`; project at a harness root and harness mismatch refused; owner files (`config.toml`, `settings.json`, `CLAUDE.md`, `AGENTS.md`) byte-identical; no optional integration prepared | pass |
| C. Operations | Budgeted mission, decisions, diagnostics | INT-09C/D mission lifecycle, runner, telemetry qualifications | From the user kit: `mission begin`, execution admitted, later phase refused (exit 3; in E.6 the refusal came from a changing window identity, not the budget — corrected and asserted as a budget refusal in E.6.1, see below), `mission status` next action, `mission freeze` refused as unavailable (documented: AEE checkouts only), `evidence list`, `telemetry report` (experimental) | pass, with the freeze restriction |
| D. Maintenance | Update, roll back, remove | E.4 link operations, E.5 lifecycle separation | Program update by link (project tree unchanged), `version-skew` detected, `project update` (data kept), `harness update`, old version removed, project still valid, clean removal of project and harnesses (owner files intact, private history retained) | pass |
| E. Claude status line | Consent, stable capture, protection, restoration | E.5 stability and guards | Consent refusal (settings unchanged), activation from the harness kit, the registered command run through `/bin/sh` with an empty environment and a status line payload, reading by `quota read` and `statusline status` (fresh), capture still working after the old program version is removed, harness removal refused, `disable` restores the owner settings | pass (simulated invocation) |

Not executed: a real Claude Code invocation of the status line. Claude Code renders the status line only
in an authenticated interactive session, which needs the owner's credentials and provider activity; doing
so only to qualify would touch the real installation and generate activity, both excluded. Missing
evidence: one owner-run interactive session with a disposable `CLAUDE_CONFIG_DIR`, observing the capture
store update (destination: E.6.1, owner step).

Not qualified here: programmatic execution with real harness CLIs (`aee workflow run`), Linux, Windows,
and features of branches not converged into this candidate.

## Consolidated register of INT-09E reserves (as of INT-09E.6)

Status `resolved` means a correction was demonstrated by tests or probes on an accepted candidate; a
reserve that is only documented stays open.

| ID | Origin | Defect or restriction | Impact | Priority | Evidence | Status / resolution | Destination |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E-01 | E.1 / E.1-R1 | `verify` accepted archives without inventory, duplicates, private dirs | integrity checks bypassable | — | E.1-R1 Validator, packaging tests | resolved (strict layout, mandatory inventory) | closed |
| E-02 | E.2 / E.2-R1 | Private segments, staged publication, canonical tar, C1 controls, bounded inflate, cleanup scope | confidentiality, integrity | — | E.2-R1, E.3 tests | resolved | closed |
| E-03 | E.2-R1 | Bidi/invisible `Cf` and lone surrogates in names | spoofing | — | E.3 tests | resolved (explicit policy) | closed |
| E-04 | E.3 | Facade abbreviations, `schemaVersion 1.0`, interruption points, duplication | compatibility, safety | — | E.3.2 tests | resolved | closed |
| E-05 | E.3.2 / R1 / R2 | Lossy settings decoding and number rewriting; stale Python documentation | data loss, contradictions | — | E.3.2-R1/R2 Validators, guard test | resolved (strict reads, exhaustive documentation guard) | closed |
| E-06 | D/E convergence | `status` record paths, user-kit freeze, telemetry in the user profile | consistency | — | convergence Validator | resolved | closed |
| E-07 | E.4 / E.5 | Status line broken by removing a program version | integration breakage | — | E.5 tests, this record (journey E) | resolved (harness-kit capture, guards on every removal path) | closed |
| E-08 | E.5 | Symlinked `settings.json` without AEE state is not protected by the removal guard | narrow: AEE refuses to write such settings, so it never registered them | low | E.5 Validator probe f | open | E.6.1 (protect or document as an explicit refusal case) |
| E-09 | E.5 | The status line guard also applies to project-scope lifecycles (undocumented) | harmless (can only refuse) | low | E.5 Validator | open | E.6.1 (restrict to global roots or document) |
| E-10 | E.5 | Registered Node path is the `PATH` entry; a version-manager path can go stale | status line stops after a Node change | medium | E.5 Validator | open | E.6.1 (detect and report a missing Node in `statusline status`, re-enable step) |
| E-11 | E.5 | Program vs checkout decided by `.git` presence | an extracted source archive counts as a program installation | low | documented in distribution strategy | accepted heuristic (documented); revisit if a source channel ships | E.6.1 review |
| E-12 | E.5 / E.6 | No real Claude Code invocation of the status line | capture qualified by simulation only | medium | this record | open (missing evidence) | E.6.1 (owner-run session, disposable config dir) |
| E-13 | all | Platforms: macOS arm64 only; Linux in CI, not qualified; Windows unsupported | platform scope | medium | compatibility matrix | open (restriction) | multiplatform lots (INT-09F / planned qualification) |
| E-14 | E.3.2-R1 | Integrity refusals such as "settings changed during configuration" map to `failed` (1), not a conflict code | exit-code precision | low | E.3.2-R1 Validator | open | E.6.1 (align with contract exit 4 when introduced) |
| E-15 | E.2 / E.3 | Read-side `installation.mjs` still accepts `schemaVersion 1.0` (lexeme not visible) | read/write asymmetry, documented | low | distribution strategy | open | E.6.1 (reuse the source-text reviver on the read side) |
| E-16 | E.1 | The legacy facade does not check its Python 3.11+ minimum | unclear error on old Python | low | E.1 note | open | E.6.1 (version check in the facade) |
| E-17 | E.5 | The archive test does not call the `python3 aee` facade itself (probed manually) | test coverage | low | E.5 Validator | open | E.6.1 (add a facade case where Python is available) |
| E-18 | E.6 | `mission freeze` / `close` cannot complete from a user kit (freeze is defined for AEE checkouts) | user missions cannot record candidate evidence from the program kit | medium | journey C | open (documented restriction) | convergence D/E-G (candidate evidence for non-AEE projects) |
| E-19 | E.6 | `aee workflow run` with real harness CLIs not exercised from the distributed program | operations coverage | medium | journey C | open | E.6.1 or INT-09D/G owners (existing live qualifications not re-run on this candidate) |

Transverse dependencies: candidate evidence for host projects (E-18) depends on the native mission
contract owned with INT-09D/G; real harness execution (E-19) and the real status line session (E-12)
need owner-run sessions.

## INT-09E.6.1 — Remediation and stabilization (update of the register)

Executable evidence: `tests/integrated_test.py` (reinforced), `tests/packaging_test.py`
(`test_e61_program_identity_node_path_and_conflicts`), `tests/cli-lifecycle.test.mjs` (E-08/E-09, E-15), and
the facade probe with the system Python 3.9 (E-16). E-01 to E-07 keep their E.6 evidence (no relevant change).

| ID | Status after INT-09E.6.1 | Resolution and evidence |
| --- | --- | --- |
| E-08 | resolved | The removal guard never follows a symbolic link: a root whose `settings.json` or AEE state is a link or not a regular file makes the dependency uncertain and every removal path refuses (`statusline-unknown`); a regular non-JSON file carries no status line. Node test (symlink, directory, non-JSON). |
| E-09 | resolved | The shared guard applies to global Claude Code roots only; project lifecycles are not blocked. Node test. |
| E-10 | resolved (detection and explicit recovery) | `statusline status` reports `currentNode`/`currentNodeAvailable` and the consented `enable --yes [--node ABS]` step; the absolute `PATH` entry is kept by decision (manager-stable links survive upgrades; no fragile indirection). Archive test (Node removed, diagnosis without write, recovery). |
| E-11 | resolved | Program identity is explicit: the embedded inventory of a `user`-profile kit omits the maintainer archive builder; checkouts and full source distributions keep the fallback; an unreadable inventory is treated conservatively as a program installation. Archive test (user, source, checkout). |
| E-12 | resolved (2026-12-28, real owner session) | Real Claude Code invocation of the harness-kit capture from the distributed launcher; evidence below. Simulation (journey E) stays a separate, deterministic check. |
| E-13 | open — restriction | Multiplatform lots; corrections use only portable Node/Python APIs. |
| E-14 | resolved | Concurrent or owner changes of the native settings are `conflict` (exit 4, contract §4.3); consent, custom entries and links stay `refused` (3); unpreservable input stays `failed` (1). Archive test. |
| E-15 | resolved | The read side now shares `parseConfigText` and refuses a configuration `schemaVersion` of `1.0`, as rc.1 did in `status`/`validate`; manifests keep accepting `1.0`/`true` (rc.1 `!= 1`). Node test. |
| E-16 | resolved | The facade (`aee` and `scripts/aee.py`) refuses Python < 3.11 with a pointer to the Node CLI (probe with the system Python 3.9: exit 1, clear message); Python stays optional. |
| E-17 | resolved | `tests/integrated_test.py` runs the distributed facade with a compatible Python (`version`, `install --dry-run`, `claude-quota status`). |
| E-18 | resolved by INT-09E E-18 (see section below; E.6.1 hand-off kept for history) | Host-project native lifecycle from the user kit: `aee -C PROJECT mission freeze --check FILE`, qualified end to end in `tests/integrated_test.py` journey C. |
| E-19 | resolved by INT-09E E-19 (see section below) | Real Codex runner execution from the user archive and the stable launcher, with an owner-authorized per-run `workspace-write` sandbox. |
| E-20 | resolved (new) | E.6 journey C asserted only "refused"; the refusal came from a changing window identity. The test now keeps one window identity and asserts the budget reason and the `next` action. |

Integrated test remarks from the E.6 Validator: (1) a real program rollback by link is now executed after a
resource update (skew reported, changes refused with exit 4, project valid); (2) after the old version is
removed, a new identifiable payload (55%) is captured and read back; (3) the contract is semantic restoration
of the owner's `settings.json`, while byte identity holds only when AEE does not write (an enable/disable cycle
rewrites deterministic 2-space JSON, asserted exactly); (4) the mission status assertion checks the refused
phase, the budget reason and a non-empty `next` action.

### E-18 analysis and hand-off (INT-09D/G)

- Why: `mission freeze` checks the AEE helper's own worktree (`root` defaults to the kit; the CLI never sets it)
  and runs the kit's `scripts/check-applicable.py`, the AEE repository checks. From a user kit it now refuses as
  unavailable before any record (E.3/D-E convergence). `gate pass` requires freeze evidence (`requireFreeze`),
  so `close` cannot reach `closed` for a host-project mission.
- What a host-project mission needs: a candidate root equal to the host project's Git worktree (for example
  `-C DIR` or an explicit `--root`), a structural check chosen by the project (an explicit command recorded with
  the freeze, or an explicit "none" with a recorded reason), unchanged content binding, independent gates and
  closure. AEE maintainer tools (`check-applicable.py`, `candidate.py`) stay AEE-specific.
- Owner and change: the native mission contract (`orchestration/native/mission.mjs`, `services/orchestration`,
  registry option for `mission freeze`), owned with INT-09D/G. No E change is safe without that contract; E keeps
  the explicit refusal. Not deferred to INT-09Z.

### Single owner procedure (E-12, optional E-19 live run)

Run once, in a shell where AEE is installed with its launcher and Claude Code is available; it uses a
disposable Claude configuration directory and leaves the real one untouched (Claude Code may ask to log in for
that directory):

```sh
E=$(mktemp -d); export CLAUDE_CONFIG_DIR="$E/claude"; mkdir -p "$CLAUDE_CONFIG_DIR"
aee harness install claude-code --root "$CLAUDE_CONFIG_DIR" --yes
aee quota statusline enable --harness claude-code --root "$CLAUDE_CONFIG_DIR" --yes
claude            # send one short message, wait for the answer, then /exit
aee quota statusline status --harness claude-code --root "$CLAUDE_CONFIG_DIR" --json > "$E/e12-status.json"
echo "$E"         # send this directory's e12-status.json, then: rm -rf "$E"
```

Expected: `data.result.capture.source` is `native` and `data.result.capture.capturedAt` is later than the
procedure start (record it with `date -u` before `claude`), which proves a real Claude Code invocation of the
harness-kit capture. `freshness` only describes the reading's age when `status` runs (default maximum 300 s): a
`stale` reading after a long session still proves the invocation. Evidence to transmit: `e12-status.json` only
(no credentials are written to it). Any login performed for the disposable directory stays with Claude Code's
own credential storage.

### E-12 evidence — real status line session (2026-12-28)

- Program: user archive built from the clean tree at `46eabf1` (`aee-0.1.0-rc.1.tar.gz`, SHA-256
  `e41c2584419831284f501dffebba4b0d0af594d6d2a886b8753183984ab058c3`); 166 members byte-identical to the
  qualified candidate `86a9140`, the only differences being `ROADMAP.md` (documentation, `46eabf1`) and the
  embedded inventory, verified to be exactly the `user`-profile filter of the `86a9140` inventory. Launched
  through the stable `bin/aee` link.
- Isolation: disposable `CLAUDE_CONFIG_DIR`; harness resources installed and status line enabled there only by
  the distributed launcher; the registered command runs the harness kit's `quota-snapshot.mjs` with absolute
  paths. No API key in the environment; owner login with the Claude subscription for that directory only.
- Real session (owner): Claude Code 2.1.326, one short message, status line shown `quota 5h 24% · 7d 72%`.
- Persisted evidence (`aee quota statusline status --json`, `data.result.capture`, no paths or secrets):
  `source: native`, `capturedAt: 2026-12-28T16:37:40.151Z` (procedure start `16:30:36Z`), `responseAt:
  16:38:47.628Z`, windows `fiveHour` 24% (reset `20:10Z`) and `weekly` 72% (reset `2026-12-29T15:00Z`),
  `freshness: fresh` at consultation (108 s), `scriptSource: installed-kit`, `currentNodeAvailable: true`.
- Identity: the same window identities (reset instants) and percentages were captured independently by the
  owner's real configuration at 16:39:28Z, so the reading belongs to the owner's subscription windows.
- Weekly point gap: native `/usage`, consulted by the owner after the capture, showed 73% weekly. The capture
  (16:37:40Z) precedes it and the weekly window only grows; a one-point gap between the status-line payload
  and a later `/usage` reading is temporally consistent and not a contradiction. No cause is asserted.
- Preservation: SHA-256 of the real `settings.json` identical before and after; the real credential entry kept
  its creation date and its modification date precedes the procedure start; Claude Code stored the disposable
  login in a separate entry whose suffix is derived from the disposable directory path. Secret scan of the
  evidence files: no match. Its removal is an owner decision.

## INT-09E E-18 — Host-project mission lifecycle (resolution)

Baseline `e65fa53` (E/G convergence). Cause confirmed on the combined baseline: the canonical
`mission freeze` handler passed a root only through the fixture injection `freezeRoot`, so the native
`freeze` used the kit root and the kit's `scripts/check-applicable.py`; `requireFreeze` then blocked
gates and closure. The native engine already bound and re-verified a candidate at an explicit root.

Solution (same engine, no second lifecycle, no Python in the user runtime):

- `aee -C PROJECT mission freeze --dir DIR --check FILE` selects the host path; without `--check`
  the user-kit refusal (`freeze unavailable`) is unchanged.
- Root: the real path of PROJECT must be the top level of its Git worktree and distinct from the AEE
  program root (neither equal, inside nor containing it).
- Check: a project-relative `.mjs`/`.cjs`/`.js` file, no empty, `.` or `..` segment, every component
  (parents and leaf) inspected with `lstat` (no symbolic link, regular file), committed as a regular
  blob in the clean HEAD candidate and byte-identical to it without Git filters or attributes
  (correction cycle); run by the current Node without a shell,
  inside the existing tracked-mode deadline and output limit, with the caller's effective permissions
  (not a sandbox). Its path, SHA-256 and blob are recorded in `provenance.hostCheck`.
- Integrity: the candidate (HEAD and clean worktree) and the check content are re-verified after the
  run; any change fails the freeze (`content-changed-during-checks`).
- Identity, in both directions (correction cycle): a host-bound mission refuses a freeze of another
  root or check and a freeze without `--check`; gates and closure fail a foreign candidate and
  re-verify the commit binding at the recorded root. Only the declared file is bound (imports from
  ignored or outside paths are not). Freeze Git calls disable `core.fsmonitor`; the base must exist.

Evidence (executed):

| Acceptance | Evidence |
| --- | --- |
| 1–7: begin, admit, freeze of the real host candidate, declared check executed and recorded, commit binding, both independent gates, native `closed` | `tests/integrated_test.py` journey C, from the built and extracted user archive with the stable launcher and an isolated host Git project |
| Invalid/ambiguous root (subdirectory, program root, relative root) | journey C; `tests/native-mission.test.mjs` |
| Changed candidate (dirty worktree, candidate or check mutated during the check) | journey C; native-mission test |
| Incompatible identity (another project for the mission, another check, a freeze without `--check` into a host-bound mission) | journey C; native-mission tests |
| Executed check differing from committed bytes (`ident` attribute), missing base, non-ASCII committed name accepted | native-mission correction test |
| Traversal or symbolic link (`..`, linked directory, committed link) | journey C; native-mission test |
| Absent, non-JavaScript, uncommitted or failing check | journey C (the failing check is a recorded failed freeze, never qualified) |
| Invalid or non-applicable evidence (verdict for a never-frozen candidate) | journey C |

No refusal before the check writes any record; the user-kit refusal without `--check` is kept.
Remaining: E-19 (real Codex runner run), E-13 (multiplatform) and the leaf-only `lstat` of the AEE
development check (`scripts/check-applicable.py`, outside the host path) are unchanged.

## INT-09E E-19 — Distributed Codex runner (resolution)

Baseline `14e0dde` (E-18). Cause: the Codex adapter ran `codex exec` with the owner's native settings
(read-only), which cannot write declared outputs (C.6E reserve). Owner decision: a per-run, explicitly
authorized native `workspace-write` mode, declared by the mission, network disabled; no global change.

Solution (existing contracts reused): `executionConfig: {"sandbox":"workspace-write"}` accepted only on a
native `codex` mission; `workflow run --authorize-codex-sandbox workspace-write` (refused without it, before
the runner); `--journal-dir` (also on `session status|wait|recover|reconcile`); preventive refusal when the
program root, journal or budget lies in the workspace, `/tmp` or `$TMPDIR`; native pre-generation probe
(`codex sandbox -P :workspace`); exec flags `-s workspace-write -c sandbox_workspace_write.network_access=false
-C PROJECT`; post-run acceptance of declared outputs produced by the run only. Provenance evolution
`qualification/int09e19-provenance.json` (`native-adapters.js`).

Real qualification (2026-12-29, Codex 0.180.0, ChatGPT subscription, no API key in the environment), from
the built and extracted user archive and its stable launcher, all AEE state under `.aee/e19` of the AEE
worktree (outside `/tmp`, `$TMPDIR` and the project): runner admission on a native Codex quota snapshot
(five-hour 16%, weekly 3%); one Codex mission `completed`, runner closure `closed`; only `out/probe.json`
and `out/hello.md` created; the probe run by Codex inside its exec sandbox recorded workspace, `/tmp` and
`$TMPDIR` writable, `.git`, home and the five protected AEE roots (program, journal, controller, mission
state, e19 root) denied, network denied for sandboxed commands, while Codex's provider traffic completed
the run. Equivalence: the Codex session trace records `sandbox_policy` `workspace-write`,
`network_access: false`, and a `permission_profile` with root read, project, `slash_tmp` and `tmpdir`
write, `.git`/`.agents`/`.codex`/`.aws` read, network `restricted`, identical to the `:workspace` probe.
Program, controller and mission state fingerprints unchanged; the owner's `~/.codex/config.toml` unchanged.
Refusals from the distributed launcher: missing authorization, journal inside the workspace and an invalid
mode are refused before the runner writes anything.
The real run was repeated on the user archive of the frozen E-19 candidate (176 files, archive SHA-256
`b422071aac79bcb4…`, 12:09Z) with identical results (completed, closure `closed`, same probe, same
`sandbox_policy`/`permission_profile`, protected fingerprints and Codex configuration unchanged).

Correction cycle (Validator: approval/escalation channel and external capabilities not covered by the
sandbox probe; Reviewer: snapshot command and runner temporary directory unprotected, plus observations):
the sandboxed mode now runs a restrictive session (`approval_policy="never"`; `apps`, plugins, hooks,
browser use, computer use and enabled MCP servers disabled by session flags) verified before generation
with `codex debug prompt-input` using the exact exec settings (approval never, workspace-write, restricted
network, no MCP or connector tool); protection extends to `snapshotCommand` paths, the `codex` and `node`
executables and the runner temporary directory (now `JOURNAL/tmp`, orchestrator `tempRoot`); probe denials
count only `EPERM`/`EACCES`; protected files are probed through their directory; special files are never
opened; the exit is recorded before post-run rejection; `--dry-run` reports the same refusals; nearest
existing ancestors are resolved. Real run repeated on the corrected candidate's user archive (176 files,
SHA-256 `cb4b04fb108805f9…`, 12:20Z): `completed`, runner closure `closed`, only the two declared outputs,
identical in-exec probe; the Codex session trace records `approval_policy` `never` (reviewer `user`),
`sandbox_policy` `workspace-write` with `network_access: false`, the same `permission_profile` (network
`restricted`), zero MCP or connector tools listed or called, zero escalation requests; the runner
temporary directory was `JOURNAL/tmp`; protected fingerprints and the owner's Codex configuration unchanged.

Limits: writes to `/tmp` and `$TMPDIR` by the sandboxed mission are permitted natively and not observable
by AEE (critical state is kept outside them); processes outliving Codex, concurrent sandboxed missions in
one workspace, `reconcile --result` reuse and the low-level runner CLI's late refusal are documented
restrictions; the pre-generation evidence is bound into the journaled mission key (adapter identity), not
stored in clear. E-13 (multiplatform) unchanged.

### E-18 reserves (INT-09E E-19 lot)

- `NODE_OPTIONS`/`NODE_PATH` are no longer inherited by the host structural check (they could preload
  unbound code): corrected, with a regression test.
- A base sharing no history with the candidate is refused before the check runs: corrected (diagnostic).
- Time-of-check/time-of-use: the declared check is verified, then run with the caller's privileges; a
  concurrent same-privilege writer could swap and restore it during the run (persistent changes are
  detected after the run). Restriction: do not freeze while other processes modify the project.
- Git filters: the declared check is compared without filters; other tracked files are bound through
  `git status` of the clean HEAD, where filters from the project's local Git configuration apply and may
  run (fsmonitor is disabled). Restriction: freeze only projects whose local Git configuration you trust;
  tracked files imported by the check are bound to the commit checkout, not byte-compared.
- Unexplained transient failures: one full Node run during E-18 reported 4 `not ok` in
  `tests/mission-closure.test.mjs` (unchanged file, totals `fail 0`); three isolated reruns passed. The
  cause and its resolution are not demonstrated; kept as an observation.

### INT-09E E-19-R1 — owner-authorized second correction (mission `int09e19-r1`)

`int09e19` was closed natively `blocked` (closure `f4c05a63…`; Validator blocked twice, Reviewer pass on
the second candidate; verdicts preserved). The correction allowance is not adjustable by governance (by
design), so the owner-authorized second cycle runs as remediation mission `int09e19-r1`. Owner refused
accepting bypassable limitations.

Correction: the declared sandbox mode adds `--ignore-rules`, `--web-search disabled` (and
`web_search="disabled"`), `notify=[]`, `agents.enabled=false`, `sandbox_workspace_write.writable_roots=[]`
and disables `remote_plugin`, `browser_use_external`, `browser_use_full_cdp_access`, `in_app_browser`,
`image_generation`, `skill_mcp_dependency_install` (besides the earlier set); each setting was measured on
Codex 0.180.0 (`codex debug prompt-input` removes the subagent tools only with `agents.enabled=false`;
`--disable multi_agent` has no effect; the render omits code-mode nested tools, so web and image tools are
verified in the real trace). The pre-generation check is anchored to the single `<permissions
instructions>` block (sandbox, network, approval, writable roots) and refuses MCP, connector, web, image
and subagent tools; after the run the adapter verifies the real Codex session trace (unique by `cwd` and
start time) against the same profile and rejects exec-policy `approved_command_prefixes`. Validated on
real data: the full-profile render has no violation; the earlier 13:20 trace is rejected for web/image
tools, subagent tools and exec-policy prefixes. One absolute `codex` executable is resolved from absolute
`PATH` entries (regular, executable), protected and used for every invocation; `snapshotCommand` paths
must be absolute (relative scripts, bare script names, `-m`, `--require`, `--import`, loaders refused).

Low-level runner CLI: its late refusal cannot bypass the authorization (the adapter refuses a declared
mission before any Codex invocation); it only leaves a `start` event to reconcile; recorded for INT-09Z.

Real qualification of the R1 candidate (user archive 176 files, SHA-256 `90f9078b60c14bcd…`, 12:37Z,
stable launcher, all AEE state under `.aee/e19/final3`): `completed`, runner closure `closed`, only
`out/probe.json` and `out/hello.md`, identical in-exec probe (workspace, `/tmp`, `$TMPDIR` writable;
`.git`, home and the five protected roots denied; network denied). The adapter's own trace check
accepted the session; independent reading of the Codex trace: `approval_policy` `never` (reviewer
`user`), `sandbox_policy` workspace-write without network, network `restricted`, writable roots the
project and `/private/tmp`, `approved_command_prefixes` empty (`--ignore-rules` effective), zero web,
image, subagent and MCP tools, zero MCP calls, zero escalations. Protected fingerprints and the owner's
Codex configuration unchanged.

### INT-09E E-19-R2 — trust boundary remediation (mission `int09e19-r2`)

`int09e19-r1` was closed natively `blocked` (closure `14d7b25b…`; Validator and Reviewer blocked on the
same class: executables run outside the sandbox were resolved through `PATH` or links and only their
resolved target was protected). Targeted analysis of the privileged execution chain in an authorized run:
codex calls (adapter, full environment), the budget snapshot command (`runChild`, full environment;
`quota-snapshot.mjs codex` spawning `codex app-server` through `PATH` without `--codex-bin`), claude
missions (bare `claude`), `CODEX_HOME`. Common cause: environment-controlled resolution (`PATH`,
code-loading variables) and executed paths checked only at their final target.

Correction (one mechanism, `integrations/harnesses/trusted-exec.js`, used by the gate and the adapter):
cleaned environment for every unsandboxed child; one trusted resolution of `codex`, `node`, `claude`
whose path is executed; trust = no traversed location (lexical prefixes, link hops, `#!` interpreters
including `env` shebangs) inside the workspace, `/tmp` or `$TMPDIR`; `CODEX_HOME`, program, journal,
runner temp, budget and snapshot paths protected by the same rule; snapshot indirections (`-e`, `-p`,
`-c`, `-m`, `--require`, `--import`, loaders, `--env-file`) refused and codex snapshot modes bound to the
trusted codex by `--codex-bin`; structural reading of session declarations (tool declarations,
developer messages, turn contexts, world state; never user messages or tool outputs), exactly one
complete permissions item, structural trace checks (approval, sandbox, permission-profile write entries
and network) and `approved_command_prefixes` required present and empty. Validated on real data: the
full-profile render and the 12:37Z trace have no violation; the 13:20 trace is rejected; a forged
unclosed permissions item is rejected. The reproduced scenarios (workspace link to codex, writable
`PATH` entries, `NODE_OPTIONS`, script interpreters, unbound codex snapshot, linked snapshot script,
snapshot indirections, `CODEX_HOME` in the workspace, forged blocks, missing world state) are
deterministic tests (`tests/permissions.test.mjs`).

Real qualification of the R2 candidate (user archive 177 files, SHA-256 `8e21af605634e7bd…`, 12:58Z,
stable launcher, PATH limited to the launcher, Homebrew and Node directories, codex snapshot bound with
`--codex-bin`): `completed`, runner closure `closed`, only the two declared outputs, identical in-exec probe;
structural trace check: no violation (approval `never`, reviewer `user`, workspace-write without network,
network `restricted`, write entries project, `slash_tmp`, `tmpdir`, `approved_command_prefixes` present and
empty, zero escalations); protected fingerprints and the owner's Codex configuration unchanged. A hostile
`NODE_OPTIONS` in the owner's own shell prevents the AEE process itself from starting (Node reads it before
any AEE code): the cleaning applies to the children AEE starts, as tested.

Internal correction of R2 (Validator blocked: `env` interpreter in a writable root, snapshot executed from
the workspace cwd with a bypassable deny-list, claude missions loading sandbox-writable project
configuration; Reviewer blocked: project configuration files as an execution channel, with observations
on case/`..` canonicalization, hard links, Git/shell environment variables, shebang arguments, snapshot
cwd, conditional tests, INT-09Z and lessons). Three common mechanisms, no per-case patch: (1) execution of
a path: the `env` interpreter is itself a trusted executable, each traversed location is also checked
after canonicalization, hard-linked executables and shebang path arguments are refused; (2) execution
context of unsandboxed children: snapshot allowlist (trusted node plus one absolute trusted script, journal
as cwd), environment variables dropped by name (loaders, Git, shell, Java, npm) and by value (any absolute
path naming a sandbox-writable location), owner `CODEX_HOME` required trusted and never swapped; (3) project
configuration: authorized plans contain only declared sandboxed codex missions, `.codex`/`.claude`/`.mcp.json`
refused in the workspace at the gate and before every Codex launch, process group of a sandboxed run
terminated after it. Deterministic tests no longer depend on a host codex.

Real qualification of the corrected R2 candidate (user archive 177 files, SHA-256 `5c1e000073ec9d22…`,
13:13Z, run from the project directory as in daily use, snapshot executed from the journal): `completed`,
runner closure `closed`, only the two declared outputs, identical in-exec probe; structural trace check:
no violation (approval `never`, reviewer `user`, network `restricted`, writes project/`slash_tmp`/`tmpdir`,
`approved_command_prefixes` present and empty, zero escalations); protected fingerprints and the owner's
Codex configuration unchanged. Owner precision: the conservative restrictions (mixed plans, workspace
project configuration, snapshot allowlist, hard links) apply only to the authorized sandbox profile; a
regression test shows a mixed claude/codex plan in a configured project with a custom snapshot meets none
of them without the authorization; their daily-adoption impact and resolution criteria are in INT-09Z.

### INT-09E E-19-R3 — trust transitions (mission `int09e19-r3`)

`int09e19-r2` was closed natively `blocked` (closure `2cfd732e…`; Validator pass, Reviewer blocked). R3
reuses the R2 candidate. Trust transitions analysed: before launch (gate: plan, backends, concurrency,
project configuration, Git metadata, quarantine), during execution (one mission, process group terminated),
between missions (configuration and Git re-checked before every privileged call, authentication included),
after a successful, rejected, interrupted or failed run (acceptance only after verified checks), and
before any new privileged run (quarantine). Common mechanisms: (1) every mission of an authorized run must
be a native declared sandboxed codex mission (Paseo and claude refused, Paseo not activated); (2)
concurrency 1 in the authorized profile (conservative, INT-09Z); (3) the pre-call trust check runs before
`codex login status`; (4) `.git` absent at the gate is watched (its appearance refuses the next call and is
an undeclared change); (5) persistent, auditable, fail-closed workspace quarantine in the protected AEE
state directory: pending before every sandboxed exec, cleared only on verified acceptance, rejected with
the undeclared paths, refusing every later `workflow run` (default mode included) until an owner-attested
`aee workflow release`; AEE never deletes or restores owner files. Deterministic tests cover Paseo and
concurrency refusal, quarantine on failure and rejection, refusal in default mode, dry-run and owner
release with audit, Git appearance during and between runs, and refusal before authentication.

Real qualification of the R3 candidate (user archive 177 files, SHA-256 `2fe75f46a5c81b16…`, 13:33Z, run from
the project directory, `AEE_STATE_DIR` under the e19 evidence root): `completed`, runner closure `closed`,
only the two declared outputs, identical in-exec probe; structural trace check without violation (approval
`never`, network `restricted`, `approved_command_prefixes` empty, zero escalations); quarantine audit:
`pending` before the exec, `accepted` after verification (record archived); protected fingerprints, the
owner's Codex configuration and home state unchanged.

Internal correction of R3 (Validator and Reviewer blocked: `identity()` made privileged calls before the Git
and state checks; a mid-run trust refusal was not persisted and the next gate adopted the new `.git`; the
low-level runner CLI and the freeze host path ignored the quarantine; an escaped descendant could change
the trust set after acceptance; observations on cross-run overlap, `pending` labels, relative
`AEE_STATE_DIR`, Git indirection, tests and docs). One workspace guard (`trusted-exec.js workspaceGuard`)
for every AEE entry able to start privileged processes (runMission choke point, hence `workflow run` and the
low-level CLI; freeze host path; `identity` and the adapter before every privileged call): active
quarantine refuses; trust-transition refusals are persisted as `rejected`; on acceptance the trust set is
bound and a later change within that recorded set is quarantined (this does not cover every file an
escaped descendant might modify or a later process might load); pending records
are exclusive and carry a run identifier (acceptance clears only its own); any failure after the exec is
`rejected` with its reason; relative `AEE_STATE_DIR` refused; `.git` file indirections must be trusted.
Deterministic tests cover each scenario (identity ordering, persistence, runMission refusal, exclusive
pending, binding change in default mode, relative state directory).

Real qualification of the corrected R3 candidate (user archive 177 files, SHA-256 `8e23003d618f6565…`, 13:45Z,
run from the project directory, `AEE_STATE_DIR` under the e19 evidence root): `completed`, runner closure
`closed`, only the two declared outputs; structural trace check without violation; quarantine audit
`pending` then `accepted` (record archived) and the trust-set binding written; `workflow release --dry-run`
reports no active quarantine; protected fingerprints, the owner's Codex configuration and home state
unchanged.

### INT-09E E-19-R4 preparation — incomplete, not qualified for release

R4-2 retains the previous blocked candidates and evidence. Preparatory isolation/receipt code is
implemented separately from the native transport and does not promote or execute received outputs.
It copies declared regular input bytes into a private workspace outside temporary writable roots,
keeps owner configuration at source, and records exact received byte digests in a protected manifest.
Unknown consumption contexts are sensitive; explicit ordinary-context attestations do not authorize
execution, and known controls or executable content remain sensitive. Native sandbox containment and
trace verification still require the complete end-to-end qualification.

Independent R4 fixes refuse corrupt trust bindings, retain detailed rejection reasons, keep the
pending quarantine on binding/audit write failure, and describe read-only quarantine checks as
prospective. Targeted deterministic checks cover these behaviors and the preparation/receipt module.
These are implementation checks, not independent Validator/Reviewer gates or E-19 acceptance.

Local Darwin experiments distinguish path anchoring, atomic replacement and conditional publication.
Cooperative locks do not exclude nonparticipating writers. A protected immutable generation published
through one Git reference supports old-value comparison before publication, but does not update a
user checkout. This remains an experimental alternative pending the owner's output-location decision;
no native dependency or generation publication mode has been integrated.

### INT-09E E-19-R4 — isolated generations (resolution, mission `int09e19-r4-claude-1`)

**Status: closed** — accepted candidate `int09e19-r4-claude-1-c2`, Validator and Reviewer PASS, native
closure `c5e3a83f`, commit `2c7b4ca`. Final qualification evidence: user archive `sha256 bc56b3cc…4588`
(layout `r4-claude-q4`), described in the correction-cycle paragraph below; the table records the same
scenarios, first run on the first candidate.

Claude provider episode opened with its own fresh quota acquisition and native admission; the refused
Codex episode `int09e19-r4-2` is preserved unmodified and no Codex consumption was transferred. The
owner-validated architecture is integrated without reopening it:

- each sandboxed Codex mission runs in a private copy of its declared inputs outside temporary writable
  roots; owner project configuration stays at source and is never copied;
- the exact received bytes are recorded in a protected receipt; ordinary outputs need an explicit
  attestation, sensitive outputs an owner batch authorization bound to the receipt manifest;
- accepted outputs are published as a generation in a private bare Git store
  (`AEE_STATE_DIR/generations/<projectKey>.git`, trees and manifest, no commit) through one reference
  updated by compare-and-swap; publication never authorizes execution;
- a dependent mission consumes the pinned parent generation through a protected data view;
- owner routes `workflow generations`, `workflow publish` and `workflow export` (all with `--dry-run`);
  the binary patch is applied by the owner (`git apply --check --index`, then `git apply --index`),
  without an atomicity claim;
- the mission-key identity excludes per-run paths and the parent generation, so a rerun or a resume after
  owner release reuses verified journaled results and dispatches only failed missions;
- on macOS, when `/usr/bin/git` is refused as a hard-linked shim, the trusted Git falls back to fixed
  developer-tool locations, each re-verified outside writable roots.

**Defect found by the real run and corrected.** The first real attempt (layout `r4-claude-q2`) failed
closed before any Codex session: the native probe tried to write into the generation store before its
first publication and got `ENOENT`, which is correctly not accepted as a sandbox denial. A protected
root not created yet is now probed through its nearest existing ancestor (regression test in
`tests/permissions.test.mjs`); a missing path is never accepted as denied.

**Real qualification (2026-12-29, macOS, Codex CLI 0.180.0, Node 22).** First run on candidate c1 from the
user archive `sha256 4a8023c0…a59b` (181 files, layout `r4-claude-q3`); the same scenarios passed again
on the accepted candidate c2 from the final archive `sha256 bc56b3cc…4588` (layout `r4-claude-q4`), with
the stable launcher, on a Git fixture project containing an
owner `.codex/config.toml`:

| Scenario | Result |
|---|---|
| `aee workflow run` with two chained sandboxed Codex missions (`--authorize-codex-sandbox workspace-write`, external `--journal-dir`, budget) | completed, closure `closed`; 29/29 post-run checks |
| Owner checkout after run and after export | HEAD, index and configuration bytes unchanged; worktree clean |
| Generations | one publication per mission; second pins the first as parent; cumulative tree holds exactly the declared outputs; second mission consumed the pinned first output |
| In-sandbox probe | private copy writable; home and network denied; program, journal, controller, state, Git generation store, real project and qualification root denied |
| Real Codex traces | one session per mission, cwd in the private isolation root, `workspace-write`, network off, approval `never` |
| Stale receipt replay | refused (`generation compare-and-swap conflict`), reference unchanged |
| Owner export | dry-run writes nothing; binary patch exported (987 bytes); `git apply --check --index` passes; applied bytes equal the generation |
| SIGINT during a running sandboxed mission | exit 130, cancellation acknowledged, child confirmed stopped, rerun blocked until reconciliation; no generation published; workspace quarantined; new run refused before owner release; owner-attested release recorded |
| Controller and installed program | unchanged |

The interruption verifier first expected the result under `data.status`, while the documented CLI
SIGINT envelope carries it in `error` (exit 130); its verdict is preserved and the corrected predicate
is recorded beside it (first run only; the final q4 run passed with the corrected verifier directly).
Provider consumption of the first run: Codex five-hour window 0 % → 1 %, weekly 21 % unchanged.

R3 reserves carried to INT-09Z are unchanged; the R2 restriction on project configuration is resolved
(sandboxed missions run in a private copy; configuration stays at source, verified unchanged by the real run).

**Correction cycle (gates on candidate `int09e19-r4-claude-1-c1` both blocked).** The Validator found the
user documentation, CHANGELOG and provenance status still describing the real qualification as pending.
The Reviewer found (1) the parent of each publication was re-read at mission setup while inputs came
from the run's data view, so a generation published meanwhile by another writer (concurrent run or
deferred owner publish) could pass the compare-and-swap with stale inputs; (2) the isolated acceptance
binding carried no trust set, so the documented trust-set quarantine was not applied to the project.
Corrections: the parent is pinned to the data-view generation and advanced only by the run's own
publications (a changed reference refuses before launch); isolated acceptance and owner publication
bind the project trust set; documentation aligned (status, private copy as the only writable project
location, `-C PRIVATE_COPY`). Regression tests in `tests/generation-workflow.test.mjs`. The real
qualification was rerun from the rebuilt user archive (`sha256 bc56b3cc…4588`, layout `r4-claude-q4`):
29/29 post-run and 5/5 interruption checks produced directly by the verifier; the real project binding
records `isolated-generation` with its trust set. Codex five-hour window 1 % → 2 %, weekly 21 %.
