# Security policy

## Scope and support

AEE integrates a local orchestration engine, native adapters and optional utilities.
No runtime release or supported-version matrix exists yet. Security reports on the
tracked components are welcome; integration checks do not qualify native permissions.

## Reporting a vulnerability

Use the repository's private vulnerability reporting option in GitHub's Security
section if it is enabled. Its availability has not been configured or verified by these missions. If unavailable, open a public issue asking for a private reporting channel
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
[operations guidance](docs/guides/security-quality.md) for integration boundaries and controls.
