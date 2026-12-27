#!/usr/bin/env python3
"""Offline AEE lifecycle; global sidecars require explicit scope and root."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DEFAULT = dict(schemaVersion=1, mode="direct", harness="both", methodology="none",
               telemetry=False, rtk=False, contextMode=False)
PINS = {'paseo': {'@getpaseo/client': '0.22.4'},
        'effect': {'effect': '4.2.2', '@effect/sql-sqlite-node': '4.2.2'}}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def config(value):
    if not isinstance(value, dict) or set(value) - {'dependencies'} != set(DEFAULT):
        raise ValueError("Configuration requires exactly: " + ", ".join(DEFAULT))
    if type(value['schemaVersion']) is not int or value['schemaVersion'] != 1:
        raise ValueError("Unsupported configuration schema")
    for key, choices in [('mode', ['direct', 'native', 'programmatic']),
                         ('harness', ['codex', 'claude-code', 'both']),
                         ('methodology', ['none', 'aidd'])]:
        if value[key] not in choices:
            raise ValueError("Invalid " + key)
    for key in ['telemetry', 'rtk', 'contextMode']:
        if type(value[key]) is not bool:
            raise ValueError("Expected boolean: " + key)
    if value.get('dependencies', 'none') not in ['none', 'paseo', 'effect', 'both']:
        raise ValueError("Invalid dependencies selection")
    return value


def safe(base, name):
    p = Path(name)
    if p.is_absolute() or '..' in p.parts or not p.parts:
        raise ValueError("Unsafe managed path")
    target = base / p
    for part in [target, *target.parents]:
        if part == base.parent:
            break
        if part.is_symlink():
            raise ValueError("Symlink refused: " + name)
    if not target.resolve().is_relative_to(base.resolve()):
        raise ValueError("Path escapes installation")
    return target


def read_json(path):
    return json.loads(path.read_text())


def state(home):
    if home.is_symlink():
        raise ValueError("Installation symlink refused")
    marker = safe(home, 'manifest.json')
    if home.exists() and not marker.exists():
        raise ValueError("Existing .aee is unmanaged; choose another project or move it explicitly")
    if not marker.exists():
        return None
    value = read_json(marker)
    if set(value) != {'schemaVersion', 'version', 'files'} or value['schemaVersion'] != 1:
        raise ValueError("Invalid installation manifest")
    for name, sha in value['files'].items():
        if not (name in ['config.json', '.gitignore', 'dependencies/package.json'] or name.startswith('kit/')):
            raise ValueError("Invalid managed file")
        safe(home, name)
        if not isinstance(sha, str) or len(sha) != 64:
            raise ValueError("Invalid managed hash")
    return value


def conflicts(home, old):
    return [name for name, sha in (old or {}).get('files', {}).items()
            if not safe(home, name).is_file() or digest(safe(home, name).read_bytes()) != sha]


def payload(settings):
    result = {'.gitignore': b'*\n', 'config.json': encoded(config(settings))}
    selection = settings.get('dependencies', 'none')
    packages = {}
    for kind, pins in PINS.items():
        if selection in [kind, 'both']:
            packages.update(pins)
    if packages:
        result['dependencies/package.json'] = encoded(dict(
            name='aee-optional-runtime', private=True, dependencies=packages))
    for name in read_json(ROOT / 'distribution/files.json'):
        source = safe(ROOT, name)
        if not source.is_file():
            raise ValueError("Missing package file: " + name)
        result['kit/' + name] = source.read_bytes()
    return result


def manifest(files, version):
    return dict(schemaVersion=1, version=version,
                files={name: digest(data) for name, data in files.items()})


def preflight(home, old, files):
    # Identical checks for dry-run and mutation, including metadata destinations.
    for name in files:
        p = safe(home, name)
        if p.exists() and name not in (old or {}).get('files', {}):
            raise ValueError("Unmanaged destination conflict: " + name)
        if p.exists() and not p.is_file():
            raise ValueError("Non-file destination: " + name)
        for parent in p.parents:
            if parent == home.parent:
                break
            if parent.exists() and not parent.is_dir():
                raise ValueError("Non-directory parent")
    safe(home, 'history')
    safe(home, 'previous')
    if (home / 'history').exists() and not (home / 'history').is_dir():
        raise ValueError("Non-directory history")
    if (home / 'previous').exists() and not (home / 'previous').is_file():
        raise ValueError("Non-file rollback pointer")


def private_directory(path):
    if not path.exists():
        private_directory(path.parent)
        path.mkdir(mode=0o700)


def write_private(path, data):
    private_directory(path.parent)
    if not path.exists():
        path.touch(mode=0o600)
    path.write_bytes(data)


def apply(home, old, files, version):
    preflight(home, old, files)
    home.mkdir(parents=True, exist_ok=True, mode=0o700)
    history = home / 'history'
    private_directory(history)
    backup = Path(tempfile.mkdtemp(prefix='snapshot-', dir=history))
    previous = old or manifest({}, 'absent')
    write_private(backup / 'manifest.json', encoded(previous))
    for name in previous['files']:
        p = backup / name
        write_private(p, safe(home, name).read_bytes())
    # Pointer is updated only after completion; interrupted writes fail closed at status.
    for name in (old or {}).get('files', {}):
        if name not in files:
            safe(home, name).unlink()
    for name, data in files.items():
        p = safe(home, name)
        write_private(p, data)
    write_private(home / 'manifest.json', encoded(manifest(files, version)))
    write_private(home / 'previous', (backup.name + '\n').encode())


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
    for pins in PINS.values():
        for name, version in pins.items():
            metadata = sdk_root / 'node_modules' / name / 'package.json' if sdk_root else None
            found = read_json(metadata) if metadata and metadata.is_file() else {}
            if not isinstance(found, dict):
                raise ValueError("Invalid package metadata: " + name)
            report['packages'][name] = dict(expected=version, installed=found.get('version'),
                                           matches=found.get('name') == name and found.get('version') == version)
    report['paseoEnabled'] = False
    print(json.dumps(report, indent=2))


def quota_service():
    spec = importlib.util.spec_from_file_location('claude_quota', ROOT / 'scripts/claude_quota.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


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


def claude_quota(args):
    """Parsing/presentation only; decisions belong to the claude_quota service."""
    service = quota_service()
    paths = service.Paths(args.claude_dir or service.default_claude_dir())
    node = args.node or (Path(shutil.which('node')) if shutil.which('node') else None)
    if not node or not node.is_absolute():
        raise ValueError("Absolute Node executable required (--node)")
    script = ROOT / 'scripts/quota-snapshot.mjs'
    action = args.action or ('configure' if args.interactive else 'status')
    if action == 'configure':
        return quota_menu(service, paths, node, script, args)
    if action in ['enable', 'disable', 'decline'] and not args.yes:
        raise ValueError("Consent required: rerun with --yes to " + action + " (preview shows the change)")
    if action == 'status':
        result = service.inspect(paths, node, script, args.max_age_seconds, project_dir=Path.cwd())
    elif action == 'preview':
        result = service.plan_enable(paths, node, script, args.replace_existing)
    elif action == 'enable':
        result = service.enable(paths, node, script, args.replace_existing)
    elif action == 'disable':
        result = service.disable(paths)
    else:
        result = service.decline(paths)
    print(json.dumps(result, indent=2))


def quota_menu(service, paths, node, script, args):
    info = service.inspect(paths, node, script, args.max_age_seconds, project_dir=Path.cwd())
    print(f"Claude Code status line: {info['statusLine']}{' (AEE, up to date)' if info['upToDate'] else ''}"
          f"{'; previously declined' if info['declined'] else ''}")
    if info['hooksDisabled']:
        print("Note: disableAllHooks is set; Claude Code will not run status line commands.")
    while True:
        choice = input('Quota monitoring: [e]nable, [p]review, [d]ecline, [s]kip: ').strip().lower()[:1]
        if choice in ['p', 'e']:
            try:
                plan = service.plan_enable(paths, node, script, args.replace_existing)
            except service.Conflict as conflict:
                print('Conflict: ' + str(conflict))
                continue
        if choice == 'p':
            print(json.dumps(dict(plan, settings=str(paths.settings), store=str(paths.store)), indent=2))
        elif choice == 'e':
            if input(f"Modify statusLine in {paths.settings} (backup kept)? Type yes: ").strip() != 'yes':
                print('No change made.')
                return
            print(json.dumps(service.enable(paths, node, script, args.replace_existing), indent=2))
            return
        elif choice == 'd':
            print(json.dumps(service.decline(paths), indent=2))
            return
        elif choice == 's':
            print('Skipped; nothing recorded.')
            return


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
        claude_quota(args)
        return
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
    if (args.migrate_from or args.dependencies or args.config or args.interactive) and args.command not in ['install', 'update']:
        raise ValueError("Selection options require install or update")
    if args.migrate_from and (args.config or args.interactive):
        raise ValueError("Migration cannot be combined with --config or --interactive")
    version = (ROOT / 'VERSION').read_text().strip()
    if args.command == 'version':
        print(version)
        return
    target = args.global_root if args.global_harness else (args.project or Path.cwd())
    if target.is_symlink():
        raise ValueError("Symlinked installation root refused")
    home = target.resolve() / '.aee'
    old = state(home)
    if args.global_harness and old and old['version'] != 'absent':
        if read_json(safe(home, 'config.json'))['harness'] != args.global_harness:
            raise ValueError("Global harness mismatch; use the matching root and scope")
    if args.command in ['status', 'validate', 'config']:
        if not old:
            raise ValueError("AEE is not installed")
        if old['version'] == 'absent':
            print('AEE uninstalled; private rollback history retained')
            return
        config(read_json(safe(home, 'config.json')))
        changed = conflicts(home, old)
        if args.command != 'config':
            print(json.dumps(dict(version=old['version'], changed=changed,
                                  nativeActivation='manual; not diagnosed', historyRetained=True)))
        if changed:
            raise ValueError("Managed files changed; preserve edits, restore from reviewed source, or use another project")
        if args.command == 'config':
            print(json.dumps(read_json(safe(home, 'config.json')), indent=2))
        return
    changed = conflicts(home, old)
    if changed:
        raise ValueError("Conflict; no changes made: " + ', '.join(changed) +
                         ". Preserve edits externally, restore reviewed managed bytes, or use a separate project.")
    if args.command in ['install', 'update']:
        if args.command == 'update' and (not old or old['version'] == 'absent'):
            raise ValueError("Update requires installation")
        settings = read_json(args.config) if args.config else (read_json(home / 'config.json') if old and old['version'] != 'absent' else DEFAULT.copy())
        if args.migrate_from:
            source = args.migrate_from
            prior = state(source)
            if not prior or prior['version'] == 'absent' or conflicts(source, prior):
                raise ValueError("Migration requires an intact installed AEE source")
            settings = config(read_json(safe(source, 'config.json')))
        if args.dependencies:
            settings['dependencies'] = args.dependencies
        if args.interactive:
            for key in ['mode', 'harness', 'methodology']:
                settings[key] = input(f'{key} [{settings[key]}]: ').strip() or settings[key]
            for key in ['telemetry', 'rtk', 'contextMode']:
                answer = input(f'{key} request resources only (true/false) [{str(settings[key]).lower()}]: ').strip()
                if answer:
                    if answer not in ['true', 'false']:
                        raise ValueError("Expected true or false")
                    settings[key] = answer == 'true'
        if args.global_harness:
            settings['harness'] = args.global_harness
        files = payload(settings)
    elif args.command == 'uninstall':
        if not old:
            raise ValueError("AEE is not installed")
        files, version = {'.gitignore': b'*\n'}, 'absent'
    else:
        if not old:
            raise ValueError("No installation history")
        name = safe(home, 'previous').read_text().strip()
        if not name.startswith('snapshot-') or Path(name).name != name:
            raise ValueError("Invalid rollback pointer")
        backup = safe(home, 'history/' + name)
        prior = state(backup)
        if prior is None:
            raise ValueError("Missing rollback snapshot")
        if conflicts(backup, prior):
            raise ValueError("Corrupt rollback snapshot")
        if args.global_harness and prior['version'] != 'absent':
            if read_json(safe(backup, 'config.json'))['harness'] != args.global_harness:
                raise ValueError("Rollback harness mismatch")
        files = {name: safe(backup, name).read_bytes() for name in prior['files']}
        files.setdefault('.gitignore', b'*\n')
        version = prior['version']
    # Preflight for dry-run too, without creating directories.
    preflight(home, old, files)
    desired = manifest(files, version)
    print(json.dumps(dict(command=args.command, dryRun=args.dry_run, version=version,
                          scope=args.global_harness or 'project', nativeActivation=False,
                          write=[n for n, h in desired['files'].items() if h != (old or {}).get('files', {}).get(n)],
                          remove=sorted(set((old or {}).get('files', {})) - set(files))), indent=2))
    if old == desired or args.dry_run:
        return
    apply(home, old, files, version)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, EOFError, subprocess.TimeoutExpired) as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
