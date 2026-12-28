// Scoped G.1/G.3/G.4 interactions. Synthetic repositories and snapshots only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { plan, workingTreeState } from '../services/evidence/index.mjs';
import { inventoryContext, buildRoleContext, retrieveContext, buildContextHandoff, verifyContextHandoff } from '../core/services/context.mjs';
import { snapshot } from '../core/mission-evidence.mjs';
import { acceptanceDecision } from '../core/verification-plan.mjs';
import { defaultBudgetPolicy } from '../core/budget-gate.mjs';
import { begin, admit, recordGate, close } from '../orchestration/native/mission.mjs';
import { loadRegistry } from '../cli/registry.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd: root, encoding: 'utf8' }).trim();
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-intermediate-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'lib'));
  const content = 'export const value = 1;\n';
  writeFileSync(path.join(root, 'lib/input.mjs'), content);
  writeFileSync(path.join(root, '.gitignore'), '.aee/\n');
  git(root, 'init', '-q'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'fixture');
  const since = git(root, 'rev-parse', 'HEAD');
  return { root, since, content };
}
const manifest = (f, evidence) => ({ kind: 'aee.verification.manifest', version: 1, candidate: f.since, criteria: [], evidence });

test('watched index and worktree changes cannot cancel, including from a subdirectory', async t => {
  const f = fixture(t);
  writeFileSync(path.join(f.root, 'lib/input.mjs'), 'staged edit\n');
  git(f.root, 'add', 'lib/input.mjs');
  writeFileSync(path.join(f.root, 'lib/input.mjs'), f.content);
  assert.equal(git(f.root, 'diff', '--name-only', f.since), '', 'combined diff hides the staged edit');
  for (const [root, file] of [[f.root, 'lib/input.mjs'], [path.join(f.root, 'lib'), 'input.mjs']]) {
    const m = manifest(f, [{ id: 'watch', kind: 'test', result: 'pass', watch: { since: f.since, paths: [file] } }]);
    const p = await plan(root, m);
    assert.equal(p.evidence[0].status, 'affected');
    assert.match(p.evidence[0].affected.join(), /dependency changed/);
    assert.equal(p.activities.avoided.length, 0);
  }
  git(f.root, 'reset', '-q', 'HEAD', 'lib/input.mjs');
  const m = manifest(f, [{ id: 'watch', kind: 'test', result: 'pass', watch: { since: f.since, paths: ['lib/'] } }]);
  assert.equal((await plan(f.root, m)).evidence[0].status, 'reusable');
});

test('commit evidence inspection refuses to call a concealed worktree clean', async t => {
  const f = fixture(t);
  for (const flag of ['--assume-unchanged', '--skip-worktree']) {
    git(f.root, 'update-index', flag, 'lib/input.mjs');
    writeFileSync(path.join(f.root, 'lib/input.mjs'), 'concealed edit\n');
    assert.equal((await workingTreeState(f.root)).state, 'unknown');
    git(f.root, 'update-index', flag.replace('--', '--no-'), 'lib/input.mjs');
    assert.equal((await workingTreeState(f.root)).state, 'dirty');
    writeFileSync(path.join(f.root, 'lib/input.mjs'), f.content);
    git(f.root, 'add', 'lib/input.mjs');
  }
  assert.equal((await workingTreeState(f.root)).state, 'clean');
});

test('fresh context hashes and timestamps do not turn failed evidence into verification or native gates', async t => {
  const f = fixture(t), now = Date.now(), iso = value => new Date(value).toISOString();
  const sources = [{ id: 'input', path: 'lib/input.mjs', authority: 'mission', scope: 'integration', applicability: 'candidate', roles: ['Validator'], kind: 'input', origin: 'author' }];
  const packet = buildRoleContext({ inventory: await inventoryContext({ directory: f.root, sources }), role: 'Validator', session: 'fixture' });
  const handoff = buildContextHandoff({ packet, mission: { id: 'validate', prompt: 'Validate candidate', acceptance: ['Independent checks pass'], outputs: [] },
    candidate: { id: f.since, evidence: await snapshot(f.root, ['lib/input.mjs']) }, remainingWork: ['Run independent checks'], stoppingConditions: ['Refusal', 'Acceptance'],
    createdAt: iso(now - 1000), expiresAt: iso(now + 60000) });
  assert.equal(await verifyContextHandoff({ directory: f.root, packet, handoff, now: iso(now) }), true);
  const evidence = [{ id: 'failed', kind: 'test', result: 'fail', inputs: handoff.envelope.candidateEvidence,
    createdAt: iso(now - 1000), verifiedAt: iso(now), fingerprint: handoff.fingerprint }];
  const p = await plan(f.root, manifest(f, evidence), { now });
  assert.equal(p.evidence[0].status, 'affected');
  assert.equal(p.execution.executed.length, 0);
  assert.equal(acceptanceDecision({ criteria: [], candidate: f.since }).decision, 'awaiting-gates');
  const dir = path.join(f.root, '.aee/mission'), policy = defaultBudgetPolicy();
  for (const w of Object.values(policy.windows)) w.hardCeiling = w.ceiling + 5;
  const sample = used => ({ provider: 'codex', source: 'native', capturedAt: iso(now), windows: {
    fiveHour: { usedPercent: used, resetsAt: iso(now + 3600000) }, weekly: { usedPercent: used, resetsAt: iso(now + 86400000) } } });
  await begin(dir, { policy, baseline: sample(10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { gates: ['validator', 'reviewer'], now });
  assert.equal((await admit(dir, 'execution', { snapshot: sample(10), now })).admit, true);
  await assert.rejects(recordGate(dir, { role: 'validator', verdict: 'pass', candidate: f.since }), /freeze evidence is not-recorded/);
  const closure = await close(dir, { candidate: f.since, snapshot: null, now });
  assert.notEqual(closure.status, 'closed');
  assert.equal(closure.candidateChecks.status, 'not-recorded');
});

test('gate-view plans survive context delivery without exposing peer verdicts or waiving mandatory controls', async t => {
  const f = fixture(t), pin = [{ path: 'lib/input.mjs', sha256: sha(f.content) }];
  const make = result => ({ ...manifest(f, ['structural', 'security', 'gate', 'review'].map(kind => ({ id: kind, kind, result: ['gate', 'review'].includes(kind) ? result : 'pass', inputs: pin }))),
    acceptance: { gates: [{ role: 'reviewer', verdict: result, candidate: f.since }] }, executed: [{ activity: 'review', result }] });
  const pass = await plan(f.root, make('pass'), { gateView: true });
  const fail = await plan(f.root, make('fail'), { gateView: true });
  assert.deepEqual(pass, fail);
  assert.equal(pass.acceptance, undefined);
  assert.equal(pass.measurement.mandatory, 3);
  assert.equal(pass.activities.avoided.length, 0);
  mkdirSync(path.join(f.root, '.aee'));
  writeFileSync(path.join(f.root, '.aee/gate-plan.json'), JSON.stringify(pass));
  writeFileSync(path.join(f.root, '.aee/peer.json'), 'PRIVATE_PEER_VERDICT');
  const source = (id, file, kind) => ({ id, path: file, authority: 'mission', scope: 'integration', applicability: 'candidate', roles: ['Validator', 'Reviewer'], kind, origin: 'author' });
  const inventory = await inventoryContext({ directory: f.root, sources: [source('plan', '.aee/gate-plan.json', 'evidence'), source('peer', '.aee/peer.json', 'peer-verdict')] });
  for (const role of ['Validator', 'Reviewer']) {
    const packet = buildRoleContext({ inventory, role, session: 'fixture' });
    assert.deepEqual(packet.entries.map(e => e.id), ['plan']);
    const [retrieved] = await retrieveContext({ directory: f.root, packet, ids: ['plan'] });
    assert.deepEqual(JSON.parse(retrieved.content), pass);
    await assert.rejects(retrieveContext({ directory: f.root, packet, ids: ['peer'] }), /outside role packet/);
  }
});

test('consolidated registry retains G.4 commands and attributes evidence planning to G.3', () => {
  const registry = loadRegistry();
  assert.equal(registry.index.get('evidence.plan').owner, 'INT-09G.3');
  for (const id of ['governance.plan', 'governance.apply', 'governance.policy', 'governance.config']) assert.equal(registry.index.get(id).availability, 'implemented');
});
