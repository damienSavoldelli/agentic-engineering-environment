#!/usr/bin/env python3
"""Freeze/verify the actual non-ignored candidate, without a commit or remote use."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "qualification/kit-01c-candidate.json"
EXCLUDED = (MANIFEST, "qualification/kit-01c.md", "qualification/kit-01c-validation.md", "qualification/kit-01c-review.md")


def snapshot():
    output = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=ROOT)
    names = sorted({p.decode() for p in output.split(b"\0") if p} - set(EXCLUDED))
    records = []
    for name in names:
        source = ROOT / name
        if source.is_symlink() or not source.resolve().is_relative_to(ROOT):
            raise ValueError("Candidate must contain ordinary in-repository files: " + name)
        records.append({"path": name, "sha256": hashlib.sha256(source.read_bytes()).hexdigest()})
    return records


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in {"freeze", "verify"}:
        raise ValueError("usage: python3 scripts/candidate.py freeze|verify")
    files = snapshot()
    if sys.argv[1] == "freeze":
        value = {"scope": "KIT-01C stable candidate; closure/verdict records excluded to avoid self-reference", "excludedRecords": list(EXCLUDED), "files": files}
        (ROOT / MANIFEST).write_text(json.dumps(value, indent=2) + "\n")
    else:
        value = json.loads((ROOT / MANIFEST).read_text())
        if value["excludedRecords"] != list(EXCLUDED) or value["files"] != files:
            raise ValueError("Candidate changed: freeze again and renew affected independent controls")
    digest = hashlib.sha256((ROOT / MANIFEST).read_bytes()).hexdigest()
    print(f"{sys.argv[1]}: {len(files)} files; manifest SHA-256 {digest}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        message = error.strerror if isinstance(error, OSError) else str(error)
        print("candidate refused: " + str(message).replace("\n", " ")[:240], file=sys.stderr)
        raise SystemExit(1)
