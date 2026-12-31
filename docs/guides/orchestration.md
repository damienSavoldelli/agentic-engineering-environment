# Orchestration and execution harnesses

[Native operation](../../orchestration/native/README.md) uses harness features and
minimal contracts without a runner. [Programmatic operation](../../orchestration/programmatic/README.md)
uses the imported deterministic engine for direct/sequential/parallel/hybrid plans,
1–3 concurrent missions, timeouts, deadline, cancellation, bounded corrections,
persistent journals and selective evidence-based resume. The separate experimental
[Effect workflow](../../orchestration/effect/README.md) supports a single synthetic
mission with durable SQLite state and controlled reconciliation. Explicit invocation
selects one engine; journal ownership prevents switching an existing store.

[Codex](../../integrations/harnesses/codex/README.md) and
[Claude Code](../../integrations/harnesses/claude-code/README.md) own execution and
native permissions. The runner owns transitions, not methodology, business authority
or model selection. [AIDD](../../integrations/methodologies/aidd/README.md) is optional.
Native configuration may contact its provider; local-first is not network isolation.

Independent checks receive the same candidate hashes and no peer report in supplied
context. Their shared filesystem is not immutable or an enforcement boundary.
Fresh context and restrictive prompts preserve intent, not proven access isolation.
See reused evidence and limitations (source archive: `qualification/orchestration.md`).
