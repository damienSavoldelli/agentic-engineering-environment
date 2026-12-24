"""Synthetic offline lifecycle regressions; no native CLI execution."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('aee', ROOT / 'scripts/aee.py')
aee = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(aee)


class Lifecycle(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.project = Path(self.temp.name) / 'project'
        self.home = self.project / '.aee'

    def tearDown(self):
        self.temp.cleanup()

    def run_cli(self, command, *args, ok=True):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), command,
                                 '--project', str(self.project), *map(str, args)],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return result

    def test_clean_plan_repeat_defaults(self):
        self.run_cli('install', '--dry-run')
        self.assertFalse(self.project.exists())
        self.run_cli('install')
        settings = json.loads((self.home / 'config.json').read_text())
        self.assertEqual(settings, aee.DEFAULT)
        before = (self.home / 'previous').read_bytes()
        self.run_cli('install')
        self.assertEqual(before, (self.home / 'previous').read_bytes())
        self.run_cli('validate')
        self.run_cli('status')

    def test_existing_project_preserved(self):
        self.project.mkdir()
        names = ['AGENTS.md', 'CLAUDE.md', '.gitignore', '.codex/config.toml',
                 '.claude/settings.json', 'src/user.txt']
        for name in names:
            path = self.project / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('user content\n')
        self.run_cli('install')
        extra = self.home / 'unrelated.txt'
        extra.write_text('keep')
        self.run_cli('uninstall')
        self.assertEqual((self.home / '.gitignore').read_text(), '*\n')
        for name in names:
            self.assertEqual((self.project / name).read_text(), 'user content\n')
        self.assertEqual(extra.read_text(), 'keep')
        self.run_cli('status')
        self.run_cli('rollback')
        self.run_cli('validate')

    def test_reinstall_after_uninstall(self):
        self.run_cli('install')
        self.run_cli('uninstall')
        self.run_cli('update', ok=False)
        self.run_cli('install', '--dry-run')
        self.assertFalse((self.home / 'config.json').exists())
        self.run_cli('install')
        self.run_cli('validate')
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), aee.DEFAULT)
        self.run_cli('rollback')
        self.run_cli('status')
        self.assertFalse((self.home / 'config.json').exists())
        self.assertEqual((self.home / '.gitignore').read_text(), '*\n')

    def test_conflict_blocks_every_mutation(self):
        self.run_cli('install')
        target = self.home / 'kit/README.md'
        target.write_text('my edits')
        for cmd in ['install', 'update', 'rollback', 'uninstall', 'validate']:
            self.run_cli(cmd, ok=False)
        self.assertEqual(target.read_text(), 'my edits')

    def test_unmanaged_and_symlink(self):
        self.home.mkdir(parents=True)
        (self.home / 'mine').write_text('keep')
        self.run_cli('install', ok=False)
        self.assertEqual((self.home / 'mine').read_text(), 'keep')
        (self.home / 'mine').unlink()
        self.home.rmdir()
        self.run_cli('install')
        outside = self.project / 'outside'
        outside.write_text('safe')
        (self.home / 'previous').unlink()
        (self.home / 'previous').symlink_to(outside)
        self.run_cli('uninstall', ok=False)
        self.assertEqual(outside.read_text(), 'safe')

    def test_config_update_rollback(self):
        self.run_cli('install')
        settings = dict(aee.DEFAULT, mode='native', harness='codex', methodology='aidd', rtk=True)
        path = self.project / 'requested.json'
        path.write_text(json.dumps(settings))
        self.run_cli('update', '--config', path, '--dry-run')
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), aee.DEFAULT)
        self.run_cli('update', '--config', path)
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), settings)
        self.assertFalse((self.project / '.codex').exists())
        self.run_cli('rollback')
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), aee.DEFAULT)

    def test_invalid_configuration(self):
        for patch in [dict(mode='wrong'), dict(telemetry='false'), dict(schemaVersion=True), dict(unknown=1)]:
            path = Path(self.temp.name) / 'invalid.json'
            path.write_text(json.dumps(dict(aee.DEFAULT, **patch)))
            self.run_cli('install', '--config', path, ok=False)
            self.assertFalse(self.home.exists())

    def test_interactive_and_each_mode(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'install',
                                 '--project', str(self.project), '--interactive'],
                                input='native\ncodex\nnone\nfalse\nfalse\nfalse\n',
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        for mode in ['direct', 'native', 'programmatic']:
            request = self.project / 'request.json'
            request.write_text(json.dumps(dict(aee.DEFAULT, mode=mode)))
            self.run_cli('update', '--config', request)
            self.run_cli('validate')
        self.assertFalse((self.project / '.codex').exists())

    def test_installed_copy_and_corrupt_history(self):
        self.run_cli('install')
        other = Path(self.temp.name) / 'other'
        result = subprocess.run([sys.executable, str(self.home / 'kit/scripts/aee.py'),
                                 'install', '--project', str(other)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((other / '.aee/manifest.json').is_file())
        self.run_cli('uninstall')
        snapshot = self.home / 'history' / (self.home / 'previous').read_text().strip()
        (snapshot / 'kit/README.md').write_text('corruption')
        self.run_cli('rollback', ok=False)
        self.assertEqual((self.home / '.gitignore').read_text(), '*\n')

    def test_version_change_and_unmanaged_destination(self):
        self.run_cli('install')
        old = aee.state(self.home)
        files = aee.payload(aee.DEFAULT.copy())
        files['kit/VERSION'] = b'0.1.0-test\n'
        aee.apply(self.home, old, files, '0.1.0-test')
        self.run_cli('rollback')
        self.assertEqual(aee.state(self.home)['version'], (ROOT / 'VERSION').read_text().strip())
        extra = self.home / 'kit/extra'
        extra.write_text('mine')
        with self.assertRaises(ValueError):
            aee.apply(self.home, aee.state(self.home), dict(files, **{'kit/extra': b'replace'}), 'test')
        self.assertEqual(extra.read_text(), 'mine')


if __name__ == '__main__':
    unittest.main()
