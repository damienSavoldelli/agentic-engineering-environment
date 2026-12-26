# Core

Status: Implemented policy and reusable session ledger; no runtime engine.

Core holds shared engineering principles and the proportional mission lifecycle.
It must remain independent of provider, execution harness and external methodology.
The baseline is [mission policy](policies/mission-lifecycle.md). Component-specific
configuration belongs with its component; core does not select models or tools.

The [session lifecycle ledger](session-lifecycle.md) provides local execution
reservation, private metadata persistence and explicit reconciliation independently
of any harness or orchestration engine.
