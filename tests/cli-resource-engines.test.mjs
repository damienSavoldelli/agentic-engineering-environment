// Z27: actual shipped dispatcher, adapters and C engines; disposable managed roots only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createTempRoot } from './temp-root.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runTransaction } from '../core/services/transaction.mjs';
import { listSnapshots, planRecovery, setPin } from '../core/services/recovery.mjs';
const repo = fileURLToPath(new URL('..', import.meta.url));
const registry = loadRegistry({ handlers: HANDLERS });
const sha = data => createHash('sha256').update(data).digest('hex');
function fixture(native = false) {
  const tmp = createTempRoot('aee-z27-engine-');
  execFileSync(process.execPath, [join(repo, 'scripts/lifecycle.mjs'), 'install', '--project', tmp.root], { stdio: 'pipe' });
  const path = native ? '.claude/agents/z27.md' : '.aee/z27-state.json';
  const done = runTransaction({ base: tmp.root, operation: 'z27-fixture', changes: [{ path, expected: 'absent', next: Buffer.from('managed fixture\n') }] });
  assert.equal(done.status, 'committed', JSON.stringify(done));
  return { ...tmp, path, id: done.transaction };
}
function snapshot(root) {
  const out = [];
  function walk(rel) {
    for (const name of readdirSync(join(root, rel)).sort()) {
      const p = join(rel, name), st = lstatSync(join(root, p));
      out.push([p, st.mode, st.isFile() ? sha(readFileSync(join(root, p))) : null]);
      if (st.isDirectory()) walk(p);
    }
  }
  walk(''); return out;
}
async function cli(root, argv, handlers = HANDLERS) {
  let out = '', prompts = 0;
  const code = await runCli(['--json', ...argv], { cwd: root, registry, handlers,
    io: { stdout: s => { out += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false,
      confirm: async () => { prompts++; return true; } } });
  return { code, result: JSON.parse(out), prompts };
}
function interrupt(f) {
  const path = join(f.root, '.aee/transactions', f.id, 'journal.json');
  const j = JSON.parse(readFileSync(path)); j.state = 'applying'; writeFileSync(path, JSON.stringify(j));
}
const select = native => native ? ['--harness', 'claude-code', '--scope', 'project'] : [];
const recover = (id, action, extra = []) => ['project', 'recover', '--transaction', id, '--action', action, ...extra];
const rollback = (id, extra = []) => ['config', 'rollback', '--to', id, ...extra];

for (const native of [false, true]) test(`wired rollback ${native ? 'native' : 'AEE'}: exact selection, consent, expected, dry-run, cross-project`, async () => {
  const f = fixture(native), other = fixture();
  try {
    const before = snapshot(f.root);
    for (const args of [rollback(f.id), rollback(f.id, [...select(native), '--expected', 'b'.repeat(64), '--yes']),
      rollback(f.id, native ? ['--harness', 'codex', '--scope', 'project', '--yes'] : ['--harness', 'claude-code', '--scope', 'project', '--yes'])]) {
      assert.notEqual((await cli(f.root, args)).code, 0); assert.deepEqual(snapshot(f.root), before);
    }
    assert.notEqual((await cli(other.root, rollback(f.id, ['--yes']))).code, 0);
    const dry = await cli(f.root, rollback(f.id, [...select(native), '--dry-run', ...(native ? ['--yes'] : [])]));
    assert.equal(dry.code, 0, JSON.stringify(dry)); assert.deepEqual(snapshot(f.root), before); assert.equal(dry.prompts, 0);
    const applied = await cli(f.root, rollback(f.id, [...select(native), '--yes']));
    assert.equal(applied.code, 0, JSON.stringify(applied)); assert.equal(applied.result.data.status, 'rolled-back');
    assert.equal(lstatSync(join(f.root, f.path), { throwIfNoEntry: false }), undefined);
  } finally { f.cleanup(); other.cleanup(); }
});

for (const native of [false, true]) for (const action of ['accept', 'revert']) test(`wired recovery ${native ? 'native' : 'AEE'} ${action}: real plan and journal`, async () => {
  const f = fixture(native), other = fixture();
  try {
    interrupt(f); const before = snapshot(f.root);
    assert.equal(planRecovery({ directory: f.root, transaction: f.id }).status, 'ready');
    for (const args of [recover(f.id, action), recover(f.id, action, [...select(native), '--yes', '--expected', 'b'.repeat(64)])]) {
      assert.notEqual((await cli(f.root, args)).code, 0); assert.deepEqual(snapshot(f.root), before);
    }
    assert.notEqual((await cli(other.root, recover(f.id, action, ['--yes']))).code, 0);
    if (native) {
      for (const selection of [[], ['--harness', 'codex', '--scope', 'project'], ['--harness', 'claude-code', '--scope', 'local']]) {
        assert.notEqual((await cli(f.root, recover(f.id, action, [...selection, '--yes']))).code, 0);
        assert.deepEqual(snapshot(f.root), before);
      }
    }
    const dry = await cli(f.root, recover(f.id, action, [...select(native), '--dry-run', ...(native ? ['--yes'] : [])]));
    assert.equal(dry.code, 0, JSON.stringify(dry)); assert.deepEqual(snapshot(f.root), before);
    const applied = await cli(f.root, recover(f.id, action, [...select(native), '--yes']));
    assert.equal(applied.code, 0, JSON.stringify(applied)); assert.equal(applied.result.data.transaction, f.id);
    const journal = JSON.parse(readFileSync(join(f.root, '.aee/transactions', f.id, 'journal.json')));
    assert.equal(journal.state, action === 'accept' ? 'recovered-accepted' : 'recovered-reverted');
  } finally { f.cleanup(); other.cleanup(); }
});

test('wired unpin: exact resource, dry-run, cross-project, retained recovery evidence', async () => {
  const f = fixture(), other = fixture();
  try {
    interrupt(f);
    assert.equal((await cli(f.root, recover(f.id, 'accept', ['--yes']))).code, 0);
    assert.equal(setPin({ directory: f.root, transaction: f.id, pinned: true, confirmed: true }).status, 'pinned');
    const before = snapshot(f.root);
    assert.notEqual((await cli(f.root, ['config', 'snapshots', 'unpin', f.id])).code, 0);
    assert.notEqual((await cli(other.root, ['config', 'snapshots', 'unpin', f.id, '--yes'])).code, 0);
    assert.notEqual((await cli(f.root, ['config', 'snapshots', 'unpin', other.id, '--yes'])).code, 0);
    const dry = await cli(f.root, ['config', 'snapshots', 'unpin', f.id, '--dry-run']);
    assert.equal(dry.code, 0, JSON.stringify(dry)); assert.equal(dry.result.data.protectedAfter, true); assert.deepEqual(snapshot(f.root), before);
    const done = await cli(f.root, ['config', 'snapshots', 'unpin', f.id, '--yes']);
    assert.equal(done.code, 0, JSON.stringify(done)); assert.equal(done.result.data.transaction, f.id);
    const entry = listSnapshots({ directory: f.root }).snapshots.find(s => s.id === f.id);
    assert.equal(entry.protected, true); assert.ok(entry.reasons.includes('evidence')); assert.ok(!entry.reasons.includes('pinned'));
  } finally { f.cleanup(); other.cleanup(); }
});

test('wired recovery and rollback retain missing metadata and drift without mutation', async () => {
  for (const kind of ['missing', 'invalid', 'drift']) {
    const f = fixture();
    try {
      interrupt(f);
      const jp = join(f.root, '.aee/transactions', f.id, 'journal.json');
      if (kind === 'missing') { const { unlinkSync } = await import('node:fs'); unlinkSync(jp); }
      if (kind === 'invalid') writeFileSync(jp, JSON.stringify({ schemaVersion: 1, state: 'applying' }));
      if (kind === 'drift') writeFileSync(join(f.root, f.path), 'owner edit');
      const before = snapshot(f.root);
      for (const args of [recover(f.id, 'revert', ['--yes']), rollback(f.id, ['--yes'])]) {
        const r = await cli(f.root, args); assert.notEqual(r.code, 0, JSON.stringify(r)); assert.deepEqual(snapshot(f.root), before);
      }
    } finally { f.cleanup(); }
  }
});


test('wired engine rejects drift introduced after planning and before apply', async () => {
  for (const command of ['project.recover', 'config.rollback']) {
    const f = fixture();
    try {
      if (command === 'project.recover') interrupt(f);
      const original = HANDLERS[command];
      const handlers = { ...HANDLERS, [command]: { ...original, run(request, context) {
        // Both actual handlers synchronously inspect the C plan before their first
        // await. This microtask changes the target at that await boundary.
        queueMicrotask(() => writeFileSync(join(f.root, f.path), 'concurrent owner edit'));
        return original.run(request, context);
      } } };
      const args = command === 'project.recover' ? recover(f.id, 'revert', ['--yes']) : rollback(f.id, ['--yes']);
      const beforeJournal = readFileSync(join(f.root, '.aee/transactions', f.id, 'journal.json'));
      const r = await cli(f.root, args, handlers);
      assert.notEqual(r.code, 0, JSON.stringify(r));
      assert.ok(r.result.data.errors.some(e => e.code === 'drifted'), JSON.stringify(r));
      assert.equal(readFileSync(join(f.root, f.path), 'utf8'), 'concurrent owner edit');
      assert.deepEqual(readFileSync(join(f.root, '.aee/transactions', f.id, 'journal.json')), beforeJournal);
    } finally { f.cleanup(); }
  }
});
