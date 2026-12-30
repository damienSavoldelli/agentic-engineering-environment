# Generation store maintenance

The owner service `maintainProjectGeneration` accepts `cwd`, `ownerAttested: true`,
`writersStopped: true`, and `dryRun: true`. Stop all publishers before attesting.
Review its returned plan, then invoke the same service with `dryRun: false` and
its exact `planSha256`. A changed current generation, loose object inventory,
pack inventory or interrupted lock invalidates the plan. No mutation occurs in
planning. The low-level equivalent is `maintainGeneration` in the harness store.

Maintenance preserves every generation in the current manifest's parent chain,
including original baselines, outputs and receipt bindings. Parent links live in
JSON, so all ancestor roots are explicitly supplied to Git packing. A verified
new pack replaces old packs, then snapshotted loose objects and abandoned objects
are removed. Receipt directories, quarantines and checkouts are untouched.
There is no history truncation or receipt deletion policy implied by this API.

`current.lock` recovery requires the same stopped-writer attestation, a lock at
least one hour old and its exact fingerprint in the reviewed plan. Age alone is
never permission to recover: Git ref locks carry no reliable live-process owner.
Recent locks remain refused. Malformed control metadata, links and unexpected
refs remain refused. Interrupted pack temporary files and incomplete pack pairs
are tolerated only during this owner maintenance operation, never normal reads;
the next verified replacement pack makes their cleanup safe.

This is bounded maintenance, not unlimited archival storage: at most 800,000
entries are inspected, 512 MiB of compressed loose objects are planned, each
loose object is bounded to 64 MiB, each pack to 2 GiB and ancestry to 10,000
generations. Normal reads retain their 80,000-entry guard. Run maintenance before
these maintenance bounds are exceeded. Packing needs temporary free disk space.
All published history is retained, so retained data may continue growing.

In a source checkout, checks are scoped to `node --test tests/generation-store.test.mjs`: exact stale
lock recovery, recent lock refusal, dirty metadata refusal, changed-plan refusal,
abandoned-object removal, original ancestor access after repeat consolidation,
and interrupted pack cleanup. No general receipt/quarantine garbage collector or
large-storage benchmark is claimed.
