# Context Mode extension

Status: Experimental, optional, dormant. No server, hook, database or third-party
code is distributed or enabled by AEE.

The observed external package is Context Mode 2.2.24, licensed Elastic-2.0, requiring
Node >=24.15.0; the existing probes used Node 24.24.0. The dependency-free AEE runner
has a separate Node requirement. Context Mode's upstream license is not replaced
by AEE's Apache-2.0 license. Prefer a separately managed local installation pinned
to the reviewed version; do not install it or run upstream setup automatically.

## Project-local activation

1. The owner selects an external installation and reviews its license and integrity.
2. Select private runtime HOME, XDG config/data/cache and temporary directories with
   owner-only access. Review actual storage behavior and retention before sensitive
   indexing. Set the placeholder values in the applicable dormant template:
   [Codex](codex.example.toml), or [Claude MCP](claude.mcp.example.json) plus
   [Claude permissions](claude.permissions.example.json). These are snippets to
   merge deliberately into project-local configuration, not global replacements.
3. Keep the Codex server disabled until explicit activation. For Claude, do not
   copy its MCP entry until ready; apply the restrictive permission rules first.
   Preserve existing stricter native settings. Verify the actual installed harness
   recognizes the tool restrictions; unsupported restrictions block activation.
4. Index only specifically approved local content through a separate owner-controlled
   ingestion session. Do not expose ingestion to routine agent consultation.
5. Consult through `ctx_search` and, when needed, `ctx_stats`. No automatic hooks,
   arbitrary execution, URL indexing, hosted Gateway or automatic redirection.

Template restrictions expose only consultation tools. Their native enforcement is
not newly qualified here; they do not sandbox the server's filesystem or network
access. Restrict its operating-system permissions separately under existing native
controls. The server may have its own external-service behavior, so local transport
alone does not establish network isolation. No relaxed approval mode is supplied.

## Controlled indexing and source identity

Use [the source manifest template](sources.example.json) to record a local relative
source path, SHA-256, revision and unique source label containing the revision/hash.
The ingestion operator must verify the path resolves inside authorized content,
inspect it for secrets, then call `ctx_index` with approved local content or path
and that explicit label. Never ingest whole home directories, sessions, private
configuration or an unreviewed tree; never use its URL input for this integration.

A changed source requires a new label. Reindexing under the same label retained
old material in the saved probes. Query with the selected source and `scope` set
to `worktree`; verify every returned source and exact value against the selected
revision. The saved probe also returned a whole unrelated source for a miss: a
response alone is not proof of a hit. For decisive acceptance evidence, read the
versioned original. No-hit is a valid result, not a reason to broaden access.

## Boundaries and removal

Routine consultation denies `ctx_execute`, `ctx_batch`, `ctx_index`, `ctx_resume`,
`ctx_doctor`, `ctx_upgrade` and `ctx_purge`; the existing tests showed host-file
access through execution, so its label is not a sandbox guarantee. Storage isolation
was observed in a synthetic separate-home probe; general isolation and permission
enforcement remain unqualified. An upstream diagnostic recommendation to install
hooks is not authorization to do so.

No collector exports usage automatically. `ctx_stats` reports output-byte proxies;
these are neither causal subscription quota savings nor verified billable tokens.
See reused evidence and limitations (source archive: `qualification/extensions.md`).

To stop, disable/remove only this project's MCP entry and permission snippet, then
stop its server normally. Retain private data until the owner authorizes deletion.
Do not invoke purge, uninstall or upgrade tools automatically. Never publish raw
indexes, diagnostics, session state or database files as qualification evidence.
