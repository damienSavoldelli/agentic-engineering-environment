"""INT-09E.6 integrated qualification: the distributed user archive, installed with the stable launcher in an
isolated HOME (Node-only PATH), through installation, harness adoption, operations, maintenance and the Claude
status line. Deterministic and offline; no real installation, harness CLI or provider is touched."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('build_archive', ROOT / 'scripts/build-archive.py')
build_archive = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_archive)
NODE = shutil.which('node')
TOOLS = ['node', 'shasum', 'tar', 'gzip', 'mkdir', 'ln', 'rm', 'cp', 'cat', 'sh', 'git']


def tree_digest(root):
    """Content and mode of every file under root (directories with spaces included)."""
    out = {}
    for path in sorted(Path(root).rglob('*')):
        if path.is_file() and not path.is_symlink():
            out[str(path.relative_to(root))] = (oct(path.stat().st_mode & 0o777), hashlib.sha256(path.read_bytes()).hexdigest())
    return out


@unittest.skipUnless(NODE and shutil.which('shasum') and shutil.which('tar') and shutil.which('git'), 'node, shasum, tar and git required')
class IntegratedQualification(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='aee e6 ')
        cls.base = Path(cls.temp.name).resolve()
        cls.version = (ROOT / 'VERSION').read_text().strip()
        dist = cls.base / 'dist'
        cls.archive = dist / build_archive.build(dist, release=False)['archive']
        cls.home = cls.base / 'home dir'
        cls.tools = cls.base / 'tools'
        for d in (cls.home, cls.tools):
            d.mkdir()
        for tool in TOOLS:
            (cls.tools / tool).symlink_to(shutil.which(tool))
        cls.prefix = cls.home / '.local/share/aee'
        cls.bindir = cls.home / '.local/bin'
        cls.env = {'HOME': str(cls.home), 'PATH': f'{cls.bindir}{os.pathsep}{cls.tools}'}

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def sh(self, script, cwd=None, code=0):
        run = subprocess.run(['sh', '-c', script], cwd=cwd or self.home, env=self.env, capture_output=True, text=True)
        self.assertEqual(run.returncode, code, script + '\n' + run.stdout + run.stderr)
        return run

    def aee(self, *argv, cwd=None, code=0, stdin=None):
        run = subprocess.run(['aee', *argv], cwd=cwd or self.home, env=self.env, capture_output=True, text=True, input=stdin)
        self.assertEqual(run.returncode, code, ' '.join(argv) + '\n' + run.stdout + run.stderr)
        return run

    def js(self, *argv, cwd=None, code=0):
        return json.loads(self.aee(*argv, '--json', '--non-interactive', cwd=cwd, code=code).stdout)

    def test_integrated_journeys(self):
        version, kit = self.version, self.prefix / f'aee-{self.version}'
        # ---- A. Installation and first use (documented commands, verbatim shapes) ----
        self.assertEqual(self.sh('command -v python3 python || echo absent').stdout.strip(), 'absent')
        self.sh('shasum -a 256 -c SHA256SUMS', cwd=self.archive.parent)
        self.sh(f'mkdir -p "{self.prefix}" "{self.bindir}" && tar -xzf "{self.archive}" -C "{self.prefix}" '
                f'&& ln -sfn "{kit}/bin/aee" "{self.bindir}/aee"')
        elsewhere = self.base / 'some other dir'
        elsewhere.mkdir()
        data = self.js('--version', cwd=elsewhere)['data']
        self.assertEqual((data['program']['version'], data['kit']['root']), (version, str(kit.resolve())))
        self.aee('help', cwd=elsewhere)
        self.assertEqual(self.js('status', cwd=elsewhere)['data']['kind'], 'aee.status')
        doctor = self.js('doctor', cwd=elsewhere)['data']['checks']
        self.assertEqual({c['id']: c['status'] for c in doctor}['runtime.python3'], 'pass')
        self.assertIn('compdef aee', self.aee('completion', 'zsh').stdout)

        # ---- B. Harness adoption, project initialisation, existing files preserved ----
        codex, claude, project = self.home / 'codex root', self.home / 'claude root', self.home / 'work project'
        for d in (codex, claude, project):
            d.mkdir()
        (codex / 'config.toml').write_text('model = "owner-choice"\n')
        (claude / 'settings.json').write_text('{"theme": "dark", "permissions": {"allow": ["Bash(ls)"]}}\n')
        (project / 'CLAUDE.md').write_text('owner instructions\n')
        (project / 'AGENTS.md').write_text('owner agents\n')
        owner_files = {p: p.read_bytes() for p in (codex / 'config.toml', claude / 'settings.json', project / 'CLAUDE.md', project / 'AGENTS.md')}
        for harness, root in (('codex', codex), ('claude-code', claude)):
            self.assertEqual(self.js('harness', 'install', harness, '--root', str(root), '--dry-run')['data']['status'], 'ready')
            self.js('harness', 'install', harness, '--root', str(root), '--yes')
            self.assertEqual(self.js('harness', 'validate', harness, '--root', str(root))['data']['status'], 'installed')
        self.assertEqual(self.js('-C', str(project), 'project', 'init', '--yes')['data']['status'], 'registered')
        self.assertEqual(self.js('-C', str(project), 'config', 'show')['data']['status'], 'ok')
        self.assertEqual(self.js('-C', str(project), 'config', 'set', 'methodology', 'aidd', '--yes')['data']['status'], 'applied')
        self.assertEqual(self.js('-C', str(project), 'project', 'validate')['data']['status'], 'installed')
        # Incompatibilities are refused: a project at a harness root, a harness mismatch.
        wrong_scope = subprocess.run(['aee', '-C', str(codex), 'project', 'init', '--dry-run', '--json'], cwd=self.home, env=self.env,
                                     capture_output=True, text=True)
        self.assertNotEqual(wrong_scope.returncode, 0, wrong_scope.stdout)
        mismatch = subprocess.run(['aee', 'harness', 'install', 'claude-code', '--root', str(codex), '--dry-run', '--json'],
                                  cwd=self.home, env=self.env, capture_output=True, text=True)
        self.assertNotEqual(mismatch.returncode, 0, mismatch.stdout)
        for path, content in owner_files.items():
            self.assertEqual(path.read_bytes(), content, path)
        integrations = self.js('-C', str(project), 'integration', 'list')['data']
        self.assertFalse(any(i.get('prepared') for i in integrations.get('integrations', [])), integrations)
        self.assertFalse((project / '.aee/dependencies').exists() or list(self.home.rglob('node_modules')))

        # ---- C. Operations: budgeted mission, admission decisions, diagnostics ----
        work = self.home / 'mission work'
        work.mkdir()
        snap, reader = work / 'snapshot.json', work / 'reader.mjs'
        reader.write_text("import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[2], 'utf8'));\n")
        iso = lambda t: time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t))
        window_reset = iso(time.time() + 3 * 3600)  # one window identity for the whole mission

        def observe(used):
            snap.write_text(json.dumps({'provider': 'claude', 'source': 'native', 'capturedAt': iso(time.time()),
                                        'windows': {'fiveHour': {'usedPercent': used, 'resetsAt': window_reset}}}))
        observe(10)
        zero = {'correction': 0, 'validation': 0, 'closure': 0}
        budget = work / 'budget.json'
        budget.write_text(json.dumps({'policy': {'deadline': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() + 3600)),
            'timeReserveMs': zero, 'maxSnapshotAgeMs': 600000, 'correction': {'maxCycles': 1},
            'windows': {'fiveHour': {'ceiling': 10, 'reserve': {'correction': 2, 'validation': 2, 'closure': 1}}}},
            'snapshotCommand': [NODE, str(reader), str(snap)]}))
        mission = work / 'mission'
        self.assertEqual(self.js('mission', 'begin', '--dir', str(mission), '--budget', str(budget), '--task', 'e6')['data']['status'], 'begun')
        self.assertEqual(self.js('mission', 'admit', '--dir', str(mission), '--phase', 'execution')['data']['status'], 'admitted')
        observe(19)  # 9 points consumed of a ceiling of 10 with reserves: the next phase is refused
        refused = self.js('mission', 'admit', '--dir', str(mission), '--phase', 'validation', code=3)
        self.assertEqual(refused['error']['code'], 'refused')
        progress = self.js('mission', 'status', '--dir', str(mission))['data']['mission']
        self.assertEqual((progress['lastDecision']['phase'], progress['lastDecision']['admit']), ('validation', False))
        self.assertIn('budget exhausted', json.dumps(progress['lastDecision']['reasons']))
        self.assertTrue(isinstance(progress['next'], str) and progress['next'].strip(), progress)
        frozen = self.js('mission', 'freeze', '--dir', str(mission), code=3)  # user kit: freeze is for AEE checkouts
        self.assertIn('freeze unavailable', json.dumps(frozen))
        # ---- C (E-18). Complete native lifecycle on an isolated host Git project, from the user kit ----
        # Host Git operations require a trusted executable outside temporary roots.
        # Keep the restricted PATH for the preceding installation checks.
        git_dir = str(Path(shutil.which('git')).resolve().parent)
        self.env = dict(self.env)
        self.env['PATH'] += os.pathsep + git_dir
        host = self.home / 'host project'
        host.mkdir()
        git = lambda *argv, code=0: self.sh('git -c user.name=owner -c user.email=owner@example.invalid -c commit.gpgsign=false '
                                            + ' '.join(f"'{a}'" for a in argv), cwd=host, code=code)
        git('init', '-q', '-b', 'main')
        (host / '.gitignore').write_text('.aee/\n')
        (host / 'src').mkdir()
        (host / 'src/app.txt').write_text('v1\n')
        (host / 'checks').mkdir()
        (host / 'checks/structure.mjs').write_text(  # the project's own structural check, deliberately failing first
            "import { readFileSync } from 'node:fs';\nif (!readFileSync('src/app.txt', 'utf8').startsWith('v2')) { console.log('FAIL: app'); process.exit(1); }\nconsole.log('PASS: app');\n")
        git('add', '-A')
        git('commit', '-qm', 'host v1')
        observe(10)
        hm = host / '.aee/missions/e18'
        self.assertEqual(self.js('-C', str(host), 'mission', 'begin', '--dir', str(hm), '--budget', str(budget), '--task', 'e18')['data']['status'], 'begun')
        self.assertEqual(self.js('-C', str(host), 'mission', 'admit', '--dir', str(hm), '--phase', 'execution')['data']['status'], 'admitted')
        hfreeze = lambda *extra, cwd=host, code=0: self.js('-C', str(cwd), 'mission', 'freeze', '--dir', str(hm), *extra, code=code)
        records = lambda: (hm / 'candidates.jsonl').read_text().splitlines() if (hm / 'candidates.jsonl').exists() else []
        # Refusals before any record: no host path, ambiguous root, program root, traversal, link, absent or untracked check.
        self.assertIn('freeze unavailable', json.dumps(hfreeze(code=3)))  # without --check: the user-kit refusal is kept
        (host / 'src/linked').symlink_to(host / 'checks', target_is_directory=True)
        (host / 'checks/untracked.mjs').write_text('process.exit(0);\n')
        for extra, cwd, reason in [(['--check', 'structure.mjs'], host / 'checks', 'top level'),
                                   (['--check', 'checks/structure.mjs'], kit, 'program root'),
                                   (['--check', '../outside.mjs'], host, 'segments'),
                                   (['--check', 'src/linked/structure.mjs'], host, 'symbolic link'),
                                   (['--check', 'checks/missing.mjs'], host, 'does not exist'),
                                   (['--check', 'src/app.txt'], host, 'JavaScript'),
                                   (['--check', 'checks/untracked.mjs'], host, 'clean worktree')]:
            self.assertIn(reason, json.dumps(hfreeze(*extra, cwd=cwd, code=3)), extra)
        (host / 'src/linked').unlink()
        (host / 'checks/untracked.mjs').unlink()
        (host / '.aee/ignored.mjs').write_text('process.exit(0);\n')  # ignored by Git: present but not committed
        self.assertIn('not committed', json.dumps(hfreeze('--check', '.aee/ignored.mjs', code=3)))
        self.assertEqual(records(), [])  # no false qualified (or any) state written
        # The declared check runs and fails: the failed freeze of this candidate is recorded, not qualified.
        failed = hfreeze('--check', 'checks/structure.mjs', code=3)
        self.assertEqual(failed['error']['details']['code'], 'freeze-failed')
        self.assertEqual(json.loads(records()[-1])['structural']['status'], 'fail')
        # The candidate is corrected and committed; a modified worktree is refused before the check runs.
        (host / 'src/app.txt').write_text('v2\n')
        self.assertIn('clean worktree', json.dumps(hfreeze('--check', 'checks/structure.mjs', code=3)))
        git('commit', '-qam', 'host v2')
        candidate = git('rev-parse', 'HEAD').stdout.strip()
        observe(12)
        frozen = hfreeze('--check', 'checks/structure.mjs')['data']
        self.assertEqual((frozen['status'], frozen['candidate'], frozen['structural']), ('frozen', candidate, 'pass'))
        row = json.loads(records()[-1])
        self.assertEqual(row['provenance']['binding'], {'kind': 'commit', 'commit': candidate})
        self.assertEqual((row['provenance']['flags']['check'], row['provenance']['hostCheck']['path']), ('host-declared', 'checks/structure.mjs'))
        self.assertEqual(row['provenance']['hostCheck']['blob'], git('rev-parse', f'{candidate}:checks/structure.mjs').stdout.strip())
        # One mission, one project: another Git project cannot be frozen into this mission.
        other = self.home / 'other project'
        other.mkdir()
        self.sh("git init -q -b main && mkdir checks && echo 'process.exit(0)' > checks/structure.mjs && git add -A && "
                "git -c user.name=o -c user.email=o@example.invalid -c commit.gpgsign=false commit -qm o", cwd=other)
        self.assertIn('another project root', json.dumps(hfreeze('--check', 'checks/structure.mjs', cwd=other, code=3)))
        # Independent gates on that candidate; a verdict for a candidate that was never frozen is refused.
        self.assertEqual(self.js('-C', str(host), 'mission', 'gate', '--dir', str(hm), '--role', 'validator', '--verdict', 'pass',
                                 '--candidate', 'not-frozen', code=3)['error']['code'], 'refused')
        for role in ('validator', 'reviewer'):
            self.assertEqual(self.js('-C', str(host), 'mission', 'gate', '--dir', str(hm), '--role', role, '--verdict', 'pass',
                                     '--candidate', candidate)['data']['status'], 'recorded')
        observe(13)
        closed = self.js('-C', str(host), 'mission', 'close', '--dir', str(hm), '--candidate', candidate, '--admit')['data']
        self.assertEqual((closed['closure']['status'], closed['closure']['candidate']), ('closed', candidate), closed)
        self.assertEqual(self.js('-C', str(project), 'evidence', 'list')['data']['kind'], 'aee.evidence.list')
        plan = self.prefix / f'aee-{version}' / 'examples/component-integration/aidd.json'
        self.assertEqual(self.js('workflow', 'validate', str(plan))['data']['status'], 'valid')
        dry = self.js('workflow', 'run', str(plan), '--dry-run')['data']  # deterministic plan; no harness launched
        self.assertEqual((dry['status'], dry['plan']['missions']), ('ready', 3))
        report = self.js('telemetry', 'report', '--dir', str(mission))['data']  # experimental, read-only
        self.assertEqual(report['kind'], 'aee.telemetry.report', report)

        # ---- E. Claude status line: consent, stable kit, real capture command, protection, restoration ----
        settings_before = (claude / 'settings.json').read_bytes()
        self.aee('quota', 'statusline', 'enable', '--harness', 'claude-code', '--root', str(claude), '--json', '--non-interactive', code=3)
        self.assertEqual((claude / 'settings.json').read_bytes(), settings_before)
        self.js('quota', 'statusline', 'enable', '--harness', 'claude-code', '--root', str(claude), '--yes')
        command = json.loads((claude / 'settings.json').read_text())['statusLine']['command']
        self.assertIn(str(claude / '.aee/kit/scripts/quota-snapshot.mjs'), command)
        # Run the registered command as Claude Code would (shell, empty environment) with a status line payload.
        now = int(time.time())
        payload = json.dumps({'session_id': 'e6', 'cost': {'total_api_duration_ms': 1200},
                              'rate_limits': {'five_hour': {'used_percentage': 12, 'resets_at': now + 7200},
                                              'seven_day': {'used_percentage': 30, 'resets_at': now + 400000}}})
        captured = subprocess.run(['/bin/sh', '-c', command], env={}, input=payload, capture_output=True, text=True)
        self.assertEqual(captured.returncode, 0, captured.stderr)
        store = claude / 'aee-quota/claude.json'
        reading = self.js('quota', 'read', '--harness', 'claude-code', '--store', str(store))['data']
        self.assertEqual((reading['status'], reading['windows']['fiveHour']['usedPercent']), ('fresh', 12), reading)
        status = self.js('quota', 'statusline', 'status', '--harness', 'claude-code', '--root', str(claude))['data']['result']
        self.assertEqual((status['statusLine'], status['scriptStable'], status['capture']['freshness']), ('aee', True, 'fresh'))

        # ---- D. Maintenance: program update, skew, resource updates, old version removal, rollback ----
        newer = self.prefix / 'aee-0.1.0-rc.2-test'
        shutil.copytree(kit, newer, symlinks=True)
        (newer / 'VERSION').write_text('0.1.0-rc.2-test\n')
        project_before = tree_digest(project / '.aee')
        self.sh(f'ln -sfn "{newer}/bin/aee" "{self.bindir}/aee"')
        self.assertEqual(self.js('--version')['data']['program']['version'], '0.1.0-rc.2-test')
        self.assertEqual(tree_digest(project / '.aee'), project_before)  # a program update touches no project
        self.assertIn('version-skew', self.aee('-C', str(project), 'project', 'init', '--dry-run', '--json').stdout)
        self.js('-C', str(project), 'project', 'update', '--yes')
        self.assertNotIn('version-skew', self.aee('-C', str(project), 'project', 'init', '--dry-run', '--json').stdout)
        self.assertEqual(self.js('-C', str(project), 'config', 'get', 'methodology')['data']['value'], 'aidd')  # data kept
        self.js('harness', 'update', 'codex', '--root', str(codex), '--yes')
        # Program rollback by link: the project now holds newer resources, which is reported and protected.
        self.sh(f'ln -sfn "{kit}/bin/aee" "{self.bindir}/aee"')
        self.assertEqual(self.js('--version')['data']['program']['version'], version)
        self.assertIn('version-skew', self.aee('-C', str(project), 'project', 'init', '--dry-run', '--json').stdout)
        self.assertEqual(self.js('-C', str(project), 'config', 'set', 'mode', 'native', '--dry-run', code=4)['error']['code'], 'conflict')
        self.assertEqual(self.js('-C', str(project), 'project', 'validate')['data']['status'], 'installed')
        self.sh(f'ln -sfn "{newer}/bin/aee" "{self.bindir}/aee"')  # forward again, then remove the old version
        self.sh(f'rm -r "{kit}"')
        later = json.dumps({'session_id': 'e6-after-removal', 'cost': {'total_api_duration_ms': 2400},
                            'rate_limits': {'five_hour': {'used_percentage': 55, 'resets_at': now + 7200},
                                            'seven_day': {'used_percentage': 31, 'resets_at': now + 400000}}})
        captured = subprocess.run(['/bin/sh', '-c', command], env={}, input=later, capture_output=True, text=True)
        self.assertEqual(captured.returncode, 0, captured.stderr)
        reading = self.js('quota', 'read', '--harness', 'claude-code', '--store', str(store))['data']
        self.assertEqual(reading['windows']['fiveHour']['usedPercent'], 55, reading)  # store really updated
        self.assertEqual(self.js('-C', str(project), 'project', 'validate')['data']['status'], 'installed')
        # Removing the harness kit the status line uses is refused; disabling restores the owner settings.
        self.aee('harness', 'remove', 'claude-code', '--root', str(claude), '--yes', '--json', '--non-interactive', code=3)
        self.js('quota', 'statusline', 'disable', '--harness', 'claude-code', '--root', str(claude), '--yes')
        restored = (claude / 'settings.json').read_bytes()
        # Contract: the owner's settings are restored semantically (same keys and values); bytes are preserved
        # only while AEE does not write (consent refusal, harness install). An enable/disable cycle rewrites the
        # file as 2-space JSON, exactly as rc.1 did.
        self.assertEqual(json.loads(restored), json.loads(settings_before))
        self.assertEqual(restored, (json.dumps(json.loads(settings_before), indent=2, ensure_ascii=False) + '\n').encode())
        # Clean removal of every lifecycle, owner files intact.
        self.js('-C', str(project), 'project', 'remove', '--yes')
        for harness, root in (('codex', codex), ('claude-code', claude)):
            self.js('harness', 'remove', harness, '--root', str(root), '--yes')
        for path, content in owner_files.items():
            if path.name != 'settings.json':
                self.assertEqual(path.read_bytes(), content, path)
        self.assertTrue((project / '.aee/history').is_dir())  # private history retained by design
        self.sh(f'rm "{self.bindir}/aee" && rm -r "{newer}"')
        self.assertFalse(any((self.home / n).exists() for n in ('.zshrc', '.bashrc', '.profile', '.claude', '.codex')))

    def test_legacy_facade_from_the_user_archive(self):
        # INT-09E.6.1 (E-17): the optional facade, run from the extracted archive with a compatible Python, delegates
        # to the same Node implementations (parity was qualified in E.3/E.3.2; this checks the distributed copy).
        python = shutil.which('python3')
        if not python:
            self.skipTest('python3 required')
        version = subprocess.run([python, '-c', 'import sys; print(sys.version_info >= (3, 11))'], capture_output=True, text=True).stdout.strip()
        if version != 'True':
            self.skipTest('Python 3.11+ required')
        prefix = self.base / 'facade prefix'
        prefix.mkdir()
        with tarfile.open(self.archive, 'r:gz') as tar:
            tar.extractall(prefix, filter='data') if hasattr(tarfile, 'data_filter') else tar.extractall(prefix)
        kit = prefix / f'aee-{self.version}'
        pybin = self.base / 'facade bin'
        pybin.mkdir()
        (pybin / 'python3').symlink_to(python)
        (pybin / 'node').symlink_to(NODE)
        env = {'HOME': str(self.base / 'facade home'), 'PATH': str(pybin)}
        run = lambda *argv: subprocess.run(['python3', str(kit / 'aee'), *argv], cwd=self.base, env=env, capture_output=True, text=True)
        self.assertEqual(run('version').stdout.strip(), self.version)
        target = self.base / 'facade project'
        plan = run('install', '--project', str(target), '--dry-run')
        self.assertEqual(plan.returncode, 0, plan.stderr)
        self.assertEqual(json.loads(plan.stdout)['dryRun'], True)
        self.assertFalse(target.exists())
        claude = self.base / 'facade claude'
        claude.mkdir()
        status = run('claude-quota', 'status', '--claude-dir', str(claude), '--node', NODE)
        self.assertEqual(status.returncode, 0, status.stderr)
        self.assertEqual(json.loads(status.stdout)['statusLine'], 'absent')


if __name__ == '__main__':
    unittest.main()
