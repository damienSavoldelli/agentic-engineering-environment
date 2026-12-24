# KIT-01C independent review

## Final gate

Verdict: **PASS within the development-candidate scope**. No unresolved blocking
review findings remain on final manifest SHA-256
`46a292ca13e597882097bcb86cd64c1ebae5035c7487aca7e7a9cc146a96194d`,
109 files, independently verified with `python3 scripts/candidate.py verify`.

The single correction batch explicitly handles retained `absent` manifests:
reinstallation uses defaults unless configuration is supplied, while update requires
an installed state. The new regression covers uninstall, rejected update, no-write
reinstall plan, successful default reinstall, validation and rollback to uninstalled.
All 10 lifecycle tests passed on the final candidate. The architecture Operations
boundary and added distribution paragraph now describe the implemented local lifecycle.

Final foundation, integration and distribution checks and `git diff --check` passed
again. The unchanged integration runner, CI, provenance, release and guide review
evidence below is retained within its original scope; no new native qualification
is inferred. Approval here does not authorize merge or publication.

## Resolved finding history

Initial verdict: **REQUEST CHANGES** for frozen candidate manifest SHA-256
`4598ca91d5867ab3017d5f6c94a3e7f40e38b1eb89e2dc0320da14a4316d6afc`,
109 files, verified with `python3 scripts/candidate.py verify`.

Resolved finding R1: a successful `install`, then `uninstall`, then default
`install` fails because the retained `absent` manifest causes `scripts/aee.py`
to read the removed installed `config.json`. Independent temporary-project
reproduction returned exit codes 0, 0, 1. Treat the absent lifecycle state
explicitly and cover default reinstallation in the lifecycle regression suite.

The initial architecture Operations row also described installation as future;
this wording was aligned in the same correction batch.

## Scope and evidence

Read `AGENTS.md` and `core/policies/delegation.md`. Reviewed installer and lifecycle
tests; distribution inventory/checker; workflow; candidate/foundation changes;
English/French adoption and maintenance guides; compatibility, changelog, version,
release checklist and governance; existing provenance and third-party policy.
No peer verdict was consulted. This role changed only this excluded review record.

On the initial candidate, local checks passed:

- `python3 scripts/check-foundation.py`: 50 required artifacts, 140 local links.
- `python3 scripts/check-integration.py`: 110 artifacts, 191 links, 18 JSON/TOML files;
  provenance and dormant/model-selection invariants.
- `python3 scripts/check-distribution.py`: exact 109-file package, safe paths,
  packaged links, release metadata and dormant defaults.
- `python3 -m unittest discover -s tests -p '*_test.py'`: 9 passed.
- `node --test tests/integration.test.mjs`: 3 passed.
- `git diff --check`: passed.

The reviewed design uses standard-library Python, confines managed writes to
`.aee`, refuses managed edit conflicts and symlinks, preserves native settings,
and does not activate optional resources or select models/effort. Configuration
selections are documented as declarative. Harness and optional AIDD boundaries
remain separate. English/French main guides agree on lifecycle behavior and
qualification limits. No duplicate website or framework was added.

CI uses read-only contents permission, pinned actions, no stored checkout
credentials, no secrets and deterministic local checks without native LLM calls.
Release metadata consistently describes unpublished `0.1.0-rc.1` and reserves
publication/merge for human control. Historical evidence and provenance remain
scoped; no wider native security, runtime, model, quota or production claim was
found.

## Limits

Checks ran on the shared Darwin host with Python 3.14.0 and Node v22.14.0.
Reviewer and principal share host/filesystem tools; no sandbox isolation is
claimed. Remote CI and Linux/Windows execution were not observed. No network,
native LLM session, dependency activation, external lab, paid API, commit or
publication was performed. Native registration remains manual; lifecycle is
single-process without locking, signed manifests or transactional interrupted-write
recovery. Those documented limits are acceptable for a development candidate;
this review does not qualify production safety or efficacy.

The one focused correction cycle is complete; review stops at this scoped verdict.
