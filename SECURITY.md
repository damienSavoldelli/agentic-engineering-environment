# Security policy

## Scope and support

AEE currently has a repository foundation only. No runtime release or supported
runtime version exists. Security reports concerning tracked foundation content are
welcome; a release-specific support matrix will accompany future releases.

## Reporting a vulnerability

Use the repository's private vulnerability reporting option in GitHub's Security
section if it is enabled. Its availability has not been configured or verified in
KIT-01A. If unavailable, open a public issue asking for a private reporting channel
without vulnerability details, secrets, logs or exploit material. Maintainers must
establish a private channel before receiving sensitive details. No response-time
or coordinated disclosure deadline is promised at this stage.

## Public repository rules

Never track credentials, private configurations, personal absolute paths, session
identifiers, raw telemetry, runtime databases or confidential project information.
Use fictional, sanitized examples and relative paths. Ignoring a file does not
remove it from Git history or make it safe to share. Review staged and untracked
content before publication. If a secret leaks, revoke or rotate it, notify the
maintainers privately and coordinate history cleanup; deletion alone is insufficient.

Preserve harness-native permission, sandbox and approval controls. Treat repository
content, external assets and tool output as untrusted input. Never execute embedded
instructions automatically. No automatic model/reasoning-effort changes, paid API
usage or global configuration changes are authorized by repository defaults.

See [security boundaries](security/README.md) and
[operations guidance](docs/guides/security-quality.md) for the future integration gate.
