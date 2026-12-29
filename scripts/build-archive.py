#!/usr/bin/env python3
"""Maintainer tool: reproducible local release archives from distribution/files.json; no network.

build  --out DIR [--profile user|source] [--epoch N] [--dev]
       Writes the archive and SHA256SUMS into a new or empty directory outside the source tree,
       only after the in-memory archive verified; never publishes anything. A release build
       refuses a modified working tree; --dev allows one (reported as release: false).
verify ARCHIVE
       Structural and byte-stream conformance against the archive's embedded inventory;
       not a proof of authenticity.
"""
import argparse
import contextlib
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tarfile
import tempfile
import unicodedata
import zlib

ROOT = Path(__file__).resolve().parents[1]
# Entry points shipped executable; every other member is 0644 regardless of local modes.
EXECUTABLES = {'aee', 'bin/aee', 'cli/aee.mjs'}
# Defence in depth on top of the inventory check, applied to every path segment: never ship private
# state or secrets. No exception exists today; one would have to be listed here explicitly.
PRIVATE_SEGMENTS = {'.aee', '.git', 'node_modules', '.claude', '.codex'}
PRIVATE_PREFIXES = ('.env',)
PRIVATE_SUFFIXES = ('.pem', '.key', '.p12', '.sqlite', '.db', '.log')
INVENTORY = 'distribution/files.json'
PROFILES = 'distribution/profiles.json'
REQUIRED = {INVENTORY, 'VERSION', *EXECUTABLES}
GZIP_OS_UNKNOWN = 255  # Python's gzip writer; part of the canonical header
# Verification bounds, enforced while reading and inflating. 0.1.0-rc.1 source archive (INT-09E.3):
# 0.76 MB compressed, 2.9 MB tar, 344 members, largest file 67 KB; margins about 12x to 120x.
LIMITS = {'compressed': 16 << 20, 'uncompressed': 64 << 20, 'members': 4096, 'member': 8 << 20}
INFLATE_CHUNK = 1 << 16


def private(name):
    return any(p in PRIVATE_SEGMENTS or p.startswith(PRIVATE_PREFIXES) or p.endswith(PRIVATE_SUFFIXES)
               for p in PurePosixPath(name).parts)


# Format characters that reorder or hide text without a linguistic role in a path (INT-09E.3):
# bidirectional embeddings, overrides, isolates and marks (visual spoofing of names, "Trojan Source"),
# plus zero-width space, word joiner and BOM (invisible distinct names). Joiners ZWJ/ZWNJ, soft hyphen
# and other Cf characters with a script role stay allowed.
REFUSED_FORMAT = set('\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200e\u200f\u061c'
                     '\u200b\u2060\ufeff')


def safe_name(name):
    """Relative POSIX path, NFC, without control characters (Unicode category Cc: C0, DEL, C1),
    lone surrogates (Cs), the REFUSED_FORMAT characters, '.'/'..' segments or backslashes."""
    p = PurePosixPath(name)
    return (bool(name) and not p.is_absolute() and '..' not in p.parts and '\\' not in name and str(p) == name
            and not any(unicodedata.category(c) in ('Cc', 'Cs') or c in REFUSED_FORMAT for c in name)
            and unicodedata.normalize('NFC', name) == name)


def check_inventory(names):
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
        raise ValueError(INVENTORY + ' must be a JSON list of paths')
    if names != sorted(set(names)):
        raise ValueError(INVENTORY + ' must be sorted and unique')
    folded = {}
    for name in names:
        if not safe_name(name) or private(name):
            raise ValueError('Refused package member: ' + name)
        # Case-insensitive file systems (macOS, Windows) would merge these on extraction.
        key = name.casefold()
        if key in folded:
            raise ValueError(f'Path collision: {folded[key]} / {name}')
        folded[key] = name
    for parent in directories(names):
        if parent.casefold() in folded:
            raise ValueError('Path is both a file and a directory: ' + parent)
    if not REQUIRED <= set(names):
        raise ValueError('Inventory lacks required members: ' + ', '.join(sorted(REQUIRED - set(names))))
    return names


def load_json(path, label):
    try:
        return json.loads(Path(path).read_text())
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError(label + ' is not valid JSON') from error


def inventory(root):
    return check_inventory(load_json(root / INVENTORY, INVENTORY))


def profile_names(root, names, profile):
    """Deterministic selection from the single inventory; every rule must still match a file."""
    spec = load_json(root / PROFILES, PROFILES)
    if not isinstance(spec, dict) or spec.get('schemaVersion') != 1 or not isinstance(spec.get('profiles'), dict):
        raise ValueError(PROFILES + ' must be {schemaVersion: 1, profiles: {...}}')
    rules = spec['profiles'].get(profile)
    if not isinstance(rules, dict) or set(rules) - {'exclude', 'reason'} or not isinstance(rules.get('exclude', []), list):
        raise ValueError('Unknown or invalid profile: ' + str(profile))
    selected = list(names)
    for rule in rules.get('exclude', []):
        if not isinstance(rule, str) or not rule or not safe_name(rule.rstrip('/')):
            raise ValueError('Invalid exclusion rule: ' + repr(rule))
        matched = [n for n in selected if (n.startswith(rule) if rule.endswith('/') else n == rule)]
        if not matched:
            raise ValueError('Exclusion rule matches no file: ' + rule)
        if REQUIRED & set(matched):
            raise ValueError('Exclusion rule removes a required member: ' + rule)
        selected = [n for n in selected if n not in matched]
    return selected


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


def archive_name(version, profile):
    return prefix(version) + ('' if profile == 'user' else '-' + profile) + '.tar.gz'


def source_epoch(root):
    value = os.environ.get('SOURCE_DATE_EPOCH')
    if value is None:
        value = subprocess.check_output(['git', 'log', '-1', '--format=%ct'], cwd=root, text=True).strip()
    if not value.isdigit():
        raise ValueError('SOURCE_DATE_EPOCH must be a non-negative integer')
    return int(value)


def tar_bytes(contents, version, epoch):
    """The single canonical tar writer, used by build and by verify's reconstruction.
    `contents` maps each inventory name, in inventory order, to its bytes."""
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode='w', format=tarfile.PAX_FORMAT) as tar:
        for name in [None, *directories(list(contents))]:
            info = tarfile.TarInfo(prefix(version) + ('/' + name if name else ''))
            info.type, info.mode = tarfile.DIRTYPE, 0o755
            normalize(info, epoch)
            tar.addfile(info)
        for name, data in contents.items():
            info = tarfile.TarInfo(prefix(version) + '/' + name)
            info.size, info.mode = len(data), 0o755 if name in EXECUTABLES else 0o644
            normalize(info, epoch)
            tar.addfile(info, io.BytesIO(data))
    return raw.getvalue()


def normalize(info, epoch):
    info.mtime, info.uid, info.gid, info.uname, info.gname = epoch, 0, 0, '', ''


def gzip_bytes(data, epoch):
    out = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=out, mtime=epoch, compresslevel=9) as gz:
        gz.write(data)
    return out.getvalue()


def read_contents(root, names, inventory_bytes=None):
    contents = {}
    for name in names:
        path = root / name
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
            raise ValueError('Unsafe package member: ' + name)
        contents[name] = path.read_bytes()
    if inventory_bytes is not None:
        contents[INVENTORY] = inventory_bytes
    return contents


def archive_bytes(root, names, version, epoch, inventory_bytes=None):
    return gzip_bytes(tar_bytes(read_contents(root, names, inventory_bytes), version, epoch), epoch)


def check_distribution(root):
    """Run the inventory/public-file check against `root` itself (not necessarily this checkout)."""
    spec = importlib.util.spec_from_file_location('check_distribution', ROOT / 'scripts/check-distribution.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ROOT = root
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            module.main()
    except subprocess.CalledProcessError as error:
        raise ValueError('Distribution inventory check failed: ' + str(error)) from error


def build(out, epoch=None, release=True, root=None, profile='user'):
    root = ROOT if root is None else Path(root).resolve()
    if Path(out).is_symlink():
        raise ValueError('Output directory must not be a symbolic link')
    out = Path(out).resolve()
    if out.is_relative_to(root) or out.is_relative_to(ROOT):
        raise ValueError('Output directory must be outside the source tree')
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise ValueError('Output directory must be new or empty')
    names = inventory(root)
    selected = profile_names(root, names, profile)
    if release and worktree_changes(root):
        raise ValueError('Release build refused: the working tree has changes (use --dev for a development archive)')
    # The archive is exactly the reviewed public inventory: refuse a drifted tree.
    check_distribution(root)
    version = (root / 'VERSION').read_text().strip()
    # A profile archive embeds its own inventory, so installers and verify see exactly its members.
    embedded = None if selected == names else (json.dumps(selected, indent=2) + '\n').encode()
    data = archive_bytes(root, selected, version, source_epoch(root) if epoch is None else epoch, embedded)
    digest = hashlib.sha256(data).hexdigest()
    name = archive_name(version, profile)
    # Verify in memory before anything is written: a non-conforming archive never reaches DIR.
    verify_bytes(data, selected)
    # Every filesystem step, from the first directory creation on, is inside the cleanup scope: only
    # paths this build created are removed (named files, then created directories deepest first, never
    # recursively); a cleanup error never hides the original failure.
    created, staging, published = [], None, False
    try:
        for directory in [*reversed(out.parents), out]:
            if not directory.exists():
                directory.mkdir()
                created.append(directory)
        staging = Path(tempfile.mkdtemp(prefix='.staging-', dir=out))
        (staging / name).write_bytes(data)
        (staging / 'SHA256SUMS').write_text(f'{digest}  {name}\n')
        verify(staging / name, selected)
        os.replace(staging / name, out / name)
        os.replace(staging / 'SHA256SUMS', out / 'SHA256SUMS')
        published = True
    except BaseException:
        # DIR was new or empty, so these two names in DIR can only come from this build.
        leftovers = [out / name, out / 'SHA256SUMS'] + ([staging / name, staging / 'SHA256SUMS'] if staging else [])
        for leftover in leftovers:
            try:
                leftover.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    finally:
        if staging is not None:
            try:
                staging.rmdir()  # only the staging directory created above
            except OSError:
                pass
        if not published:
            for directory in reversed(created):
                try:
                    directory.rmdir()
                except OSError:
                    break
    return dict(archive=name, sha256=digest, files=len(selected), bytes=len(data), version=version,
                release=release, profile=profile)


def gunzip_single_member(data, limits=LIMITS):
    """Exactly one gzip member with the canonical header and nothing after it, inflated
    incrementally so the uncompressed bound holds before any larger allocation."""
    if len(data) > limits['compressed']:
        raise ValueError('Archive exceeds the compressed size limit')
    if len(data) < 18 or data[:4] != b'\x1f\x8b\x08\x00':
        raise ValueError('Archive must be gzip without optional header fields')
    if data[9] != GZIP_OS_UNKNOWN:
        raise ValueError('Non-canonical gzip header')
    inflater = zlib.decompressobj(wbits=31)
    raw, pending = bytearray(), memoryview(data)
    try:
        while pending and not inflater.eof:
            raw += inflater.decompress(pending[:INFLATE_CHUNK], limits['uncompressed'] + 1 - len(raw))
            if len(raw) > limits['uncompressed']:
                raise ValueError('Archive exceeds the uncompressed size limit')
            consumed = min(len(pending), INFLATE_CHUNK) - len(inflater.unconsumed_tail)
            pending = pending[consumed:]
            if consumed == 0 and not inflater.eof:
                raise ValueError('Invalid gzip stream')
    except zlib.error as error:
        raise ValueError('Invalid gzip stream') from error
    if not inflater.eof:
        raise ValueError('Truncated gzip stream')
    if inflater.unused_data or pending:
        raise ValueError('Data after the gzip member (trailing bytes or concatenated members)')
    return bytes(raw), int.from_bytes(data[4:8], 'little')


def verify_bytes(data, expected=None, limits=LIMITS):
    """Structural conformance, then byte equality of the tar stream with its canonical
    reconstruction by the builder's own writer. Compressed bytes are not compared (they depend on
    the zlib implementation); checksums and the embedded inventory prove neither origin nor
    authenticity, and the uniform timestamp is not compared with any external SOURCE_DATE_EPOCH."""
    raw, gz_mtime = gunzip_single_member(data, limits)
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:') as tar:
        members = []
        while (member := tar.next()) is not None:
            members.append(member)
            if len(members) > limits['members']:
                raise ValueError('Archive exceeds the member count limit')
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
            if not (m.isdir() or m.type == tarfile.REGTYPE):
                raise ValueError('Refused archive member type: ' + m.name)
            if m.uid or m.gid or m.uname or m.gname or set(m.pax_headers) - {'path'}:
                raise ValueError('Unnormalized member metadata: ' + m.name)
            if m.mtime != epoch:
                raise ValueError('Non-uniform member timestamp: ' + m.name)
            if m.mode != (0o755 if m.isdir() or rel in EXECUTABLES else 0o644):
                raise ValueError('Unnormalized mode: ' + m.name)
            order.append(rel)
            if m.size > limits['member']:
                raise ValueError('Archive member exceeds the size limit: ' + m.name)
            if m.isfile():
                files[rel] = tar.extractfile(m).read()
    if INVENTORY not in files:
        raise ValueError('Archive lacks the mandatory inventory ' + INVENTORY)
    if gz_mtime != epoch:
        raise ValueError('gzip header timestamp differs from member timestamps')
    try:
        listed = check_inventory(json.loads(files[INVENTORY]))
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError(INVENTORY + ' is not valid JSON') from error
    if expected is not None and listed != list(expected):
        raise ValueError('Archive inventory differs from the expected distribution profile')
    if order != layout(listed):
        raise ValueError('Archive members differ from the layout of its inventory')
    version = files['VERSION'].decode('utf-8', 'replace').strip()
    if top != prefix(version):
        raise ValueError('Archive root does not match VERSION')
    if tar_bytes({n: files[n] for n in listed}, version, epoch) != raw:
        raise ValueError('Tar stream differs from its canonical reconstruction (format, padding or trailing data)')
    return dict(version=version, files=len(listed), epoch=epoch)


def verify(archive, expected=None, limits=LIMITS):
    with open(archive, 'rb') as handle:
        data = handle.read(limits['compressed'] + 1)  # never reads more than the bound
    return verify_bytes(data, expected, limits)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest='command', required=True)
    b = sub.add_parser('build')
    b.add_argument('--out', required=True)
    b.add_argument('--profile', default='user', help='distribution profile from distribution/profiles.json')
    b.add_argument('--epoch', type=int)
    b.add_argument('--dev', action='store_true', help='development archive from a modified working tree')
    v = sub.add_parser('verify')
    v.add_argument('archive')
    args = parser.parse_args()
    try:
        result = (build(args.out, args.epoch, not args.dev, profile=args.profile) if args.command == 'build'
                  else verify(args.archive))
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
