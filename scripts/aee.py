#!/usr/bin/env python3
"""Python compatibility facade: legacy forms, doctor and claude-quota; the lifecycle runs in Node (INT-09E.3)."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
# INT-09E.6.1 (E-16): the optional legacy facade needs Python 3.11+; the canonical CLI needs Node.js 22+ only.
if sys.version_info < (3, 11):
    sys.stderr.write('ERROR: the optional legacy facade needs Python 3.11+ (found %d.%d); use the canonical CLI '
                     'instead: node <kit>/cli/aee.mjs (Node.js 22+ only)\n' % tuple(sys.version_info[:2]))
    sys.exit(1)

ROOT = Path(__file__).resolve().parents[1]


def read_json(path):
    return json.loads(path.read_text())


def doctor(node, sdk_root):
    """Probe only the selected runtime; never import optional third-party code."""
    executable = str(node) if node else shutil.which('node')
    if not executable:
        raise ValueError("Node unavailable; offline native installation is unaffected")
    result = subprocess.run([executable, str(ROOT / 'scripts/runtime-capabilities.mjs')],
                            capture_output=True, text=True, timeout=15)
    if result.returncode:
        raise ValueError("Runtime capability probe failed")
    report = json.loads(result.stdout)
    report['packages'] = {}
    # Exact optional pins have a single source: core/services/lifecycle.mjs (INT-09E.3.2).
    module = (ROOT / 'core/services/lifecycle.mjs').as_uri()
    pinned = subprocess.run([executable, '--input-type=module', '-e', f'import {{ PINS }} from {json.dumps(module)};'
                             ' process.stdout.write(JSON.stringify(PINS));'], capture_output=True, text=True, timeout=15)
    if pinned.returncode:
        raise ValueError("Optional pin probe failed")
    for pins in json.loads(pinned.stdout).values():
        for name, version in pins.items():
            metadata = sdk_root / 'node_modules' / name / 'package.json' if sdk_root else None
            found = read_json(metadata) if metadata and metadata.is_file() else {}
            if not isinstance(found, dict):
                raise ValueError("Invalid package metadata: " + name)
            report['packages'][name] = dict(expected=version, installed=found.get('version'),
                                           matches=found.get('name') == name and found.get('version') == version)
    report['paseoEnabled'] = False
    print(json.dumps(report, indent=2))


QUOTA_ACTIONS = ['status', 'preview', 'enable', 'disable', 'decline']

# Routing only: the native lifecycle, runner and quota service own all decisions.
ROUTES = {
    'mission': ('orchestration/native/mission.mjs',
                'begin|admit|freeze|gate|override|status|doctor|close|hook --dir DIR [options]'),
    'run': ('orchestration/programmatic/src/cli.js', 'PLAN.json [--budget B.json] [--require-gates]'),
    'session': ('orchestration/programmatic/src/cli.js',
                'status|wait|recover|reconcile [options] (current project directory)'),
    'quota': ('scripts/quota-snapshot.mjs',
              'codex|claude|manual|prefer-manual|claude-statusline|claude-capture [options]'),
}
WORKFLOW = '''Daily workflow (also available from the installed kit's aee):
  install / update / rollback   reviewed offline distribution lifecycle
  config / status / validate    installed selection and integrity
  mission begin / admit        prepare and admit a budgeted native mission
  mission doctor / status      native trust, configuration and progress diagnostics
  run PLAN.json --require-gates  execute the existing programmatic lifecycle
  session status / wait / recover / reconcile   existing journal and recovery
  mission freeze / gate / close   candidate, independent gates and closure evidence
  quota manual / prefer-manual  explicit owner observation; never refresh by activity
  claude-quota status / preview / enable --yes   statusline diagnosis and consent
Use help TOPIC for a route synopsis. Options and exit codes pass through unchanged.
Guide: docs/guides/daily-workflow.md (relative to this kit).
'''


# INT-09D0: canonical forms are dispatched by the registry-driven Node CLI (cli/aee.mjs).
# Only canonical-only first tokens (registry domains/commands without a legacy meaning) and a
# root -V/--version are routed; every legacy form, including its errors, stays on this facade.
LEGACY_TOKENS = {'install', 'update', 'validate', 'status', 'config', 'version', 'uninstall', 'rollback',
                 'doctor', 'claude-quota', 'help', *ROUTES}
CANONICAL_GLOBALS = {'-v', '-vv', '-vvv', '--verbose', '-q', '--quiet', '--json', '--no-color',
                     '--non-interactive', '--debug'}


def canonical(argv):
    i, version = 0, False
    while i < len(argv):
        token = argv[i]
        if token in ('-C', '--directory'):
            i += 2
        elif token.startswith('--directory='):
            i += 1
        elif token in ('-V', '--version'):
            version, i = True, i + 1
        elif token in CANONICAL_GLOBALS:
            i += 1
        else:
            break
    rest = argv[i:]
    if not rest:
        return version and i == len(argv)
    if rest[0].startswith('-') or rest[0] in LEGACY_TOKENS:
        return False
    try:
        registry = json.loads((ROOT / 'cli/registry.json').read_text())
        names = set(registry['domains']) | {c['path'][0] for c in registry['commands']}
    except (OSError, ValueError, KeyError, TypeError):
        return False
    return rest[0] in names


def dispatch_canonical(argv):
    node = shutil.which('node')
    if not node:
        print('aee: unavailable: Node.js 22+ on PATH is required for canonical commands; legacy forms are unaffected',
              file=sys.stderr)
        sys.exit(5)
    # Same process-replacement contract as the legacy routes: no shell, cwd change or environment mutation.
    os.execv(node, [node, str(ROOT / 'cli/aee.mjs'), *argv])


def route(argv):
    if argv and argv[0] == 'help':
        if len(argv) == 1:
            print(WORKFLOW)
        elif len(argv) == 2 and argv[1] in ROUTES:
            print('aee ' + argv[1] + ' ' + ROUTES[argv[1]][1])
        else:
            raise ValueError('Use help or help mission|run|session|quota')
        return True
    if not argv or argv[0] not in ROUTES:
        return False
    name, *rest = argv
    script, synopsis = ROUTES[name]
    if not rest or rest == ['--help'] or rest == ['-h']:
        print('aee ' + name + ' ' + synopsis)
        return True
    if name == 'session' and rest[0] not in ['status', 'wait', 'recover', 'reconcile']:
        raise ValueError('session requires status, wait, recover or reconcile')
    node = shutil.which('node')
    if not node:
        raise ValueError('Node unavailable; select Node 22+ on PATH for ' + name)
    # Replace the facade so native signal handling and process identity are retained.
    # No shell, cwd change, environment mutation, implicit flags or retries.
    os.execv(node, [node, str(ROOT / script), *rest])


def normalized(args):
    """Facade-parsed options re-emitted in canonical form (R1, INT-09E.3.2): abbreviations accepted by
    argparse reach Node spelled out; options foreign to the command are dropped exactly as rc.1 ignored them."""
    if args.command == 'claude-quota':
        out = [args.action] if args.action else []
        out += ['--claude-dir', str(args.claude_dir)] if args.claude_dir else []
        out += ['--node', str(args.node)] if args.node else []
        out += ['--max-age-seconds', str(args.max_age_seconds)]
        out += [flag for flag, on in [('--yes', args.yes), ('--replace-existing', args.replace_existing),
                                      ('--interactive', args.interactive)] if on]
        return out
    out = [args.command]
    for flag, value in [('--project', args.project), ('--global-harness', args.global_harness),
                        ('--global-root', args.global_root), ('--migrate-from', args.migrate_from),
                        ('--dependencies', args.dependencies), ('--config', args.config)]:
        if value is not None:
            out += [flag, str(value)]
    return out + [flag for flag, on in [('--interactive', args.interactive), ('--dry-run', args.dry_run)] if on]


def dispatch_node(script, argv, what):
    # INT-09E.3/E.3.2: lifecycle and status line configuration are implemented once, in Node.
    node = shutil.which('node')
    if not node:
        raise ValueError('Node.js 22+ on PATH is required for ' + what)
    os.execv(node, [node, str(ROOT / script), *argv])


def main():
    if canonical(sys.argv[1:]):
        dispatch_canonical(sys.argv[1:])
    if route(sys.argv[1:]):
        return
    parser = argparse.ArgumentParser(description=__doc__, epilog=WORKFLOW,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['install', 'update', 'validate', 'status', 'config', 'version', 'uninstall', 'rollback', 'doctor', 'claude-quota'])
    parser.add_argument('action', nargs='?', choices=QUOTA_ACTIONS, help='claude-quota only')
    parser.add_argument('--claude-dir', type=Path, help='claude-quota: Claude Code configuration directory')
    parser.add_argument('--yes', action='store_true', help='claude-quota: explicit consent for enable/disable/decline')
    parser.add_argument('--replace-existing', action='store_true', help='claude-quota: back up and replace a custom statusLine')
    parser.add_argument('--max-age-seconds', type=int, default=300, help='claude-quota status: freshness threshold')
    parser.add_argument('--project', type=Path)
    parser.add_argument('--global-harness', choices=['codex', 'claude-code'])
    parser.add_argument('--global-root', type=Path)
    parser.add_argument('--migrate-from', type=Path, help='Existing AEE directory; migrate selection only')
    parser.add_argument('--dependencies', choices=['none', 'paseo', 'effect', 'both'])
    parser.add_argument('--node', type=Path, help='Explicit Node executable for doctor only')
    parser.add_argument('--sdk-root', type=Path, help='Existing dependency directory for doctor only')
    parser.add_argument('--config', type=Path)
    parser.add_argument('--interactive', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    # Intermixed: options may precede the claude-quota action on every supported Python.
    args = parser.parse_intermixed_args()
    quota_only = args.claude_dir or args.yes or args.replace_existing or args.action
    if args.command == 'claude-quota':
        if args.project or args.global_root or args.global_harness or args.config or args.migrate_from or args.dependencies or args.dry_run or args.sdk_root:
            raise ValueError("claude-quota accepts only an action, --claude-dir, --node, --yes, --replace-existing, --max-age-seconds and --interactive")
        if args.interactive and args.action:
            raise ValueError("--interactive replaces the action")
        if args.max_age_seconds <= 0:
            raise ValueError("--max-age-seconds must be positive")
        if args.node and not args.node.is_absolute():
            raise ValueError("--node must be absolute")
        dispatch_node('scripts/statusline.mjs', normalized(args), 'status line configuration (claude-quota)')
    if quota_only:
        raise ValueError("Quota options require claude-quota")
    if bool(args.global_harness) != bool(args.global_root) or (args.global_harness and args.project):
        raise ValueError("Global lifecycle requires --global-harness and --global-root, without --project")
    if (args.node or args.sdk_root) and args.command != 'doctor':
        raise ValueError("--node and --sdk-root require doctor")
    if args.command == 'doctor':
        if args.dry_run or args.project or args.global_root or args.config or args.migrate_from or args.dependencies or args.interactive:
            raise ValueError("doctor accepts only --node and --sdk-root")
        doctor(args.node, args.sdk_root)
        return
    if args.command == 'version':
        print((ROOT / 'VERSION').read_text().strip())
        return
    # Facade option checks above are unchanged; every lifecycle decision is taken in Node.
    dispatch_node('scripts/lifecycle.mjs', normalized(args), 'the lifecycle (install, update, validate, status, '
                  'config, uninstall, rollback)')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, EOFError, subprocess.TimeoutExpired) as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
