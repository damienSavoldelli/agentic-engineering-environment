// INT-09Z-Z33b: technical evidence bound to a frozen commit and the gate-view verification plan (G.3 planVerification).
// Temporary Git repositories, synthetic suite logs; no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { freezeManifest, main, observe, watchedPaths } from '../scripts/freeze-evidence.mjs';
import { planVerification } from '../core/verification-plan.mjs';

const PASS = 'TAP version 13\n# tests 700\n# pass 693\n# fail 0\n';
const env = { node: process.version, platform: process.platform, arch: process.arch };
const SCRIPT = new URL('../scripts/freeze-evidence.mjs', import.meta.url).pathname;

async function repo(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-z33b-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.invalid'); git('config', 'user.name', 't');
  for (const dir of ['core', 'bin', 'tests']) { await mkdir(path.join(root, dir), { recursive: true }); await writeFile(path.join(root, dir, 'x.txt'), `${dir}\n`); }
  await writeFile(path.join(root, 'README.md'), 'readme\n');
  await writeFile(path.join(root, 'VERSION'), '0.1.0\n');
  await writeFile(path.join(root, '.gitignore'), '.aee/\n');
  git('add', '-A'); git('commit', '-qm', 'c');
  await mkdir(path.join(root, '.aee'), { recursive: true });
  return { root, git, head: git('rev-parse', 'HEAD').trim() };
}
const build = (root, candidate, { log = PASS, exitCode = 0, checkExit = 0, environment = env } = {}) =>
  freezeManifest({ candidate, environment, watch: watchedPaths(root, candidate), check: { exitCode: checkExit },
    suite: { log, logPath: '.aee/suite.tap', exitCode, durationMs: 32000 } });
async function plan(root, candidate, options = {}) {
  await writeFile(path.join(root, '.aee', 'suite.tap'), options.log ?? PASS);
  const manifest = build(root, candidate, options);
  return planVerification(manifest, observe({ root, manifest }), { gateView: true });
}
const suiteRequired = p => p.activities.required.some(a => a.activity.startsWith('full test suite'));

test('Z33b: the watch scope is every top-level entry of the candidate (files and directories)', async t => {
  const { root, head } = await repo(t);
  assert.deepEqual(watchedPaths(root, head).sort(), ['.gitignore', 'README.md', 'VERSION', 'bin/', 'core/', 'tests/'].sort());
});

test('Z33b: a passing author run bound to the unchanged frozen commit is avoidable; the structural check stays mandatory', async t => {
  const { root, head } = await repo(t);
  const p = await plan(root, head);
  assert.equal(suiteRequired(p), false, JSON.stringify(p.activities));
  const structural = p.activities.required.find(r => r.activity === 'python3 scripts/check-applicable.py');
  assert.ok(structural && structural.reasons.some(r => /mandatory control/.test(r)));
});

test('Z33b: any change in the tracked tree, a failed or tampered run, another environment or candidate require the suite', async t => {
  const { root, head, git } = await repo(t);
  assert.equal(suiteRequired(await plan(root, head, { log: PASS.replace('# fail 0', '# fail 2'), exitCode: 1 })), true, 'failed run');
  assert.equal(suiteRequired(await plan(root, head, { log: 'TAP version 13\n# pass 0\n# fail 0\n' })), true, 'no test passed');
  assert.equal(suiteRequired(await plan(root, head, { environment: { ...env, node: 'v0.0.0' } })), true, 'other environment');
  const manifest = build(root, head);
  await writeFile(path.join(root, '.aee', 'suite.tap'), PASS.replace('693', '694'));
  assert.equal(suiteRequired(planVerification(manifest, observe({ root, manifest }), { gateView: true })), true, 'modified log');
  for (const [file, content] of [['README.md', 'changed\n'], ['VERSION', '0.2.0\n'], ['bin/x.txt', 'changed\n']]) {
    await writeFile(path.join(root, file), content);
    assert.equal(suiteRequired(await plan(root, head)), true, `root or former out-of-list change: ${file}`);
    git('checkout', '--', file);
  }
  await writeFile(path.join(root, 'core', 'new.mjs'), 'export {}\n');
  assert.equal(suiteRequired(await plan(root, head)), true, 'untracked file');
  await rm(path.join(root, 'core', 'new.mjs'));
  git('update-index', '--assume-unchanged', 'core/x.txt');
  assert.equal(suiteRequired(await plan(root, head)), true, 'index flag may conceal a change');
  git('update-index', '--no-assume-unchanged', 'core/x.txt');
  await writeFile(path.join(root, 'core', 'x.txt'), 'changed\n'); git('commit', '-qam', 'd');
  const next = git('rev-parse', 'HEAD').trim();
  const stale = build(root, head);
  await writeFile(path.join(root, '.aee', 'suite.tap'), PASS);
  assert.equal(suiteRequired(planVerification({ ...stale, candidate: next }, observe({ root, manifest: stale }), { gateView: true })), true, 'another candidate');
});

test('Z33b: CLI from a subdirectory writes plan files; invalid numbers refused; no verdict recorded', async t => {
  const { root, head } = await repo(t);
  await writeFile(path.join(root, '.aee', 'suite.tap'), PASS);
  const result = main(['--candidate', head, '--suite-log', '../.aee/suite.tap', '--suite-exit', '0', '--duration-ms', '1000', '--check-exit', '0', '--out', '../.aee/ev'], { cwd: path.join(root, 'core') });
  assert.deepEqual([result.required, result.avoided.length], [['python3 scripts/check-applicable.py'], 1]);
  const manifest = JSON.parse(await readFile(path.join(root, '.aee', 'ev', 'freeze-evidence-manifest.json'), 'utf8'));
  assert.deepEqual(manifest.evidence.map(e => e.kind).sort(), ['structural', 'test']);
  assert.equal(manifest.acceptance, undefined);
  assert.throws(() => main(['--candidate', head, '--suite-log', '.aee/suite.tap', '--suite-exit', 'x', '--duration-ms', '1', '--check-exit', '0', '--out', '.aee/ev'], { cwd: root }), /non-negative integer/);
  const out = execFileSync(process.execPath, [SCRIPT, '--candidate', head, '--suite-log', '.aee/suite.tap', '--suite-exit', '0', '--duration-ms', '5', '--check-exit', '0', '--out', '.aee/ev2'], { cwd: root, encoding: 'utf8' });
  assert.match(out, /"avoided"/, 'the script runs when invoked directly');
});


test('Z33b: full-tree evidence invalidates new top-level paths and preserves unusual Git names', async t => {
  const { root, head, git } = await repo(t);
  await writeFile(path.join(root, 'new-top-level.mjs'), 'export {}\n');
  assert.equal(suiteRequired(await plan(root, head)), true, 'new top-level dependency must invalidate full-tree evidence');
  await rm(path.join(root, 'new-top-level.mjs'));
  const name = 'tab\tand\nnewline.mjs';
  await writeFile(path.join(root, name), 'first\n');
  git('add', '--', name); git('commit', '-qm', 'unusual name');
  const next = git('rev-parse', 'HEAD').trim();
  assert.ok(watchedPaths(root, next).includes(name), 'Git quoting and line boundaries must not alter paths');
  assert.equal(suiteRequired(await plan(root, next)), false, 'unchanged unusual name is reusable');
  await writeFile(path.join(root, name), 'second\n');
  assert.equal(suiteRequired(await plan(root, next)), true, 'modified unusual name is detected');
});


test('ignored evidence inputs refuse leaf/parent symlinks and oversized files without throwing', async t => {
  const { root, head } = await repo(t);
  await writeFile(path.join(root, '.aee', 'real.tap'), PASS);
  await symlink('real.tap', path.join(root, '.aee', 'linked.tap'));
  await symlink('.aee', path.join(root, 'linked-parent'));
  await writeFile(path.join(root, '.aee', 'large.tap'), Buffer.alloc(8 * 1024 * 1024 + 1));
  for (const file of ['.aee/linked.tap', 'linked-parent/real.tap', '.aee/large.tap']) {
    const manifest = build(root, head);
    manifest.evidence[0].inputs[0].path = file;
    assert.equal(observe({ root, manifest }).files.get(file), 'unknown');
  }
});
