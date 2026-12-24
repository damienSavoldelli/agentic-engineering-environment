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
