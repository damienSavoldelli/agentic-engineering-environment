"""Synthetic offline lifecycle regressions; no native CLI execution."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
# INT-09E.3.2: the default selection has a single source, core/services/installation.mjs (Node).
DEFAULT = json.loads(subprocess.run(
    ['node', '--input-type=module', '-e', 'import { DEFAULT_CONFIG } from '
     + json.dumps((ROOT / 'core/services/installation.mjs').as_uri()) + '; process.stdout.write(JSON.stringify(DEFAULT_CONFIG));'],
    capture_output=True, text=True, check=True).stdout)
PINS = json.loads(subprocess.run(
    ['node', '--input-type=module', '-e', 'import { PINS } from '
     + json.dumps((ROOT / 'core/services/lifecycle.mjs').as_uri()) + '; process.stdout.write(JSON.stringify(PINS));'],
    capture_output=True, text=True, check=True).stdout)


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
        self.assertEqual(settings, DEFAULT)
        before = (self.home / 'previous').read_bytes()
        self.run_cli('install')
        self.assertEqual(before, (self.home / 'previous').read_bytes())
        self.run_cli('validate')
        self.run_cli('status')

    def test_facade_forwards_normalized_arguments(self):
        # R1 (INT-09E.3.2): abbreviations accepted by argparse and options foreign to the command behave as rc.1.
        facade = [sys.executable, str(ROOT / 'scripts/aee.py')]
        missing = subprocess.run([*facade, 'status', '--proj', str(self.project)], capture_output=True, text=True)
        self.assertEqual(missing.returncode, 1, missing.stderr)
        self.assertIn('AEE is not installed', missing.stderr)
        foreign = subprocess.run([*facade, 'install', '--max-age-seconds', '5', '--project', str(self.project)],
                                 capture_output=True, text=True)
        self.assertEqual(foreign.returncode, 0, foreign.stderr)
        self.assertTrue((self.home / 'manifest.json').is_file())
        before = (self.home / 'manifest.json').read_bytes()
        ambiguous = subprocess.run([*facade, 'update', '--d', 'paseo', '--project', str(self.project)],
                                   capture_output=True, text=True)
        self.assertEqual(ambiguous.returncode, 2, ambiguous.stderr)  # ambiguous option refused by the facade
        self.assertIn('ambiguous option', ambiguous.stderr)
        self.assertEqual((self.home / 'manifest.json').read_bytes(), before)
        abbreviated = subprocess.run([*facade, 'update', '--dep', 'paseo', '--proj', str(self.project), '--dry'],
                                     capture_output=True, text=True)
        self.assertEqual(abbreviated.returncode, 0, abbreviated.stderr)
        self.assertTrue(json.loads(abbreviated.stdout)['dryRun'])
        self.assertIn('dependencies/package.json', json.loads(abbreviated.stdout)['write'])
        self.assertEqual((self.home / 'manifest.json').read_bytes(), before)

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
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), DEFAULT)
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
        settings = dict(DEFAULT, mode='native', harness='codex', methodology='aidd', rtk=True)
        path = self.project / 'requested.json'
        path.write_text(json.dumps(settings))
        self.run_cli('update', '--config', path, '--dry-run')
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), DEFAULT)
        self.run_cli('update', '--config', path)
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), settings)
        self.assertFalse((self.project / '.codex').exists())
        self.run_cli('rollback')
        self.assertEqual(json.loads((self.home / 'config.json').read_text()), DEFAULT)

    def test_invalid_configuration(self):
        for patch in [dict(mode='wrong'), dict(telemetry='false'), dict(schemaVersion=True), dict(unknown=1)]:
            path = Path(self.temp.name) / 'invalid.json'
            path.write_text(json.dumps(dict(DEFAULT, **patch)))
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
            request.write_text(json.dumps(dict(DEFAULT, mode=mode)))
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

    def lifecycle_module(self, script):
        # INT-09E.3: the lifecycle functions live in core/services/lifecycle.mjs (single implementation).
        module = (ROOT / 'core/services/lifecycle.mjs').as_uri()
        return subprocess.run(['node', '--input-type=module', '-e',
                               f"import * as l from {json.dumps(module)}; const home = process.argv[1]; {script}",
                               str(self.home)], capture_output=True, text=True)

    def test_version_change_and_unmanaged_destination(self):
        self.run_cli('install')
        changed = self.lifecycle_module(
            "const files = l.payload({ ...l.DEFAULT }); files.set('kit/VERSION', Buffer.from('0.1.0-test\\n'));"
            " l.apply(home, l.state(home), files, '0.1.0-test');")
        self.assertEqual(changed.returncode, 0, changed.stderr)
        self.assertEqual(json.loads((self.home / 'manifest.json').read_text())['version'], '0.1.0-test')
        self.run_cli('rollback')
        self.assertEqual(json.loads((self.home / 'manifest.json').read_text())['version'],
                         (ROOT / 'VERSION').read_text().strip())
        extra = self.home / 'kit/extra'
        extra.write_text('mine')
        refused = self.lifecycle_module(
            "const files = l.payload({ ...l.DEFAULT }); files.set('kit/extra', Buffer.from('replace'));"
            " try { l.apply(home, l.state(home), files, 'test'); process.exit(0); }"
            " catch (e) { console.error(e.message); process.exit(3); }")
        self.assertEqual(refused.returncode, 3, refused.stdout + refused.stderr)
        self.assertIn('Unmanaged destination conflict: kit/extra', refused.stderr)
        self.assertEqual(extra.read_text(), 'mine')

    def global_cli(self, command, root, harness, *args, ok=True):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), command,
                                 '--global-harness', harness, '--global-root', str(root),
                                 *map(str, args)], capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return result

    def test_global_scopes_preserve_native_configuration(self):
        for harness, native in [('codex', 'config.toml'), ('claude-code', 'settings.json')]:
            root = Path(self.temp.name) / harness
            root.mkdir()
            originals = {native: b'owner settings\n', 'AGENTS.md': b'owner policy\n',
                         'CLAUDE.md': b'owner instructions\n', 'hooks/keep': b'owner hook\n'}
            for name, data in originals.items():
                p = root / name
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)
            permissions = root.stat().st_mode
            self.global_cli('install', root, harness, '--dry-run')
            self.assertFalse((root / '.aee').exists())
            self.global_cli('install', root, harness)
            self.assertEqual(permissions, root.stat().st_mode)
            self.assertEqual(json.loads((root / '.aee/config.json').read_text())['harness'], harness)
            self.global_cli('update', root, harness, '--dependencies', 'both')
            self.global_cli('validate', root, harness)
            self.global_cli('rollback', root, harness)
            self.global_cli('uninstall', root, harness)
            self.global_cli('rollback', root, harness)
            self.global_cli('validate', root, harness)
            for name, data in originals.items():
                self.assertEqual((root / name).read_bytes(), data)
            (root / '.aee/config.json').write_text('owner edit')
            for command in ['install', 'update', 'rollback', 'uninstall']:
                self.global_cli(command, root, harness, '--dry-run', ok=False)

    def test_global_requires_complete_explicit_opt_in(self):
        self.run_cli('install', '--global-harness', 'codex', ok=False)
        self.run_cli('install', '--global-root', Path(self.temp.name) / 'global', ok=False)
        self.run_cli('install', '--global-harness', 'codex', '--global-root', self.project, ok=False)
        self.assertFalse(self.project.exists())
        root = Path(self.temp.name) / 'global'
        self.global_cli('install', root, 'codex')
        self.global_cli('update', root, 'claude-code', ok=False)

    def test_migration_selection_only_and_source_conflict(self):
        request = Path(self.temp.name) / 'request.json'
        request.write_text(json.dumps(dict(DEFAULT, methodology='aidd', telemetry=True)))
        self.run_cli('install', '--config', request)
        before = (self.home / 'manifest.json').read_bytes()
        root = Path(self.temp.name) / 'global'
        self.global_cli('install', root, 'codex', '--migrate-from', self.home, '--dry-run')
        self.assertFalse(root.exists())
        self.global_cli('install', root, 'codex', '--migrate-from', self.home)
        selection = json.loads((root / '.aee/config.json').read_text())
        self.assertEqual(selection['methodology'], 'aidd')
        self.assertTrue(selection['telemetry'])
        self.assertEqual(before, (self.home / 'manifest.json').read_bytes())
        self.assertFalse((root / 'config.toml').exists())
        # Reverse migration uses the same installer; AIDD remains optional.
        other = Path(self.temp.name) / 'other'
        self.global_cli('update', root, 'codex', '--config', request)
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'install',
                                 '--project', str(other), '--migrate-from', str(root / '.aee')],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        (self.home / 'config.json').write_text('{}')
        self.global_cli('update', root, 'codex', '--migrate-from', self.home, ok=False)
        self.global_cli('validate', root, 'codex')

    def test_optional_pins_conflicts_rollback_and_external_tree(self):
        self.run_cli('install')
        self.assertFalse((self.home / 'dependencies').exists())
        collision = self.home / 'dependencies/package.json'
        collision.parent.mkdir()
        collision.write_text('unmanaged owner manifest')
        self.run_cli('update', '--dependencies', 'effect', '--dry-run', ok=False)
        self.assertEqual(collision.read_text(), 'unmanaged owner manifest')
        collision.unlink()
        for selection in ['paseo', 'effect', 'both']:
            self.run_cli('update', '--dependencies', selection, '--dry-run')
            self.run_cli('update', '--dependencies', selection)
            package = json.loads((self.home / 'dependencies/package.json').read_text())
            expected = {}
            for kind, pins in PINS.items():
                if selection in [kind, 'both']:
                    expected.update(pins)
            self.assertEqual(package['dependencies'], expected)
            self.assertTrue(package['private'])
        external = self.home / 'dependencies/node_modules/owner/data'
        external.parent.mkdir(parents=True)
        external.write_text('external package preserved')
        self.run_cli('update', '--dependencies', 'none')
        self.assertFalse((self.home / 'dependencies/package.json').exists())
        self.run_cli('rollback')
        self.assertTrue((self.home / 'dependencies/package.json').exists())
        (self.home / 'dependencies/package.json').write_text('owner edit')
        for command in ['update', 'rollback', 'uninstall', 'validate']:
            self.run_cli(command, ok=False)
        self.assertEqual(external.read_text(), 'external package preserved')

    def test_dry_run_preflights_metadata_and_private_new_files(self):
        self.run_cli('install', '--dependencies', 'effect')
        if os.name == 'posix':
            self.assertEqual(self.home.stat().st_mode & 0o777, 0o700)
            for name in ['config.json', 'manifest.json', 'dependencies/package.json']:
                self.assertEqual((self.home / name).stat().st_mode & 0o777, 0o600)
            self.assertEqual((self.home / 'dependencies').stat().st_mode & 0o777, 0o700)
        pointer = self.home / 'previous'
        pointer.unlink()
        pointer.mkdir()
        self.run_cli('update', '--dependencies', 'both', '--dry-run', ok=False)
        self.run_cli('update', '--dependencies', 'both', ok=False)

    @unittest.skipUnless(__import__('shutil').which('node'), 'Node not installed')
    def test_runtime_probe_synthetic_metadata_no_import(self):
        sdk = Path(self.temp.name) / 'sdk'
        for pins in PINS.values():
            for name, version in pins.items():
                package = sdk / 'node_modules' / name
                package.mkdir(parents=True)
                (package / 'package.json').write_text(json.dumps(dict(name=name, version=version)))
                (package / 'index.js').write_text('throw new Error("must never import")')
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'doctor',
                                 '--sdk-root', str(sdk)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertFalse(report['paseoEnabled'])
        self.assertTrue(all(p['matches'] for p in report['packages'].values()))
        self.assertEqual(report['effectRuntime'], report['programmaticRuntime'] and report['sqlite'] and report['sqliteBackup'])
        (sdk / 'node_modules/effect/package.json').write_text('{"name":"effect","version":"0.0.0"}')
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'doctor',
                                 '--sdk-root', str(sdk)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(json.loads(result.stdout)['packages']['effect']['matches'])
        self.assertFalse(self.project.exists())

    def test_doctor_missing_executable_and_invalid_option_combinations(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'doctor',
                                 '--node', str(Path(self.temp.name) / 'missing-node')],
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.run_cli('install', '--node', 'unused', ok=False)
        self.run_cli('install', '--migrate-from', self.home, '--interactive', ok=False)
        self.run_cli('status', '--dependencies', 'effect', ok=False)
        self.assertFalse(self.project.exists())


if __name__ == '__main__':
    unittest.main()
