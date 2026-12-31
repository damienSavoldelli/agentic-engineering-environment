# Scoped permission decisions

Status: INT-06B.2 closed at its validated local scope. Local decisions are
deterministically validated; the Paseo denial binding is synthetically verified.
Remote enforcement, live permission handling, filesystem confinement and
authentication qualification are not claimed. See
closure, evidence and limitations (source archive: `qualification/int06b2.md`).

The [decision module](permissions.mjs) is standard-library-independent JavaScript.
It performs no execution, SDK loading, filesystem access, network access, logging
or persistence. The existing disabled configuration declaration remains advisory;
this module does not consume it or infer authority from mission prompts.

## Business authority and technical restrictions

`createPermissionDecider({ now })` creates one private authority for a host process.
Only trusted application code may call `issueAuthorization` after checking explicit
owner/business authorization. Do not expose issuance to an agent, prompt, plan,
provider payload or model-generated policy. Possession of an SDK permission request
does not supply business authority. The service does not authenticate the human.

`issueAuthorization({ effect, scope, notBefore, expiresAt })` accepts only `allow`
or `deny` and an exact scope with all five fields:

| Field | Meaning |
| --- | --- |
| missionId | Authorized mission |
| executionId | Fresh host-assigned mission execution identity; do not reuse it across runs |
| requestId | Unique pending operation identity; do not reuse it within an authority |
| operation | Supported `file.read` or `file.write`; shell/Git/network/permission changes are unsupported |
| resource | Exact normalized workspace-relative POSIX resource key; no patterns, absolute paths, traversal, escapes or prefix grants |

Validity bounds are explicit safe-integer epoch milliseconds, inclusive
`notBefore`, exclusive `expiresAt`. The scope is copied; later caller mutation
cannot broaden it. The returned frozen, opaque capability carries no serializable
authority. Copies, forged objects, foreign authorities and old-process capabilities
are rejected. There is no import, renewal, refund or permission-escalation API.

The host must derive the resource and operation from the actual requested action
using trusted normalization and native evidence. Lexical resource keys do not
resolve symlinks, case aliases, mounts or filesystem races. This is a decision
capability, not a filesystem executor. It does not interpret shell strings, tool
descriptions, suggestions or arbitrary native permission payloads as authorization.

`decide({ request, authorization, native })` accepts the same scope fields plus
`request.expiresAt`. The native classification comes from trusted harness evidence:

| Native observation | Treatment |
| --- | --- |
| permitted | An exact, valid, unused business allow can return `allow` |
| denied | Terminal `deny`; business authorization cannot override it |
| approval-required | Business approval still cannot satisfy native approval; return `require-owner` |
| Missing/unknown | `deny`; do not infer permission from absence of a refusal |

Malformed/ambiguous requests, unsupported operations, expired requests and
out-of-scope/expired/untrusted capabilities deny. Matching active deny rules take
precedence even if the caller omits their capabilities or supplies an allow.
Missing business authorization returns `require-owner` when native evidence is
otherwise usable. The service does not synthesize human approval or change native
settings. Native controls still apply when an application executes an allowed action.

An allow synchronously consumes both the capability and request ID before returning;
execution failure does not restore either. A fresh capability cannot reopen that
request ID. Native and explicit policy denials also close their request IDs.
Owner-required decisions leave the request pending for a later explicit grant.
All checks occur on one synchronous decision path, avoiding concurrent double use.
An invalid/regressing clock closes the authority. Validity expiration is rechecked
at decision time, not continuously enforced after an external operation starts.

Keep the capability, authority and native classification private in the trusted
host. Replay state is in memory only. Recreating an authority loses its pending
requests and denial policies, but does not recognize any old capabilities: obtain
new explicit authorization; never automatically reissue persisted grants. Multi-host
coordination, durable replay ledgers and grant revocation workflows are not delivered.

## Sanitized records

Every decision is a frozen `{ sequence, decision, reason }` record. Outcomes are
`allow`, `deny`, `require-owner`; reasons are fixed implementation codes. No mission,
execution, resource, capability, provider payload or raw error is returned in a
record. Sequence numbers are local correlation only, not an authorization receipt.
The module does not store records on disk. A caller may retain sanitized records;
raw requests/capabilities must remain private and must not enter tracked evidence.

## Optional Paseo denial binding

`paseoPermissionBinding({ client, binding, decider, timeoutMs })` in
[paseo-permissions.js](../integrations/harnesses/paseo-permissions.js) uses the
0.22.4 agent-handle interfaces: `agents.ref`, `refresh`, `current` and
`respondToPermission({ requestId, response })`. The caller supplies an already
owned client loaded through the existing pinned SDK mechanism. It starts/connects
nothing and is not wired into the production execution adapter or CLI.

The fixed private binding includes missionId, executionId, agentId, provider
(`codex` only), providerSessionId, workspaceId and cwd. Invoke the returned function
with `{ request, authorization, signal }`; requestId must be the native permission
ID, mapped by trusted host code. Unsupported IDs or requests fail closed.

It requires a connected client and matching agent/provider/session/workspace/cwd,
and exactly one matching pending tool request. It evaluates with native
`approval-required`, never `permitted`. An owner-required result sends nothing.
A deny is reserved before awaiting, followed by a second snapshot/payload check,
then exactly `{ behavior: 'deny' }` is submitted for that request. No allow,
selected action, input rewrite, persistent permission, mode, sandbox or option
update is sent. Unknown/plan/question/mode requests are not auto-answered.

The binding adds `response: 'not-sent'` or `'deny-submitted'` to the sanitized
decision record. One binding instance attempts a given native request at most once;
transport failures, timeout and abort produce a fixed diagnostic and require
manual reconciliation. It never retries. It does not close an externally owned
client or claim cancellation of remote work. Reuse one binding per session; do
not recreate it to evade an uncertain response outcome.

**Pinned SDK limitation:** the wire response carries agentId/requestId, not a native
session ID or atomic expected-session condition. It returns after sending, without
a provider acknowledgement. Snapshot matching cannot exclude a concurrent session
replacement after the last check. Only observed binding and denial submission are
qualified; atomic session binding and effective remote denial are unqualified.
Because an automatic allow could approve the wrong or broader native operation,
this increment deliberately supplies no Paseo allow path. AEE business allows do
not remove native human approval requirements.

The existing execution adapter still rejects pending permissions, and mandatory
`verifySubscription` is unchanged. This optional helper cannot activate Paseo
execution, send prompts or answer permissions with approval. Native adapters remain
independent. Further live work remains subject to INT-06B.1's unresolved provenance
and containment prerequisites; this increment authorizes no live qualification.
