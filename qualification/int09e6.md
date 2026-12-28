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
| C. Operations | Budgeted mission, decisions, diagnostics | INT-09C/D mission lifecycle, runner, telemetry qualifications | From the user kit: `mission begin`, execution admitted, later phase refused by the budget (exit 3), `mission status` next action, `mission freeze` refused as unavailable (documented: AEE checkouts only), `evidence list`, `telemetry report` (experimental) | pass, with the freeze restriction |
| D. Maintenance | Update, roll back, remove | E.4 link operations, E.5 lifecycle separation | Program update by link (project tree unchanged), `version-skew` detected, `project update` (data kept), `harness update`, old version removed, project still valid, clean removal of project and harnesses (owner files intact, private history retained) | pass |
| E. Claude status line | Consent, stable capture, protection, restoration | E.5 stability and guards | Consent refusal (settings unchanged), activation from the harness kit, the registered command run through `/bin/sh` with an empty environment and a status line payload, reading by `quota read` and `statusline status` (fresh), capture still working after the old program version is removed, harness removal refused, `disable` restores the owner settings | pass (simulated invocation) |

Not executed: a real Claude Code invocation of the status line. Claude Code renders the status line only
in an authenticated interactive session, which needs the owner's credentials and provider activity; doing
so only to qualify would touch the real installation and generate activity, both excluded. Missing
evidence: one owner-run interactive session with a disposable `CLAUDE_CONFIG_DIR`, observing the capture
store update (destination: E.6.1, owner step).

Not qualified here: programmatic execution with real harness CLIs (`aee workflow run`), Linux, Windows,
and features of branches not converged into this candidate.

## Consolidated register of INT-09E reserves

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
