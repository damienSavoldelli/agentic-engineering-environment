# INT-06B.2: Programmatic permission decisions

Status: **Closed at its validated local scope** by owner instruction. Local
permission decisions are deterministically validated; Paseo denial routing is
synthetically verified. Remote permission enforcement, atomic native-session binding
and automatic native approval remain unqualified. Baseline:
`c7547a62d20ac7ad142258a0c57156edb5e456c5`; branch
`feat/int06b2-programmatic-permissions`. The local closure commit is authorized;
no push, PR or merge is authorized.

The existing advisory security declaration has no runtime consumer. This increment
adds one [small business-decision capability](../security/permissions.md), plus a
separate optional harness binding. It does not introduce an orchestration engine,
change mission schemas, split the runner or implement INT-06C.

Closure preserves the implemented decision capability and optional denial binding
without code changes, all recorded test evidence and the limitations below. A
validated local business decision is not evidence that a remote provider enforced
it. Existing evidence is reused; no investigation, experiment, audit or test is
reopened or rerun. Targeted working/staged/committed Git whitespace and scope checks
and implementation-fingerprint comparisons accompany the local closure commit
using normal hooks. Paseo remains optional, operationally disabled and fail-closed;
INT-06B.1's unresolved authentication provenance is unchanged.

## Implemented and checked scope

The trusted application issues opaque in-process authorization only after explicit
owner/business authorization. Scopes are exact mission, execution, request,
operation (`file.read`/`file.write`) and normalized resource keys, with explicit
validity bounds. Capability identity, private issuer state and synchronous
consumption prevent copies, cross-issuer use and repeated allows. Active matching
denials take precedence. Malformed, expired, unknown and out-of-scope inputs deny;
missing authorization requires the owner. Native approval requirements remain
with the owner; business authority never changes native restrictions.

Records contain only a local sequence, fixed outcome and fixed reason; the optional
binding adds a fixed submission status. No secrets, identifiers, native payloads,
paths, capabilities or raw errors are logged or persisted by the new modules.
Lexical resource validation is not filesystem confinement. Trusted host normalization
and native checks are prerequisites, not capabilities supplied by this increment.

The optional Paseo helper checks a fixed Codex agent/session/workspace/cwd against
pending permission state, rechecks before denial, and sends only a request-specific
`{ behavior: 'deny' }`. It reserves attempts synchronously and never retries after
an uncertain outcome. It neither approves requests nor edits native controls.

| Acceptance | Deterministic evidence and qualification limit |
| --- | --- |
| 1. Explicit scoped decisions | Exact unused grant plus native permitted returns allow; fixed native-approval requirement still requires owner |
| 2. Forbidden/ambiguous/out-of-scope | Deny precedence, unknown operation/native status, path ambiguity, extra fields and changed scope reject |
| 3. Missing authorization | Require-owner; no native response or authority inferred from a prompt |
| 4. Expiry/replay | Expired/future grants, expired requests, copies, foreign issuer, reused capabilities/request IDs and regressing clocks reject |
| 5. Native authority | Native denial is terminal; native approval is never replaced by a business allow; no permission setters or bypass flags |
| 6. Paseo binding | Observed provider/session/agent/workspace/request matching, payload drift and duplicate-submit checks; atomic native-session binding unsupported by SDK, no automatic approval |
| 7. Native independence | Native fixture succeeds without permission authority/SDK; native adapter, resolver and Paseo execution adapter bytes match baseline |
| 8. Authentication guard | Original guard unchanged; one selected existing missing-verifier test still rejects before auth/work |

## SDK boundary

Read-only inspection was limited to installed client/protocol 0.22.4 declarations
and the permission-response implementation. Both manifests declare Apache-2.0;
no third-party implementation was copied or modified. `PaseoAgentHandle` exposes
`refresh/current/respondToPermission`; the latter accepts requestId and a response.
The real handle delegates to `respondToPermission(agentId, requestId, response)`.
The real driver sends `agent_permission_response` with agentId/requestId/response,
without sessionId or expected-session comparison and without a response acknowledgement.

One test uses the installed public `createPaseoApi` with a synthetic driver, actual
agent handles and the actual driver's response method, replacing only its send
sink with an in-memory collector. It creates no real client connection, process,
daemon or session. Other tests use strict synthetic handles.

Snapshot matching cannot exclude a native-session replacement between the last
refresh and response. Accordingly, only denial submission against the observed
binding is qualified; remote denial enforcement and atomic session association are
not claimed. There is no native approval path in the new helper and no automatic
permission handling in the production execution adapter. That adapter continues
to reject pending permissions. Claude handling is unsupported by this helper.

| Inspected artifact, relative to @getpaseo | SHA-256 |
| --- | --- |
| client/dist/index.d.ts | 8efde9a5c4c8e47c2e80f82d9d4561174d514e6539667cd0ac9ad802282922b0 |
| client/dist/index.js | 279b4cac2562c4d61666f07565e60c5dac52aac2cbc651525e7817380c125625 |
| client/dist/daemon-client-core.js | d71ba5f23298aa0a07bae8ea285c22ecd8eef821d8487bd30496f4f231ea4b25 |
| protocol/dist/agent-types.d.ts | 9d0c9d1166340545f7758e88b1bbe3caaa23f32b4e3063ecd161681f3b60f28b |

## Focused checks

Environment: local macOS, Node 22.14.0, installed client/protocol 0.22.4. The SDK
root in these commands is a private explicitly supplied installation location;
no machine path is tracked.

- `node --test tests/permissions.test.mjs`: initial 14/15 passed. One clock-negative
  fixture attempted issuance after clock rollback; issuance correctly refused.
  Corrected the fixture to test an existing capability and verify issuance rejection.
- `AEE_PASEO_SDK_ROOT="$PRIVATE_PINNED_ROOT" node --test tests/permissions.test.mjs`:
  15/16 passed after the fixture fix. The only failure was the new real-SDK fixture
  missing `getLastServerInfoMessage`, needed by actual handle construction.
- After adding that synthetic driver method only:
  `AEE_PASEO_SDK_ROOT="$PRIVATE_PINNED_ROOT" node --test --test-name-pattern='pinned SDK' tests/permissions.test.mjs`:
  **1/1 passed**. Combined affected coverage is **16 passing tests**, including the
  real pinned SDK contract case; earlier 15 passing cases were not needlessly rerun.
- `node --test --test-name-pattern='unavailable subscription verification' tests/paseo.test.mjs`:
  **1/1 passed**, targeted to the new helper's non-activation boundary.
- Exact baseline-byte comparison: native adapter, Paseo execution adapter and
  programmatic adapter resolver unchanged. No native flags, permissions, model,
  effort, auth settings or orchestration code changed.

- `python3 scripts/check-distribution.py`: **PASS**, 120 exact public files;
  inventory includes the five new public files and checks packaged local links.
- `git diff --check` and targeted new-file whitespace check: **PASS**.

No additional historical tests, audits or live processes were needed. These results
are retained unchanged as evidence for the authorized local closure commit.

INT-06B.1 remains closed as partially qualified; its controls, 21 synthetic tests,
8 disposable experimental tests, both containment failures and unresolved
authentication provenance remain authoritative. No authentication investigation,
containment experiment, historical lab, broad audit or unrelated suite was reopened.

## Reservations and next qualification boundary

The authority trusts host issuance, clock, scope normalization and native-state
classification. It authenticates neither the owner nor the OS. An allow is a business
decision, not an execution credential. Memory-only capabilities intentionally cannot
survive process restart; new authority requires fresh explicit business authorization.
No durable multi-host replay ledger, filesystem isolation, event/restart recovery,
permission UI, persistent grants or native hooks are delivered.

GO for using the pure decision capability within its documented trusted-host
scope. NO-GO for automatic native approval or live Paseo activation. Any later
operational qualification requires separately authorized native permission checks,
safe payload-to-operation mapping and effective-denial evidence. Atomic provider
session preconditions/acknowledgements need supported SDK guarantees before an
automatic approval binding can be qualified. INT-06B.1 prerequisites remain in force;
this mission does not authorize or investigate their resolution.
