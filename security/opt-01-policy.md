# Portable OPT-01 policy

Status: Implemented policy adapted from owner-authorized original engineering
assets. This policy does not install or qualify a push launcher.

- A mission states business authority, files/components, acceptance criteria,
  stopping conditions and separately authorized Git/publication actions.
- Technical access or a successful permission prompt never establishes business
  authorization. Historical permission does not expand the current scope.
- Preserve harness-native sandboxing, permission checks, approvals and applicable
  hooks. A refusal stops the affected action; do not bypass it with wrappers,
  alternate transports, hidden scripts or broader grants.
- The owner exclusively chooses model and reasoning effort. Do not switch them,
  select a fallback provider, use paid APIs or alter global settings automatically.
- Use feature branches and English Conventional Commits. Stage, commit, push and
  create a pull request only when authorized. Never push directly to main or merge
  automatically; final human validation remains independent of AI review.
- Normal push authority does not include force pushes, history rewriting, deletion,
  deployments, security-policy changes or final PR merge. These need specific scope.
- Where an owner has an approved local launcher, use it only within its actual
  qualification and mission authority. Its existence or technical permission is
  not business authority. A missing/refusing launcher does not authorize direct Git.
- Keep sensitive operations explicit, scoped and separate from content-generation
  scripts. Never turn shell convenience or output filtering into an approval bypass.
- Inspect intended destination, branch and candidate before an authorized publication.
  Preserve configured hooks; unexpected destinations/configuration require a stop.
- Store local execution state privately. Evidence records are curated summaries,
  not transcripts or copies of personal policy/credential files.

The observed source launcher restricts ordinary pushes to owner-configured repositories,
feature refs and normal updates, and refuses unsupported source configuration/hooks.
Its protected installation and local allowlists are machine-specific and are neither
copied nor installed in AEE. Those observations do not prove native permissions,
portable enforcement or authorization semantics. The reusable template is advisory;
actual enforcement remains with native controls and authorized administrators.
