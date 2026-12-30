// INT-09Z-Z33b: technical evidence bound to a frozen commit and the gate-view verification plan (G.3 planVerification).
// Temporary Git repositories, synthetic suite logs; no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { freezeManifest, observe, WATCHED } from '../scripts/freeze-evidence.mjs';
import { planVerification } from '../core/verification-plan.mjs';

const PASS = 'TAP version 13\n# tests 700\n# pass 693\n# fail 0\n';
const env = { node: process.version, platform: process.platform, arch: process.arch };

async function repo(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-z33b-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.invalid'); git('config', 'user.name', 't');
  for (const dir of WATCHED) { await mkdir(path.join(root, dir), { recursive: true }); await writeFile(path.join(root, dir, 'x.txt'), `${dir}\n`); }
  await writeFile(path.join(root, '.gitignore'), '.aee/\n');
  git('add', '-A'); git('commit', '-qm', 'c');
  await mkdir(path.join(root, '.aee'), { recursive: true });
  return { root, git, head: git('rev-parse', 'HEAD').trim() };
}
async function plan(root, candidate, { log = PASS, exitCode = 0, environment = env } = {}) {
  await writeFile(path.join(root, '.aee', 'suite.tap'), log);
  const manifest = freezeManifest({ candidate, environment, suite: { log, logPath: '.aee/suite.tap', exitCode, durationMs: 32000 } });
  return planVerification(manifest, observe({ root, manifest }), { gateView: true });
}
const activities = list => list.map(x => x.activity);

test('Z33b: a passing author run bound to the unchanged frozen commit is avoidable; the structural check stays mandatory', async t => {
  const { root, head } = await repo(t);
  const p = await plan(root, head);
  assert.ok(activities(p.activities.avoided).some(a => a.startsWith('full test suite')), JSON.stringify(p.activities.avoided));
  assert.ok(activities(p.activities.required).includes('python3 scripts/check-applicable.py'));
  assert.ok(p.activities.required.find(r => r.activity === 'python3 scripts/check-applicable.py').reasons.some(r => /mandatory control/.test(r)));
});

test('Z33b: changed content, another candidate, a failed run, a modified log or another environment require the suite', async t => {
  const { root, head, git } = await repo(t);
  const suiteRequired = p => activities(p.activities.required).some(a => a.startsWith('full test suite'));
  assert.equal(suiteRequired(await plan(root, head, { log: PASS.replace('# fail 0', '# fail 2'), exitCode: 1 })), true, 'failed run');
  assert.equal(suiteRequired(await plan(root, head, { environment: { ...env, node: 'v0.0.0' } })), true, 'other environment');
  // Log tampered after the manifest: the hashed input no longer matches.
  const manifest = freezeManifest({ candidate: head, environment: env, suite: { log: PASS, logPath: '.aee/suite.tap', exitCode: 0, durationMs: 1 } });
  await writeFile(path.join(root, '.aee', 'suite.tap'), PASS.replace('693', '694'));
  assert.equal(suiteRequired(planVerification(manifest, observe({ root, manifest }), { gateView: true })), true, 'modified log');
  // Content changed after the freeze, and a later candidate.
  await writeFile(path.join(root, 'core', 'x.txt'), 'changed\n');
  assert.equal(suiteRequired(await plan(root, head)), true, 'content changed since the freeze');
  git('commit', '-qam', 'd');
  const next = git('rev-parse', 'HEAD').trim();
  const stale = freezeManifest({ candidate: head, environment: env, suite: { log: PASS, logPath: '.aee/suite.tap', exitCode: 0, durationMs: 1 } });
  await writeFile(path.join(root, '.aee', 'suite.tap'), PASS);
  const p = planVerification({ ...stale, candidate: next }, observe({ root, manifest: stale }), { gateView: true });
  assert.equal(suiteRequired(p), true, 'evidence bound to another candidate');
});

test('Z33b: no gate verdict is recorded or reused by the manifest', async t => {
  const { head } = await repo(t);
  const m = freezeManifest({ candidate: head, environment: env, suite: { log: PASS, logPath: '.aee/suite.tap', exitCode: 0, durationMs: 1 } });
  assert.deepEqual(m.evidence.map(e => e.kind).sort(), ['structural', 'test']);
  assert.equal(m.acceptance, undefined);
});
