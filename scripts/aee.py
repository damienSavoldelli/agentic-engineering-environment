#!/usr/bin/env python3
"""Offline project-local lifecycle. No native settings, subprocesses or downloads."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DEFAULT = dict(schemaVersion=1, mode="direct", harness="both", methodology="none",
               telemetry=False, rtk=False, contextMode=False)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def config(value):
    if not isinstance(value, dict) or set(value) != set(DEFAULT):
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
        if not (name in ['config.json', '.gitignore'] or name.startswith('kit/')):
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
    for name in read_json(ROOT / 'distribution/files.json'):
        source = safe(ROOT, name)
        if not source.is_file():
            raise ValueError("Missing package file: " + name)
        result['kit/' + name] = source.read_bytes()
    return result


def manifest(files, version):
    return dict(schemaVersion=1, version=version,
                files={name: digest(data) for name, data in files.items()})


def apply(home, old, files, version):
    # All preflight checks precede mutation. History is private and retained.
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
    home.mkdir(parents=True, exist_ok=True, mode=0o700)
    history = home / 'history'
    history.mkdir(exist_ok=True)
    backup = Path(tempfile.mkdtemp(prefix='snapshot-', dir=history))
    previous = old or manifest({}, 'absent')
    (backup / 'manifest.json').write_bytes(encoded(previous))
    for name in previous['files']:
        p = backup / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(safe(home, name).read_bytes())
    # Pointer is updated only after completion; interrupted writes fail closed at status.
    for name in (old or {}).get('files', {}):
        if name not in files:
            safe(home, name).unlink()
    for name, data in files.items():
        p = safe(home, name)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    (home / 'manifest.json').write_bytes(encoded(manifest(files, version)))
    (home / 'previous').write_text(backup.name + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['install', 'update', 'validate', 'status', 'version', 'uninstall', 'rollback'])
    parser.add_argument('--project', type=Path, default=Path.cwd())
    parser.add_argument('--config', type=Path)
    parser.add_argument('--interactive', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    version = (ROOT / 'VERSION').read_text().strip()
    if args.command == 'version':
        print(version)
        return
    home = args.project.resolve() / '.aee'
    old = state(home)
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
        if args.interactive:
            for key in ['mode', 'harness', 'methodology']:
                settings[key] = input(f'{key} [{settings[key]}]: ').strip() or settings[key]
            for key in ['telemetry', 'rtk', 'contextMode']:
                answer = input(f'{key} request resources only (true/false) [{str(settings[key]).lower()}]: ').strip()
                if answer:
                    if answer not in ['true', 'false']:
                        raise ValueError("Expected true or false")
                    settings[key] = answer == 'true'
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
        files = {name: safe(backup, name).read_bytes() for name in prior['files']}
        files.setdefault('.gitignore', b'*\n')
        version = prior['version']
    # Preflight for dry-run too, without creating directories.
    for name in files:
        p = safe(home, name)
        if p.exists() and name not in (old or {}).get('files', {}):
            raise ValueError("Unmanaged destination conflict: " + name)
    desired = manifest(files, version)
    print(json.dumps(dict(command=args.command, dryRun=args.dry_run, version=version,
                          write=[n for n, h in desired['files'].items() if h != (old or {}).get('files', {}).get(n)],
                          remove=sorted(set((old or {}).get('files', {})) - set(files))), indent=2))
    if old == desired or args.dry_run:
        return
    apply(home, old, files, version)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError) as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
