# Glossary and nomenclature (INT-09Z Z-34)

This page records the AEE identifiers as they are used today. It renames nothing.

The public CLI says **harness resources** ([CLI contract](cli-contract.md)). Installed paths (`.aee/kit/`), manifests, and the argv of existing hooks and status lines keep their names through 1.x. Renaming any of them requires a migrated, rollback-safe update.

## Terms

| Term (EN) | Français | Meaning | Where it appears |
|---|---|---|---|
| kit (product, historical) | kit | Historical name of the AEE local distribution. It survives in milestone names (`KIT-01`, `KIT-02`) and in French prose ("AEE est un kit local"). | `qualification/kit-*`, `docs/fr/installation-configuration.md` |
| kit (installed copy) | kit installé | The private copy of the inventoried resources that an installation places in a project or harness root. | `.aee/kit/` ([architecture](architecture.md), [ADR 0005](adr/0005-cli-and-runtime-architecture.md)) |
| harness | harness | A native agent tool driven by AEE: `codex` or `claude-code` (`both` in configuration). | `aee harness …`; `integrations/harnesses/` |
| harness resources | ressources du harness | What AEE installs into a harness root: the kit copy, status-line capture, hooks and agent profiles. This is the canonical prose term for the "kit du harness". | `aee harness install\|update\|rollback\|remove H --root R` ([distribution strategy](distribution-strategy.md)) |
| sidecar | sidecar | The AEE-owned directory beside a project or harness root (`.aee/`). | `.aee/` (git-ignored in projects) |
| global sidecar | sidecar global | An opt-in, dormant sidecar in a user-level harness root. A sidecar installed by canonical `aee harness install` carries the marker `.aee/global-scope.json`, and project-side commands refuse to act inside such a marked root (`global-sidecar`). Sidecars created by the legacy `--global-harness` form carry no marker: they stay managed by that legacy form, and project-side commands inside them are not refused (documented residual). | `.aee/global-scope.json`; `core/services/{configuration,harness,integration,project}.mjs`; [CLI contract](cli-contract.md) |
| distribution profile | profil de distribution | One of the archives derived from the single inventory: `user` (runtime and CLI) or `source` (the full reviewed tree). | `distribution/profiles.json`, `distribution/files.json`; `--profile source` |
| agent profile | profil d'agent | A role definition for a harness agent (for example the validator and reviewer roles). | `agents/*.md`; `aee agent profile`; `.claude/agents/<name>.md` when registered natively |
| native registration | enregistrement natif | A setting written into a harness's own configuration (status line, hook, agent profile), always opt-in and reversible. | [CLI contract §6.1](cli-contract.md); `.claude/settings.local.json` (project-local) |
| project | projet | A repository where AEE is installed or used. | `aee project …` |
| mission | mission | One governed unit of work with a budget, gates and a closure, recorded in private journals. | `orchestration/native/mission.mjs`; `aee mission …`; mission directory (`mission.json`, `decisions.jsonl`, …) |
| controller | contrôleur | An immutable, separately qualified copy of the mission helper used to govern missions (owner practice). | [budget owner control](budget-owner-control.md) |
| candidate / freeze | candidat / gel | The exact content submitted to the gates. A freeze records it, runs the mandatory checks and admits validation. | `freeze`, `candidates.jsonl` |
| gate | gate | An independent verdict (validator or reviewer) on one frozen candidate, stamped with that freeze. | `gate`, `gates.jsonl`; `agents/validator.md`, `agents/reviewer.md` |
| admission | admission | The budget decision for a phase (execution, validation, correction, closure) from a fresh quota observation. | `admit`, `decisions.jsonl`; `core/budget-gate.mjs` |
| ceiling / reserve / envelope | plafond / réserve / enveloppe | The mission's allowed account usage, the protected capacity for later phases, and the claim a mission holds in the account registry. | `policy.windows`; `reservationClaim` |
| renewal | renouvellement | A provider window reset, recorded as append-only evidence. It is never an extension of the mission budget. | `renew`, `renewals.jsonl` |
| continuity contract | contrat de continuité | The rule set that decides whether two native readings describe the same window: contract 1 (exact), 2 (Codex fiveHour, one provider-second), 3 (also Codex weekly). | `core/budget-gate.mjs` (`windowContinuity`); `adopt-continuity` |
| account registry | registre des comptes | The opt-in, machine-local journal of missions sharing one subscription account, holding their reservations. | `orchestration/native/account-registry.mjs`; `aee quota account …`; `~/.local/state/aee/quotas/` (only once enabled) |
| generation | génération | A protected, compare-and-swap published set of outputs from an isolated sandboxed run. | `integrations/harnesses/generation-store.js` |
| quarantine | quarantaine | (1) A workspace blocked after a failed sandboxed run, until an owner release. (2) An invalid strategy journal preserved by `strategy-recover`. | `integrations/harnesses/`; `strategies.invalid-*.jsonl` |
| status line capture | capture de la statusline | The Claude Code status-line command that stores the latest native quota reading. | `quota-snapshot.mjs claude-capture`; `aee quota statusline …` |
| acquisition strategy | stratégie d'acquisition | How a mission obtains quota readings: `native` or `prefer-manual`. Changes are owner-authorized and journaled. | `strategy`, `strategies.jsonl` |

## Observed inconsistencies and alignment rule

- **"kit" has three senses:** the product (historical), the installed copy and the harness resources. In prose, say "harness resources" for the third sense, and "installed kit (`.aee/kit/`)" for the second. Keep "kit" only in historical milestone names.
- **French prose** says "kit du harness" and "AEE est un kit local". New French text says "ressources du harness". Existing pages are aligned when they are next edited, not by a global replacement.
- **"profile" has three meanings:** distribution, agent and native registration. Always qualify it.
- **Paths, manifests, hook and status-line argv are never renamed** without a migrated, rollback-safe update.
