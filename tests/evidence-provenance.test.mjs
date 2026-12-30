// INT-08D candidate binding, captured provenance and read-side record validation (synthetic only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { contentFingerprint, hookFingerprint, verifyBinding } from '../core/evidence-provenance.mjs';
import { begin, close, freeze, recordGate, status } from '../orchestration/native/mission.mjs';

const T0 = Date.parse('2026-12-26T20:00:00Z');
const at = minutes => new Date(T0 + minutes * 60000).toISOString();
const pass = [process.execPath, '-e', 'console.log("PASS")'];

async function repo() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-provenance-'));
  const git = (...args) => promisify(execFile)('git', ['-C', root, '-c', 'user.email=s@example.invalid', '-c', 'user.name=s', ...args]);
  await git('init', '-q', '-b', 'main'); await writeFile(path.join(root, 'a.md'), 'base\n');
  await writeFile(path.join(root, '.gitignore'), '.aee/\n');
  await git('add', '.'); await git('commit', '-q', '-m', 'base'); await git('checkout', '-q', '-b', 'feature');
  return { root, git };
}
async function mission(root) {
  const dir = path.join(root, '.aee', 'm'), reader = path.join(root, '.aee', 'reader.mjs'), snap = path.join(root, '.aee', 'snap.json');
  await mkdir(path.dirname(dir), { recursive: true });
  await writeFile(reader, "import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[2], 'utf8'));\n");
  await writeFile(snap, JSON.stringify({ provider: 'claude', source: 'native', capturedAt: at(0),
    windows: { fiveHour: { usedPercent: 20, resetsAt: at(300) }, weekly: { usedPercent: 5, resetsAt: at(10000) } } }));
  const policy = { deadline: at(60), timeReserveMs: { correction: 0, validation: 0, closure: 0 }, maxSnapshotAgeMs: 600000,
    correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 10, reserve: { correction: 2, validation: 2, closure: 1 } } } };
  await begin(dir, { policy, snapshotCommand: [process.execPath, reader, snap] }, { gates: ['reviewer'], now: T0 });
  return dir;
}

test('content fingerprint binds tracked and untracked files and excludes the mission state', async () => {
  const r = await repo();
  const first = await contentFingerprint(r.root, { exclude: ['.aee/m'] });
  await writeFile(path.join(r.root, 'new.md'), 'x\n');
  const added = await contentFingerprint(r.root, { exclude: ['.aee/m'] });
  assert.notEqual(added.sha256, first.sha256); assert.equal(added.files, first.files + 1);
  await mkdir(path.join(r.root, '.aee', 'm'), { recursive: true }); await writeFile(path.join(r.root, '.aee', 'm', 'x'), 'state');
  assert.equal((await contentFingerprint(r.root, { exclude: ['.aee/m'] })).sha256, added.sha256, 'ignored state is outside the scope');
});

test('hook fingerprint records only hashes and explicit absence', async () => {
  const r = await repo();
  assert.deepEqual((await hookFingerprint(r.root)).sources.map(s => s.status), ['absent', 'absent']);
  await mkdir(path.join(r.root, '.claude'));
  await writeFile(path.join(r.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { SECRET: 'synthetic' },
    hooks: { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: 'node /private/synthetic/hook.mjs' }] }] } }));
  await writeFile(path.join(r.root, '.claude', 'settings.json'), '{not json');
  const hooks = await hookFingerprint(r.root);
  assert.deepEqual(hooks.sources.map(s => s.status), ['invalid', 'present']);
  assert.match(hooks.sources[1].sha256, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(hooks), /synthetic|PreToolUse|SECRET/);
});

test('a non-commit candidate is bound to its frozen content: changes refuse a pass verdict and closure', async () => {
  const r = await repo();
  const dir = await mission(r.root);
  await writeFile(path.join(r.root, 'work.md'), 'candidate\n');
  const frozen = await freeze(dir, { candidate: 'wip-1', root: r.root, check: pass, now: T0 + 60000 });
  assert.equal(frozen.ready, true);
  assert.equal(frozen.provenance.binding.kind, 'worktree-content');
  assert.equal(frozen.provenance.baseline.ref, 'main'); assert.match(frozen.provenance.baseline.mergeBase, /^[a-f0-9]{40}$/);
  assert.deepEqual(frozen.provenance.flags, { admitValidation: true, check: 'custom' });
  assert.equal(frozen.provenance.evidence.structuralOutputSha256, frozen.structural.outputSha256);
  await writeFile(path.join(r.root, 'work.md'), 'edited after freeze\n');
  await assert.rejects(recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: 'wip-1' }), /content changed since freeze/);
  await recordGate(dir, { role: 'reviewer', verdict: 'fail', candidate: 'wip-1' });
  const changed = await close(dir, { candidate: 'wip-1', snapshot: null });
  assert.equal(changed.candidateChecks.binding.status, 'changed');
  assert.ok(changed.reasons.includes('candidate content changed since freeze'));
  await writeFile(path.join(r.root, 'work.md'), 'candidate\n');
  await recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: 'wip-1' });
  const closed = await close(dir, { candidate: 'wip-1', admitClosure: true, now: T0 + 120000 });
  assert.equal(closed.status, 'closed'); assert.equal(closed.candidateChecks.binding.status, 'verified');
});

test('commit candidates keep their immutable identity; non-Git roots fail with an actionable error', async () => {
  const r = await repo();
  const dir = await mission(r.root);
  const frozen = await freeze(dir, { root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  assert.deepEqual(frozen.provenance.binding, { kind: 'commit', commit: frozen.head });
  const plain = await mkdtemp(path.join(os.tmpdir(), 'aee-plain-'));
  await assert.rejects(freeze(dir, { candidate: 'x', root: plain, check: pass }), /requires a Git worktree/);
});

test('truncated or malformed mission records fail closed with file and line', async () => {
  const r = await repo();
  const dir = await mission(r.root);
  await freeze(dir, { candidate: 'c1', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  await appendFile(path.join(dir, 'gates.jsonl'), '{"type":"gate","role":"reviewer"');
  await assert.rejects(close(dir, { candidate: 'c1', snapshot: null }), /truncated record in gates\.jsonl line 1/);
  await writeFile(path.join(dir, 'gates.jsonl'), '{"type":"gate","role":"author","verdict":"pass","candidate":"c1"}\n');
  await assert.rejects(status(dir), /invalid record in gates\.jsonl line 1/);
  const before = await readFile(path.join(dir, 'candidates.jsonl'), 'utf8');
  await assert.rejects(recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: 'c1' }), /invalid record/);
  assert.equal(await readFile(path.join(dir, 'candidates.jsonl'), 'utf8'), before, 'valid records are preserved');
});

test('refreezing a label invalidates earlier verdicts; edits during the checks fail the freeze', async () => {
  const r = await repo();
  const dir = await mission(r.root);
  await writeFile(path.join(r.root, 'work.md'), 'reviewed\n');
  await freeze(dir, { candidate: 'wip-1', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  await recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: 'wip-1' });
  await writeFile(path.join(r.root, 'work.md'), 'unreviewed\n');
  await freeze(dir, { candidate: 'wip-1', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  const laundered = await close(dir, { candidate: 'wip-1', snapshot: null });
  assert.notEqual(laundered.status, 'closed');
  assert.deepEqual(laundered.gates, [{ role: 'reviewer', verdict: 'missing' }]);
  assert.ok(laundered.reasons.includes('verdicts before the latest freeze ignored: reviewer'));
  assert.doesNotMatch(await readFile(path.join(dir, 'candidates.jsonl'), 'utf8'), new RegExp(r.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no absolute root');
  const editing = [process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(path.join(r.root, 'work.md'))}, 'during\\n')`];
  const moved = await freeze(dir, { candidate: 'wip-2', root: r.root, check: editing, admitValidation: false, now: T0 + 60000 });
  assert.equal(moved.ready, false);
  assert.equal(moved.structural.summary, 'candidate content changed during freeze checks');
});

test('mutable Git candidate and baseline references are re-resolved before verdicts and closure', async () => {
  const r = await repo();
  const dir = await mission(r.root);
  await writeFile(path.join(r.root, 'work.md'), 'v1\n'); await r.git('add', '.'); await r.git('commit', '-q', '-m', 'v1');
  const frozen = await freeze(dir, { candidate: 'feature', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  assert.equal(frozen.provenance.binding.kind, 'commit');
  await writeFile(path.join(r.root, 'work.md'), 'unchecked\n'); await r.git('commit', '-qam', 'v2');
  await assert.rejects(recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: 'feature' }), /reference changed since freeze/);
  const moved = await close(dir, { candidate: 'feature', snapshot: null });
  assert.equal(moved.candidateChecks.binding.status, 'reference-changed');
  assert.ok(moved.reasons.includes('candidate reference changed since freeze'));
  // The immutable SHA stays valid until its baseline ref is rewritten.
  await r.git('checkout', '-q', 'HEAD~1');
  const sha = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  await freeze(dir, { candidate: sha, root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  await recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: sha });
  await r.git('branch', '-f', 'main', sha);
  await assert.rejects(recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate: sha }), /baseline changed since freeze/);
  assert.equal((await close(dir, { candidate: sha, snapshot: null })).candidateChecks.binding.status, 'baseline-changed');
});

test('raw structural check output is returned for diagnosis but never persisted', async () => {
  const r = await repo();
  const dir = await mission(r.root);
  const noisy = [process.execPath, '-e', 'console.log("SYNTHETIC_RAW_OUTPUT_MARKER"); process.exit(1)'];
  const result = await freeze(dir, { candidate: 'c1', root: r.root, check: noisy, admitValidation: false, now: T0 + 60000 });
  assert.match(result.structural.summary, /SYNTHETIC_RAW_OUTPUT_MARKER/);
  assert.equal(result.structural.reason, 'check-failed');
  const persisted = await readFile(path.join(dir, 'candidates.jsonl'), 'utf8');
  assert.doesNotMatch(persisted, /SYNTHETIC_RAW_OUTPUT_MARKER|"summary"/);
  assert.equal(JSON.parse(persisted).structural.outputSha256, result.structural.outputSha256);
});

// B9 residuals: commit identity alone does not bind the checked worktree bytes.
test('B9 commit gates and closure reject worktree drift concealed from Git status', async () => {
  const r = await repo(), dir = await mission(r.root);
  const candidate = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  await freeze(dir, { candidate, root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  await r.git('update-index', '--assume-unchanged', 'a.md');
  await writeFile(path.join(r.root, 'a.md'), 'concealed drift\n');
  assert.equal((await r.git('status', '--porcelain')).stdout.trim(), '');
  await assert.rejects(recordGate(dir, { role: 'reviewer', verdict: 'pass', candidate }), /content changed since freeze/);
  assert.equal((await close(dir, { candidate, snapshot: null })).candidateChecks.binding.status, 'changed');
});

test('B9 freeze rejects concealed commit drift before and during checks', async () => {
  const r = await repo(), dir = await mission(r.root);
  const candidate = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  await r.git('update-index', '--skip-worktree', 'a.md');
  await writeFile(path.join(r.root, 'a.md'), 'concealed\n');
  const first = await freeze(dir, { candidate, root: r.root, check: pass, admitValidation: false });
  assert.equal(first.ready, false);
  await writeFile(path.join(r.root, 'a.md'), 'base\n');
  const editing = [process.execPath, '-e', 'require("node:fs").writeFileSync("a.md", "during\\n")'];
  const second = await freeze(dir, { candidate, root: r.root, check: editing, admitValidation: false });
  assert.equal(second.ready, false);
});

test('B9 parent symlinks never fingerprint external file bytes; leaf targets stay bound', async () => {
  const r = await repo();
  await mkdir(path.join(r.root, 'nested'));
  await writeFile(path.join(r.root, 'nested', 'tracked'), 'inside');
  await r.git('add', 'nested'); await r.git('commit', '-qm', 'nested');
  const outside = await mkdtemp(path.join(os.tmpdir(), 'aee-outside-'));
  await writeFile(path.join(outside, 'tracked'), 'external one');
  await rm(path.join(r.root, 'nested'), { recursive: true });
  await symlink(outside, path.join(r.root, 'nested'));
  const first = await contentFingerprint(r.root);
  await writeFile(path.join(outside, 'tracked'), 'external two');
  assert.equal((await contentFingerprint(r.root)).sha256, first.sha256);
  await symlink('first', path.join(r.root, 'leaf'));
  const leaf = await contentFingerprint(r.root);
  await rm(path.join(r.root, 'leaf')); await symlink('second', path.join(r.root, 'leaf'));
  assert.notEqual((await contentFingerprint(r.root)).sha256, leaf.sha256);
});

test('B9 malformed binding hashes and kinds fail closed', async () => {
  const r = await repo();
  for (const binding of [{kind:'commit',commit:'invalid'}, {kind:'worktree-content',sha256:'bad'},
    {kind:'unknown',sha256:'0'.repeat(64)}, {kind:'commit',commit:'0'.repeat(40)},
    {kind:'worktree-content',sha256:[] }]) {
    assert.equal((await verifyBinding(binding, r.root, [])).status, 'unverifiable');
  }
});
