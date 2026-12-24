# Contributing to AEE

Use English for code, policy, issues, pull requests and primary documentation.
French user documentation is welcome under `docs/fr/`; follow its translation policy.

## Workflow

1. Frame the problem, scope, acceptance criteria, risk and evidence needed. Reuse
   accepted decisions; consult the [architecture](docs/architecture.md) and
   [ADRs](docs/adr/README.md) only as relevant.
2. Work on a focused feature branch. Deliver the smallest complete change without
   importing unrelated assets or changing global configuration.
3. Check behavior appropriate to the change. For foundation changes, run
   `python3 scripts/check-foundation.py` and `git diff --check`, then review new
   files and evidence for confidentiality. For integrated code/templates, also run the affected targeted checks listed in
   [scripts](scripts/README.md). Do not repeat historical lab campaigns.
4. When authorized, commit using English Conventional Commits, for example
   `docs: clarify evidence retention`. Open a pull request with scope, evidence,
   limitations, risks, licensing impact and rollback guidance when relevant.
5. A human reviews and controls merge. Do not push directly to main or enable
   automatic merge. See the [proposed protections](governance/README.md).

Each mission must state which Git and remote actions are authorized before they
are performed. Repository policy alone does not grant publication authority.

## Contributions and evidence

Keep tests meaningful and proportional. Record command, outcome, scope and relevant
versions in a sanitized [evidence record](templates/evidence/record.md). Never label
a planned or merely copied component as qualified. Documentation-only changes do
not require runtime campaigns. No previous lab campaign needs to be rerun for this
foundation.

Contributions are intended for distribution under Apache-2.0. Contributors must
have the rights to submit their changes. Do not add a CLA or sign-off requirement
implicitly. Follow the [third-party policy](THIRD_PARTY.md) before adding dependencies,
code, prompts, documentation or other external material.

Report vulnerabilities through [SECURITY.md](SECURITY.md), not public issue templates.
