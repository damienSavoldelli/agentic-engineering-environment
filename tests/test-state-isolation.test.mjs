// INT-09Z-FIN-P1: a test process never resolves the user's default AEE state directory (O3 incident: an
// unisolated suite enrolled synthetic missions into the owner's real account registry).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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
