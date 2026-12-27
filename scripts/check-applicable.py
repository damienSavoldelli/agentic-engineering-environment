#!/usr/bin/env python3
"""Select and run structural checks from the actual file set, not edited manifests; no network."""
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
    changes = [line.split('\t') for line in git('diff', '--name-status', '--no-renames', merge_base).splitlines()]
    untracked = set(git('ls-files', '--others', '--exclude-standard').splitlines())
    added = {c[1] for c in changes if c[0] in {'A', 'D'}} | untracked
    inventory = any(c[1] == 'distribution/files.json' for c in changes)
    # Provenance-pinned files require an evolution record, verified by the integration check.
    pinned = {t['path'] for c in json.loads((ROOT / 'qualification/provenance.json').read_text())['components'] for t in c['targets']}
    paths = {c[1] for c in changes} | untracked
    touched = paths & pinned
    touched |= {n for n in paths if n == 'scripts/check-integration.py' or (n.startswith('qualification/') and n.endswith('provenance.json'))}
    status = 0
    for script, applicable, reason in (
            ('check-distribution.py', added or inventory, ', '.join(sorted(added)) or 'distribution/files.json'),
            ('check-integration.py', touched, ', '.join(sorted(touched)))):
        name = script[len('check-'):-len('.py')]
        if not applicable:
            print(f'SKIP: {name} check not applicable')
            continue
        print(f'RUN: {name} check for {reason}', flush=True)
        # Every selected check runs; any failure is kept in the final status.
        code = subprocess.run([sys.executable, str(ROOT / 'scripts' / script)], cwd=ROOT).returncode
        if code:
            print(f'FAIL: {name} check (exit {code})', flush=True)
            status = 1
    sys.exit(status)


if __name__ == '__main__':
    main()
