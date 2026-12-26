# INT-06B.3: Session lifecycle and reconciliation

Status: **Closed at its validated local lifecycle scope** by owner instruction.
Baseline: `297e667a6ed74cf70761a4e7ad7d5d71f24304ec`; branch
`feat/int06b3-session-lifecycle`. Local closure commit authorized; no push, PR or
merge authorized.

## Closure scope

Closure preserves the implementation, all recorded evidence and the limitations
below without extending qualification. Local duplicate prevention and restart
protection apply to cooperating callers sharing one local ledger. They do not
implement remote execution observation, remote resume or remote cancellation.
Cancellation intent and trusted-host reconciliation of synthetic terminal
observations do not establish remote termination or enforcement. Existing native
cancellation mechanics remain unchanged.

Paseo 0.22.4 remains operationally disabled and fail-closed. INT-06B.1's unresolved
authentication provenance and INT-06B.2's permission reservations remain unchanged.
No investigation is reopened and no existing tests are rerun. The recorded test
and distribution evidence below is reused. Closure performs targeted Git scope,
whitespace and implementation-fingerprint checks, and records the local commit
using normal hooks. No push, PR, merge or remote operation is included.

## Delivered scope

The [reusable lifecycle ledger](../core/session-lifecycle.md) is independent of
harnesses, methodologies and orchestration engines. It reuses the existing runner's
exclusive-lock, serialized append and file-sync pattern; no dependency or workflow
engine is introduced. The runner now reserves execution durably before submission
and refuses unfinished work before adapter preflight. Existing completed-result
reuse, selective invalidation and bounded corrections remain in place.

| Acceptance | Deterministic evidence and limits |
| --- | --- |
| 1. Stable identity and transitions | Opaque mission/session references and per-attempt UUID survive reopening; terminal states and binding changes reject invalid transitions. Native session reference remains null because the adapter does not expose it. |
| 2. Duplicate prevention | Concurrent reservations permit one outstanding execution; exclusive opening rejects a second owner; another mission cannot reserve the same outstanding non-null session reference. Scope is one shared local ledger. |
| 3. Persisted recovery | Running reservation survives close/reopen; unknown and cancellation intent replay; corrupt/truncated/impossible histories reject. No crash-injection or power-loss qualification claimed. |
| 4. Reconciliation before retry/resume | Outstanding reservations reject even changed keys; exact-execution running observation still blocks; confirmed terminal failure permits an explicit new reservation. Reconciliation itself submits nothing. Runner has no automatic remote observer or resume. |
| 5. Unknown/inconsistent remote state | Missing, thrown, mismatched and unsupported observations persist unknown and block retry. Session idle/disconnect never establishes termination. |
| 6. Cancellation | Request intent persists separately from terminal cancellation; running or missing observations cannot confirm it. Exact cancellation observation requires prior intent. Runner interruption records unknown plus intent. |
| 7. Native independence | Synthetic native adapter auth and execution succeed without an SDK or permission authority; existing framework-free runner test passes. |
| 8. Existing security guards | Native auth rejection and unchanged permission arguments checked; selected missing-subscription-verifier test still rejects before auth/work. Production adapters, resolver and permission modules match baseline bytes. |

The runner also blocks legacy unfinished starts. Unknown execution remains blocked
across restart and prompt changes without invoking adapter preflight again.
Successful ledger completion concerns the execution returning validated output,
not business acceptance: a structured blocked result can still finish a turn.
The runner records success only after result validation, evidence snapshot and
durable result journaling.

## Focused checks

Environment: local macOS, Node 22.14.0. All execution/auth/provider responses are
synthetic; only private temporary files and in-process fixtures are used.

- `node --test tests/session-lifecycle.test.mjs tests/integration.test.mjs`:
  the three existing integration cases passed. Initial lifecycle fixtures exposed
  cleanup ordering and a noncanonical temporary-path legacy record; corrected
  fixtures only. The subsequent lifecycle-file run passed **8/8**.
- Adding the shared-provider-session reservation guard justified another affected
  lifecycle-file run: **7/8** passed; the malformed-identity fixture hit the earlier
  provider conflict guard. Setting its synthetic session reference to null isolates
  identity validation. The focused case rerun passed **1/1**. Final affected coverage
  is **8 passing lifecycle cases**; no production relaxation was needed.
  The cancellation case additionally reopens its ledger to check persisted unknown
  state and cancellation intent; its affected-case rerun passed **1/1**.
- Selected existing `tests/paseo.test.mjs` cases (`backend changes`,
  `workspace-scoped`, `effective Paseo configuration changes`, `candidate tampering`,
  `unavailable subscription verification`): **5/5 passed**. They cover selective
  invalidation, legacy/native reuse, identity-sensitive reuse, bounded independent
  gates and the existing authentication guard. A later metadata-availability
  refinement justified rerunning only `effective Paseo configuration changes`:
  **1/1 passed**.
- Baseline-byte comparison: native adapter, Paseo execution adapter, optional
  permission binding, permission decision capability, adapter resolver and both
  package manifests unchanged.
- `python3 scripts/check-distribution.py`: **PASS**, 124 exact public files, safe
  package paths, packaged local links and unchanged dormant defaults.
- `git diff --check` and new-file whitespace checks: **PASS**.

The INT-06B.1 and INT-06B.2 records remain authoritative and unchanged. Their
historical authentication/permission evidence is reused; no investigation, prior
laboratory campaign, broad audit or unrelated suite was reopened.

## Limitations and stop boundary

No live process, agent session, daemon, remote operation, paid API, dependency
installation/modification, model/effort change or permission/authentication
investigation occurred. No third-party code or assets were imported.

An optional Paseo lifecycle binding is **not delivered**. Existing pinned 0.22.4
session fingerprints are reused without new SDK inspection. The available adapter
contract provides no exact-AEE-execution terminal receipt for interrupted work;
session snapshots and client disconnects cannot supply that guarantee. No stop,
resume or cancellation acknowledgement interface is invented. Paseo remains
operationally disabled and fail-closed under INT-06B.1. Remote termination and
atomic reconciliation-and-submit remain unsupported and unqualified.

The host must supply trusted owner-only storage and truthful bounded observations.
Stale locks need manual ownership review; legacy unfinished starts need manual
evidence recovery. No provider probe, automatic retry, resumed native session,
cross-directory/host exclusion, exactly-once side effects, measured quota savings
or remote permission enforcement is claimed. A crash between result journaling
and lifecycle completion may conservatively require reconciliation. Existing
native cancellation mechanics remain unchanged. Effect Workflow and broader
orchestration refactoring remain planned. Stop at this supported local increment.
