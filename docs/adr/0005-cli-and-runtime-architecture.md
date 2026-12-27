# ADR 0005: CLI contract and runtime convergence

Status: Accepted (2026-12-27) after independent final validation and review of
candidate `ec539b5` (pass with non-blocking reservations, tracked in the
[INT-09 roadmap](../../ROADMAP.md#int-09ab-acceptance-reservations)). Owner decisions
of 2026-12-27 are recorded below. Target architecture; not implemented.
Complements ADRs 0001–0004; does not supersede them. Public contract:
[CLI contract](../cli-contract.md). Packaging: [distribution strategy](../distribution-strategy.md).

## Context

Observed at baseline `d22654d` (inspection only, no measurements):

- **Facade** `aee` → `scripts/aee.py` (Python 3.11+ standard library, ~450 lines):
  argparse lifecycle (install/update/rollback/uninstall/status/validate/config/
  version/doctor), `claude-quota` presentation over `scripts/claude_quota.py`, and
  `route()` which `execv`s Node for `mission`, `run`, `session` and `quota`.
- **Node.js 22+** (ESM/CommonJS JavaScript, no npm runtime dependencies): core
  policy/evidence (`core/*.mjs`), native mission CLI, programmatic runner, harness
  adapters, quota snapshots, telemetry. Each has its own hand-written argv parser
  and usage string. Paseo and Effect are optional pinned dependencies.
- **No TypeScript sources** exist; "TypeScript integrations" are JavaScript ESM
  with a private `package.json`.
- **Python-only deterministic tooling**: distribution/foundation/integration
  checks and `candidate.py`; tests in both runtimes.
- Distribution: reviewed source tree copied by explicit inventory
  (`distribution/files.json`) into `.aee/kit/`; no package channel.

Consequences today: two runtimes for the full daily workflow (install/config need
only Python; mission/session/quota/run need Node); four argv parsers with diverging
help, option and exit-code conventions; no single place to generate help,
completion and reference docs; `os.execv` does not preserve process identity on Windows.

## Options

| Option | Effort | Runtime deps | Portability | Testability / maintainability | Startup | Compatibility |
| --- | --- | --- | --- | --- | --- | --- |
| 1. Keep hybrid as is | None | Python + Node | Windows `execv` gap persists | Four parsers drift; contract enforced by convention only | Python + Node on delegated routes | Full |
| 2. Rewrite in TypeScript | High: all modules, build pipeline | Node + build toolchain | Good | Typed, but discards qualified code and evidence | Node only | Risky; requalification |
| 3. Converge progressively on Node.js, keep JavaScript | Low–medium: port ~800 Python runtime lines (lifecycle, Claude statusline service) | Node 22+ only at runtime | Good; enables npm and single-file executables | One registry, one parser; Python suites reused as black-box tests | Node only | Legacy argv kept by registry aliases and a Python shim |
| 4. Python as permanent CLI shell over Node | Low | Python + Node permanently | Two runtimes for every channel | Registry possible, cross-language services | Python + Node | Full |

Shared application services (structured results, no printing or prompting) are
orthogonal and required by every option to serve the CLI, the future SDK and MCP (INT-09H).

## Decision (recommended)

1. **Declarative command registry first.** One language-neutral, versioned registry
   (domains, actions, arguments, options, conflicts, stability, aliases, exit codes,
   examples) is the single source for parsing rules, help, completion, generated
   reference docs and legacy-alias mapping. The Python facade consumes it first,
   with no runtime change.
2. **Shared application services.** Every action is a service function returning
   a structured result; adapters (CLI, SDK, MCP) handle presentation, prompts and
   exit codes. Existing modules already follow this split in places (`claude_quota.py`,
   `core/*.mjs`); extend the pattern, do not rewrite working logic.
3. **Progressive convergence on Node.js 22+ as the single runtime (option 3).** A
   Node entry point implementing the registry becomes canonical in INT-09E; the
   Python lifecycle and statusline service are ported behind the existing Python
   test suites run as black-box tests against both entry points. `python3 aee`
   remains an optional compatibility shim through 1.x. New v1.0 installations
   require only Node.js 22+.
4. **No TypeScript rewrite.** Keep JavaScript; adopt `// @ts-check` with JSDoc for
   new and touched modules and generate `.d.ts` for the SDK when INT-09H needs it.
   No TypeScript source migration. `typescript` as a dev-only checking dependency
   is evaluated in INT-09D0/E and added only if justified (with license and
   provenance review); its absence never blocks a runtime path.
5. **Python stays for maintainer tooling** (repository checks, candidate freeze)
   until replacing it is useful; it is not a runtime requirement after convergence.
6. **Unchanged boundaries:** no LLM in deterministic paths; model, effort and native
   permissions owner-controlled; Paseo disabled and fail-closed; Effect experimental;
   RTK and Context Mode optional; optional dependencies never loaded implicitly.

## Consequences

- Smallest change that delivers the contract: the registry and output/exit layer
  (INT-09C/D) land without porting anything; convergence is a separate, reversible step.
- Installation will need Node instead of Python after INT-09E; standalone
  artifacts (INT-09F) remove the need for a preinstalled runtime where justified.
- Python 3.11+ is not required by new v1.0 installations; it remains needed only
  for the optional shim and maintainer tooling.
- [R] Registry format: JSON, for cross-language use during the transition;
  minimal schema fixed in the INT-09 D0 shared-contracts step.
- Startup overhead of each entry point is not measured; INT-09D records it before
  and after convergence instead of assuming a gain.
