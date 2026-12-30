# Execution harness integrations

Status: Native Codex and Claude Code adapters integrated from ORCH-03/04.

The restrictive Codex profile is qualified only for CLI `0.180.0`. Preflight refuses unknown or
malformed version output before authentication/execution and rechecks the version when reusing a
cached preflight. Existing rendered-declaration and real-trace checks remain mandatory. The version
is part of execution identity; legacy unversioned identities are not silently upgraded or relabelled.
No installed version or owner configuration is changed. A version string does not attest executable
bytes against same-user replacement between checks and launch.

The isolated adapter requires an explicit `viewGeneration`: `null` for a genuinely empty protected
store, otherwise the generation object used to build the data view. Missing/invalid pins refuse at
construction, and a store that differs from the declared pin refuses before launch. The canonical
workflow already supplies this pin; direct adapter callers must supply it too. Only the run's own
verified publications advance it. The field declares context; it does not authenticate its caller.

The built-in isolated adapter invokes the programmatic runner's `verifyPublication` callback
after receiving verified output bytes and before advancing a protected generation. The guard
checks the current mission key, dependency evidence and declared-input drift; the runner repeats
those checks before accepting the result. A detected contract/dependency change leaves the parent
generation in place and retains the rejected quarantine/receipt. Generation compare-and-swap is
unchanged. This is an observation boundary, not atomic isolation from same-user filesystem writes
between the guard and publication. Direct adapter callers without the runner callback retain the
isolation unit's input checks, but have no runner dependency/plan binding.
The real project's trust-set hash is fixed at setup, checked before execution/publication and after
publication, and retained as the accepted binding. Concurrent configuration edits are never silently
rebound as trusted. A change first detected after compare-and-swap retains quarantine and the published
generation for inspection; it does not roll back a generation or restore owner files.
Runner-bound receipts also carry the execution key outside the model envelope. Before accepting or
reusing an isolated result, the adapter verifies its published ancestry, project, manifest, receipt,
mission, execution key and output hashes. Malformed, absent or changed publication evidence refuses
without another model dispatch. Legacy receipts/generations remain readable, but a legacy publication
without an execution binding cannot establish this stronger runner recovery proof.

New identity-bearing runner starts retain a content-only `reconciliationKey` hash in addition to
the unchanged execution key. Existing `session reconcile --result` verifies it, the bound rejection
diagnostic and output evidence, then preserves the original identity-bearing key; the next run
still checks its live adapter identity before reusing a result. Raw adapter configuration is not
stored. Legacy identity-bearing starts lacking that evidence remain unqualified for this recovery.
An unpublished isolated receipt cannot establish a runner result. After a deferred owner publication
or interruption between publication and result journaling, use
`aee session reconcile PLAN.json --mission ID --generation OID --journal-dir DIR`.
The recorded process must have completed and the protected generation must bind the original
execution and mission; current input/dependency evidence must still match. The existing journal
lock, durable append and lifecycle reconciliation retain the identity-bearing key, so a normal
resume can reuse the upstream result. No provider call, execution permission, checkout write or
automatic retry is introduced. Dry-run creates no data view or journal record. A crash after the
result/reconciliation append completes idempotently; if only a result is already journaled, use
`--journaled`. Missing completion, legacy unbound receipts, changed context or ambiguous history
refuse. Data views and generation reads do not provide an atomic transaction against same-user OS
writes between checks; those containment limits remain explicit.

For owner-authorized sandboxed workflows, [trusted execution](trusted-exec.js) passes only
named locale, terminal, proxy and absolute home/configuration/certificate inputs to privileged
children. PATH is rebuilt from protected absolute directories; values traversing sandbox-writable
locations are removed. Unknown variables, interpreter loaders, API overrides and relative
configuration paths are excluded. Subscription authentication is still verified by the adapter.
This boundary does not change ordinary unsandboxed workflows or the owner's global environment.
It may omit a custom environment input; support requires an explicit reviewed allowlist change.
`NODE_TEST_CONTEXT` is never passed and `AEE_STATE_DIR` is dropped when it lies in a sandbox-writable root, so
a privileged child must not resolve AEE state itself (`quarantineRoot()` would fall back to the default state
directory); the parent service resolves the state and refuses when it is sandbox-writable (INT-09Z convergence).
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
and qualification limits (source archive: `qualification/int06a.md`) describe the subscription
verification blocker, owner-provisioned agents and unqualified live behavior.

INT-06B.2 adds an optional [Paseo denial binding](paseo-permissions.js) to the
harness-independent [permission decisions](../../security/permissions.md). It
inspects the bound pending tool request and submits denials only. No execution
adapter, native settings or subscription guard changes; see
supported scope and SDK limitations (source archive: `qualification/int06b2.md`).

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


INT-09Z bounded artifact reads: `prepareArtifactView` captures requested bytes while validating
one current generation once per operation through `readCurrentGenerationFiles`. Every output
and baseline is still checked, including unrequested files. Only requested verified buffers are
returned after the final store guard. There is no persistent cache, reusable trust token, supplied
manifest or caller-selected pin. The operation retains a single generation snapshot even if a later
publication advances current. Existing store/project/path/size/hash guards and data-only authority
remain. Single-file and published-ancestry APIs retain their existing contracts.
