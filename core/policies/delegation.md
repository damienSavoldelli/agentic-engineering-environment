# Proportional delegation and context

Sections name their readers. The principal applies the whole policy; a delegated
role reads only the sections addressed to it.

## Delegation — principal

Delegate only where independent work or a mandatory control justifies coordination
cost. Direct execution is the default for small tasks. Do not remove independent
Validator/Reviewer controls to reduce cost. Declare ownership, concurrency, deadline,
correction budget and stopping conditions. No recursive delegation by default.

Each mission supplies outcome, authorized scope, minimal inputs, acceptance criteria,
output/evidence references, authority and stop rules. Technical permission never
establishes business authorization. Only the owner selects models and reasoning effort.

Inherit context only when necessary and known current. Prefer a fresh context for
independent checks and unrelated scoped exploration; provide the frozen candidate,
criteria and essential evidence rather than the author's reasoning or peer reports.
Use inherited context for tightly coupled work when its benefit exceeds irrelevant
or sensitive context exposure. If the harness cannot isolate context or permissions,
state that limitation instead of claiming isolation.

### Execution mode — principal (INT-09G.2)

Choose the mode explicitly and record its reasons; [delegation-plan.mjs](../delegation-plan.mjs)
applies these rules deterministically when a task is declared as items.

- Deterministic operations (checks, generation, inventories) stay with the principal; no
  agent or model call. Small reasoning work and a single medium task run directly.
- Delegate large work, or medium work only when the task has several substantial items.
  Parallelize only items with no dependency path and non-overlapping scope and outputs,
  including principal-direct work and operations running beside agents; otherwise
  serialize with a recorded reason. Modes: direct, sequential, parallel or hybrid
  (delegated work plus direct work or operations, or mixed dependency shapes).
- One Explorer per distinct question, only for a delegated item whose evidence is missing;
  qualified evidence is reused and partial evidence is read by the executor.
- Each mission carries objective, scope, evidence references, dependencies, deliverables,
  acceptance, stop conditions, inherited native permissions and its budget admission phase;
  instructions are referenced, not embedded.
- Conservative fallback: unknown budget admission → direct execution; constrained budget or
  host concurrency 1 → no parallel delegation; refused → stop. Risk above low or declared
  controls add independent Validator and Reviewer gates; no fallback removes them.
- Recommendations about models or effort are advisory and never applied; tasks carrying
  model, effort or routing fields are rejected.

## Instruction layers — all roles

- Global: the owner's harness configuration, loaded by the harness itself. Never copy
  it into project or mission content.
- Project: `AGENTS.md` and harness entry points, loaded once per session; component
  docs only when relevant to the mission.
- Mission: the contract states only mission-specific outcome, scope, inputs, criteria,
  authorizations and stop rules, plus mandatory security and authority restrictions
  where the executing harness may not load project instructions (runner instructions).

A narrower layer may restrict but never relax a broader one; when layers conflict,
the more restrictive instruction applies.

## Evidence and rereading — all roles

State shared instructions once and reference them where the harness reliably reads the
target; embed them only in self-contained harness profiles. Do not repeat AEE, AIDD or
native instructions the harness already loads. Pass evidence as path + SHA-256
references, not repeated full reports.

Reread documents when their fingerprint/content changed, authority is uncertain,
contradictions matter or a new scoped instruction applies. Matching loaded content
or revision can justify reuse. A filename, branch name or summary alone cannot.
The principal can use structured specialist results and open detailed files only to
resolve consequential uncertainty; independent controls still inspect the candidate.

## Session reuse — principal, Validator, Reviewer

A targeted correction may resume the author's own session when the harness supports
it. After correction, a check may resume the same Validator/Reviewer session only to
re-inspect the new frozen candidate against its full assigned scope; prior findings
guide but do not limit it. It reads no peer report and never reuses an author session. The runner starts fresh sessions.
Runner check envelopes reference the candidate by evidence only, without the author's summary.

## Waits and closure — principal

Prefer event-driven native waits when available. A timeout is not completion. Do
not add sleep/poll loops after an event wait. Continue useful independent work and
consume actual results before advancing. State lack of host support without building
a replacement scheduler.

Consolidate completion, candidate identity, applicable checks, independent verdicts,
limitations and missing measurements once. Any change to candidate content invalidates
its gates within the affected scope. Human merge authority remains separate.
