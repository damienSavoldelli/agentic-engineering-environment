# Native execution boundaries

A frozen candidate and cooperative independent roles do not create an operating
system read-only boundary. Native collaboration roles share the owner's worktree
and inherited tool permissions. Candidate binding checks detect observed changes
at lifecycle boundaries; a process with the same owner privileges can change and
restore content between observations. Enforcing different per-role OS permissions
requires an explicitly supported native harness control, not an instruction or a
silent permission change. Qualification must state this limitation.

On the checked macOS arm64 host with Node22.14 and Codex0.180.0, the existing
`:workspace` sandbox allowed writes in its workspace and temporary directories.
A bounded detached descendant inherited the sandbox: writes to an existing
protected file outside the workspace were denied, while its owned temporary
fixture remained writable. This demonstrates protected-root containment for that
profile, not confinement of every write to declared outputs or a universal
process-lifetime guarantee. Generation publication, receipts and quarantine
protect the supported promotion boundary; they do not erase these OS limits.

The existing `:read-only` profile could read a fixture input and denied creation
of its declared output file. A runner that requires materialized outputs cannot
complete that filesystem contract under read-only permissions. Use read-only for
analysis of existing material; an implementation requires an explicitly authorized
supported writable execution path. AEE never silently broadens permissions or
manufactures output evidence to turn analysis into qualification. Alternative
output transports would be a different contract, not proof of this filesystem path.
