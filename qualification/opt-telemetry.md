# OPT and telemetry integration evidence

Status: Implemented portable policies and opt-in utility. Inherited qualification
is partial; the new checks cover packaging changes only.

## Provenance and redistribution

Selected original engineering material comes from `pea-tracker` revision
`8e597120b9606f48adac8919bd353cd8673d40c6`. Its general license is PolyForm
Noncommercial 1.0.0. During KIT-01B the owner confirmed ownership of the original
assets and explicitly authorized their selected redistribution under Apache-2.0.
That authorization does not cover third-party dependencies. No AIDD helper code,
private policy allowlist or privileged launcher is bundled.

| Source inspected | SHA-256 | Treatment |
| --- | --- | --- |
| `scripts/telemetry-context.cjs` | `e7b5c6f8c4aaf47bbcdee206537d555bea460feb1dbb99e3a3400348bd392072` | Attribution implementation retained; external helper loading and explicit sidecar selection adapted |
| `AGENTS.md` | `14f0829fbd5a1806c54e91c3dfe876bfe5a094ece8400c78b1be7753796f8182` | Generic governance/security decisions adapted; private/project-specific content excluded |
| `aidd_docs/tasks/2026_12/2026_12_23_opt02-opt03-telemetry/qualification.md` | `3ef99e6b285a6e9c9005da5c75aefa8c9e9058a565be325af4528e522fb5d5b5` | Curated inherited findings below; no raw records copied |
| `.codex/hooks/aidd-telemetry/lib/telemetry-dir.cjs` | `08afaa5c86424eba8785525b2bf970a0bbd1895c0ebd971407e6817e93bb5f35` | Interface inspected only; external dependency |
| `.codex/hooks/aidd-telemetry/lib/git.cjs` | `c7f9f58013688ddb0ad3ed552d3d0759642ff15e59cf30e1cc327b656879abd4` | Interface inspected only; external dependency |
| `.codex/hooks/aidd-telemetry/lib/consent.cjs` | `5128d95d3e0d764aaf4b9afa6a1887ec730e5f01d1600aa1204cc2352d60a967` | Interface inspected only; external dependency |
| Owner-installed OPT-01 launcher | `2b1203d8f7d43ff661a47087bb22cc0fd9d439496b72ccc47029c8057559fdb7` | Read-only implementation inspection; no execution, copy or installation |

The local OPT policy was consulted only for its top-level configuration shape;
no machine-specific entries are copied. The launcher observations establish a
restricted normal-push design and preserve business authorization as a separate
requirement. They do not establish independently qualified portable enforcement.
No additional OPT research or laboratory qualification was run.

## Inherited evidence reused, not rerun

The existing telemetry record reports six successful synthetic tests and owner-
accepted prospective qualification on eight already-collected response identities:
six calls after their explicit declarations attributed correctly; two earlier child
calls correctly remained unknown. No duplicate identity counting was found. This
is not automatic full-lifecycle child attribution. Earlier blocked collection
snapshots in the source are historical; the final owner-accepted prospective scope
is the applicable conclusion.

Bindings apply from declaration time. Observed versus declared branch/worktree
metadata remain distinct. Children require their own explicit declaration; no
inferred inheritance or historical reassignment occurs. Native ingestion must
already supply usage rows; the report never ingests or edits the native ledger.
Claude rows pass through unchanged; that path is synthetically tested only.

## Integration changes and checks

The imported script's only behavioral integration changes are:

1. Replace project-relative AIDD helper imports with lazy loading from the explicit
   owner-authorized `AEE_AIDD_TELEMETRY_LIB` directory. Declaration validates the
   expected helper function interface. Read-only reporting needs no external helpers.
2. Require an explicit private `--store` instead of silently choosing a native global
   telemetry-sidecar location. Attribution, temporal boundaries, consent decisions,
   identity checks, locks, counters and duplicate handling remain unchanged.

These are portability requirements, not a rewrite. The external helpers execute
trusted installed code and remain version-dependent; the inspected helper hashes
identify the observed interface, not a compatibility guarantee for other releases.

New check: `node --test observability/test/portability.test.cjs` on Node.js 22.14.0,
Darwin arm64, 2026-12-24: **3 passed, 0 failed**. Fixtures are temporary and synthetic.
The checks establish explicit sidecar selection, absence/relative helper-path refusal,
loading of a synthetic helper interface, and read-only report packaging without
native helpers while preserving supplied counters and unknown attribution. They
are not the original six-test campaign and invoke no native LLM or real telemetry.

Adapted script SHA-256:
`fdaec54b401b8f0b3c07ed2f180de54d1c4d88e9ac6ca83ec52549e8147e3304`.

## Limits

No live declaration, collection, native ingestion, permission qualification or
Claude live attribution was performed here. Effective model/effort verification,
full child lifecycle binding and broader telemetry attribution remain incomplete.
No quota saving is established from token counts; subscription quota, inference-only
time, human supervision and API invoice costs are not measured by this utility.
Portable security templates are advisory and disabled; native security mechanisms
remain authoritative. Independent Validator/Reviewer results for the stable AEE
candidate are recorded separately by the integration mission.
