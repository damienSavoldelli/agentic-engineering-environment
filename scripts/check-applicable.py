#!/usr/bin/env python3
"""Select and run structural checks from the actual file set, not edited manifests; no network."""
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
    added = {c[1] for c in changes if c[0] in {'A', 'D'}}
    added |= set(git('ls-files', '--others', '--exclude-standard').splitlines())
    inventory = any(c[1] == 'distribution/files.json' for c in changes)
    if not (added or inventory):
        print('SKIP: distribution check not applicable (no added, removed or inventory paths)')
        return
    reason = ', '.join(sorted(added)) or 'distribution/files.json'
    print('RUN: distribution check for ' + reason, flush=True)
    sys.exit(subprocess.run([sys.executable, str(ROOT / 'scripts/check-distribution.py')], cwd=ROOT).returncode)


if __name__ == '__main__':
    main()
