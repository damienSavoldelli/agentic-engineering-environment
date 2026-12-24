# ADR 0001: Separate harnesses, methodologies and core policy

Status: Accepted for KIT-01A (2026-12-24).

## Context

AEE initially targets Codex and Claude Code execution and AIDD engineering workflows.
These concerns must evolve independently as providers, harnesses and methodologies
change.

## Decision

Keep core policies in `core/`, coordination in `orchestration/`, execution-specific
material in `integrations/harnesses/` and framework-specific material in
`integrations/methodologies/`. Agent profiles express roles independently. Do not
implement a universal adapter API before concrete integration requirements exist.

## Consequences

Directory boundaries support incremental integration without promising compatibility.
KIT-01B must document actual dependencies and any shared artifacts. Framework rules
must not silently override native security or repository policy.
