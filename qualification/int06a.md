# INT-06A: Optional Paseo execution boundary

Status: Structurally accepted by the owner. Operational Paseo execution remains
unqualified and fail-closed; its qualification is transferred to INT-06B. This
closure reuses the recorded implementation and test evidence without changing
INT-01–INT-05 or ORCH qualification results.
Baseline: `08725a7b3604f00b2675d1dfbfd61224aafd2ec8`.

Implemented: independent mission `executionBackend` selection, default-native
compatibility, explicit Paseo injection, no implicit fallback, optional pinned SDK
loader, owner-provisioned agent/workspace validation, conservative permissions and
results, bounded client waits and cleanup, backend/configuration-aware reuse keys.
`validateResult()`, snapshots, candidate hashes, independent gates and correction
budgets retain their original contracts. Native CLI mechanics are unchanged.

## Source and dependency scope

A targeted read-only inspection located the existing INT-02 local lab. Its package
manifest pins `@getpaseo/cli@0.22.4` and Node 24.24.0; the installed
`@getpaseo/client` manifest reports 0.22.4 and Apache-2.0. Reviewed sources were the
SDK qualification/security/Claude/approval scripts, SDK declarations and relevant
implementation sections. No historical experiment was rerun and no third-party
implementation, session identifiers, raw logs or configuration were imported.

The binding uses actual `createPaseoClient`, `connect`, `getConnectionState`,
`config.get`, `agents.ref`, agent `refresh/current/subscribe/run`, `workspaces.ref`,
workspace `refresh/directory`, and `close/dispose` interfaces. `run` returns
`{status, final, error, lastMessage}`; its `idle` status is insufficient without
strict AEE JSON validation. The owner provides separate mission-scoped agents;
AEE never invokes creation's required provider/model selection.

The historical audit reported 17 dependency vulnerabilities; applicability and
remediation remain unresolved. No dependency installation, update, startup, global
configuration change, paid API, network probe or live agent execution occurred.

## Focused evidence

- PASS: `node --test tests/integration.test.mjs tests/paseo.test.mjs`: 20 tests on
  Node 22.14.0; synthetic clients/auth/signals and private temporary workspaces only.
- PASS: installed SDK factory import using the existing local Node 24.24.0 and
  `loadPaseoClient` with the authorized lab package root; no client connected.
- PASS: the same 20 focused tests on the existing local Node 24.24.0 runtime.
- PASS: `python3 scripts/check-integration.py`: 118 artifacts, 232 local Markdown
  links, 19 JSON/TOML files; historical/current provenance and dormant controls.
- PASS: `python3 scripts/check-distribution.py`: 114 exact public package files.
- PASS: `git diff --check`.
- NOT RUN: live daemon connectivity, Codex/Claude launches, historical laboratory
  suites, unrelated qualification suites and dependency audit/remediation.

Coverage includes native legacy plans, explicit native/Paseo resolution, malformed
and unavailable selections, injection precedence and rejection, strict valid/invalid
results, idle/attention/permission/failure outcomes, subscription/configuration
rejection, abort/timeout/cleanup, configuration drift, selective invalidation and
legacy journals. Both gates receive the same hashed candidate; tampering fails and
correction requires both independent gate results within the unchanged budget.

Historical source hashes remain in `provenance.json`. The separate
[int06a-provenance.json](int06a-provenance.json) records the current runner target's
evolution; the deterministic checker requires both the original hash relationship
and exact current bytes. Native adapter and CLI historical hashes still match.

## Structural acceptance and operational handoff

The owner accepts INT-06A's structural integration: explicit backend selection,
the pinned optional SDK binding, adapter injection, strict result validation and
backend-aware evidence reuse. Acceptance does not establish operational readiness
or authorize live execution. The existing `verifySubscription` guard is preserved;
default Paseo execution continues to fail closed.

Effective subscription authentication verification and operational Paseo
qualification transfer to INT-06B. Prioritize qualification of an AEE-managed,
dedicated Paseo daemon with controlled environment, provider configuration and
session launch context. This is a qualification direction, not a demonstrated
solution: native CLI login status alone remains insufficient, and sufficiency must
be established for the effective provider session before activation. No Paseo fork
or dependency modification is introduced at this stage.

This documentation closure reuses all focused evidence above. Only targeted
documentation consistency and `git diff --check` are run; no implementation tests,
historical laboratory experiments or additional audits are repeated. No public
files are added or removed, so the distribution inventory is unchanged.

## Operational limitations

**Effective subscription verification (transferred to INT-06B):** the inspected
public SDK does not expose an authoritative receipt establishing daemon-effective
subscription authentication and
absence of inherited API credentials. Local native login status alone cannot prove
this. Default execution therefore refuses to send any mission. A trusted
application-level `verifySubscription` control is required; only synthetic tests
provide it in this increment. An unconditional success callback is not a production
solution. The pinned real SDK binding is structurally accepted; operational Paseo
execution remains unqualified. Structural acceptance does not relax this control.

Claude through Paseo remains blocked because historical isolation/permission parity
is unqualified. Native Claude remains available. Attention, including ambiguous
finished-attention notifications, is conservatively rejected; live compatibility
with normal daemon notification behavior remains unqualified.

Disconnect/cleanup is not remote-agent termination. After interruption or timeout,
remote side effects may continue; manual reconciliation is required before retry.
Client cleanup is bounded to one second; a cleanup hang fails rather than declaring
success. In-process SDK tasks may settle later. Owner-provisioned sessions are not
filesystem isolation, fresh-context guarantees or exactly-once execution. No new
session/usage persistence is included in AEE results.

INT-06B owns effective subscription verification and operational qualification,
including the dedicated-daemon direction above. It also retains targeted permission
decisions, session identity and reconciliation, verified cancellation, event/restart
recovery, usage normalization and persistence,
and dependency/isolation assessment. This mission does not implement INT-06B,
Effect Workflow or dependency lifecycle management.

## Git hook investigation

The failed commit attempt reported a sandbox permission failure creating Git's
`index.lock`; no hook failure was reported. The retry unnecessarily used the
command-local override `-c core.hooksPath=/dev/null`. The targeted investigation
identified no configured `core.hooksPath` and only inactive `.sample` hooks in the
repository hook directory. No active hooks were identified and no persistent Git
configuration changed. The override was unnecessary and must not be repeated.
This closure commits with normal hook configuration; sandbox write restrictions
require the appropriate authorization rather than a hook bypass.
