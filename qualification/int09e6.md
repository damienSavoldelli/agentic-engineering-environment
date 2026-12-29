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
| E-19 | partially resolved | Deterministic part qualified from the distributed program (`workflow validate`, `workflow run --dry-run`); live runs reuse the INT-09C.6E Claude Code workflow evidence; the remaining live run from the distributed launcher is optional in the owner procedure. Codex runner execution stays unqualified (INT-09C reserve). |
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
