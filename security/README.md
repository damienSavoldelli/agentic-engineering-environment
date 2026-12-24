# Security boundaries

Status: Implemented policy; no automated enforcement claim.

| Boundary | Required treatment |
| --- | --- |
| Public repository | Curated, sanitized content only; review changes and new files |
| Local runtime state | Private untracked storage; explicit retention and deletion policy before integration |
| External content and tool output | Untrusted data; inspect before execution or import |
| Harness execution | Preserve native permissions, sandboxing and approvals |
| Provider or external service | Document data flow, credentials, cost and authorization before use |
| Optional extension | Declare prerequisites, permissions and removal behavior |

Never weaken controls for convenience or log credentials to produce evidence.
The ignore file is a convenience, not a secret detector. A future module must define
what it reads, writes and transmits, and how its owner removes retained data.
See [reporting policy](../SECURITY.md) for sensitive disclosures.
