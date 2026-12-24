# ADR 0002: Progressive adoption and scoped qualification

Status: Accepted for KIT-01A (2026-12-24).

## Context

Previously evaluated assets exist outside this repository. Their availability does
not establish that an AEE integration works, is redistributable or is safe to publish.

## Decision

Use implemented, qualified, experimental and planned as explicit scope labels.
Qualification requires a record of version/revision, environment, commands,
outcomes and limitations. Introduce modules progressively; keep extensions optional.
KIT-01A provides structure only and does not import assets or repeat lab campaigns.

## Consequences

Runtime integrations remain planned until delivered. Prior evidence can inform
future checks but must be assessed against the integrated version and scope.
Documentation and structural checks cannot be presented as runtime qualification.
