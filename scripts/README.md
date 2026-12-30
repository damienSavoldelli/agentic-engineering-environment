# Repository scripts

The canonical entry point is `node cli/aee.mjs` (installed: `node .aee/kit/cli/aee.mjs`; Node.js 22+
only). The optional legacy facade `python3 aee help` (installed: `python3 .aee/kit/aee`; Python 3.11+ and
Node.js 22+) keeps the rc.1 forms: `mission`, `run`, `session` and `quota` forward arguments to the
existing native lifecycle, runner and quota scripts; `config` reads the validated installed selection.
No business logic, native approval or retry policy is duplicated. See the
[daily workflow](../docs/guides/daily-workflow.md). Legacy entry points remain supported.

The stable launcher is `bin/aee` (INT-09E.4; link it into a `PATH` directory, see the
[installation guide](../docs/guides/installation-configuration.md#install-the-program-and-the-stable-launcher)).

Maintainer tools (`check-*.py`, `candidate.py`, `build-archive.py`,
`measure-contracts.mjs`, `measure-context.mjs`, `measure-delegation.mjs`) exist only in a source checkout (repository or source archive);
the user archive ships the runtime scripts only
([profiles](../distribution/profiles.json)).

- `node scripts/lifecycle.mjs install|update|validate|status|config|uninstall|rollback` (INT-09E.3,
  implementation `core/services/lifecycle.mjs`): the single lifecycle implementation; the facade
  form below keeps its option checks and runs it.
- `python3 scripts/aee.py install|update|validate|status|version|uninstall|rollback` (legacy facade,
  optional; canonical: `aee project|harness …`): offline project lifecycle and explicitly selected global AEE sidecars; `--migrate-from`
  copies an intact AEE selection and `--dependencies` prepares exact optional pins.
  See the [configuration guide](../docs/guides/installation-configuration.md).
- `python3 scripts/aee.py doctor [--node <executable>] [--sdk-root <directory>]` (legacy facade,
  optional; canonical diagnostics: `aee doctor`): read-only runtime capability/package metadata report. Uses the dependency-free
  `runtime-capabilities.mjs` probe; never installs or activates packages.
- `python3 scripts/check-distribution.py`: exact public inventory and release metadata.
- `python3 scripts/build-archive.py build --out DIR [--profile user|source] [--dev] | verify ARCHIVE`: reproducible local
  release archive and checksum ([contract](../docs/distribution-strategy.md#release-archive-contract-int-09e1-e2)).
- `node scripts/measure-contracts.mjs`: deterministic serialized byte/character sizes of
  representative runner envelopes (legacy, previous, current) and role-addressed
  delegation policy bytes; no tokens or model calls.
- `node scripts/measure-delegation.mjs`: INT-09G.2 proportionate versus delegate-all
  delegation on synthetic scenarios: simulated counts/units and the real runner with stub
  adapters; no model call, tokens, quota or cost.
- `python3 scripts/check-applicable.py [base-ref]`: runs the distribution check whenever
  files are added/removed against the base (default `main`) or the inventory changed, and the
  integration check: full for provenance-pinned inputs, otherwise scoped to affected links and
  JSON/TOML (changed Markdown/JSON/TOML files and files linking to deleted paths).
- `python3 scripts/check-foundation.py`: read-only KIT-01A structural contract,
  original license and concise agent entry points. Python 3.8+ standard library.
- `python3 scripts/check-integration.py [--changed PATH... --deleted PATH...]`: read-only local
  links, portable JSON/TOML (all, or the affected scope), provenance target hashes and
  opt-in/configuration invariants (always). Python 3.11+.
- `python3 scripts/candidate.py freeze|verify`: Git-aware file/hash manifest for
  independent controls over uncommitted changes. Excludes only its own manifest and
  the explicitly named closure/verdict records; these exclusions are recorded.
- `python3 scripts/aee.py claude-quota [status|preview|enable|disable|decline]` (legacy facade) and
  `aee quota statusline …` (canonical): Claude Code quota status line configuration, implemented once in
  Node ([statusline service](../core/services/statusline.mjs), entry [statusline.mjs](statusline.mjs), INT-09E.3.2);
  `--interactive` for the menu, `--yes` for consent, `--claude-dir` to target another directory.
- `node scripts/quota-snapshot.mjs codex|claude|claude-capture|claude-statusline|manual|prefer-manual`: prints one budget
  quota snapshot from a supported native interface or an owner file; see
  [native quota acquisition](../orchestration/programmatic/README.md#native-quota-acquisition)
  and [quota admission](../docs/guides/quota-admission.md).
  For a sandbox refusal, classify the current redacted diagnostic before choosing recovery.
  When the owner authorizes it and the harness supports it, request native approval for the
  same immutable-controller acquisition or mission phase command before asking for an external
  terminal operation. A refusal stops that path. The helper never escalates itself, retries
  automatically, changes permissions or configuration, or turns a manual observation into native
  evidence. The existing owner-authorized `manual-recovery` remains the bounded fallback.
  On macOS with Codex CLI 0.180.0 (INT-09Z Z-01, 2026-12-30), the default sandbox refused
  `app-server` opening `goals_1.sqlite`; the local `proxy` and `daemon version` interfaces also
  failed with a socket permission error. Native approval of the unchanged controller command
  acquired fresh quotas and admitted a real mission. This qualifies the approved path in that
  environment; acquisition entirely inside the sandbox and automatic approval remain unqualified.
  Do not redirect Codex's home, copy credentials/history, disable state features, start a daemon,
  or edit global settings as an acquisition workaround. Raw databases and diagnostics stay private.
- `node scripts/telemetry-context.cjs ...`: explicit private preflight/declaration/report/coverage
  entry point; see [prerequisites and authorization](../observability/telemetry/README.md).

Checks/freezing make no network calls, install nothing and call no LLM. They do not
detect every secret or qualify native permissions, effective model/effort or cost.
The candidate tool writes only its curated manifest when explicitly frozen.

The runner's [CLI](../orchestration/programmatic/README.md) launches real native
missions only when authorized; it is not an installation check. No privileged launcher,
native settings merger or automatic global activation is supplied.
