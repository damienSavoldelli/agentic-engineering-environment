# Integration checks

`node --test tests/integration.test.mjs` exercises packaging, the portable synthetic
plan with in-process fixtures, and runner/harness/methodology separation. It invokes
no real CLI, LLM or prior lab suite. Telemetry packaging has its own already-recorded
[3-test result](../qualification/opt-telemetry.md); rerun only when that scope changes.

`python3 scripts/check-integration.py` checks local links, JSON/TOML templates and
provenance hashes. See [KIT-01B evidence](../qualification/kit-01b.md) for commands,
results and limitations. Do not equate packaging success with native qualification.

`python3 -m unittest discover -s tests -p '*_test.py'` exercises installation plans,
defaults, existing files, conflicts, idempotency, invalid configuration, version/config
update, rollback, uninstall and symlink refusal in synthetic temporary projects.
No actual native CLI or laboratory campaign is launched.

`node --test tests/integration.test.mjs tests/paseo.test.mjs` runs focused INT-06A
checks with synthetic SDK clients, auth queries, signals and temporary workspaces.
It covers legacy/native compatibility, strict backend and injection resolution,
structured results, conservative security rejection, cleanup, selective reuse,
legacy journals, configuration identity and independent candidate gates. No daemon,
real CLI execution, LLM session or historical qualification suite runs. See
[INT-06A evidence](../qualification/int06a.md).

`node --test tests/session-lifecycle.test.mjs` checks stable identities, serialized
reservations, persistence recovery, exact-execution reconciliation, uncertain and
inconsistent observations, cancellation intent, legacy unfinished-start blocking
and native guard preservation using private temporary files and synthetic adapters.
See [INT-06B.3 evidence](../qualification/int06b3.md) for affected runner checks.

`node --test tests/observability.test.mjs` checks deterministic correlation and
receipt deduplication, unavailable/zero/partial values, quota/context separation,
private sanitized projections, journal recovery, evidence reuse, duplicate
prevention, reconciliation, retry and cancellation intent using synthetic adapters.
No provider, daemon or native CLI is launched. See
[INT-06B.4 evidence](../qualification/int06b4.md).
