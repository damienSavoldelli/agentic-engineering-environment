# Local execution metrics

INT-06B.4 adds [metrics.mjs](metrics.mjs), a dependency-free projection of the
existing runner journal and session lifecycle ledger. There is no second collector,
background task, global activation, SDK requirement or methodology dependency.
The existing [native-ledger attribution utility](telemetry/README.md) and its
OPT-02/03 evidence remain authoritative and unchanged within their recorded scope.

## Persistence and correlation

Existing runner events carry a versioned `telemetry` allowlist and opaque
`telemetryId`. New metadata contains SHA-256 references, fixed enums, durations and
explicit numeric observations only. Mission references match the lifecycle ledger;
execution and agent references derive from the reserved execution UUID. Each
execution has its own agent reference and a parent reference to the current run.
The orchestrator has a separate run agent, harness `runner` and backend `local`.
The worker harness (`codex` or `claude`) and backend (`native` or `paseo`) stay
separate. These are local runner identities, not claims about provider thread IDs.
The runner forbids nested delegation; outside/direct sessions are not discovered.

`orchestrate(plan, { roles: { missionName: 'validator' } })` optionally supplies
trusted role labels: executor, explorer, reviewer, validator or unspecified. The
label is metadata, not permission authority. The default is unspecified; mission
names and prompts never infer roles. Reuse and pre-reservation refusals have a
mission reference but null execution/agent references, so no agent is invented.
No child inherits native ledger declarations or usage from another agent.

The existing fsynced journal is the persistence boundary. New journal directories
use 0700, new files 0600; lifecycle files retain their existing private modes and
lock/recovery guarantees. New lifecycle rows attach operation and timestamp metadata
without changing the returned record or transition rules. Reopening accepts legacy
rows and validates new metadata. Do not use an older reader to reopen new lifecycle
rows. No automatic migration or rewriting of history occurs.

The host must provision trusted owner-only storage, including existing parents;
existing permissions/symlinks are not audited or repaired by this increment. Default
storage is ignored `.orchestration/`. Custom journal paths must also remain private
and untracked. The original journal still contains private paths, result summaries
and diagnostics; only its allowlisted telemetry projection is suitable for review,
after the owner's disclosure review. Opaque references are still linkable metadata.
No new prompt, credential, tool output, error text or result body is copied into
telemetry. Retention and stale-lock recovery remain owner-controlled.

## Read-only summaries

After authorized execution, explicitly read the private journal:

```js
import { summarizeJournal, summarizeLifecycle } from './observability/metrics.mjs';
const report = await summarizeJournal('.orchestration/journal.jsonl');
// report.missions: concise per-run mission counts and next action.
// report.groups: separate orchestrator/agent/role/harness measurements.
const lifecycle = await summarizeLifecycle('.orchestration/lifecycle/sessions.jsonl');
```

These functions do not open a session, import Paseo, mutate files or query a provider.
They reject truncated input. Journal aggregation deduplicates identical event IDs
and provider response identities; conflicts and attribution changes fail closed.
Stable sorted output is independent of journal event order. Counts of reuse,
prevention, retries and failures describe separate events, not additive executions.
Mission summaries count starts, accepted evidence reuse and blocked duplicate
attempts, with actions to reconcile or inspect a private failure. Reuse records a
validated cache hit, not a measured number of saved tokens or quota units.

Lifecycle summaries retain append order, current state and counts of recorded
operations, including explicit reconciliation and cancellation requests. They are
separate from runner outcomes to avoid counting the same execution twice. They
are read-only projections, not transition validation or reconciliation authority;
only reopening the actual lifecycle ledger validates the transition history.
Legacy rows contribute `legacyEvents` / `legacyTransitions`; missing metadata never
invents execution durations, reconciliation attempts or consumption. Coverage is
always `reported-events-only`, not a claim that every provider call was observed.

## Explicit observation boundary

Trusted programmatic adapter integrations receive an execution-bound async
`observe(receipt)` callback. Await each call before returning; late calls are
rejected. It writes one sanitized observation into the existing journal, separate
from the unchanged structured mission result. Never expose the callback to model
output or accept arbitrary receipts from prompts. It does not grant authorization,
resolve native approvals or change a permission decision. The host is responsible
for authenticating the measurement source and using one ingestion route per response.

A receipt needs `sampleId` (a stable unique source receipt identity) and
`basis: 'measured'`. IDs and subscription bucket names are hashed before persistence.
Supported shapes are:

| Kind | Additional fields | Meaning |
| --- | --- | --- |
| usage | `mode: 'delta'`, `tokens: { input, output, cached, reasoning }`, optional `contextWindowUsed` | One explicitly reported provider response; nullable nonnegative safe integers |
| quota | `bucket`, `unit: 'percent' / 'requests' / 'tokens'`, `remaining`, `limit`, UTC `observedAt` | Explicit subscription snapshot; finite nonnegative numbers; percent limit at most 100 |
| permission | `decision: 'allow' / 'deny' / 'require-owner'` | One business/native decision receipt, without resource or payload |
| human | `state: 'requested' / 'resolved'` | One intervention receipt, without conversation or identity |

Unknown payload fields are discarded. Estimated and cumulative usage receipts are
rejected. A decision and its subsequent resolution need distinct source receipt
identities. Repeated receipts are counted once; conflicting content or execution
attribution for the same harness/kind/source identity refuses aggregation. Cross-route
aliases cannot be recognized: sources must preserve stable response identities.
The generic `correlation`, `observation`, `metricEvent` and `aggregate` functions are
also usable in memory; no other persistence mechanism is supplied.

Token totals expose `observed`, `samples`, `missing` and availability (`unavailable`,
`partial`, `reported`). `reported` describes the supplied samples only, not complete
provider coverage. Missing is null, measured zero is 0; partial observed sums are
not complete totals. Cached input can be a subset of input and reasoning can be a
subset of output: categories are never summed into a fabricated total. Context
window observations remain individual samples, separate from cumulative consumption.
Quota snapshots retain bucket, units and observation time; they are never summed,
differenced into savings or inferred from tokens. Empty quota/context lists have
explicit unavailable markers. Permission/human counts mean observed events only;
absence is not proof no intervention occurred. Human duration is unavailable.

Runner durations use a monotonic clock and include preflight, local evidence work
and adapter execution until outcome journaling. Run duration also includes scheduling
and reuse. Parallel worker durations and run duration must not be added; inference
and human time are unavailable. Native timeout/deadline reasons have explicit tags;
untagged provider failures stay generic. Cancellation remains intent, with lifecycle
state unknown until trusted exact-execution evidence resolves it.

## Unsupported provider metrics

The delivered native adapters do not yet bind CLI usage to exact provider response
identities, and the pinned Paseo 0.22.4 contract has no qualified per-execution
usage/quota receipt in the existing evidence. Neither adapter fabricates an
observation or subtracts session-wide counters. Tokens, reasoning, context usage,
quotas, native approvals and human interventions remain unavailable unless an
explicit trusted integration supplies receipts. Existing AIDD-native counters can
still be examined with the unchanged opt-in utility; they are not added to runner
counters. Automatic OPT ingestion, Paseo usage normalization, provider session
polling, quota reset prediction, cost estimates and human-time measurement are
unsupported. No new SDK/authentication investigation is required. Paseo remains
operationally disabled and fail-closed under INT-06B.1.

Qualification covers synthetic local behavior only. See
checks and limits (source archive: `qualification/int06b4.md`).
