# Execution harness integrations

Status: Native Codex and Claude Code adapters integrated from ORCH-03/04.

For owner-authorized sandboxed workflows, [trusted execution](trusted-exec.js) passes only
named locale, terminal, proxy and absolute home/configuration/certificate inputs to privileged
children. PATH is rebuilt from protected absolute directories; values traversing sandbox-writable
locations are removed. Unknown variables, interpreter loaders, API overrides and relative
configuration paths are excluded. Subscription authentication is still verified by the adapter.
This boundary does not change ordinary unsandboxed workflows or the owner's global environment.
It may omit a custom environment input; support requires an explicit reviewed allowlist change.
It does not contain same-user OS processes or prevent a trusted executable/configuration changing
after verification. E-19's sequential/mixed-plan restrictions, escaped-descendant limitation and
owner-controlled quarantine recovery remain in force; this change qualifies only environment flow.

The shared [adapter implementation](native-adapters.js) holds native CLI execution,
subscription-auth checks and result normalization. It is not a universal provider
API. [Codex](codex/README.md) and [Claude Code](claude-code/README.md) also provide
opt-in role templates for direct/native use. They do not require the runner or AIDD.

No dependency is installed. No provider, model or reasoning effort is selected.
The runner's adapters reject known API credentials/provider overrides and fail closed
on unrecognized authentication. This is not a comprehensive inspection of native
configuration or proof of native permission enforcement. No live sessions are
launched by local integration checks.

INT-06A adds [the optional Paseo 0.22.4 binding](paseo-adapter.js), separate from
native mechanics and optional methodologies. Structural integration is accepted;
operational qualification transfers to INT-06B and execution remains unqualified
and fail-closed with `verifySubscription` preserved. It uses exact interfaces read
from the existing INT-02 installation and scripts, without copying third-party
implementation.
The installed package declares Apache-2.0; it is external and unbundled. Historical
dependency audit concerns remain unresolved. No package or daemon is required by
native execution. [Runner configuration](../../orchestration/programmatic/README.md#optional-paseo-execution)
and [qualification limits](../../qualification/int06a.md) describe the subscription
verification blocker, owner-provisioned agents and unqualified live behavior.

INT-06B.2 adds an optional [Paseo denial binding](paseo-permissions.js) to the
harness-independent [permission decisions](../../security/permissions.md). It
inspects the bound pending tool request and submits denials only. No execution
adapter, native settings or subscription guard changes; see
[supported scope and SDK limitations](../../qualification/int06b2.md).

INT-06B.3 adds a [harness-independent session ledger](../../core/session-lifecycle.md),
used by the runner to reserve execution and block uncertain retries. Existing native
and Paseo adapters and permission helpers are unchanged. Cancellation is recorded as
intent; no Paseo remote lifecycle binding or termination guarantee is added.

INT-06B.4 adds an optional execution-bound `observe(receipt)` callback to the
programmatic adapter invocation. Trusted integrations may await it to persist
allowlisted measured metadata in the existing journal. No result-schema or
permission change is introduced. Native timeout errors now carry a fixed timeout
code. Delivered adapters do not assume usage/quota fields or provider response
identities; optional Paseo normalization remains unsupported by the qualified
pinned contract. See [receipt semantics](../../observability/metrics.md).
