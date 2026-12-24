#!/usr/bin/env python3
"""Read-only structural checks for KIT-01A; not runtime qualification."""

import hashlib
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
LICENSE_SHA256 = "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"
REQUIRED = (
    "README.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "SECURITY.md",
    "CHANGELOG.md", "ROADMAP.md", "LICENSE", ".gitignore", "THIRD_PARTY.md",
    "docs/README.md", "docs/architecture.md", "docs/fr/README.md",
    "docs/adr/README.md", "docs/adr/0001-component-boundaries.md",
    "docs/adr/0002-adoption-and-evidence.md", "docs/adr/0003-trust-and-governance.md",
    "docs/guides/installation-configuration.md", "docs/guides/usage-methodology.md",
    "docs/guides/orchestration.md", "docs/guides/security-quality.md",
    "docs/guides/observability-finops.md", "docs/guides/operations.md",
    "core/README.md", "core/policies/mission-lifecycle.md",
    "orchestration/README.md", "orchestration/native/README.md",
    "orchestration/programmatic/README.md", "integrations/README.md",
    "integrations/harnesses/README.md", "integrations/harnesses/codex/README.md",
    "integrations/harnesses/claude-code/README.md",
    "integrations/methodologies/README.md", "integrations/methodologies/aidd/README.md",
    "agents/README.md", "security/README.md", "governance/README.md",
    "observability/README.md", "extensions/README.md", "scripts/README.md",
    "scripts/check-foundation.py", "examples/README.md", "tests/README.md",
    "qualification/README.md", "qualification/kit-01a.md",
    "templates/missions/mission.md", "templates/evidence/record.md",
    ".github/ISSUE_TEMPLATE/bug_report.md", ".github/ISSUE_TEMPLATE/feature_request.md",
    ".github/pull_request_template.md",
)


def main():
    errors = []
    for name in REQUIRED:
        target = ROOT / name
        if not target.is_file() or target.stat().st_size == 0:
            errors.append("Missing or empty artifact: " + name)

    license_file = ROOT / "LICENSE"
    if license_file.is_file():
        digest = hashlib.sha256(license_file.read_bytes()).hexdigest()
        if digest != LICENSE_SHA256:
            errors.append("LICENSE differs from the original Apache-2.0 file")

    # Inspect the declared foundation artifacts, not private or generated files.
    markdown = [ROOT / name for name in REQUIRED if name.endswith(".md")]
    links_checked = 0
    for source in markdown:
        if not source.is_file():
            continue
        content = source.read_text(encoding="utf-8")
        for destination in re.findall(r"\[[^\]\n]*\]\(([^)\s]+)\)", content):
            parsed = urlsplit(destination.strip("<>"))
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            target = (source.parent / unquote(parsed.path)).resolve()
            try:
                target.relative_to(ROOT)
            except ValueError:
                errors.append("Link escapes repository: " + source.relative_to(ROOT).as_posix())
                continue
            links_checked += 1
            if not target.exists():
                errors.append("Broken link in {}: {}".format(source.relative_to(ROOT), destination))

    for name, maximum in (("AGENTS.md", 40), ("CLAUDE.md", 15)):
        source = ROOT / name
        if source.is_file() and len(source.read_text(encoding="utf-8").splitlines()) > maximum:
            errors.append("Agent entry point exceeds {} lines: {}".format(maximum, name))

    workflows = ROOT / ".github/workflows"
    if workflows.exists() and any(p.is_file() for p in workflows.rglob("*")):
        errors.append("KIT-01A expects documented CI strategy, without workflow files")

    if errors:
        for error in errors:
            print("FAIL: " + error, file=sys.stderr)
        return 1
    print("PASS: {} required artifacts; {} local Markdown file links; original LICENSE; "
          "concise agent entry points; no workflow files.".format(len(REQUIRED), links_checked))
    print("Scope: foundation structure only; no runtime, secret detection or remote checks.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
