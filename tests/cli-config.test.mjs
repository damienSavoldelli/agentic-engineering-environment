// INT-09C.6D2 configuration, snapshots, rollback and rules through the canonical CLI,
// plus the C.6D1 carry-forward scope safeguards. Isolated fixtures built with the rc.1
// lifecycle; no real installation, provider or owner configuration is touched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c6d2-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const handlers = createHandlers({ home: fresh(), env: {} });
const registry = loadRegistry({ handlers });
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const sha = data => createHash('sha256').update(data).digest('hex');
const write = (dir, rel, data) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data); };
const config = p => JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8'));

async function cli(argv, { cwd }) {
  let stdout = '';
  const code = await runCli(['--json', ...argv], { registry, handlers, env: {}, cwd, graceMs: 200, killMs: 500,
    io: { stdout: s => { stdout += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
  const lines = stdout.trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1, stdout);
  return { code, envelope: JSON.parse(lines[0]) };
}
function tree(dir) {
  const out = {};
  const walk = (p, rel) => {
    const s = lstatSync(p);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? sha(readFileSync(p)) : ''];
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}

test('config set applies explicit keys through the rc.1 writer; diff shows provenance read-only (C6D2-01, C6D2-02, C6D2-03)', async () => {
  const p = installed();
  write(p, 'notes.md', 'user');
  assert.equal((await cli(['config', 'set', 'mode', 'native'], { cwd: p })).code, 3, 'confirmation required');
  assert.equal((await cli(['config', 'set', 'mode', 'auto', '--yes'], { cwd: p })).code, 2, 'schema validated before any write');
  assert.equal((await cli(['config', 'set', 'model', 'x', '--yes'], { cwd: p })).code, 2);
  const historyBefore = readdirSync(join(p, '.aee/history')).length;
  const set = await cli(['config', 'set', 'mode', 'native', '--yes'], { cwd: p });
  assert.deepEqual([set.code, set.envelope.data.status], [0, 'applied']);
  assert.deepEqual([config(p).mode, config(p).rtk, config(p).harness], ['native', false, 'both'], 'unrelated keys unchanged');
  assert.equal(readdirSync(join(p, '.aee/history')).length, historyBefore + 1, 'rc.1 history snapshot kept');
  assert.equal(readFileSync(join(p, 'notes.md'), 'utf8'), 'user');
  assert.equal((await cli(['config', 'set', 'mode', 'native', '--yes'], { cwd: p })).envelope.data.status, 'unchanged');
  const before = tree(BASE);
  const diff = await cli(['config', 'diff'], { cwd: p });
  assert.equal(tree(BASE), before, 'diff is read-only');
  assert.deepEqual(diff.envelope.data.differences.map(d => [d.key, d.default, d.project, d.source]), [['mode', 'direct', 'native', 'project']]);
  const manifest = JSON.parse(readFileSync(join(p, '.aee/manifest.json'), 'utf8'));
  write(p, '.aee/kit/README.md', 'older');
  manifest.files['kit/README.md'] = sha('older');
  write(p, '.aee/manifest.json', JSON.stringify(manifest));
  assert.equal((await cli(['config', 'set', 'rtk', 'true', '--yes'], { cwd: p })).code, 4, 'never carries a silent kit update');
});

test('single-key rollback restores one key from a verified lifecycle snapshot (C6D2-07, C6D2-08)', async () => {
  const p = installed();
  await cli(['config', 'set', 'rtk', 'true', '--yes'], { cwd: p });
  await cli(['config', 'set', 'mode', 'native', '--yes'], { cwd: p });
  const history = join(p, '.aee/history');
  const target = readdirSync(history).find(id => existsSync(join(history, id, 'config.json')) && JSON.parse(readFileSync(join(history, id, 'config.json'), 'utf8')).rtk === false);
  assert.ok(target);
  const listed = await cli(['config', 'snapshots', 'list'], { cwd: p });
  assert.ok(listed.envelope.data.lifecycleHistory.some(h => h.id === target && h.integrity === 'verified'));
  const dry = await cli(['config', 'rollback', '--key', 'rtk', '--to', target, '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.diff], [0, [{ key: 'rtk', before: true, after: false }]]);
  const done = await cli(['config', 'rollback', '--key', 'rtk', '--to', target, '--yes'], { cwd: p });
  assert.deepEqual([done.code, done.envelope.data.status], [0, 'applied']);
  assert.deepEqual([config(p).rtk, config(p).mode], [false, 'native'], 'only the named key rolled back');
  assert.equal((await cli(['config', 'rollback', '--key', 'retention.keep', '--to', target, '--yes'], { cwd: p })).code, 2);
  assert.equal((await cli(['config', 'rollback', '--key', 'rtk', '--to', 'snapshot-nope', '--yes'], { cwd: p })).code, 5);
  write(p, `.aee/history/${target}/config.json`, JSON.stringify({ ...config(p), rtk: true }));
  assert.equal((await cli(['config', 'rollback', '--key', 'rtk', '--to', target, '--yes'], { cwd: p })).code, 4, 'tampered snapshot refused');
  assert.equal((await cli(['config', 'rollback', '--to', target, '--yes'], { cwd: p })).code, 3, 'whole lifecycle snapshots go through project rollback');
});

test('transaction rollback by id keeps its safeguards; native rollback needs exact consent (C6D2-07, C6D3-09)', async () => {
  const p = installed();
  write(p, 'CLAUDE.md', 'original\n');
  const backup = (await cli(['rules', 'backup', '--scope', 'project'], { cwd: p })).envelope.data.snapshot;
  write(p, 'CLAUDE.md', 'changed\n');
  const restore = await cli(['rules', 'restore', backup, '--scope', 'project', '--yes'], { cwd: p });
  const tx = restore.envelope.data.transaction;
  assert.equal(readFileSync(join(p, 'CLAUDE.md'), 'utf8'), 'original\n');
  const before = tree(BASE);
  assert.equal((await cli(['config', 'rollback', '--to', tx, '--dry-run'], { cwd: p })).envelope.data.status, 'ready');
  assert.equal(tree(BASE), before);
  const rolled = await cli(['config', 'rollback', '--to', tx, '--yes'], { cwd: p });
  assert.deepEqual([rolled.code, rolled.envelope.data.status], [0, 'rolled-back']);
  assert.equal(readFileSync(join(p, 'CLAUDE.md'), 'utf8'), 'changed\n', 'user content restored from the journal backup');
  assert.equal((await cli(['config', 'rollback', '--to', tx, '--yes'], { cwd: p })).envelope.data.status, 'unchanged');
  const profile = await cli(['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  // INT-09C.6D3: the shared D2.2 contract requires explicit harness and scope for native files.
  const native = await cli(['config', 'rollback', '--to', profile.envelope.data.transaction, '--yes'], { cwd: p });
  assert.notEqual(native.code, 0);
  assert.ok(existsSync(join(p, '.claude/agents/aee-executor.md')));
  const consented = await cli(['config', 'rollback', '--to', profile.envelope.data.transaction, '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.deepEqual([consented.code, consented.envelope.data.status], [0, 'rolled-back']);
});

test('snapshots: inventory, pin and prune keep protection and the recorded-apply precondition (C6D2-04, C6D2-05, C6D2-06)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  for (const op of ['register', 'remove', 'register', 'remove']) await cli(['harness', 'hook', op, 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  const before = tree(BASE);
  const list = await cli(['config', 'snapshots', 'list'], { cwd: p });
  assert.equal(tree(BASE), before);
  const ids = list.envelope.data.transactions.map(t => t.id);
  assert.equal(ids.length, 4);
  assert.equal(list.envelope.data.retention.keep, 5);
  assert.equal((await cli(['config', 'snapshots', 'pin', ids[0]], { cwd: p })).code, 3, 'confirmation required');
  assert.equal((await cli(['config', 'snapshots', 'pin', ids[0], '--yes'], { cwd: p })).envelope.data.status, 'pinned');
  await cli(['config', 'set', 'retention.keep', '1', '--yes'], { cwd: p });
  const plan = await cli(['config', 'snapshots', 'prune', '--dry-run'], { cwd: p });
  assert.deepEqual(plan.envelope.data.prune, [ids[1], ids[2]], 'pinned kept; newest unprotected kept');
  const pruned = await cli(['config', 'snapshots', 'prune', '--yes'], { cwd: p });
  assert.deepEqual(pruned.envelope.data.pruned, [ids[1], ids[2]]);
  // Precondition: the newest journal must be a committed apply.
  await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  await cli(['harness', 'hook', 'remove', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  const newest = (await cli(['config', 'snapshots', 'list'], { cwd: p })).envelope.data.transactions.at(-1).id;
  const newestJournal = join(p, `.aee/transactions/${newest}/journal.json`);
  writeFileSync(newestJournal, JSON.stringify({ ...JSON.parse(readFileSync(newestJournal, 'utf8')), state: 'rolled-back' }));
  assert.equal((await cli(['config', 'snapshots', 'prune', '--dry-run'], { cwd: p })).envelope.data.status, 'ready', 'something would be pruned');
  const refused = await cli(['config', 'snapshots', 'prune', '--yes'], { cwd: p });
  assert.deepEqual([refused.code, refused.envelope.error.details.code], [3, 'apply-not-recorded']);
  assert.ok(existsSync(join(p, `.aee/transactions/${ids[0]}`)), 'pinned snapshot never pruned');
  assert.ok(existsSync(join(p, '.aee/history')), 'rc.1 history never pruned');
});

test('rules diff and propose never modify user instructions (C6D2-10, C6D2-11)', async () => {
  const p = installed();
  write(p, 'CLAUDE.md', 'User rules.\n');
  const snapshot = (await cli(['rules', 'backup', '--scope', 'project'], { cwd: p })).envelope.data.snapshot;
  write(p, 'CLAUDE.md', 'User rules, edited.\n');
  const diff = await cli(['rules', 'diff', snapshot], { cwd: p });
  assert.equal(diff.envelope.data.files.find(f => f.path === 'CLAUDE.md').status, 'changed');
  const content = join(fresh(), 'section.md');
  writeFileSync(content, 'Use AEE missions.\n');
  const before = tree(BASE);
  const dry = await cli(['rules', 'propose', 'claude-code:project:CLAUDE.md', 'aee-policy', '--file', content, '--scope', 'project', '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.action], [0, 'insert']);
  assert.equal(tree(BASE), before, 'dry run writes nothing');
  const proposed = await cli(['rules', 'propose', 'claude-code:project:CLAUDE.md', 'aee-policy', '--file', content, '--scope', 'project'], { cwd: p });
  assert.equal(proposed.envelope.data.status, 'proposed');
  assert.equal(readFileSync(join(p, 'CLAUDE.md'), 'utf8'), 'User rules, edited.\n', 'a proposal never edits the rule file');
  assert.equal((await cli(['rules', 'propose', 'claude-code:project:CLAUDE.md', 'aee-policy', '--file', content, '--scope', 'project', '--output', 'x'], { cwd: p })).code, 2);
  assert.equal((await cli(['rules', 'diff', '../x'], { cwd: p })).code, 4);
});

test('scope safeguards: invalid sidecars, unmarked roots and marked global roots (C6D2-12, C6D2-13, C6D2-14)', async () => {
  const cwd = fresh();
  const fileRoot = fresh();
  writeFileSync(join(fileRoot, '.aee'), 'not a directory');
  const bad = await cli(['harness', 'install', 'codex', '--root', fileRoot, '--yes'], { cwd });
  assert.deepEqual([bad.code, bad.envelope.error.details.code], [4, 'root-sidecar-invalid']);
  assert.doesNotMatch(JSON.stringify(bad.envelope), /ENOTDIR/, 'no raw filesystem error');
  const project = installed();
  const unmarked = await cli(['harness', 'update', 'claude-code', '--root', project, '--yes'], { cwd });
  assert.equal(unmarked.code, 4, 'a project without C state is never treated as a global sidecar');
  const legacyRoot = fresh();
  lifecycle('install', '--global-harness', 'codex', '--global-root', legacyRoot);
  const legacy = await cli(['harness', 'remove', 'codex', '--root', legacyRoot, '--yes'], { cwd });
  assert.deepEqual([legacy.code, legacy.envelope.error.details.code], [4, 'scope-unverified']);
  assert.match(legacy.envelope.error.message, /legacy form/);
  assert.match(lifecycle('status', '--global-harness', 'codex', '--global-root', legacyRoot), /"changed": \[\]/, 'legacy global sidecar untouched; legacy form still works');
  const root = fresh();
  assert.equal((await cli(['harness', 'install', 'codex', '--root', root, '--yes'], { cwd })).code, 0);
  assert.ok(existsSync(join(root, '.aee/global-scope.json')));
  assert.equal((await cli(['harness', 'update', 'codex', '--root', root, '--yes'], { cwd })).code, 0, 'marked global sidecar is managed canonically');
  assert.equal((await cli(['project', 'update', '--yes'], { cwd: root })).code, 4, 'project commands refuse a global sidecar');
  assert.equal((await cli(['project', 'init', '--yes'], { cwd: root })).code, 4);
  // Correction: no project-side writer modifies a marked global root (central lock guard).
  const rootTree = tree(root);
  for (const argv of [['config', 'set', 'mode', 'native', '--yes'], ['config', 'set', 'retention.keep', '3', '--yes'], ['config', 'set', 'harness', 'both', '--dry-run'],
    ['integration', 'enable', 'rtk', '--yes'], ['rules', 'backup', '--scope', 'project'],
    ['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'],
    ['agent', 'profile', 'register', 'executor', '--harness', 'claude-code', '--scope', 'project', '--yes'], ['project', 'rollback', '--yes']]) {
    const r = await cli(argv, { cwd: root });
    assert.equal(r.code, 4, argv.join(' '));
    assert.match(JSON.stringify(r.envelope.error), /global-sidecar|global harness sidecar/, argv.join(' '));
  }
  assert.equal(tree(root), rootTree, 'global sidecar untouched by project commands');
  assert.equal((await cli(['harness', 'update', 'codex', '--root', root, '--yes'], { cwd })).code, 0, 'still manageable canonically');
});

test('correction regressions: history chronology, incompatible snapshots, id validation, scope (C6D2-04, C6D2-08, C6D2-12)', async () => {
  const p = installed();
  await cli(['config', 'set', 'rtk', 'true', '--yes'], { cwd: p });
  await cli(['config', 'set', 'mode', 'native', '--yes'], { cwd: p });
  const history = (await cli(['config', 'snapshots', 'list'], { cwd: p })).envelope.data.lifecycleHistory;
  assert.deepEqual(history.map(h => h.createdAt), [...history.map(h => h.createdAt)].sort(), 'chronological');
  assert.equal(history.filter(h => h.previous).length, 1, 'previous pointer shown');
  const id = history.find(h => h.hasConfig).id;
  const snapDir = join(p, '.aee/history', id);
  const bad = { ...JSON.parse(readFileSync(join(snapDir, 'config.json'), 'utf8')), mode: 'retired' };
  writeFileSync(join(snapDir, 'config.json'), JSON.stringify(bad));
  const m = JSON.parse(readFileSync(join(snapDir, 'manifest.json'), 'utf8'));
  m.files['config.json'] = sha(JSON.stringify(bad));
  writeFileSync(join(snapDir, 'manifest.json'), JSON.stringify(m));
  const incompatible = await cli(['config', 'rollback', '--key', 'mode', '--to', id, '--yes'], { cwd: p });
  assert.deepEqual([incompatible.code, incompatible.envelope.error.details.code], [4, 'snapshot-incompatible'], 'intact hashes but invalid config is incompatible, not tampered');
  assert.equal((await cli(['config', 'rollback', '--key', 'mode', '--to', '../x', '--yes'], { cwd: p })).code, 2, 'malformed id is a usage error');
  assert.equal((await cli(['config', 'snapshots', 'pin', 'bogus', '--dry-run'], { cwd: p })).code, 2, 'pin dry run validates the id');
  assert.equal((await cli(['rules', 'diff', 'x-1', '--scope', 'global', '--root', fresh()], { cwd: p })).code, 3, 'rules diff is project scope only');
});
