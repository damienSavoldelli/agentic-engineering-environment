// INT-09Z-FIN-P1: a test process never resolves the user's default AEE state directory (O3 incident: an
// unisolated suite enrolled synthetic missions into the owner's real account registry).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTempRoot } from './temp-root.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const trustedExec = path.join(repo, 'integrations/harnesses/trusted-exec.js');
const registry = path.join(repo, 'orchestration/native/account-registry.mjs');
const inside = (a, b) => a === b || a.startsWith(b + path.sep);

// Child Node process with an exact environment (no inherited AEE_STATE_DIR or NODE_TEST_CONTEXT unless given).
const probe = (env, code) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code],
  { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }));
const rootCode = `import { quarantineRoot } from ${JSON.stringify(trustedExec)};
console.log(JSON.stringify({ root: quarantineRoot(), exported: process.env.AEE_STATE_DIR ?? null }));`;

test('under the test runner, the default state root is a private repository directory, never the user state', () => {
  assert.ok(process.env.NODE_TEST_CONTEXT, 'run with node --test');
  const fakeHome = createTempRoot('aee-fin-p1-');
  try {
    const { root, exported } = probe({ HOME: fakeHome.root, NODE_TEST_CONTEXT: 'child-v8' }, rootCode);
    assert.ok(root && path.isAbsolute(root));
    assert.ok(inside(root, path.join(repo, '.aee', 'test-state')), root);
    assert.ok(!inside(root, fakeHome.root) && !inside(root, os.homedir() + '/.local'));
    assert.ok(!inside(root, '/tmp') && !inside(root, os.tmpdir()), 'outside sandbox-writable temporary roots (E-19)');
    assert.equal(statSync(root).mode & 0o777, 0o700);
    assert.equal(exported, root, 'exported so spawned children share it');
    assert.deepEqual(readdirSync(fakeHome.root), [], 'nothing written in the simulated home');
  } finally { fakeHome.cleanup(); }
});

test('children inherit the exported isolated root; the parent signal alone is enough', () => {
  const first = probe({ NODE_TEST_CONTEXT: 'child-v8' }, rootCode).root;
  const child = probe({ AEE_STATE_DIR: first }, rootCode);
  assert.equal(child.root, first);
  // A caller passing a custom environment without the signal is still isolated while the process runs under test.
  const code = `import { quarantineRoot } from ${JSON.stringify(trustedExec)};
console.log(JSON.stringify(quarantineRoot({ HOME: '/nonexistent' })));`;
  const custom = probe({ NODE_TEST_CONTEXT: 'child-v8' }, code);
  assert.ok(inside(custom, path.join(repo, '.aee', 'test-state')), custom);
  // An explicit process AEE_STATE_DIR is never overridden by a caller-supplied environment (FIN-P1 correction 1).
  const fakeHome = createTempRoot('aee-fin-p1-');
  try {
    const explicit = path.join(fakeHome.root, 'state');
    const both = `import { quarantineRoot } from ${JSON.stringify(trustedExec)};
const custom = quarantineRoot({ HOME: '/nonexistent' });
console.log(JSON.stringify({ custom, after: quarantineRoot(), exported: process.env.AEE_STATE_DIR }));`;
    assert.deepEqual(probe({ NODE_TEST_CONTEXT: 'child-v8', AEE_STATE_DIR: explicit }, both), { custom: explicit, after: explicit, exported: explicit });
  } finally { fakeHome.cleanup(); }
});

test('outside the test runner the resolution is unchanged; an explicit AEE_STATE_DIR always wins', () => {
  const fakeHome = createTempRoot('aee-fin-p1-');
  try {
    assert.equal(probe({ HOME: fakeHome.root }, rootCode).root, path.join(fakeHome.root, '.local', 'state', 'aee'));
    const explicit = path.join(fakeHome.root, 'state');
    assert.equal(probe({ HOME: fakeHome.root, NODE_TEST_CONTEXT: 'child-v8', AEE_STATE_DIR: explicit }, rootCode).root, explicit);
    assert.equal(probe({ NODE_TEST_CONTEXT: 'child-v8', AEE_STATE_DIR: 'relative' }, rootCode).root, null, 'relative refused');
  } finally { fakeHome.cleanup(); }
});

test('a simulated owner-activated registry in the default state is unreachable from a test process', () => {
  const fakeHome = createTempRoot('aee-fin-p1-');
  try {
    const quotas = path.join(fakeHome.root, '.local', 'state', 'aee', 'quotas');
    mkdirSync(quotas, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(quotas, 'accounts.json'), JSON.stringify({ version: 1, accounts: { claude: 'default', codex: 'default' } }), { mode: 0o600 });
    const code = `import { resolveAccount, quotasRoot } from ${JSON.stringify(registry)};
console.log(JSON.stringify({ claude: await resolveAccount('claude'), codex: await resolveAccount('codex'), root: quotasRoot() }));`;
    const underTest = probe({ HOME: fakeHome.root, NODE_TEST_CONTEXT: 'child-v8' }, code);
    assert.equal(underTest.claude, null);
    assert.equal(underTest.codex, null);
    assert.ok(!inside(underTest.root, fakeHome.root));
    assert.deepEqual(readdirSync(quotas), ['accounts.json'], 'the simulated real registry is untouched');
    // Control: the same configuration is active for a production process (no test runner).
    const production = probe({ HOME: fakeHome.root }, code);
    assert.equal(production.claude?.alias, 'default');
    assert.equal(production.root, quotas);
  } finally { fakeHome.cleanup(); }
});

// ---- INT-09Z-FIN-P1b ----
test('a test file run directly (no test runner) is covered; an explicit AEE_STATE_DIR still wins', () => {
  const fakeHome = createTempRoot('aee-fin-p1b-');
  try {
    const direct = path.join(repo, 'tests', 'state-root-direct.test.mjs');
    execFileSync(process.execPath, [direct], { env: { PATH: process.env.PATH, HOME: fakeHome.root }, encoding: 'utf8' });
    assert.deepEqual(readdirSync(fakeHome.root), [], 'nothing resolved or written in the simulated home');
    const explicit = path.join(fakeHome.root, 'state');
    execFileSync(process.execPath, [direct], { env: { PATH: process.env.PATH, HOME: fakeHome.root, AEE_STATE_DIR: explicit, AEE_STATE_DIR_EXPECTED_EXPLICIT: explicit }, encoding: 'utf8' });
    // A non-test entry point keeps the production resolution.
    assert.equal(probe({ HOME: fakeHome.root }, rootCode).root, path.join(fakeHome.root, '.local', 'state', 'aee'));
  } finally { fakeHome.cleanup(); }
});

test('clean-test-state removes only old private roots, dry run by default', async () => {
  const { plan } = await import('../scripts/clean-test-state.mjs');
  const tmp = createTempRoot('aee-fin-p1b-');
  try {
    const base = path.join(tmp.root, '.aee', 'test-state');
    mkdirSync(base, { recursive: true });
    const old = Date.now() / 1000 - 4 * 3600;
    for (const name of ['run-AAAAAA', 'run-BBBBBB', 'run-CCCCCC', 'keep-me', 'run-short']) {
      mkdirSync(path.join(base, name, 'quotas'), { recursive: true });
      writeFileSync(path.join(base, name, 'quotas', 'x'), 'x');
    }
    for (const name of ['run-AAAAAA', 'run-CCCCCC', 'keep-me', 'run-short']) for (const p of [path.join(base, name, 'quotas', 'x'), path.join(base, name, 'quotas'), path.join(base, name)]) utimesSync(p, old, old);
    const outside = path.join(tmp.root, 'outside'); mkdirSync(outside);
    symlinkSync(outside, path.join(base, 'run-LLLLLL'));
    const result = plan({ repo: tmp.root, minutes: 120, env: { AEE_STATE_DIR: path.join(base, 'run-CCCCCC') } });
    assert.deepEqual(result.removable, ['run-AAAAAA']);
    assert.deepEqual(Object.fromEntries(result.kept.map(k => [k.name, k.reason])),
      { 'keep-me': 'name', 'run-BBBBBB': 'recent', 'run-CCCCCC': 'current-state-dir', 'run-LLLLLL': 'not-directory', 'run-short': 'name' });
    assert.deepEqual(plan({ repo: tmp.root, minutes: 120, env: {}, uid: -1 }).removable, [], 'other owner kept');
    // CLI: dry run writes nothing; --yes removes exactly the planned entries.
    mkdirSync(path.join(tmp.root, 'scripts')); cpSync(path.join(repo, 'scripts', 'clean-test-state.mjs'), path.join(tmp.root, 'scripts', 'clean-test-state.mjs'));
    const cli = args => JSON.parse(execFileSync(process.execPath, [path.join(tmp.root, 'scripts', 'clean-test-state.mjs'), ...args], { env: { PATH: process.env.PATH }, encoding: 'utf8' }));
    assert.equal(cli([]).mode, 'dry-run');
    assert.equal(readdirSync(base).length, 6);
    const removed = cli(['--yes']);
    assert.deepEqual(removed.removable, ['run-AAAAAA', 'run-CCCCCC']);
    assert.deepEqual(readdirSync(base).sort(), ['keep-me', 'run-BBBBBB', 'run-LLLLLL', 'run-short']);
    assert.deepEqual(readdirSync(outside), [], 'symlink target untouched');
    // A symlinked .aee/test-state is refused.
    const other = createTempRoot('aee-fin-p1b-');
    try {
      mkdirSync(path.join(other.root, '.aee')); symlinkSync(base, path.join(other.root, '.aee', 'test-state'));
      assert.throws(() => plan({ repo: other.root, minutes: 0 }), /not a real directory/);
    } finally { other.cleanup(); }
  } finally { tmp.cleanup(); }
});

// ---- INT-09Z-FIN-P1b correction 1 ----
test('cleanup: canonical AEE_STATE_DIR (symlink alias), concurrent replacement and new activity keep the entry', async () => {
  const { plan, remove } = await import('../scripts/clean-test-state.mjs');
  const tmp = createTempRoot('aee-fin-p1b-');
  try {
    const base = path.join(tmp.root, '.aee', 'test-state');
    const old = Date.now() / 1000 - 4 * 3600;
    const make = name => { mkdirSync(path.join(base, name, 'q'), { recursive: true }); writeFileSync(path.join(base, name, 'q', 'x'), 'x');
      for (const p of [path.join(base, name, 'q', 'x'), path.join(base, name, 'q'), path.join(base, name)]) utimesSync(p, old, old); };
    for (const name of ['run-AAAAAA', 'run-BBBBBB', 'run-CCCCCC', 'run-DDDDDD']) make(name);
    const alias = path.join(tmp.root, 'alias'); symlinkSync(path.join(base, 'run-AAAAAA'), alias);
    const planned = plan({ repo: tmp.root, minutes: 120, env: { AEE_STATE_DIR: path.join(alias, 'nested') } });
    assert.deepEqual(planned.kept.find(k => k.name === 'run-AAAAAA')?.reason, 'current-state-dir', 'symlink alias recognized');
    assert.deepEqual(plan({ repo: tmp.root, minutes: 120, env: { AEE_STATE_DIR: 'relative' } }).removable, [], 'undecidable AEE_STATE_DIR: nothing removable');
    assert.deepEqual(planned.removable, ['run-BBBBBB', 'run-CCCCCC', 'run-DDDDDD']);
    const result = remove(planned, { minutes: 120, beforeRemove: name => {
      if (name === 'run-BBBBBB') { execFileSync('rm', ['-r', path.join(base, name)]); make(name); }  // replaced: new inode
      if (name === 'run-CCCCCC') writeFileSync(path.join(base, name, 'q', 'fresh'), 'y');              // active again
    } });
    assert.deepEqual(result.removed, ['run-DDDDDD']);
    assert.deepEqual(Object.fromEntries(result.skipped.map(s => [s.name, s.reason])), { 'run-BBBBBB': 'changed', 'run-CCCCCC': 'recent' });
    assert.deepEqual(readdirSync(base).sort(), ['run-AAAAAA', 'run-BBBBBB', 'run-CCCCCC'], 'nothing else removed, no aside residue');
  } finally { tmp.cleanup(); }
});

test('direct run detection follows the file system case (case-insensitive volumes)', () => {
  // Directory case variant (Node itself refuses an upper-case `.MJS` extension before any AEE code runs).
  const upper = path.join(repo, 'TESTS', 'state-root-direct.test.mjs');
  let caseInsensitive = false; try { statSync(upper); caseInsensitive = true; } catch { /* case-sensitive volume */ }
  if (!caseInsensitive) return;
  const fakeHome = createTempRoot('aee-fin-p1b-');
  try {
    execFileSync(process.execPath, [upper], { env: { PATH: process.env.PATH, HOME: fakeHome.root }, encoding: 'utf8' });
    assert.deepEqual(readdirSync(fakeHome.root), []);
  } finally { fakeHome.cleanup(); }
});

// ---- INT-09Z-FIN-P1c ----
test('cleanup: activity or replacement detected after the move puts the entry back intact; nothing is replaced', async () => {
  const { plan, remove } = await import('../scripts/clean-test-state.mjs');
  const tmp = createTempRoot('aee-fin-p1c-');
  try {
    const base = path.join(tmp.root, '.aee', 'test-state');
    const old = Date.now() / 1000 - 4 * 3600;
    const make = name => { mkdirSync(path.join(base, name, 'q'), { recursive: true }); writeFileSync(path.join(base, name, 'q', 'x'), name);
      for (const p of [path.join(base, name, 'q', 'x'), path.join(base, name, 'q'), path.join(base, name)]) utimesSync(p, old, old); };
    for (const name of ['run-AAAAAA', 'run-BBBBBB', 'run-CCCCCC']) make(name);
    const planned = plan({ repo: tmp.root, minutes: 120, env: {} });
    const result = remove(planned, { minutes: 120, afterMove: (name, aside) => {
      if (name === 'run-AAAAAA') writeFileSync(path.join(aside, 'q', 'fresh'), 'y');                    // activity after the move
      if (name === 'run-BBBBBB') { writeFileSync(path.join(aside, 'q', 'fresh'), 'y'); mkdirSync(path.join(base, name)); } // name re-created meanwhile
    } });
    assert.deepEqual(result.removed, ['run-CCCCCC']);
    const skipped = Object.fromEntries(result.skipped.map(s => [s.name, s]));
    assert.equal(skipped['run-AAAAAA'].reason, 'recent');
    assert.equal(readFileSync(path.join(base, 'run-AAAAAA', 'q', 'x'), 'utf8'), 'run-AAAAAA', 'put back intact at its name');
    assert.equal(skipped['run-BBBBBB'].reason, 'recent');
    assert.ok(skipped['run-BBBBBB'].keptAside, 'original name taken: kept aside, nothing replaced');
    assert.deepEqual(readdirSync(path.join(base, 'run-BBBBBB')), [], 'the re-created directory is untouched');
    assert.equal(readFileSync(path.join(base, skipped['run-BBBBBB'].keptAside, 'q', 'x'), 'utf8'), 'run-BBBBBB');
  } finally { tmp.cleanup(); }
});
