# ADR 0003: Local execution, public evidence and human-controlled Git

Status: Accepted for KIT-01A (2026-12-24).

## Context

A public agent engineering repository must preserve native controls, avoid leaking
execution data and retain human authority over published changes and costs.

## Decision

Prefer local, deterministic operations; preserve permissions, sandboxing and approvals.
Publish curated evidence only. Do not automatically switch models/reasoning effort,
use paid APIs or change global settings. Use feature branches, English Conventional
Commits, evidence-bearing pull requests and human-controlled merge. Propose main
protections in documentation; do not change remote settings during KIT-01A.

## Consequences

Git ignores supplement review but are not a confidentiality guarantee. Future
integrations must state their data and cost boundaries. Enforced remote protections
require a later authorized administrator action; this foundation does not enforce them.
