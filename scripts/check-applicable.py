#!/usr/bin/env python3
"""Select and run structural checks from the actual file set, not edited manifests; no network.

Distribution: files added/removed or inventory changed. Integration: full when provenance-pinned
inputs changed; otherwise scoped to affected Markdown links and JSON/TOML files."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True)


def main():
    if len(sys.argv) > 2:
        raise ValueError('usage: python3 scripts/check-applicable.py [base-ref]')
    base = sys.argv[1] if len(sys.argv) == 2 else 'main'
    merge_base = git('merge-base', base, 'HEAD').strip()
    # Committed and working-tree changes plus untracked, non-ignored files.
    # NUL-separated output: names are never quoted (core.quotePath), so non-ASCII paths are kept.
    fields = git('diff', '--name-status', '--no-renames', '-z', merge_base).split('\0')[:-1]
    changes = [fields[i:i + 2] for i in range(0, len(fields), 2)]
    untracked = set(filter(None, git('ls-files', '--others', '--exclude-standard', '-z').split('\0')))
    added = {c[1] for c in changes if c[0] in {'A', 'D'}} | untracked
    inventory = any(c[1] == 'distribution/files.json' for c in changes)
    # Provenance-pinned files require an evolution record, verified by the integration check.
    pinned = {t['path'] for c in json.loads((ROOT / 'qualification/provenance.json').read_text())['components'] for t in c['targets']}
    paths = {c[1] for c in changes} | untracked
    touched = paths & pinned
    touched |= {n for n in paths if n == 'scripts/check-integration.py' or (n.startswith('qualification/') and n.endswith('provenance.json'))}
    # Affected links and JSON/TOML: changed/added Markdown, JSON or TOML files, plus inbound links to
    # deleted paths. Scoped to those files unless provenance-pinned inputs require the full check.
    deleted = sorted({c[1] for c in changes if c[0] == 'D'} - untracked)
    present = sorted(n for n in paths if n not in deleted and n.endswith(('.md', '.json', '.toml')))
    integration_args = [] if touched else ['--changed', *present, '--deleted', *deleted]
    reason = ', '.join(sorted(touched)) if touched else ', '.join(present + [f'deleted {n}' for n in deleted])
    status = 0
    for script, applicable, reason, extra in (
            ('check-distribution.py', added or inventory, ', '.join(sorted(added)) or 'distribution/files.json', []),
            ('check-integration.py', touched or present or deleted, reason, integration_args)):
        name = script[len('check-'):-len('.py')]
        if not applicable:
            print(f'SKIP: {name} check not applicable')
            continue
        print(f'RUN: {name} check for {reason}', flush=True)
        # Every selected check runs; any failure is kept in the final status.
        code = subprocess.run([sys.executable, str(ROOT / 'scripts' / script), *extra], cwd=ROOT).returncode
        if code:
            print(f'FAIL: {name} check (exit {code})', flush=True)
            status = 1
    sys.exit(status)


if __name__ == '__main__':
    main()
