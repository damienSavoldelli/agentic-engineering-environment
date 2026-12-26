# INT-07 subscription benchmark protocol

Status: prepared protocol, no campaign executed and no quota savings established.
Telemetry readiness is a blocking acceptance gate, not an optional secondary metric.
Use subscription-authenticated Codex and Claude Code only. Compare each harness
separately; the owner selects and freezes model and reasoning effort for every
within-harness comparison. No paid API, automatic model selection or successor
mission is authorized by this protocol.

## Arms and equivalence

| Arm | Native execution | Methodology and contract |
| --- | --- | --- |
| A | Selected harness, native permissions and security controls | Neither AIDD workflow nor AEE contract |
| B | Same harness, model, effort and controls | Existing selected AIDD workflow, no AEE contract |
| C | Same harness, model, effort and controls | Same AIDD revision plus explicitly selected AEE contract |

Use a new private disposable clone/worktree and fresh session per run, at the same
pinned starting commit, dependencies, fixtures, relevant tool versions and task
prompt. Preserve mandatory security instructions, approvals, consent, Git protections
and human merge authority in every arm. Copy no secrets or historical transcripts.
Do not use a whole global profile in A if it injects AIDD/AEE. Before campaign
approval, identify owner-approved native instruction scopes for all three arms;
record effective references and conflicting inherited instructions. An arm whose
instructions cannot be separated is blocked, not a valid native baseline. Do not
alter global installations or native hooks to establish the arms.

Freeze the functional criteria, targeted test commands, independent Validator and
Reviewer requirements, correction allowance and permitted tools before starting.
All arms receive the same criteria and security controls. Include every actual
executor, gate, retry and coordination call in consumption. Methodology-specific
extra work is measured. Never weaken a quality gate to make a run cheaper.
Keep verification inputs neutral: gates receive the frozen candidate and criteria,
no author's reasoning or peer report. Shared filesystem/tool access is not isolation.

Instrumentation must be identical and outside the task prompt where possible.
Existing native AIDD telemetry may serve as the common measurement backend for A
without enabling its methodology. This requires explicit consent for every clone,
owner-approved invocation and verified independence from workflow instructions.
Consent and collection are not AIDD workflow activation. If that distinction cannot
be demonstrated, block the comparison. Record measurement overhead separately and
include any assistant calls used for it consistently across arms. Prefer owner-run
post-usage ingestion to avoid recursive assistant measurement overhead.

## Entry gate and immutable run record

Before a run, record a sanitized run label, task family, arm, order/repetition,
starting commit and input/fixture hashes, harness version, owner-selected model and
effort, context capacity, subscription tier, methodology/contract revision, required
controls, acceptance criteria and budgets. Keep actual native thread identities,
paths, receipts and exact snapshot evidence private. A private manifest associates
every root, known child and automatic native helper thread with the run; missing
relationships remain unknown. Human-readable task names and cwd do not prove identity.

Require native consent/status, ledger availability and successful post-usage
capture qualification before admitting a measured run. In C, record actual selected
contract loading; a configuration file or installation hash alone is insufficient.
For Codex, make existing prospective thread declarations before measured responses;
each eligible child declares itself. Do not invent runtime identities, backdate
bindings, or copy a parent's task to children. Where the native host starts helper
threads without a declaration opportunity, include their known usage separately and
retain unknown task/role attribution. In B/A, use the same private run manifest and
native evidence join, without loading AEE workflow instructions into the run.

## Boundaries and ingestion

1. Prepare the checkout, dependencies and consent before the measured task. Record
   preparation/instrumentation cost separately. Verify there is no unrelated account
   activity on the quota window; otherwise mark contamination and retain the run.
2. Record trusted quota snapshots for every applicable short/weekly window and its
   reset time immediately before dispatch. Record the UTC start and monotonic clock.
   Fresh session does not imply cold provider cache.
3. Run through acceptance or the predefined stop, including required gates and
   permitted corrections. Record tool failures, permission refusals and interventions.
4. Stop dispatching work. Wait for recorded native usage for each included response;
   choose a fixed exclusive UTC end after those responses. Record quota snapshots
   after provider display update, with observation time and display precision.
5. Run the existing native `aidd telemetry ingest --quiet` after usage. Record its
   exit status, start/end time and eligible ledger rows. `aidd telemetry report`
   also ingests; never treat it as a read-only diagnostic or add a new collector.
   Re-ingestion is permitted only to capture demonstrated late usage, with recorded
   reason. Do not reset cursors or edit native ledgers.
6. Freeze private input copies/hashes after capture. Use the existing read-only
   report and coverage commands with explicit half-open `[from, until)` UTC limits.
   Supply all relevant root/child evidence and every UTC daily partition. The current
   CLI takes one ledger file: for midnight-spanning windows prepare a private ordered
   JSONL concatenation of the relevant native partitions, preserving original rows;
   deduplication remains by native tool/response key. Do not hand-merge counters.
7. Reconcile source response identities against ledger rows, attribution and counter
   availability. Check expected emitted counter values against native normalization
   using recorded decoder semantics. Coverage counts alone do not validate arithmetic,
   discover missing threads or establish completeness. A nonzero missing/conflict
   count, invalid counter, unexplained warning or unresolved task/agent scope blocks
   full telemetry qualification. Missing native data is unavailable, never zero.

The measurement boundary includes task analysis, tools, independent controls,
corrections and final deliverable preparation. A final assistant response may emit
usage after the last in-session ingestion. A separately authorized owner post-close
capture is required for complete final accounting. Do not describe an in-progress
snapshot, a late declaration or post-consent interval as full mission consumption.
Archive only sanitized summaries in qualification records, never raw transcripts.
Record pre-consent usage as excluded/unmeasured; source observations may describe it
separately if authorized but cannot retroactively become consented ledger evidence.

## Measurements and interpretation

| Dimension | Source, unit and required limits |
| --- | --- |
| Subscription quota, primary | Trusted native UI/receipt endpoints, displayed percentage points consumed and window/reset metadata; unavailable where not observable |
| Cumulative usage | Deduplicated native per-response ledger fields; distinguish uncached input, cache read/write, output and reasoning |
| Context | Native context observation at entry/checkpoints/exit and observed maximum; sparse observations are not an exact peak |
| Cache | Native cache-read/write counts and ratio with documented denominator, fresh/warm history and order; no assumed cache flush |
| Duration | Monotonic task wall time, gate time and human waiting separately; UTC for joining evidence; no sum of overlapping workers |
| Agent activity | Actual response counts, main/child/automatic-helper/unknown, launches, roles and concurrency; no inherited attribution |
| Human supervision | Owner timer and intervention log: active minutes, decisions, approvals, corrections; separate wait time and unavailable values |
| Quality/security | Frozen functional checks, independent verdicts, criteria met, unresolved defects, security/permission events and review corrections |
| Redundant operations | Repeated unchanged reads, repeated unchanged checks, duplicate attempts and retries with reason; mandatory independent checks remain legitimate work |

For inspected AIDD 5.9.0 Codex records, native `input` subtracts cached and
cache-write input from provider input. The supplied recovered example is
60,998 uncached + 345,347 cache-read + 0 cache-write + 3,902 output = 410,247.
The 1,152 reasoning tokens are a subset of output and must not be added again.
Provider `input_tokens` in that example is 406,345, already including cached input.
Do not transplant this formula to a different harness/schema without verification.
Null fields stay null; subtotal availability and unknown coverage accompany totals.
Never sum cumulative context checkpoints or overlapping quota snapshots.

Preserve raw displayed quota endpoints privately. Establish rounding/precision
semantics before deriving endpoint intervals; compute consumption bounds by
subtracting intervals. An unchanged rounded display is unresolved small consumption,
not measured zero. A two-point displayed decrease is a display delta, not exact
billing. Tokens/cache are explanatory variables, not a proxy that proves quota
savings. Quota resets, mixed activity, model/effort mismatch or display updates that
cannot be bounded invalidate the quota comparison, though diagnostic evidence stays.

## Candidate missions and acceptance

Candidates are proposed real backlog work, not new authorization or asserted bugs.
Before admission the owner supplies a real issue, pinned untouched starting state
and independent acceptance tests. The implementation team must not benchmark a task
whose solution it has already seen in this mission. Do not use consent instructions
or this coverage implementation as a purported fresh benchmark task.

| Candidate family | Real engineering target and proposed frozen acceptance |
| --- | --- |
| AEE telemetry reporting | Support a real user-selected multi-day measurement window without manual partition concatenation; exact boundary inclusion, duplicate/conflict handling, missing partitions explicit, no ledger mutation or second collector |
| AEE attribution regression | Address a confirmed native parent/child evidence case from an authorized real mission; supplied root/child identities reconcile, missing ancestry/declarations stay unknown, contradictions fail closed, no historical rebinding |
| AEE operational documentation | Complete the next actual operator-reported failure/recovery procedure; independently reproduce the relevant command sequence against an isolated fixture, preserve consent/native controls, keep private data out of output |
| Adopting-project engineering | Owner-selected existing nonfinancial defect or maintenance ticket only after the project's NO-GO prerequisites are explicitly cleared and work authorized; same real acceptance tests and security gates in all arms |

Choose at least two eligible task families with different read/implementation/review
profiles, preferably three. The adopting project's B2.4 remains NO-GO and B2.5 is
excluded; it is not currently an admitted candidate. Multi-day reporting and child
attribution are existing operational needs, but still need real issue confirmation
and separate owner scope before implementation. If no eligible untouched real tasks
exist, stop selection rather than replace them with artificial PoCs.

## Repetition, budgets and stopping

Proposed campaign envelope, to be frozen by the owner before launch: two task
families, six matched blocks per family, all A/B/C arms per block (36 runs per
harness). Use all six permutations ABC, ACB, BAC, BCA, CAB, CBA once per family;
precommit their seeded randomized assignment. Revert to identical starting states,
use fresh task sessions, and separate gate contexts. Log elapsed time since previous
runs and observed cache state. Order balancing reduces cache/order bias; it cannot
promise provider cold starts. Analyze an additional harness as a separate campaign.
One explicitly authorized instrumentation pilot per harness can establish snapshot
resolution and readiness; it is not evidence of savings and is not launched here.

Proposed per-run hard dispatch stop: 45 minutes, one bounded correction cycle,
one executor plus the two mandatory independent gates, and no optional exploratory
agent. Security/permission uncertainty, acceptance failure after correction or an
unreconciled execution stops dependent work immediately. Native automatic helpers
remain measured even when outside this role count. Record overruns caused by host
latency; do not claim remote cancellation without acknowledgment.

Proposed advisory run budget: 5 displayed short-window percentage points and
500,000 cumulative tokens, with a 10-point campaign daily dispatch budget and owner
review between blocks. Stop new dispatch on observed budget exhaustion or a quota
reset crossing the run. Quota/token limits are manual checkpoint stops, not hard
runtime enforcement; coarse/delayed updates can overshoot. Reserve capacity for gates
and closure within that envelope. Do not increase limits, repetitions or change
model/effort automatically. Stop at six blocks; further power requires a new plan.

Report every attempted run, invalidation and quality failure, not only successful
runs. Do not silently replace invalid blocks: pause, diagnose, and obtain a new
bounded campaign decision. Compare quota only among equivalent passing outcomes,
while reporting failures and their spent quota separately. Show per-run data,
paired within-task A/B/C differences and bounds, medians, range and sample size;
with six blocks, report observed variability and avoid population-level certainty.
Predefine the minimum useful improvement as exceeding measured quota uncertainty;
if not resolved, verdict is inconclusive, even when token counts decrease. Separate
warm/order strata and disclose supervision/quality differences. No full INT-07
closure follows from one harness, one task or synthetic checks.
