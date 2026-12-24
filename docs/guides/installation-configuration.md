# Installation and configuration

Status: Foundation only. No AEE runtime installer or configuration schema exists.

Use a local checkout for reading documentation and preparing scoped changes. The
optional foundation check requires Python 3.8+ with no additional packages:

```sh
python3 scripts/check-foundation.py
git diff --check
```

Run from the repository root. These commands do not install integrations, use paid
APIs or change global settings. No credentials are required. No package manager
or bootstrap command is prescribed before dependencies are known.

Future component instructions must cover supported OS/harness versions, prerequisites,
project-local configuration, credential sourcing, permissions, data storage, network
and cost behavior, verification and removal. Examples must use fictional values;
never commit a real `.env` or private configuration. Install only selected modules.
