"""Synthetic Claude quota status line configuration; temporary Claude directories only."""
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
NODE = '/usr/bin/env'  # any absolute path: configuration never executes it


class ClaudeQuotaConfiguration(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.dir = Path(self.temp.name) / 'claude'
        self.dir.mkdir()
        self.settings = self.dir / 'settings.json'
        self.settings.write_text('{"theme": "dark", "permissions": {"allow": ["Bash(ls)"]}, "hooks": {}}\n')
        os.chmod(self.settings, 0o644)

    def tearDown(self):
        self.temp.cleanup()

    def cli(self, *args, ok=True, stdin=''):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'claude-quota', '--claude-dir', str(self.dir),
                                 '--node', NODE, *args], capture_output=True, text=True, input=stdin)
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return result

    def value(self):
        return json.loads(self.settings.read_text())

    def service(self, script):
        # INT-09E.3.2: the service lives in core/services/statusline.mjs (single implementation).
        module = (ROOT / 'core/services/statusline.mjs').as_uri()
        result = subprocess.run(['node', '--input-type=module', '-e',
                                 f"import * as s from {json.dumps(module)}; import * as fs from 'node:fs';"
                                 f" const p = s.paths(process.argv[1]);"
                                 f" const out = (() => {{ {script} }})(); process.stdout.write(JSON.stringify(out ?? null));",
                                 str(self.dir)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def private_paths(self):
        private = self.dir / 'aee-quota'
        return private, private / 'claude.json', private / 'claude.json.activity'

    def test_store_status_reads_shared_claude_store_fixture(self):
        private, store, _ = self.private_paths()
        private.mkdir(mode=0o700)
        store.write_bytes((ROOT / 'tests/fixtures/claude-quota-store.json').read_bytes())
        os.chmod(store, 0o600)
        now = datetime.fromisoformat('2026-12-26T20:00:30+00:00').timestamp()
        self.assertEqual(self.service(f'return s.storeStatus(p, 300, {now});'), {
            'available': True, 'capturedAt': '2026-12-26T20:00:00.000Z',
            'ageSeconds': 30, 'fresh': True, 'windows': ['fiveHour', 'weekly'],
            'freshness': 'fresh', 'source': 'native', 'changedAt': None, 'responseAt': None, 'lastObservation': None,
        })

    def test_store_status_distinguishes_stale_unavailable_and_provenance(self):
        private, store, activity = self.private_paths()
        missing = self.service('return s.storeStatus(p, 300);')
        self.assertEqual((missing['available'], missing['freshness']), (False, 'unavailable'))
        self.assertIn('manual observation', missing['next'])
        private.mkdir(mode=0o700)
        store.write_bytes((ROOT / 'tests/fixtures/claude-quota-store.json').read_bytes())
        os.chmod(store, 0o600)
        activity.write_text(json.dumps({'schemaVersion': 1, 'sessions': {}, 'changedAt': '2026-12-26T19:00:00.000Z',
                                              'responseAt': '2026-12-26T20:00:00.000Z', 'lastObservation': 'response-unchanged'}))
        os.chmod(activity, 0o600)
        later = datetime.fromisoformat('2026-12-26T21:00:00+00:00').timestamp()
        stale = self.service(f'return s.storeStatus(p, 300, {later});')
        self.assertEqual((stale['fresh'], stale['freshness'], stale['changedAt'], stale['responseAt']),
                         (False, 'stale', '2026-12-26T19:00:00.000Z', '2026-12-26T20:00:00.000Z'))
        self.assertIn('response alone does not prove', stale['next'])

    def test_stable_kit_preferred_over_checkout_and_precedence_reported(self):
        checkout = str(ROOT / 'scripts/quota-snapshot.mjs')
        kit_script = self.dir / '.aee' / 'kit' / 'scripts' / 'quota-snapshot.mjs'
        capture = f'return s.captureScript(p, {json.dumps(checkout)});'
        self.assertEqual(self.service(capture), [checkout, 'checkout'])
        kit_script.parent.mkdir(parents=True)
        kit_core = kit_script.parent.parent / 'core' / 'quota-snapshot.mjs'
        kit_core.parent.mkdir(parents=True)
        kit_script.write_text("const MODE = 'claude-capture';\n")
        kit_core.write_text('// pre-INT-08A core\n')
        self.assertEqual(self.service(capture)[1], 'checkout', 'pre-INT-08A kit is not used')
        kit_script.write_text("const MODE = 'claude-capture'; import { claudeActivity } from '../core/quota-snapshot.mjs';\n")
        self.assertEqual(self.service(capture)[1], 'checkout', 'kit core without the conservative rule is not used')
        kit_core.write_text("const WRITTEN = ['refreshed-unchanged'];\n")
        self.assertEqual(self.service(capture)[1], 'checkout', 'kit core that re-dates on a response alone is not used')
        kit_core.write_text("// never written: 'response-unchanged'\n")
        self.assertEqual(self.service(capture), [str(self.dir / '.aee/kit/scripts/quota-snapshot.mjs'), 'installed-kit'])
        project = Path(self.temp.name) / 'project'
        (project / '.claude').mkdir(parents=True)
        (project / '.claude' / 'settings.local.json').write_text('{"statusLine": {"type": "command", "command": "x"}}')
        info = self.service(f'return s.inspect(p, {json.dumps(NODE)}, {json.dumps(checkout)}, 300, {json.dumps(str(project))}, []);')
        self.assertEqual(info['scriptSource'], 'installed-kit')
        self.assertIn(str(self.dir / '.aee/kit/scripts/quota-snapshot.mjs'), info['desired']['command'])
        self.assertEqual(info['overriddenBy'], [{'path': str(project / '.claude' / 'settings.local.json'), 'statusLine': 'defined'}])

    def test_enable_idempotent_disable_restores_and_preserves_unrelated_settings(self):
        before = self.value()
        self.assertEqual(json.loads(self.cli('status').stdout)['statusLine'], 'absent')
        self.assertIn('Consent required', self.cli('enable', ok=False).stderr)
        self.assertEqual(self.value(), before, 'no consent, no write')
        plan = json.loads(self.cli('preview').stdout)
        self.assertEqual(plan['action'], 'enable')
        self.assertEqual(self.value(), before, 'preview writes nothing')
        self.assertEqual(json.loads(self.cli('enable', '--yes').stdout)['action'], 'enable')
        enabled = self.value()
        self.assertIn('claude-capture --store', enabled['statusLine']['command'])
        self.assertEqual({k: v for k, v in enabled.items() if k != 'statusLine'}, before)
        self.assertEqual(self.settings.stat().st_mode & 0o777, 0o644, 'native file mode kept')
        private = self.dir / 'aee-quota'
        self.assertEqual(private.stat().st_mode & 0o777, 0o700)
        for item in private.iterdir():
            self.assertEqual(item.stat().st_mode & 0o777, 0o600, item.name)
        self.assertEqual(json.loads(self.cli('enable', '--yes').stdout)['action'], 'none')
        status = json.loads(self.cli('status').stdout)
        self.assertTrue(status['upToDate'])
        self.assertFalse(status['capture']['available'])
        (private / 'claude.json').write_text('{}')
        self.assertEqual(json.loads(self.cli('disable', '--yes').stdout)['action'], 'restore')
        self.assertEqual(self.value(), before)
        self.assertFalse((private / 'claude.json').exists(), 'quota data removed on disable')
        self.assertEqual(json.loads(self.cli('disable', '--yes').stdout)['action'], 'none')

    def test_custom_status_line_conflict_refused_unless_explicitly_replaced_then_restored(self):
        custom = {'type': 'command', 'command': 'my-statusline.sh'}
        self.settings.write_text(json.dumps({'statusLine': custom, 'theme': 'dark'}))
        raw = self.settings.read_bytes()
        self.assertIn('Existing custom statusLine', self.cli('enable', '--yes', ok=False).stderr)
        self.assertIn('Existing custom statusLine', self.cli('preview', ok=False).stderr)
        self.assertEqual(self.settings.read_bytes(), raw)
        self.assertEqual(json.loads(self.cli('enable', '--yes', '--replace-existing').stdout)['action'], 'replace')
        backups = list((self.dir / 'aee-quota').glob('settings.backup-*.json'))
        self.assertEqual([b.read_bytes() for b in backups], [raw])
        self.cli('disable', '--yes')
        self.assertEqual(self.value(), {'statusLine': custom, 'theme': 'dark'})

    def test_owner_change_after_enable_is_an_unresolved_conflict(self):
        self.cli('enable', '--yes')
        changed = dict(self.value(), statusLine={'type': 'command', 'command': 'other'})
        self.settings.write_text(json.dumps(changed))
        self.assertIn('changed since AEE enabled', self.cli('disable', '--yes', ok=False).stderr)
        self.assertIn('changed since AEE enabled', self.cli('enable', '--yes', ok=False).stderr)
        self.assertEqual(self.value(), changed)
        removed = {k: v for k, v in changed.items() if k != 'statusLine'}
        self.settings.write_text(json.dumps(removed))
        self.assertEqual(json.loads(self.cli('disable', '--yes').stdout)['action'], 'forget')
        self.assertEqual(self.value(), removed, 'nothing resurrected')

    def test_interactive_choices_and_decline(self):
        before = self.settings.read_bytes()
        self.assertIn('Skipped', self.cli('--interactive', stdin='p\ns\n').stdout)
        self.assertIn('No change made', self.cli('--interactive', stdin='e\nno\n').stdout)
        self.assertEqual(self.settings.read_bytes(), before)
        self.cli('--interactive', stdin='d\n')
        self.assertTrue(json.loads(self.cli('status').stdout)['declined'])
        self.assertEqual(self.settings.read_bytes(), before)
        self.cli('--interactive', stdin='e\nyes\n')
        status = json.loads(self.cli('status').stdout)
        self.assertTrue(status['upToDate'])
        self.assertFalse(status['declined'], 'explicit enable supersedes the decline')
        self.assertIn('--interactive replaces', self.cli('--interactive', 'status', ok=False).stderr)

    def test_unsafe_native_files_refused(self):
        target = Path(self.temp.name) / 'real.json'
        target.write_text('{}')
        self.settings.unlink()
        self.settings.symlink_to(target)
        self.assertIn('symbolic link', self.cli('enable', '--yes', ok=False).stderr)
        self.settings.unlink()
        self.settings.write_text('[]')
        self.assertIn('JSON object', self.cli('enable', '--yes', ok=False).stderr)
        self.assertIn('require claude-quota', subprocess.run([sys.executable, str(ROOT / 'scripts/aee.py'), 'status', '--yes'],
                                                            capture_output=True, text=True).stderr)

    def test_unpreservable_settings_refused_without_write(self):
        # INT-09E.3.2 B1/N1: invalid UTF-8 (refused by rc.1 too) and numbers JSON cannot round-trip exactly are
        # refused before any write, so a rewrite never alters a value the owner wrote.
        for raw, message in [(b'{"a": "\xe9"}', 'not valid UTF-8'),
                             (b'{"big": 12345678901234567890}', 'cannot be preserved exactly'),
                             (b'{"huge": 1e400}', 'cannot be preserved exactly'),
                             (b'{"tiny": 1e-400}', 'cannot be preserved exactly'),
                             (b'{"negzero": -0.0}', 'cannot be preserved exactly'),
                             (b'{"negzero": -0e0}', 'cannot be preserved exactly')]:
            self.settings.write_bytes(raw)
            for action in (['status'], ['enable', '--yes']):
                result = self.cli(*action, ok=False)
                self.assertIn(message, result.stderr)
            self.assertEqual(self.settings.read_bytes(), raw)
            self.assertFalse((self.dir / 'aee-quota').exists())
        self.settings.write_bytes(b'{"ratio": 1.5, "count": 9007199254740991, "name": "caf\xc3\xa9", "z": 0.0, "e": 0e5,'
                                  b' "i": -0, "small": 1e-300, "sub": 5e-324}\n')
        self.cli('enable', '--yes')
        self.cli('disable', '--yes')
        self.assertEqual(self.value(), {'ratio': 1.5, 'count': 9007199254740991, 'name': 'caf\u00e9', 'z': 0, 'e': 0,
                                        'i': 0, 'small': 1e-300, 'sub': 5e-324})

    def test_overriding_settings_read_strictly(self):
        # INT-09E.3.2-R1: undecodable higher-precedence settings are reported unreadable (rc.1 read_text), not guessed.
        project = Path(self.temp.name) / 'project'
        (project / '.claude').mkdir(parents=True)
        (project / '.claude' / 'settings.local.json').write_bytes(b'{"statusLine": "\xe9"}')
        (project / '.claude' / 'settings.json').write_bytes(b'{"theme": "caf\xc3\xa9"}')
        found = self.service(f'return s.overridingSettings({json.dumps(str(project))}, []);')
        self.assertEqual(found, [{'path': str(project / '.claude' / 'settings.local.json'), 'statusLine': 'unreadable'}])

    def test_created_settings_removed_and_menu_reports_conflicts(self):
        self.settings.unlink()
        self.cli('enable', '--yes')
        self.cli('disable', '--yes')
        self.assertFalse(self.settings.exists(), 'settings file created by AEE removed when empty')
        self.settings.write_text(json.dumps({'statusLine': {'type': 'command', 'command': 'mine'}}))
        out = self.cli('--interactive', stdin='p\ne\ns\n').stdout
        self.assertEqual(out.count('Conflict: Existing custom statusLine'), 2)
        self.assertIn('Skipped', out)

    def test_concurrent_native_write_is_refused(self):
        outcome = self.service(
            "const [original, value] = s.readSettings(p);"
            " fs.writeFileSync(p.settings, '{\"theme\": \"light\"}');"
            " try { s.writeSettings(p, original, value); return 'written'; }"
            " catch (e) { return e instanceof s.Conflict ? 'conflict: ' + e.message : 'other: ' + e.message; }")
        self.assertEqual(outcome, 'conflict: Claude settings changed during configuration; retry')
        self.assertEqual(self.value(), {'theme': 'light'})


if __name__ == '__main__':
    unittest.main()
