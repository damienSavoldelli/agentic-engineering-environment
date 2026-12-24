# Security and quality engineering

Status: Policies and foundation structural checks implemented; runtime controls planned.

Before sharing changes, review tracked and new content for credentials, personal
paths, session identifiers, private configurations, raw telemetry, runtime databases
and confidential project material. Use relative paths and fictional examples. Check
upstream rights and attribution before importing any asset. The ignore file and
structural checker cannot establish that content is safe to publish.

Choose checks for the actual risk: link and structure checks for this foundation;
behavioral, failure-path, permission and interoperability checks for future runtime
changes. Record the version, environment, commands and scope. Report unsupported
cases and failed checks explicitly. Do not infer security or performance from a
structural pass, and preserve mandatory independent controls when applicable.

KIT-01B's integration gate must include provenance/license review, confidentiality
review, native permission preservation, documented local configuration and targeted
integration evidence. Preserve source repositories. Do not reopen prior campaigns
without a concrete integration need. Sensitive findings follow [SECURITY.md](../../SECURITY.md).
