# Execution harness integrations

Status: Native Codex and Claude Code adapters integrated from ORCH-03/04.

The shared [adapter implementation](native-adapters.js) holds native CLI execution,
subscription-auth checks and result normalization. It is not a universal provider
API. [Codex](codex/README.md) and [Claude Code](claude-code/README.md) also provide
opt-in role templates for direct/native use. They do not require the runner or AIDD.

No dependency is installed. No provider, model or reasoning effort is selected.
The runner's adapters reject known API credentials/provider overrides and fail closed
on unrecognized authentication. This is not a comprehensive inspection of native
configuration or proof of native permission enforcement. No live sessions are
launched by local integration checks. Future harnesses remain unimplemented.
