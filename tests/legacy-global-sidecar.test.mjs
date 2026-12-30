// INT-09Z-FIN-P2 (Z-24): legacy global sidecars (rc.1 `--global-harness`, no scope marker) are identified only at
// the harness's native configuration home, refused by project services, and can be adopted (marker only) and
// rolled back byte-exactly. Temporary roots only: CLAUDE_CONFIG_DIR / CODEX_HOME point at them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createTempRoot } from './temp-root.mjs';
import { isGlobalSidecar, legacyGlobalSidecar } from '../core/services/scope.mjs';
import { adoptionMarker, applyGlobalAdoption, planGlobalAdoption, readGlobalMarker, rollbackGlobalAdoption } from '../core/services/sidecar.mjs';
import { planConfigSet } from '../core/services/configuration.mjs';
import { registerProject } from '../core/services/project-apply.mjs';
import { acquireLock } from '../core/services/transaction.mjs';
import { planProjectLifecycle } from '../core/services/sidecar.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const lifecycle = (...args) => execFileSync(process.execPath, [join(repo, 'scripts/lifecycle.mjs'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Every entry under root: path, type, mode and content hash (byte-exact comparison). */
function snapshot(root) {
  const out = [];
  const walk = rel => {
    for (const name of readdirSync(join(root, rel)).sort()) {
      const p = rel ? join(rel, name) : name; const s = lstatSync(join(root, p));
      if (s.isDirectory()) { out.push([p, 'd', s.mode & 0o7777]); walk(p); }
      else out.push([p, 'f', s.mode & 0o7777, createHash('sha256').update(readFileSync(join(root, p))).digest('hex')]);
    }
  };
  walk('');
  return out;
}

function withNativeHomes(env, fn) {
  const saved = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  Object.assign(process.env, env);
  try { return fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

function legacyClaudeHome() {
  const tmp = createTempRoot('aee-fin-p2-');
  const home = join(tmp.root, 'claude');
  mkdirSync(home);
  // Native files and personal rules that must stay byte-identical.
  writeFileSync(join(home, 'settings.json'), '{"permissions":{"allow":["Bash(git status)"]}}\n', { mode: 0o600 });
  writeFileSync(join(home, 'CLAUDE.md'), '# personal rules\n');
  lifecycle('install', '--global-harness', 'claude-code', '--global-root', home);
  return { tmp, home, env: { CLAUDE_CONFIG_DIR: home } };
}

test('identification: only at the native configuration home, for the matching harness, without project state', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    assert.deepEqual(legacyGlobalSidecar(home, env)?.harness, 'claude-code');
    assert.equal(legacyGlobalSidecar(home, { CLAUDE_CONFIG_DIR: join(tmp.root, 'elsewhere') }), null, 'same content elsewhere: not inferred');
    assert.equal(legacyGlobalSidecar(home, { CODEX_HOME: home, CLAUDE_CONFIG_DIR: join(tmp.root, 'x') }), null, 'another harness home: not legacy for codex');
    assert.equal(legacyGlobalSidecar(home, { CLAUDE_CONFIG_DIR: 'relative' }), null);
    writeFileSync(join(home, '.aee', 'registrations.json'), '{}');
    assert.equal(legacyGlobalSidecar(home, env), null, 'project state: never classified global');
  } finally { tmp.cleanup(); }
});

test('project services refuse a legacy global sidecar exactly as a marked one', async () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const saved = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
    try {
      assert.equal(isGlobalSidecar(home), true);
      assert.equal(planConfigSet({ directory: home, changes: { telemetry: false } }).errors[0].code, 'global-sidecar');
      assert.equal((await registerProject({ directory: home, expected: 'x', confirmed: true })).errors[0].code, 'global-sidecar');
      assert.equal(acquireLock(join(home, '.aee'), 'test').result.errors[0].code, 'global-sidecar');
      for (const operation of ['update', 'remove']) assert.equal((await planProjectLifecycle({ directory: home, operation })).errors[0].code, 'global-sidecar', operation);
    } finally { if (saved.CLAUDE_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved.CLAUDE_CONFIG_DIR; }
    const before = snapshot(home);
    // Outside its native home the same sidecar is not inferred global (unchanged behaviour).
    withNativeHomes({ CLAUDE_CONFIG_DIR: join(tmp.root, 'other') }, () => assert.equal(isGlobalSidecar(home), false));
    assert.deepEqual(snapshot(home), before, 'refusals write nothing');
  } finally { tmp.cleanup(); }
});

test('adoption writes only the marker, is bound to plan and consent, and rolls back byte-exactly', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const before = snapshot(home);
    const plan = planGlobalAdoption({ harness: 'claude-code', root: home, env });
    assert.equal(plan.status, 'ready'); assert.deepEqual(plan.write, ['.aee/global-scope.json']); assert.deepEqual(plan.remove, []);
    assert.equal(planGlobalAdoption({ harness: 'codex', root: home, env }).errors[0].code, 'not-legacy-global');
    assert.equal(planGlobalAdoption({ harness: 'claude-code', root: home, env: { CLAUDE_CONFIG_DIR: tmp.root } }).errors[0].code, 'not-legacy-global');
    assert.equal(applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: plan.precondition }).errors[0].code, 'consent-required');
    assert.equal(applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: 'stale', consent: { harness: 'claude-code', root: home } }).errors[0].code, 'stale-plan');
    assert.deepEqual(snapshot(home), before, 'refused applies write nothing');
    const applied = applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: plan.precondition, consent: { harness: 'claude-code', root: plan.root } });
    assert.equal(applied.status, 'applied', JSON.stringify(applied.errors));
    const after = snapshot(home);
    assert.deepEqual(after.filter(e => e[0] !== '.aee/global-scope.json'), before, 'everything else byte- and mode-identical');
    assert.deepEqual(after.find(e => e[0] === '.aee/global-scope.json').slice(1, 3), ['f', 0o600]);
    assert.deepEqual(readGlobalMarker(join(home, '.aee')), { harness: 'claude-code' });
    assert.equal(planGlobalAdoption({ harness: 'claude-code', root: home, env }).errors[0].code, 'already-marked');
    withNativeHomes({ CLAUDE_CONFIG_DIR: join(tmp.root, 'other') }, () => assert.equal(isGlobalSidecar(home), true, 'marked: global wherever it is'));
    assert.equal(rollbackGlobalAdoption({ harness: 'claude-code', root: home, env }).errors[0].code, 'consent-required');
    const rolled = rollbackGlobalAdoption({ harness: 'claude-code', root: home, env, consent: { harness: 'claude-code', root: plan.root } });
    assert.equal(rolled.status, 'rolled-back');
    assert.deepEqual(snapshot(home), before, 'rollback restores the exact previous state');
    assert.match(lifecycle('status', '--global-harness', 'claude-code', '--global-root', home), /"changed": \[\]/, 'legacy form still manages it');
  } finally { tmp.cleanup(); }
});

test('rollback leaves a changed or canonical marker in place', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const marker = join(home, '.aee', 'global-scope.json');
    const consent = { harness: 'claude-code', root: planGlobalAdoption({ harness: 'claude-code', root: home, env }).root };
    writeFileSync(marker, JSON.stringify({ schemaVersion: 1, harness: 'claude-code' }) + '\n', { mode: 0o600 });
    assert.equal(rollbackGlobalAdoption({ harness: 'claude-code', root: home, env, consent }).errors[0].code, 'not-adopted', 'canonical marker kept');
    writeFileSync(marker, adoptionMarker('claude-code').toString().replace('}', ',"x":1}'));
    chmodSync(marker, 0o600);
    assert.equal(rollbackGlobalAdoption({ harness: 'claude-code', root: home, env, consent }).errors[0].code, 'not-adopted', 'edited marker kept');
    assert.ok(lstatSync(marker));
  } finally { tmp.cleanup(); }
});
