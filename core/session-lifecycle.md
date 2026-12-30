# Session lifecycle

INT-06B.3 implements a local, harness-independent execution ledger in
[session-lifecycle.mjs](session-lifecycle.mjs). It is a reservation and reconciliation
boundary, not a scheduler or workflow engine. It imports no harness, SDK or methodology.

## Identities and state

The trusted host supplies stable SHA-256 mission and execution keys. The runner's
mission key covers canonical workspace and mission ID; changing a prompt, backend
or inputs cannot bypass an outstanding execution. A fresh opaque UUID identifies
each reserved execution. The optional `providerSessionId` is a stable opaque
SHA-256 reference to an observed provider-session binding, never a raw native ID.
The runner derives it from the existing Paseo preflight fingerprint, which includes
session identity and configuration. It is null for native CLI execution and Paseo
injections without a session identity interface. It is not an authentication receipt.

| State | Meaning and permitted next steps |
| --- | --- |
| `running` | Reservation persisted before submission; submission may or may not have occurred. A validated return can complete it; interruption makes it unknown. |
| `cancel-requested` | Cancellation intent recorded; termination unconfirmed. A validated return or matching reconciliation may resolve it. |
| `unknown` | No sufficient current execution evidence. Only reconciliation may establish running or a terminal state. Cancellation intent remains available. |
| `succeeded` | Validated adapter completion or trusted exact-execution completion observation. Immutable; does not assert business acceptance. |
| `failed` | Trusted exact-execution observation confirms terminal failure. Immutable; an explicit new reservation may retry. |
| `cancelled` | Cancellation requested and a trusted exact-execution observation confirms cancellation. Immutable; an explicit new reservation may retry. |

`reserve` rejects outstanding work even with a changed execution key. Within one
ledger, an outstanding non-null provider-session reference also blocks a second
mission using that reference. A successful execution cannot reserve the same key
again. The runner retains existing completed-evidence reuse and supplies a fresh
key when completed evidence is invalidated or an authorized correction runs.

## Persistence and reconciliation

`openSessionLifecycle(privateDirectory)` holds an exclusive local lock until
`close()`. Operations serialize in process. Each accepted transition appends and
syncs a fixed-schema record to `sessions.jsonl` before returning. New directories
use mode 0700 and files 0600. The host must provision trusted, owner-only storage
outside tracked content; existing directories, symlinks and permissions are not
audited or repaired. The runner uses its ignored `.orchestration/lifecycle/`.
Records contain only opaque identities, fixed states and cancellation intent:
no prompts, results, errors, paths, credentials, native payloads or settings.

Reopening validates the schema and transitions. Truncation, corruption, impossible
identity changes and uncertain writes fail closed. A crash leaves reservations
outstanding; lock presence is not process-liveness evidence. Verify local ownership
and actual execution state before manually recovering a stale lock. Preserve the
private history. Do not remove ledgers to evade reconciliation.

For explicit recovery, close the runner first, open its lifecycle directory and
use `get(missionId)` to obtain the persisted execution. Supply
`reconcile(executionId, observe)` with a trusted, bounded, read-only observation
returning exactly `{ executionId, providerSessionId, state }`. The observation must
refer to the exact execution, not just the provider session. Missing responses,
exceptions, unsupported states and identity mismatches persist `unknown`.
`running` remains outstanding; `cancelled` requires prior cancellation intent.
Reconciliation never submits work. Only an explicit subsequent reservation can
retry a confirmed terminal failure or cancellation. No automatic resume exists.

`requestCancellation(executionId)` durably records intent only. The caller owns
the cancellation mechanism. The runner continues to signal its existing adapters,
records intent on abort, and conservatively records `unknown` on interruption or
error. Native process cancellation behavior and all permission/authentication
guards remain unchanged. A timeout or disconnect never becomes confirmed failure
or cancellation in the ledger.

## Supported boundary

The runner checks outstanding state before adapter preflight. Legacy journal
starts lacking a matching accepted result also block automatic restart. Completed
legacy results remain reusable. Legacy unfinished work requires manual evidence
recovery; no migration invents remote termination evidence. A crash between journal
result and lifecycle completion can conservatively block even completed work.

No native resume/probe or automatic remote observer is supplied. Optional Paseo
lifecycle mutation/reconciliation binding is deferred: the existing 0.22.4
adapter exposes a session fingerprint and validated turn result, not an atomic
exact-AEE-execution terminal receipt. Session idle, disappearance or client disposal
cannot prove that a particular interrupted execution stopped. No SDK stop/resume
method or remote guarantee is assumed, and no new SDK investigation is needed.
Paseo remains operationally disabled and fail-closed under INT-06B.1.

Locks and duplicate prevention cover cooperating callers sharing this local ledger,
not different journal directories, renamed missions, hosts or unrelated clients.
Trusted host observations are not independently authenticated. An observation can
become stale; no atomic observation-and-submit protocol, exactly-once side effects,
power-loss qualification or quota-savings measurement is claimed. Evidence validity
and correction policy remain with the existing runner. Effect Workflow is untouched.
See qualification (source archive: `qualification/int06b3.md`).

## Lock owner metadata (INT-07)

The lock file now records the opening process id and host. It lets the runner's
[session automation](../orchestration/programmatic/README.md#session-automation) prove a
same-host owner dead; it is not evidence that the owner's children or remote work
stopped. State transitions and reconciliation rules are unchanged.

## INT-06B.4 observation metadata

New persisted rows also contain an allowlisted `telemetry` object with fixed
operation (`reserve`, `complete`, `interrupt`, `cancel-requested`, `reconcile`) and
UTC timestamp. Public method return values retain the original record schema.
Reopening validates this metadata and accepts legacy rows without it. Older ledger
readers cannot reopen new rows; use the current implementation for recovery.
No state transition or cancellation guarantee changes. The
[read-only metrics projection](../observability/metrics.md) counts these operations
separately from execution outcomes; missing legacy metadata stays unavailable.
