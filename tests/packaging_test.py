"""INT-09E.1 release archive: reproducibility, contents and isolated execution (synthetic, offline)."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('build_archive', ROOT / 'scripts/build-archive.py')
build_archive = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_archive)
NODE = shutil.which('node')
EPOCH = 1798761600


def extract(archive, dest):
    with tarfile.open(archive, 'r:gz') as tar:
        if hasattr(tarfile, 'data_filter'):
            tar.extractall(dest, filter='data')
        else:  # Python < 3.11.4: members were already verified as regular files with safe names.
            tar.extractall(dest)


class ReleaseArchive(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Every fixture lives under this one TemporaryDirectory (spaces included); only it is removed.
        cls.temp = tempfile.TemporaryDirectory(prefix='aee pkg ')
        cls.base = Path(cls.temp.name).resolve()
        cls.result = build_archive.build(cls.base / 'out one', EPOCH)
        cls.archive = cls.base / 'out one' / cls.result['archive']
        cls.version = (ROOT / 'VERSION').read_text().strip()
        cls.names = json.loads((ROOT / 'distribution/files.json').read_text())

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_reproducible_with_checksums(self):
        again = build_archive.build(self.base / 'out two', EPOCH)
        second = self.base / 'out two' / again['archive']
        self.assertEqual(self.archive.read_bytes(), second.read_bytes())
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        self.assertEqual((self.base / 'out one/SHA256SUMS').read_text(), f'{digest}  aee-{self.version}.tar.gz\n')
        self.assertEqual(self.result, dict(archive=f'aee-{self.version}.tar.gz', sha256=digest,
                                           files=len(self.names), version=self.version))

    def test_members_are_exact_inventory_without_private_files(self):
        self.assertEqual(build_archive.verify(self.archive, self.names), dict(version=self.version, files=len(self.names)))
        with tarfile.open(self.archive, 'r:gz') as tar:
            members = [m for m in tar.getmembers() if m.isfile()]
        rel = [m.name.split('/', 1)[1] for m in members]
        self.assertEqual(rel, self.names)
        self.assertFalse([n for n in rel if build_archive.private(n)])
        self.assertEqual({n for n, m in zip(rel, members) if m.mode == 0o755}, build_archive.EXECUTABLES)
        self.assertTrue(all(m.mtime == EPOCH and m.uid == 0 and m.uname == '' for m in members))

    def test_private_predicate(self):
        for name in ['.aee/missions/x/decisions.jsonl', '.env', 'config/.env.local', 'a/node_modules/x.js',
                     '.claude/settings.json', 'keys/id.pem', 'state.sqlite', 'run.log']:
            self.assertTrue(build_archive.private(name), name)
        for name in ['aee', 'cli/aee.mjs', 'docs/environment.md', 'templates/codex/config.toml']:
            self.assertFalse(build_archive.private(name), name)

    def test_refuses_unsafe_output_and_tampered_archives(self):
        with self.assertRaisesRegex(ValueError, 'outside the source tree'):
            build_archive.build(ROOT / 'build-out', EPOCH)
        busy = self.base / 'busy'
        busy.mkdir()
        (busy / 'keep').write_text('x')
        with self.assertRaisesRegex(ValueError, 'new or empty'):
            build_archive.build(busy, EPOCH)
        self.assertEqual((busy / 'keep').read_text(), 'x')
        for label, mutate in [('private', self._add_private), ('mode', self._chmod_member),
                              ('private-dir', lambda: self._rewrite(extra='.aee/')),
                              ('duplicate', lambda: self._rewrite(extra='README.md'))]:
            bad = self.base / f'bad-{label}.tar.gz'
            bad.write_bytes(mutate())
            with self.assertRaises(ValueError, msg=label):
                build_archive.verify(bad)

    def _rewrite(self, edit=lambda member: None, extra=None):
        raw = io.BytesIO()
        with tarfile.open(self.archive, 'r:gz') as src, tarfile.open(fileobj=raw, mode='w:gz') as dst:
            for m in src.getmembers():
                data = src.extractfile(m).read() if m.isfile() else None
                edit(m)
                dst.addfile(m, io.BytesIO(data) if data is not None else None)
            if extra:
                info = tarfile.TarInfo(f'aee-{self.version}/{extra}')
                if extra.endswith('/'):
                    info.type, info.mode = tarfile.DIRTYPE, 0o755
                    dst.addfile(info)
                else:
                    info.size, info.mode = 2, 0o644
                    dst.addfile(info, io.BytesIO(b'{}'))
        return raw.getvalue()

    def _add_private(self):
        return self._rewrite(extra='.aee/secret.json')

    def _chmod_member(self):
        def chmod(member):
            if member.name.endswith('/README.md'):
                member.mode = 0o777
        return self._rewrite(chmod)

    @unittest.skipUnless(NODE, 'node required')
    def test_extracted_copy_runs_from_other_cwd_with_spaces(self):
        dest, elsewhere = self.base / 'install dir', self.base / 'work dir'
        dest.mkdir()
        elsewhere.mkdir()
        extract(self.archive, dest)
        kit = dest / f'aee-{self.version}'
        self.assertFalse((kit / 'node_modules').exists())
        env = {'PATH': os.environ['PATH'], 'HOME': str(self.base / 'home')}
        checkout = subprocess.run([NODE, str(ROOT / 'cli/aee.mjs'), '--version', '--json'], cwd=elsewhere,
                                  env=env, capture_output=True, text=True, check=True).stdout
        for argv in ([NODE, str(kit / 'cli/aee.mjs')], [str(kit / 'cli/aee.mjs')]):
            run = subprocess.run([*argv, '--version', '--json'], cwd=elsewhere, env=env,
                                 capture_output=True, text=True)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertEqual(run.stdout, checkout)  # CLI contract output unchanged by packaging
            self.assertNotIn(str(ROOT), run.stdout + run.stderr)
        help_run = subprocess.run([NODE, str(kit / 'cli/aee.mjs'), '--help'], cwd=elsewhere, env=env,
                                  capture_output=True, text=True)
        self.assertEqual(help_run.returncode, 0, help_run.stderr)
        shim = subprocess.run([sys.executable, str(kit / 'aee'), 'version'], cwd=elsewhere, env=env,
                              capture_output=True, text=True)
        self.assertEqual((shim.returncode, shim.stdout.strip()), (0, self.version), shim.stderr)
        # Resources resolve from the extracted copy, never from the originating checkout.
        (kit / 'VERSION').write_text('9.9.9-isolation\n')
        mod = subprocess.run([NODE, str(kit / 'cli/aee.mjs'), '--version', '--json'], cwd=elsewhere,
                             env=env, capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(mod.stdout)['data']['program']['version'], '9.9.9-isolation')
        shim = subprocess.run([sys.executable, str(kit / 'aee'), 'version'], cwd=elsewhere, env=env,
                              capture_output=True, text=True, check=True)
        self.assertEqual(shim.stdout.strip(), '9.9.9-isolation')


if __name__ == '__main__':
    unittest.main()
