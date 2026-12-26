#!/usr/bin/env python3
"""Offline AEE lifecycle; global sidecars require explicit scope and root."""
import argparse
import hashlib
import json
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['install', 'update', 'validate', 'status', 'version', 'uninstall', 'rollback', 'doctor'])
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
    args = parser.parse_args()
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
    if args.command in ['status', 'validate']:
        if not old:
            raise ValueError("AEE is not installed")
        if old['version'] == 'absent':
            print('AEE uninstalled; private rollback history retained')
            return
        config(read_json(safe(home, 'config.json')))
        changed = conflicts(home, old)
        print(json.dumps(dict(version=old['version'], changed=changed,
                              nativeActivation='manual; not diagnosed', historyRetained=True)))
        if changed:
            raise ValueError("Managed files changed; preserve edits, restore from reviewed source, or use another project")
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
    except (ValueError, OSError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
