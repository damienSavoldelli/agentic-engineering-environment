# INT-07 — Claude Code quota configuration

Status: implemented; qualified live on one host with real subscription data.
Baseline: `8082c82d54649d3dae1ccec79584fd756ff065fe`. Date: 2026-12-26.
Branch: `feat/claude-quota-configuration`. Claude Code 2.1.326, Node.js 22.14.0,
Python 3.14, macOS. Mission declared natively (`aidd telemetry task`).

## Delivered

| Layer | Location | Responsibility |
| --- | --- | --- |
| Parsing, presentation | `scripts/aee.py claude-quota` | actions, `--yes` consent, interactive enable/preview/decline/skip menu |
| Application service, native integration | `scripts/claude_quota.py` | detection, plan, enable, disable/restore, decline, backup, atomic settings write |
| Core policy | `core/quota-snapshot.mjs` | conversion, `claudeStoreUpdate`, stored snapshot validation |
| Provider capture/acquisition | `scripts/quota-snapshot.mjs claude-capture` / `claude --store` | status line stdin capture, private store, snapshot command |

Only `statusLine` is written in Claude settings; every other key is preserved by value
(JSON is re-serialized with two-space indentation; file mode kept). A concurrent change
between read and write is refused. Existing custom status lines and status lines changed
after activation are unresolved conflicts unless `--replace-existing` is explicit.

## Live qualification (owner-authorized, this Mac)

| Step | Result |
| --- | --- |
| Detection | no user, local, project or managed `statusLine`; `preview` planned `enable` |
| Activation | `enable --yes`: only `statusLine` added, unrelated settings identical, private backup and state (0700/0600) |
| Capture | the running session reloaded the setting without restart; store written within seconds with five-hour and weekly windows, no session, transcript or model data |
| Freshness | further renders with unchanged readings did not re-date the capture; `claude --store --max-age-seconds 1` refused it as stale |
| Admission | native-only policy: admitted; reserve leaving no provider capacity: `fiveHour: execution provider capacity exhausted`; 1 s `maxSnapshotAgeMs`: `stale snapshot` |

Activation remains in place. Restore with `python3 scripts/aee.py claude-quota disable --yes`.

## Checks

`node --test tests/quota-snapshot.test.mjs tests/budget-gate.test.mjs`: 14/14 pass.
`python3 -m unittest discover -s tests -p '*_test.py'`: 24/24 pass (7 new).
Full `tests/*.test.{mjs,cjs}`: 107 tests, 100 pass, 0 fail, 7 pre-existing environment
skips. `check-integration`, `check-distribution`, `check-applicable`, `check-foundation`: pass.

## Limitations

- The status line command points to the AEE copy that ran `enable` (here the
  development checkout). Removing or switching it to a revision without
  `claude-capture` stops captures; snapshots then go stale and admission refuses.
- `capturedAt` is the time a new reading is first observed, not the provider's
  response time. A session idle long after its last response can still contribute a
  higher reading than the store with a recent capture time.
- Captures need an interactive subscriber session after a first response; headless
  or API-key sessions provide none. Fractions round up, so sub-point changes do not
  re-date the capture (conservative staleness).
- Concurrent renders use a lock file; a render that finds a fresh lock skips its
  write; a lock older than 10 s is treated as abandoned.
- `disableAllHooks` is reported but not changed. Only the user-level settings file
  is inspected; a project, local or managed `statusLine` takes precedence and would
  prevent captures while status reports AEE enabled (none existed here).
- Steady usage never re-dates the capture, so a long session at constant usage yields
  stale snapshots and refused admission until usage changes or a window resets.
- The command records the absolute Node path; after a Node version manager change,
  status shows `upToDate: false` and `enable --yes` updates it in place.

## Independent review

One independent Reviewer inspected the frozen candidate: ACCEPT, no blocking finding.
Non-blocking items (menu conflict handling, AEE-created settings file removal, unique
backup names, capture temp cleanup) were fixed; settings-precedence, steady-usage
staleness and Node path drift are documented above. The same reviewer confirmed: ACCEPT.

## DET-16 — architectural note for future evolution

`aee.py` parses all commands with one flat `argparse` parser and hand-written
cross-option exclusivity checks. `claude-quota` follows that pattern instead of
introducing subparsers; a second configuration family would justify migrating to
per-command subparsers. The stored snapshot is read by both Node (acquisition) and
Python (status freshness) without a shared schema file. INT-07G-Q2 adds `tests/fixtures/claude-quota-store.json` shared by Node tests of `storedClaudeSnapshot` and the snapshot accepted by `claudeStoreUpdate`, and a Python `store_status` test with injected time covering availability, capture time and windows.
