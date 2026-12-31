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


def markdown_destinations(content):
    """Local packaging subset: inline links (titles/balanced paths), full,
    collapsed and shortcut references. Definitions are case/whitespace normalized.
    This is not a complete CommonMark renderer (HTML links are outside its scope).
    """
    content = re.sub(r"(?ms)^(`{3,}|~{3,})[^\n]*\n.*?^\1[^\n]*$", "", content)
    content = re.sub(r"`+[^`\n]*`+", "", content)
    normalize = lambda label: " ".join(label.split()).casefold()

    def destination(text):
        text = text.lstrip()
        if text.startswith("<"):
            end = text.find(">")
            return text[1:end] if end > 0 else None
        depth, result, escaped = 0, [], False
        for char in text:
            if escaped:
                result.append(char)
                escaped = False
                continue
            if char == "\\":
                escaped = True
                continue
            if char.isspace() and depth == 0:
                break
            if char == ")":
                if depth == 0:
                    break
                depth -= 1
            elif char == "(":
                depth += 1
            result.append(char)
        return "".join(result) or None

    definitions = {}
    def definition(match):
        ref = destination(match.group(2))
        if ref:
            definitions.setdefault(normalize(match.group(1)), ref)
        return ""
    content = re.sub(r"(?m)^ {0,3}\[([^]\n]+)\]:[ \t]*(.*)$", definition, content)
    pattern = re.compile(r"!?\[([^]\n]*)\](?:\[([^]\n]*)\]|\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\))?")
    for match in pattern.finditer(content):
        label, reference, inline = match.groups()
        if inline is not None:
            ref = destination(inline)
        else:
            ref = definitions.get(normalize(reference or label))
        if ref:
            yield ref


def links_of(content):
    for destination in markdown_destinations(content):
        parsed = urlsplit(destination)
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


def provenance_errors(provenance, records):
    """Historical provenance chain: ordered evolution records, each limited to its declared scope."""
    errors = []
    chain = []
    for name, label, scope in records:
        try:
            record = json.loads((ROOT / "qualification" / name).read_text())
            targets = record["targets"]
            if not isinstance(targets, list) or not all(isinstance(item, dict) and isinstance(item.get("path"), str) for item in targets):
                raise ValueError("targets must be objects with paths")
            evolved = {item["path"]: item for item in targets}
        except (OSError, ValueError, KeyError, TypeError):
            errors.append("Malformed " + label + " provenance record: " + name)
            continue
        if len(evolved) != len(targets) or set(evolved) != scope:
            errors.append("Unexpected " + label + " provenance evolution scope")
        chain.append((name, evolved))
    used_evolution = set()
    for component in provenance["components"]:
        for item in component["targets"]:
            digest = hashlib.sha256((ROOT / item["path"]).read_bytes()).hexdigest()
            # Linear history: every step starts from the current tip and produces a new hash. Two
            # independently qualified branches may start from the same earlier hash (a fork, also with a
            # new hash); the fork is accepted only when a later convergence record names exactly the
            # branch tips with the records that produced them and yields a new merged hash, and the final
            # content matches it (INT-09E/G convergence). A step can never close a fork by itself.
            sha = lambda value: isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None
            seen, tips, producer = {item["sha256"]}, {item["sha256"]}, {}
            for name, evolved in chain:
                if item["path"] not in evolved:
                    continue
                update = evolved[item["path"]]
                used_evolution.add(item["path"])
                result = update.get("sha256")
                if "parents" in update:
                    parents = update["parents"]
                    if not isinstance(parents, list) or not all(isinstance(p, dict) and sha(p.get("sha256")) for p in parents):
                        parents = []
                    declared = {p["sha256"] for p in parents}
                    if (set(update) != {"path", "parents", "sha256"} or len(parents) < 2 or len(declared) != len(parents)
                            or declared != tips or not sha(result) or result in seen
                            or any(set(p) != {"record", "sha256"} or producer.get(p["sha256"]) != p["record"] for p in parents)):
                        errors.append("Provenance convergence mismatch: " + item["path"])
                    tips = {result}
                else:
                    previous = update.get("previousSha256")
                    if set(update) != {"path", "previousSha256", "sha256"} or not sha(previous) or not sha(result) or result in seen:
                        errors.append("Historical provenance mismatch: " + item["path"])
                    elif previous in tips:
                        tips = (tips - {previous}) | {result}  # linear step from a current tip
                    elif previous in seen:
                        tips = tips | {result}  # fork from an earlier qualified hash; must be merged later
                    else:
                        errors.append("Historical provenance mismatch: " + item["path"])
                seen.add(result)
                producer[result] = name
            if len(tips) != 1:
                errors.append("Unmerged provenance fork: " + item["path"])
            elif digest not in tips:
                errors.append("Provenance target changed: " + item["path"])
    if used_evolution != set().union(*(evolved for _, evolved in chain)):
        errors.append("Orphan provenance evolution target")
    return errors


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
               ("int09e3-provenance.json", "INT-09E.3", {"agents/validator.md"}),
               ("int09g3-provenance.json", "INT-09G.3", {"agents/validator.md", "agents/reviewer.md"}),
               ("int09g2-provenance.json", "INT-09G.2", {"core/policies/delegation.md"}),
               ("int09g6-provenance.json", "INT-09G.6", {"orchestration/programmatic/src/orchestrator.js"}),
               ("int09g61-provenance.json", "INT-09G.6.1", {"orchestration/programmatic/src/orchestrator.js"}),
               ("int09eg-convergence-provenance.json", "INT-09E/G convergence", {"agents/validator.md"}),
               ("int09e19-provenance.json", "INT-09E E-19", {"integrations/harnesses/native-adapters.js",
                "orchestration/programmatic/src/orchestrator.js"}),
               ("int09z-fin-p3b-provenance.json", "INT-09Z-FIN-P3b", {"extensions/context-mode/README.md", "extensions/rtk/README.md"}),
               ("int09e19-r4-provenance.json", "INT-09E E-19-R4", {"integrations/harnesses/native-adapters.js",
                "orchestration/programmatic/src/orchestrator.js"}),
               ("int09z-b2-provenance.json", "INT-09Z-B2", {"integrations/harnesses/native-adapters.js"}),
               ("int09z-b6-provenance.json", "INT-09Z-B6", {"integrations/harnesses/native-adapters.js"}),
               ("int09z-b10-publication-provenance.json", "INT-09Z-B10 publication", {"integrations/harnesses/native-adapters.js",
                "orchestration/programmatic/src/orchestrator.js"}),
               ("int09z-b10-recovery-provenance.json", "INT-09Z-B10 recovery", {"orchestration/programmatic/src/orchestrator.js",
                "orchestration/programmatic/src/cli.js"}),
               ("int09z-b10-preflight-provenance.json", "INT-09Z-B10 preflight", {"integrations/harnesses/native-adapters.js"}),
               ("int09z-autonomous-b2-provenance.json", "INT-09Z autonomous batch2", {"integrations/harnesses/native-adapters.js", "orchestration/programmatic/src/orchestrator.js"}),
               ("int09z-autonomous-b3-provenance.json", "INT-09Z autonomous batch3", {"integrations/harnesses/native-adapters.js"})]
    errors += provenance_errors(provenance, records)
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
    try:
        raise SystemExit(main())
    except (ValueError, OSError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        print("FAIL: invalid or unavailable repository/provenance input (" + type(error).__name__ + "); inspect local Git and JSON/TOML records", file=__import__('sys').stderr)
        raise SystemExit(1)
