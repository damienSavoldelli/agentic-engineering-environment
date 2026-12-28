"""INT-08E: isolated installed entry points; no native provider execution."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class DailyCLI(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.project = self.base / 'project with spaces'

    def cli(self, entry, *args, cwd=None, code=0, env=None):
        result = subprocess.run([sys.executable, str(entry), *map(str, args)],
                                cwd=cwd or self.base, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        return result

    def install(self):
        self.cli(ROOT / 'aee', 'install', '--project', self.project)
        return self.project / '.aee/kit/aee'

    def test_discovery_and_legacy_help(self):
        for entry in [ROOT / 'aee', ROOT / 'scripts/aee.py']:
            self.assertIn('prefer-manual', self.cli(entry, '--help').stdout)
            for topic in ['mission', 'run', 'session', 'quota']:
                self.assertIn('aee ' + topic, self.cli(entry, 'help', topic).stdout)
                self.assertIn('aee ' + topic, self.cli(entry, topic, '--help').stdout)
        self.cli(ROOT / 'aee', 'session', 'unknown', code=1)
        self.assertFalse(self.project.exists())

    def test_installed_copy_survives_source_removal_and_relocation(self):
        source = self.base / 'reviewed source'
        for name in json.loads((ROOT / 'distribution/files.json').read_text()):
            target = source / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, target)
        self.cli(source / 'aee', 'install', '--project', self.project)
        shutil.rmtree(source)
        moved = self.base / 'relocated project'
        self.project.rename(moved)
        entry = moved / '.aee/kit/aee'
        self.cli(entry, 'validate', cwd=moved)
        self.assertEqual(json.loads(self.cli(entry, 'config', cwd=moved).stdout)['methodology'], 'none')
        # An installed distribution can reproduce itself without a development checkout.
        other = self.base / 'second project'
        self.cli(entry, 'install', '--project', other)
        self.cli(other / '.aee/kit/aee', 'validate', cwd=other)
        request = self.base / 'selection.json'
        selection = json.loads((moved / '.aee/config.json').read_text())
        request.write_text(json.dumps(dict(selection, harness='codex')))
        self.cli(entry, 'update', '--config', request, '--dry-run', cwd=moved)
        self.assertEqual(json.loads(self.cli(entry, 'config', cwd=moved).stdout)['harness'], 'both')
        self.cli(entry, 'update', '--config', request, cwd=moved)
        self.assertEqual(json.loads(self.cli(entry, 'config', cwd=moved).stdout)['harness'], 'codex')
        self.cli(entry, 'rollback', cwd=moved)
        self.assertEqual(json.loads(self.cli(entry, 'config', cwd=moved).stdout)['harness'], 'both')
        self.cli(entry, 'validate', cwd=moved)

    @unittest.skipUnless(shutil.which('node'), 'Node unavailable')
    def test_routes_use_installed_resources_and_keep_project_cwd(self):
        entry = self.install()
        status = json.loads(self.cli(entry, 'session', 'status', cwd=self.project).stdout)
        self.assertIn('state', status)
        # Refusal exit code belongs to the existing runner, not the facade.
        self.cli(entry, 'session', 'recover', '--stopped-confirmed', cwd=self.project, code=1)
        self.cli(entry, 'mission', 'status', '--dir', 'missing', cwd=self.project, code=1)
        self.assertFalse((self.project / 'missing').exists())
        self.cli(entry, 'run', 'missing-plan.json', cwd=self.project, code=1)
        self.assertFalse((self.project / '.orchestration').exists())
        observation = self.base / 'owner reading.json'
        observation.write_text(json.dumps({'provider': 'claude', 'source': 'manual',
            'capturedAt': '2026-12-27T09:00:00Z', 'windows': {
                'fiveHour': {'usedPercent': 42, 'resetsAt': '2026-12-27T12:00:00Z'}}}))
        manual = json.loads(self.cli(entry, 'quota', 'manual', '--file', observation).stdout)
        self.assertEqual(manual['source'], 'manual')
        observation.write_text('{}')
        self.cli(entry, 'quota', 'manual', '--file', observation, code=1)

    def test_missing_node_refuses_lifecycle_explicitly(self):
        # INT-09E.3 (ADR 0005): the lifecycle runs only in Node; without Node the facade refuses
        # explicitly and changes nothing, while routing help and version stay available.
        entry = self.install()
        manifest = (self.project / '.aee/manifest.json').read_bytes()
        env = dict(os.environ, PATH=str(self.base / 'empty'))
        refused = self.cli(entry, 'config', cwd=self.project, env=env, code=1)
        self.assertIn('Node.js 22+ on PATH is required for the lifecycle', refused.stderr)
        self.cli(entry, 'uninstall', cwd=self.project, env=env, code=1)
        self.assertEqual((self.project / '.aee/manifest.json').read_bytes(), manifest)
        self.cli(entry, 'version', env=env)
        self.cli(entry, 'session', 'status', env=env, code=1)
        self.cli(entry, 'mission', '--help', env=env)

    @unittest.skipUnless(os.name == 'posix', 'POSIX signal semantics')
    def test_delegated_process_keeps_pid_and_receives_sigterm(self):
        # A harmless selected Node stand-in: no runner or provider is launched.
        node = self.base / 'node'
        node.write_text('#!' + sys.executable + '\n'
                        'import os, signal, sys\n'
                        'signal.signal(signal.SIGTERM, lambda *_: sys.exit(23))\n'
                        'print(os.getpid(), flush=True)\n'
                        'signal.pause()\n')
        node.chmod(0o700)
        process = subprocess.Popen([sys.executable, str(ROOT / 'aee'), 'run', 'unused.json'],
                                   env=dict(os.environ, PATH=str(self.base)),
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        delegated_pid = None
        try:
            delegated_pid = int(process.stdout.readline())
            self.assertEqual(delegated_pid, process.pid)
            process.terminate()
            self.assertEqual(process.wait(timeout=5), 23)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
            if delegated_pid is not None and delegated_pid != process.pid:
                import signal
                try:
                    os.kill(delegated_pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            process.stdout.close()
            process.stderr.close()

    def test_config_preserves_integrity_protection(self):
        entry = self.install()
        selection = self.project / '.aee/config.json'
        selection.write_text('{}')
        self.cli(entry, 'config', cwd=self.project, code=1)
        self.assertEqual(selection.read_text(), '{}')

    @unittest.skipUnless(shutil.which('node'), 'Node unavailable')
    def test_relative_claude_root_and_statusline_relocation_diagnosis(self):
        # Disposable global sidecar, never the owner's actual Claude configuration.
        native = self.base / 'claude config'
        self.cli(ROOT / 'aee', 'install', '--global-harness', 'claude-code', '--global-root', native)
        args = ['claude-quota', '--claude-dir', native.name]
        self.cli(ROOT / 'aee', *args, 'enable', '--yes')
        report = json.loads(self.cli(ROOT / 'aee', *args, 'status').stdout)
        self.assertEqual(report['scriptSource'], 'installed-kit')
        self.assertTrue(report['nodeAvailable'] and report['scriptAvailable'])
        self.assertTrue(Path(report['store']).is_absolute())
        import shlex
        command = shlex.split(report['current']['command'])
        capture = subprocess.run(command, cwd=self.base, input='{}', text=True, capture_output=True)
        self.assertEqual(capture.returncode, 0, capture.stderr)
        moved = self.base / 'moved claude'
        native.rename(moved)
        info = json.loads(self.cli(ROOT / 'aee', 'claude-quota', '--claude-dir', moved, 'status').stdout)
        self.assertFalse(info['upToDate'])
        self.assertIn('enable --yes', info['next'])
        self.cli(ROOT / 'aee', 'claude-quota', '--claude-dir', moved, 'enable', code=1)
        self.cli(ROOT / 'aee', 'claude-quota', '--claude-dir', moved, 'enable', '--yes')
        info = json.loads(self.cli(ROOT / 'aee', 'claude-quota', '--claude-dir', moved, 'status').stdout)
        self.assertTrue(info['upToDate'])


if __name__ == '__main__':
    unittest.main()
