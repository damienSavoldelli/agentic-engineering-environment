# ORCH-03 / ORCH-04 reused evidence

Status: Imported implementation with historical qualification reused in its valid
scope; no laboratory suite or native qualification rerun for KIT-01B.

| Source evidence | Reused result | Scope |
| --- | --- | --- |
| ORCH-03 baseline, recorded by ORCH-04 REPORT.md | 23 simulated tests passed | Both adapter protocols, scheduling, concurrency, strict results, authentication rejection, CLI failure, evidence/input changes, timeout, interruption, cancellation, correction bounds and crash-safe resume on the earlier baseline |
| ORCH-04 REPORT.md and targeted-tests.tap | 8 deterministic in-process tests passed | Identical candidate context, independent checks, mutation rejection, selective reuse, corrected candidate hashes, persistent budgets, legacy reuse and final input integrity |
| Codex runner/resume reports | Successful native subscription read-only mission and deterministic reuse | Native launch/result contract and zero new sessions on unchanged resume; not permission enforcement |
| Claude runner/resume reports | Successful native subscription read-only mission and deterministic reuse | Native envelope/result contract and zero new sessions on unchanged resume; not AIDD discovery |
| Deterministic denial/cancellation record | Synthetic denial propagated; local Node child cancellation escalated | No permission grant/retry; not a real native approval denial |

Source revisions/hashes are in [provenance.json](provenance.json). Original reports,
run/session identifiers, local paths and raw journals are intentionally not copied.
The 23-test result is recorded in the existing ORCH-04 report, not independently
reconstructed here. The ORCH-04 tested engine hash is
`2c00f591a60809ca1ff66ddc29d465f6dfdcb323a9a676baefecacf031d990be`.

## Integration changes and limits

The engine's mandatory native/AIDD sentence is changed to native configuration plus
any methodology explicitly required by the mission. Adapter code and CLI are retained;
adapters are relocated behind a re-export. New packaging and the synthetic portable
plan require only targeted integration checks, recorded in [KIT-01B](kit-01b.md).
No scheduling/resume rewrite or old qualification rerun is performed.

Native permission enforcement, real approval denial and write boundaries remain
unqualified. Hashes detect candidate changes at verification points; the shared
workspace is not immutable or an access-isolation boundary. Independent prompts
cannot prevent peer-file reads without native enforcement. Codex runtime model/effort
and Claude effective effort/context variant remain unverified. Claude AIDD discovery
and actual native end-to-end AIDD execution remain incomplete.

Runner timestamps are orchestration events, not native inference timing. Per-mission
native usage/subscription attribution is partial, not supplied by this engine.
External settings and undeclared files are not fingerprinted. No causal subscription
quota savings have been demonstrated. Windows descendant termination is unqualified.
