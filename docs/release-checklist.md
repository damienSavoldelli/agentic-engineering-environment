# Maintainer and release checklist

This prepares v0.1.0 with the local release candidate `0.1.0-rc.1` (INT-09E.7).
No tag, package, release, deployment or remote setting is created by KIT-01C or INT-09E.7.

Release candidate procedure (INT-09E.7, release engineering only):

- Confirm dependencies from existing evidence (commit ancestry and qualification records); do not
  rerun earlier qualifications unless a relevant change affects them.
- Keep `VERSION`, `CHANGELOG.md`, the [SBOM](../distribution/sbom.cdx.json) and the
  [support scope](compatibility.md#release-candidate-support-scope-int-09e7) consistent.
- Freeze the candidate through the native mission (`aee mission freeze`), obtain independent Validator
  and Reviewer verdicts on that frozen candidate, close natively, then commit exactly the validated
  content (English Conventional Commit, no AI attribution) and leave a clean worktree.
- From the clean commit, build both archives with a recorded `SOURCE_DATE_EPOCH`
  (`build --out DIR` and `build --profile source --out DIR`), `verify` each, and record version, commit,
  epoch, sizes and SHA-256 in the qualification record. Smoke-test the user archive installation with
  only Node.js on `PATH`. Publication, tags and integration into `main` stay separate owner actions.


Before proposing a release:

- Review scope, VERSION, changelog, [compatibility](compatibility.md), known limits,
  provenance (source archive: `qualification/provenance.json`) and [third-party rights](../THIRD_PARTY.md).
- Run `python3 scripts/check-distribution.py`, `python3 scripts/check-foundation.py`,
  `python3 scripts/check-integration.py`, `python3 -m unittest discover -s tests -p '*_test.py'`
  and `node --test tests/integration.test.mjs`. Review whitespace and new files for secrets.
- Include every intended public file in `distribution/files.json`; exclude private
  runtime data. Test install/update from the proposed source archive before publishing it.
- Freeze the candidate with `python3 scripts/candidate.py freeze`; obtain independent
  Validator and Reviewer results on the same fingerprint. Renew affected controls after changes.
- Record actual environment/results and reused evidence. Do not rerun historical labs
  or imply that CI qualifies live sessions, native permissions or quota savings.
- Confirm [installation](guides/installation-configuration.md), [upgrade/rollback](guides/operations.md)
  and French main guides match behavior. Keep English policy authoritative.
- Obtain explicit human authorization for each publication action; use an English
  Conventional Commit on a feature branch when commits are authorized. Human review
  controls merge, version tags and release publication. Development candidates should
  remain marked prerelease. No automatic release workflow is provided.

Maintainers preserve concise agent instructions, component boundaries and license baselines.
Source changes affecting imported targets require provenance review; metadata-only edits
must not fabricate new upstream qualifications. Proposed required CI check: `deterministic`.
Enable branch protection only after that check runs reliably; see [governance](../governance/README.md).
