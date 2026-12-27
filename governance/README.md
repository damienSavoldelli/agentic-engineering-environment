# Governance and Git policy

Status: Implemented policy; remote enforcement is proposed and unverified.

Work on feature branches with English Conventional Commits. Pull requests must
identify their outcome, evidence, limitations and risks. Human review controls merge.
No direct push to main or automatic merge is permitted by policy.

## Proposed GitHub configuration

An authorized administrator should evaluate the following protections for `main`:

- Require pull requests and at least one human approval; dismiss stale approvals
  and require approval after the most recent reviewable push.
- Require resolution of review conversations and block force pushes and deletion.
- Apply restrictions to administrators where supported and minimize bypass actors;
  document any emergency exception, human authorization and follow-up review.
- Keep automatic merge and unattended merge integrations disabled.
- Require stable, meaningful status checks once real workflows exist. Do not require
  invented check names or publish a green no-op qualification workflow.

No remote setting was read, changed or claimed as enforced by KIT-01A. Availability
of particular controls must be verified for the repository's GitHub plan at setup.
Do not create a CODEOWNERS file with invented maintainers; add actual owners later.

## CI strategy

KIT-01C supplies the `deterministic` GitHub Actions job on Ubuntu with
`contents: read`, commit-pinned checkout/setup-node actions, runner Python and Node 22.
It runs structure, links, configuration/provenance, packaging and lifecycle tests.
Remote execution has not been observed in this mission. Evaluate untrusted pull request content
without privileged tokens; never execute it in a privileged target-branch context.
Do not use secrets for public contribution checks.

Add component tests only as components are implemented. Define each check's scope,
failure semantics and evidence retention; resource-intensive or paid campaigns need
explicit scope and authorization. A structural pass never implies runtime qualification.
Protect main with checks only after they run reliably and their names are known.

## INT-08E: G-08 evidence boundary

Repository inspection confirms the [OPT-01 policy](../security/opt-01-policy.md)
prohibits direct main pushes, automatic merge, permission bypass and publication
without mission authority. No push launcher is distributed or qualified here.
The existing `deterministic` workflow uses read-only contents permission, pinned
actions and checkout credentials disabled. These repository controls do not establish
remote enforcement. Remote branch protection was neither read nor changed in INT-08E.

G-08 remains open for an authorized repository administrator: inspect and record actual
main rules, require PRs and human approval, stale-approval dismissal, conversation
resolution, reliable required checks, administrator/bypass restrictions, and prevention
of force push/deletion and unattended merge. Verify plan availability and actual check
names before configuration. Local independent gates and evidence binding remain
mandatory; neither replaces human merge control. This mission authorizes no push,
PR, merge or remote security change.
