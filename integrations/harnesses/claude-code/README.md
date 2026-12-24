# Claude Code

Status: Native subscription adapter integrated; historical read-only success and
resume reused, not repeated. Native permission enforcement, effective effort/context
variant and Claude AIDD discovery remain incomplete.

The shared adapter probes `claude auth status --json` for logged-in `claude.ai`
authentication, then uses `claude -p --output-format json --json-schema ...` with
stdin input. A successful native envelope and `structured_output` are required.
No shell, model/effort overrides or permission bypass flags are added.

`profiles/*.md` are dormant project-local subagent instruction templates. After
explicit configuration authorization, review and place only selected profiles in
the target project's supported Claude agent directory. No tools/permissions/model
settings are supplied: existing native controls apply and remain unqualified as
access enforcement. Direct scoped missions may use the generic profiles instead.
[CLAUDE.md](../../../CLAUDE.md) links to the shared repository policy; no global
configuration, hook or automatic role installation is provided.
