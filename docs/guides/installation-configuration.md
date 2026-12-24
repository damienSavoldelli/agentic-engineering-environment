# Installation and configuration

Use the checkout directly; no AEE installer, npm dependency installation or global
configuration change is needed. The runner and telemetry utility use Node.js 22+.
Foundation checks use Python 3.8+; integration configuration checks use Python 3.11+
for standard-library TOML parsing. Only Darwin arm64 was exercised in this integration.

1. Start with [native mission contracts](../../orchestration/native/README.md).
2. If useful, use [the runner](../../orchestration/programmatic/README.md). Live
   execution requires installed Codex/Claude CLIs, native subscription authentication,
   owner-selected models/effort and explicit launch authorization. Versions may change;
   historical native qualification is not a guarantee for every installed version.
3. For AIDD missions, the owner supplies reviewed external AIDD resources. The
   [mapping](../../integrations/methodologies/aidd/README.md) installs none. Absence blocks
   AIDD-required missions, while framework-free missions remain possible.
4. Review dormant [harness templates](../../integrations/harnesses/README.md) before
   deliberate project-local registration; preserve stricter existing native controls.
5. Activate [telemetry](../../observability/telemetry/README.md), [RTK](../../extensions/rtk/README.md)
   or [Context Mode](../../extensions/context-mode/README.md) separately, only when authorized.

No credentials belong in this repository. Journals and outputs use ignored local
storage; choose private retention/permissions before use. Context Mode has its own
external Node >=24.15.0 requirement and Elastic-2.0 license. No third-party implementation
is bundled. See [provenance](../../qualification/provenance.json).

Local non-LLM checks are listed in [scripts](../../scripts/README.md). Do not invoke
live examples or rerun prior laboratory campaigns as installation checks.
