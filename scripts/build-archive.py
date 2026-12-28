#!/usr/bin/env python3
"""Maintainer tool: reproducible local release archive from distribution/files.json; no network.

build  --out DIR [--epoch N]  writes aee-<VERSION>.tar.gz and SHA256SUMS into a new or empty
                              directory outside the source tree; never publishes anything.
verify ARCHIVE                checks an archive against the distribution contract.
"""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
# Entry points shipped executable; every other member is 0644 regardless of local modes.
EXECUTABLES = {'aee', 'cli/aee.mjs'}
# Defence in depth on top of the inventory check: never ship private state or secrets.
PRIVATE_SEGMENTS = {'.aee', '.git', 'node_modules', '.claude', '.codex'}
PRIVATE_SUFFIXES = ('.pem', '.key', '.p12', '.sqlite', '.db', '.log')


def private(name):
    parts = PurePosixPath(name).parts
    base = parts[-1] if parts else ''
    return (any(p in PRIVATE_SEGMENTS for p in parts) or base.startswith('.env')
            or base.endswith(PRIVATE_SUFFIXES))


def safe_name(name):
    p = PurePosixPath(name)
    return bool(name) and not p.is_absolute() and '..' not in p.parts and '\\' not in name and str(p) == name


def inventory(root):
    names = json.loads((root / 'distribution/files.json').read_text())
    if names != sorted(set(names)):
        raise ValueError('distribution/files.json must be sorted and unique')
    for name in names:
        if not safe_name(name) or private(name):
            raise ValueError('Refused package member: ' + name)
    return names


def prefix(version):
    return 'aee-' + version


def source_epoch(root):
    value = os.environ.get('SOURCE_DATE_EPOCH')
    if value is None:
        value = subprocess.check_output(['git', 'log', '-1', '--format=%ct'], cwd=root, text=True).strip()
    if not value.isdigit():
        raise ValueError('SOURCE_DATE_EPOCH must be a non-negative integer')
    return int(value)


def archive_bytes(root, names, version, epoch):
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode='w', format=tarfile.PAX_FORMAT) as tar:
        dirs = sorted({str(parent) for n in names for parent in PurePosixPath(n).parents if str(parent) != '.'})
        for name in [None, *dirs]:
            info = tarfile.TarInfo(prefix(version) + ('/' + name if name else ''))
            info.type, info.mode = tarfile.DIRTYPE, 0o755
            normalize(info, epoch)
            tar.addfile(info)
        for name in names:
            path = root / name
            if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
                raise ValueError('Unsafe package member: ' + name)
            data = path.read_bytes()
            info = tarfile.TarInfo(prefix(version) + '/' + name)
            info.size, info.mode = len(data), 0o755 if name in EXECUTABLES else 0o644
            normalize(info, epoch)
            tar.addfile(info, io.BytesIO(data))
    out = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=out, mtime=epoch, compresslevel=9) as gz:
        gz.write(raw.getvalue())
    return out.getvalue()


def normalize(info, epoch):
    info.mtime, info.uid, info.gid, info.uname, info.gname = epoch, 0, 0, '', ''


def build(out, epoch=None):
    if Path(out).is_symlink():
        raise ValueError('Output directory must not be a symbolic link')
    out = Path(out).resolve()
    if out.is_relative_to(ROOT):
        raise ValueError('Output directory must be outside the source tree')
    if (out.exists() and (not out.is_dir() or any(out.iterdir()))):
        raise ValueError('Output directory must be new or empty')
    # The archive is exactly the reviewed public inventory: refuse a drifted tree.
    subprocess.run([sys.executable, str(ROOT / 'scripts/check-distribution.py')], cwd=ROOT, check=True,
                   stdout=subprocess.DEVNULL)
    names = inventory(ROOT)
    version = (ROOT / 'VERSION').read_text().strip()
    data = archive_bytes(ROOT, names, version, source_epoch(ROOT) if epoch is None else epoch)
    out.mkdir(parents=True, exist_ok=True)
    archive = out / (prefix(version) + '.tar.gz')
    archive.write_bytes(data)
    (out / 'SHA256SUMS').write_text(f'{hashlib.sha256(data).hexdigest()}  {archive.name}\n')
    verify(archive, names)
    return dict(archive=archive.name, sha256=hashlib.sha256(data).hexdigest(), files=len(names), version=version)


def verify(archive, expected=None):
    archive = Path(archive)
    with tarfile.open(archive, mode='r:gz') as tar:
        members = tar.getmembers()
        top = members[0].name if members else ''
        if not top.startswith('aee-') or '/' in top or not members[0].isdir():
            raise ValueError('Archive must have a single aee-<version>/ root')
        files = {}
        for m in members:
            rel = m.name[len(top) + 1:] if m.name != top else ''
            if m.name != top and not m.name.startswith(top + '/'):
                raise ValueError('Member outside archive root: ' + m.name)
            if (rel and (not safe_name(rel) or private(rel))) or m.uid or m.gid or m.uname or m.gname \
                    or not (m.isdir() or m.isfile()):
                raise ValueError('Refused archive member: ' + m.name)
            if m.mode != (0o755 if m.isdir() or rel in EXECUTABLES else 0o644):
                raise ValueError('Unnormalized mode: ' + m.name)
            if m.isdir():
                continue
            if rel in files:
                raise ValueError('Duplicate archive member: ' + m.name)
            files[rel] = tar.extractfile(m).read()
    names = sorted(files)
    if expected is not None and names != list(expected):
        raise ValueError('Archive members differ from distribution/files.json')
    version = files.get('VERSION', b'').decode().strip()
    if top != prefix(version):
        raise ValueError('Archive root does not match VERSION')
    if 'distribution/files.json' in files and json.loads(files['distribution/files.json']) != names:
        raise ValueError('Archive members differ from its own inventory')
    return dict(version=version, files=len(names))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest='command', required=True)
    b = sub.add_parser('build')
    b.add_argument('--out', required=True)
    b.add_argument('--epoch', type=int)
    v = sub.add_parser('verify')
    v.add_argument('archive')
    args = parser.parse_args()
    try:
        result = build(args.out, args.epoch) if args.command == 'build' else verify(args.archive)
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
