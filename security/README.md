# Security and authorization boundaries

Status: Portable policy and disabled declaration template implemented. No portable
privileged launcher or native permission enforcement qualification is claimed.

INT-06B.2 adds [scoped runtime decisions](permissions.md) for trusted applications:
single-use business authorization, deny precedence and sanitized records. Native
restrictions remain authoritative. The optional Paseo binding submits checked
denials only; automatic native approval and live behavior remain unqualified.

The [OPT-01 policy](opt-01-policy.md) retains the source engineering decisions while
excluding machine-specific installations, allowlists, paths and credentials. Its
[configuration declaration](configuration-policy.example.json) records intended
restrictions; no runtime consumes it or grants permissions from it.

| Boundary | Required treatment |
| --- | --- |
| Business authorization | Explicit mission scope controls permissible actions; a technical permission is never approval of intent |
| Native execution | Preserve sandbox, permissions, approvals, hooks and owner-selected models/effort |
| Public repository | Curated sanitized content; no sessions, raw telemetry, databases, private configuration or credentials |
| External code | Owner-reviewed trust, version and license; no automatic instruction execution |
| Human Git control | Feature branches and authorized actions; no direct main push, automatic merge or bypass |
| Optional telemetry/extensions | Separate explicit activation, private storage and known limitations |

The ignore file is a convenience, not a secret detector. A module must state what
it reads, writes and transmits, retention and removal. Sensitive disclosures follow
[SECURITY.md](../SECURITY.md); integration evidence is in
OPT and telemetry qualification (source archive: `qualification/opt-telemetry.md`).
