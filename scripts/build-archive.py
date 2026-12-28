#!/usr/bin/env python3
"""Maintainer tool: reproducible local release archive from distribution/files.json; no network.

build  --out DIR [--epoch N] [--dev]  writes aee-<VERSION>.tar.gz and SHA256SUMS into a new or
                              empty directory outside the source tree; never publishes anything.
                              A release build refuses a modified working tree; --dev allows it.
verify ARCHIVE                structural conformance and integrity of an archive against its
                              embedded inventory; not a proof of authenticity.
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
INVENTORY = 'distribution/files.json'
REQUIRED = {INVENTORY, 'VERSION', *EXECUTABLES}


def private(name):
    parts = PurePosixPath(name).parts
    base = parts[-1] if parts else ''
    return (any(p in PRIVATE_SEGMENTS for p in parts) or base.startswith('.env')
            or base.endswith(PRIVATE_SUFFIXES))


def safe_name(name):
    p = PurePosixPath(name)
    return bool(name) and not p.is_absolute() and '..' not in p.parts and '\\' not in name and str(p) == name


def check_inventory(names):
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
        raise ValueError(INVENTORY + ' must be a JSON list of paths')
    if names != sorted(set(names)):
        raise ValueError(INVENTORY + ' must be sorted and unique')
    for name in names:
        if not safe_name(name) or private(name):
            raise ValueError('Refused package member: ' + name)
    if not REQUIRED <= set(names):
        raise ValueError('Inventory lacks required members: ' + ', '.join(sorted(REQUIRED - set(names))))
    return names


def inventory(root):
    try:
        return check_inventory(json.loads((root / INVENTORY).read_text()))
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError(INVENTORY + ' is not valid JSON') from error


def directories(names):
    return sorted({str(parent) for n in names for parent in PurePosixPath(n).parents if str(parent) != '.'})


def layout(names):
    """Exact member order of a conforming archive, relative to its root ('' is the root)."""
    return ['', *directories(names), *names]


def worktree_changes(root):
    return subprocess.check_output(['git', 'status', '--porcelain', '--untracked-files=all'], cwd=root,
                                   text=True).splitlines()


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
        for name in [None, *directories(names)]:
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


def build(out, epoch=None, release=True, root=None):
    root = ROOT if root is None else Path(root).resolve()
    if Path(out).is_symlink():
        raise ValueError('Output directory must not be a symbolic link')
    out = Path(out).resolve()
    if out.is_relative_to(root):
        raise ValueError('Output directory must be outside the source tree')
    if (out.exists() and (not out.is_dir() or any(out.iterdir()))):
        raise ValueError('Output directory must be new or empty')
    names = inventory(root)
    if release and worktree_changes(root):
        raise ValueError('Release build refused: the working tree has changes (use --dev for a development archive)')
    # The archive is exactly the reviewed public inventory: refuse a drifted tree.
    subprocess.run([sys.executable, str(ROOT / 'scripts/check-distribution.py')], cwd=root, check=True,
                   stdout=subprocess.DEVNULL)
    version = (root / 'VERSION').read_text().strip()
    data = archive_bytes(root, names, version, source_epoch(root) if epoch is None else epoch)
    out.mkdir(parents=True, exist_ok=True)
    archive = out / (prefix(version) + '.tar.gz')
    archive.write_bytes(data)
    (out / 'SHA256SUMS').write_text(f'{hashlib.sha256(data).hexdigest()}  {archive.name}\n')
    verify(archive, names)
    return dict(archive=archive.name, sha256=hashlib.sha256(data).hexdigest(), files=len(names), version=version,
                release=release)


def verify(archive, expected=None):
    """Structural conformance and integrity against the embedded inventory. Checksums and an embedded
    inventory prove neither origin nor authenticity; the uniform timestamp is the archive's own and is
    not compared with any external SOURCE_DATE_EPOCH."""
    data = Path(archive).read_bytes()
    # Reproducible gzip: deflate, no optional header fields (name, comment, extra), fixed mtime.
    if len(data) < 18 or data[:4] != b'\x1f\x8b\x08\x00':
        raise ValueError('Archive must be gzip without optional header fields')
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tar:
        members = tar.getmembers()
        top = members[0].name if members else ''
        if not top.startswith('aee-') or '/' in top or not members[0].isdir():
            raise ValueError('Archive must have a single aee-<version>/ root')
        epoch, seen, order, files = members[0].mtime, set(), [], {}
        for m in members:
            if m.name in seen:
                raise ValueError('Duplicate archive member: ' + m.name)
            seen.add(m.name)
            if m.name != top and not m.name.startswith(top + '/'):
                raise ValueError('Member outside archive root: ' + m.name)
            rel = m.name[len(top) + 1:]
            if rel and (not safe_name(rel) or private(rel)):
                raise ValueError('Refused archive path: ' + m.name)
            if not (m.isdir() or m.isfile()):
                raise ValueError('Refused archive member type: ' + m.name)
            if m.uid or m.gid or m.uname or m.gname or set(m.pax_headers) - {'path'}:
                raise ValueError('Unnormalized member metadata: ' + m.name)
            if m.mtime != epoch:
                raise ValueError('Non-uniform member timestamp: ' + m.name)
            if m.mode != (0o755 if m.isdir() or rel in EXECUTABLES else 0o644):
                raise ValueError('Unnormalized mode: ' + m.name)
            order.append(rel)
            if m.isfile():
                files[rel] = tar.extractfile(m).read()
    if INVENTORY not in files:
        raise ValueError('Archive lacks the mandatory inventory ' + INVENTORY)
    if int.from_bytes(data[4:8], 'little') != epoch:
        raise ValueError('gzip header timestamp differs from member timestamps')
    try:
        listed = check_inventory(json.loads(files[INVENTORY]))
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError(INVENTORY + ' is not valid JSON') from error
    if expected is not None and listed != list(expected):
        raise ValueError('Archive inventory differs from the source distribution/files.json')
    if order != layout(listed):
        raise ValueError('Archive members differ from the layout of its inventory')
    version = files['VERSION'].decode('utf-8', 'replace').strip()
    if top != prefix(version):
        raise ValueError('Archive root does not match VERSION')
    return dict(version=version, files=len(listed), epoch=epoch)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest='command', required=True)
    b = sub.add_parser('build')
    b.add_argument('--out', required=True)
    b.add_argument('--epoch', type=int)
    b.add_argument('--dev', action='store_true', help='development archive from a modified working tree')
    v = sub.add_parser('verify')
    v.add_argument('archive')
    args = parser.parse_args()
    try:
        result = build(args.out, args.epoch, not args.dev) if args.command == 'build' else verify(args.archive)
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
