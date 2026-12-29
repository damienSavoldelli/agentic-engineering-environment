#!/usr/bin/env python3
"""Read-only integration artifact checks; no native processes or network.

Without arguments every local link and JSON/TOML file is checked. With --changed/--deleted
(selected by check-applicable.py) link and JSON/TOML validation is scoped to the affected files:
changed or added Markdown/JSON/TOML files plus Markdown files linking to a deleted path. Provenance
hashes, required artifacts and configuration invariants are always checked (fixed, small set).
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tomllib
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]


def repository_files():
    output = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=ROOT)
    return sorted({ROOT / p.decode() for p in output.split(b"\0") if p})


def links_of(content):
    for destination in re.findall(r"\[[^\]\n]*\]\(([^)\s]+)\)", content):
        parsed = urlsplit(destination.strip("<>"))
        if not (parsed.scheme or parsed.netloc or not parsed.path):
            yield destination, unquote(parsed.path)


def inbound(files, deleted):
    """Markdown files linking to deleted paths or their now-absent directories."""
    affected = deleted | {parent for path in deleted for parent in path.parents if not parent.exists()}
    return [source for source in files if source.suffix == ".md" and source.is_file() and any(
        (source.parent / target).resolve() in affected for _, target in links_of(source.read_text(encoding="utf-8")))]


def artifact_errors(selected, public):
    """Link and JSON/TOML validation of the selected files; returns (errors, links, templates)."""
    errors = []
    links = templates = 0
    for source in selected:
        if not source.is_file():
            errors.append("Missing repository artifact: " + source.relative_to(ROOT).as_posix())
            continue
        content = source.read_text(encoding="utf-8")
        try:
            if source.suffix == ".json":
                json.loads(content)
                templates += 1
            elif source.suffix == ".toml":
                tomllib.loads(content)
                templates += 1
        except ValueError as error:  # JSONDecodeError and TOMLDecodeError
            errors.append("Invalid {}: {} ({})".format(source.suffix[1:].upper(), source.relative_to(ROOT), error))
        if source.suffix != ".md":
            continue
        for destination, relative in links_of(content):
            target = (source.parent / relative).resolve()
            if (not target.is_relative_to(ROOT) or not target.exists()
                    or (target.is_file() and target not in public)):
                errors.append("Broken/escaping/unpackaged local link: {} -> {}".format(source.relative_to(ROOT), destination))
            links += 1
    return errors, links, templates


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--changed", nargs="*")
    parser.add_argument("--deleted", nargs="*")
    args = parser.parse_args(argv)
    scoped = args.changed is not None or args.deleted is not None
    errors = []
    files = repository_files()
    selected = files
    if scoped:
        changed = {(ROOT / name).resolve() for name in args.changed or []}
        deleted = {(ROOT / name).resolve() for name in args.deleted or []}
        selected = [f for f in files if f.resolve() in changed]
        if deleted:
            selected += [f for f in inbound(files, deleted) if f not in selected]
    public = {source.resolve() for source in files}
    for name in ("observability/telemetry/README.md", "observability/telemetry/activation.example.json"):
        if (ROOT / name).resolve() not in public:
            errors.append("Required public integration artifact is ignored/missing: " + name)
    found, links, templates = artifact_errors(selected, public)
    errors += found
    provenance = json.loads((ROOT / "qualification/provenance.json").read_text())
    # Evolution records apply in order; each may only change its declared scope.
    records = [("int06a-provenance.json", "INT-06A", {"orchestration/programmatic/src/orchestrator.js"}),
               ("int07-provenance.json", "INT-07", {"scripts/telemetry-context.cjs"}),
               ("int07-claude-provenance.json", "INT-07 Claude", {"scripts/telemetry-context.cjs"}),
               ("int07-budget-provenance.json", "INT-07 budget", {"orchestration/programmatic/src/orchestrator.js",
                "orchestration/programmatic/src/cli.js", "agents/validator.md"}),
               ("int07-closure-provenance.json", "INT-07 closure", {"orchestration/programmatic/src/orchestrator.js",
                "orchestration/programmatic/src/cli.js"}),
               ("int07-context-provenance.json", "INT-07 context", {"orchestration/programmatic/src/orchestrator.js",
                "agents/explorer.md", "agents/executor.md", "agents/validator.md", "agents/reviewer.md",
                "core/policies/delegation.md"}),
               ("int07-session-provenance.json", "INT-07 session", {"orchestration/programmatic/src/orchestrator.js",
                "orchestration/programmatic/src/cli.js"}),
               ("int07-optimization-provenance.json", "INT-07 optimization", {"core/policies/delegation.md"}),
               ("int07-observability-provenance.json", "INT-07 observability", {"scripts/telemetry-context.cjs"}),
               ("int07-lifecycle-provenance.json", "INT-07 lifecycle", {"orchestration/programmatic/src/orchestrator.js",
                "orchestration/programmatic/src/cli.js"}),
               ("int07g3-provenance.json", "INT-07G3", {"scripts/telemetry-context.cjs"}),
               ("int07g2-provenance.json", "INT-07G2", {"integrations/harnesses/native-adapters.js",
                "orchestration/programmatic/src/cli.js", "orchestration/programmatic/src/orchestrator.js"}),
               ("int08b-provenance.json", "INT-08B", {"integrations/harnesses/native-adapters.js",
                "orchestration/programmatic/src/cli.js", "orchestration/programmatic/src/orchestrator.js"}),
               ("int08d-provenance.json", "INT-08D", {"scripts/telemetry-context.cjs"}),
               ("int08f-provenance.json", "INT-08F", {"scripts/telemetry-context.cjs"}),
               ("int09d2-1-provenance.json", "INT-09D2.1", {"orchestration/programmatic/src/orchestrator.js"}),
               ("int09g3-provenance.json", "INT-09G.3", {"agents/validator.md", "agents/reviewer.md"}),
               ("int09g2-provenance.json", "INT-09G.2", {"core/policies/delegation.md"}),
               ("int09g6-provenance.json", "INT-09G.6", {"orchestration/programmatic/src/orchestrator.js"}),
               ("int09g61-provenance.json", "INT-09G.6.1", {"orchestration/programmatic/src/orchestrator.js"})]
    chain = []
    for name, label, scope in records:
        targets = json.loads((ROOT / "qualification" / name).read_text())["targets"]
        evolved = {item["path"]: item for item in targets}
        if len(evolved) != len(targets) or set(evolved) != scope:
            errors.append("Unexpected " + label + " provenance evolution scope")
        chain.append(evolved)
    used_evolution = set()
    for component in provenance["components"]:
        for item in component["targets"]:
            digest = hashlib.sha256((ROOT / item["path"]).read_bytes()).hexdigest()
            expected = item["sha256"]
            for evolved in chain:
                if item["path"] in evolved:
                    update = evolved[item["path"]]
                    if update["previousSha256"] != expected:
                        errors.append("Historical provenance mismatch: " + item["path"])
                    expected = update["sha256"]
                    used_evolution.add(item["path"])
            if digest != expected:
                errors.append("Provenance target changed: " + item["path"])
    if used_evolution != set().union(*chain):
        errors.append("Orphan provenance evolution target")
    codex = tomllib.loads((ROOT / "extensions/context-mode/codex.example.toml").read_text())
    server = codex["mcp_servers"]["context-mode"]
    if server["enabled"] is not False or set(server["enabled_tools"]) != {"ctx_search", "ctx_stats"}:
        errors.append("Context Mode must remain disabled and consultation-only")
    rtk = json.loads((ROOT / "extensions/rtk/policy.example.json").read_text())
    if rtk["enabled"] is not False:
        errors.append("RTK must remain disabled")
    for source in (ROOT / "integrations/harnesses/codex/profiles").glob("*.toml"):
        role = tomllib.loads(source.read_text())
        if "model" in role or "model_reasoning_effort" in role:
            errors.append("Role template selects owner-controlled model/effort: " + source.name)
    if errors:
        print("\n".join("FAIL: " + error for error in errors))
        return 1
    scope = f"{len(selected)} affected of {len(files)} artifacts" if scoped else f"{len(files)} artifacts"
    print(f"PASS: {scope}, {links} local Markdown links, {templates} JSON/TOML files; provenance hashes and dormant-extension/model-selection invariants.")
    print("Scope: packaging and contracts only; no native permission/runtime qualification.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
