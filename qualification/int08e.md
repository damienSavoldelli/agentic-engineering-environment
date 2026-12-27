# INT-08E — CLI, usability and distribution

## Frame and authority

Entry: expected branch `feat/int08e-cli-distribution`, baseline
`cc47ca3a8c22c1a11e4e838c9089e109e9551c39`, clean worktree confirmed.
The repository has no explicitly selected local mission contract; the native mission
contract supplied by the owner's AEE installation governs entry. Scope: E1–E6,
small deterministic facade and path/diagnostic fixes, operational documentation.
Codex native direct execution; owner-selected model/effort unchanged. AIDD
Frame / Deliver / Check applied proportionally; no separate orchestration engine.
Only independent Validator and Reviewer are delegated, with fresh contexts and the
same frozen commit, no peer reports or recursive delegation. At most two concurrent
checks, one bounded correction cycle; stop on a further failure or unmet prerequisite.
Local scoped Conventional Commit authorized; no publication or global mutation.

Prerequisites at baseline: source and Python/Node ready; existing A–D evidence reused.
No live qualification prerequisite is consumed: it belongs to INT-08F. No mission
budget file or owner quota readings were supplied, so no artificial quota baseline,
mission admission or provider activity is created for this implementation mission.
Telemetry is unavailable: the required `AEE_AIDD_TELEMETRY_LIB` and rollout input
are not configured. Runtime thread availability alone grants no declaration. Native
consent, ingestion and ledger availability are not established; no private discovery,
declaration, ingestion or consent change is performed. Measured consumption and
quota savings are unavailable, never zero.

## Deliver

- `aee` resolves its own distribution and invokes the existing Python CLI. Legacy
  commands remain supported. `mission`, `run`, `session`, `quota` route unchanged
  argument arrays to existing implementations without shell, cwd or policy changes.
  Process replacement retains native signal handling and execution identity.
  Help works offline; `config` reads the installed selection after integrity checks.
- Installed components operate without the source checkout. Installer protections,
  explicit global scopes, dormant opt-ins, private modes, conflict refusal, manifest
  hashes, no-op update and prior-snapshot rollback semantics remain intact.
- Claude configuration roots become absolute before statusline registration.
  Diagnostics expose Node/script availability and one prioritized owner action;
  installed-kit preference and manual fallback reuse integrated A–D mechanisms.
- [Daily workflow](../docs/guides/daily-workflow.md), installation/configuration,
  operations, quota guide, root README/roadmap, compatibility, governance, indexes
  and changelog align with actual commands. The reported `b9d211e` integration gate
  verdicts are recorded with [owner provenance](int08-integration.md#reported-final-integration-gates).
  The historical missing INT-08A Validator reservation remains explicit.

## Debt mapping and limits

The supplied DET/G identifiers have no fuller definitions in tracked repository
content; mapping is restricted to the mission's described behaviors.

| Item | Disposition and evidence boundary |
| --- | --- |
| DET16 / G-09 | Self-relative installed entry point; isolated source-removal, relocation, replication and update/rollback checks. Native registrations and owner budget paths still require explicit re-registration after moves |
| DET07/08/09/10/11/21/23/27 usability | One discoverable workflow and recovery/refusal table; existing native doctor and runner decisions reused. Unknown sessions never restarted, trust never approved by diagnostics |
| G-08 | OPT-01 inspected; [remaining main protection actions](../governance/README.md#int-08e-g-08-evidence-boundary) for an authorized administrator. Remote enforcement unverified; no remote reads or changes |
| Security/evidence | Mandatory independent gates, candidate binding, atomic role claims and quota reserves untouched; no new execution or approval path |

Implemented is distinct from synthetic qualification. No Linux or Windows
qualification, live native CLI/schema campaign, demonstrated quota savings or
production readiness is claimed. Effect remains experimental, Paseo inactive,
RTK/Context Mode optional, telemetry consent unchanged. No paid API or external
lab/asset import. The portable launcher requires Python; Node routes use selected
PATH Node 22+. No package download, daemon or global installation change.

Native `freeze` intentionally refuses another worktree, including an installed kit
inside a different project. External-project native freeze remains unsupported;
use explicit project contracts and independent evidence, or the existing runner.
Interrupted installation writes still require manual snapshot recovery; operations
remain single-process. Statusline/native registrations use absolute owner paths and
need explicit consent to update after relocation. No automatic registration repair.

## Check

Consolidated affected campaign on macOS (Darwin arm64), Python 3.14.0,
Node.js 22.14.0, December 27, 2026:

- `python3 -m unittest discover -s tests -p '*_test.py'`: **36 pass**, no skips
  or failures, including six new CLI tests. Temporary roots only; no actual global
  installation changes. Source-removal/relocation, replication, dry-run, configuration
  update/rollback, integrity refusal and statusline registration/relocation passed.
- `node --test tests/integration.test.mjs tests/int08-integration.test.mjs tests/quota-snapshot.test.mjs`:
  **23 pass**, no skips or failures. Existing integration binding, manual provenance,
  stale observation, reserve and capture checks; synthetic native inputs only.
- `check-foundation.py`, `check-integration.py`, `check-distribution.py`,
  `check-applicable.py cc47ca3a8c22c1a11e4e838c9089e109e9551c39`, `git diff --check`:
  **pass** (208 exact distribution files). No provenance baselines changed.

One bounded correction cycle was used after the first independent review identified
that terminating a forwarding facade could leave its Node child running. Delegated
routes now replace the facade process; an isolated PID/SIGTERM regression exercises
that contract without provider activity. The correction's affected Python campaign
(`python3 -m unittest discover -s tests -p '*_test.py'`) passed **37 tests**, no
failures or skips; all four structural commands above and whitespace checks passed
again. Node implementations and their 23-test campaign are unchanged. Both independent gates must judge the corrected
frozen candidate; earlier verdicts do not satisfy final acceptance.

Independent gate verdicts belong to the frozen candidate and are returned separately,
avoiding a candidate that contains its own later verdict.
Unchanged A–D evidence (203 Node pass, 7 optional skips, 30 Python pass) is historical
integration evidence and is not represented as a new E campaign.

## INT-08F transfer

Owner-operated live qualification must assess actual Codex/Claude trust, permissions,
per-worktree hook lifecycle, unchanged Claude quota freshness and official manual
fallbacks, provider result schema/reconciliation compatibility, real installation
adoption and stable Node paths. Assess external-project native candidate requirements
before claiming that workflow supported. Verify native telemetry authorization,
consent, ingestion, ledgers and actual prospective attribution before measurement.
Measure supervision and comparable account/quota context before claiming savings.
Administrator review of actual main protection remains a separate owner decision.
