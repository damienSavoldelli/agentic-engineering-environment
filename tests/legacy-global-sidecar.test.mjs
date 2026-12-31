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
import { runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { isGlobalSidecar, legacyGlobalSidecar, PROJECT_STATE } from '../core/services/scope.mjs';
import { adoptionMarker, applyGlobalAdoption, planGlobalAdoption, readGlobalMarker, rollbackGlobalAdoption } from '../core/services/sidecar.mjs';
import { planRecovery, planRollback, setPin } from '../core/services/recovery.mjs';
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

test('identification: native configuration home and harness match; mixed project state remains ambiguous', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    assert.deepEqual(legacyGlobalSidecar(home, env)?.harness, 'claude-code');
    assert.equal(legacyGlobalSidecar(home, { CLAUDE_CONFIG_DIR: join(tmp.root, 'elsewhere') }), null, 'same content elsewhere: not inferred');
    assert.equal(legacyGlobalSidecar(home, { CODEX_HOME: home, CLAUDE_CONFIG_DIR: join(tmp.root, 'x') }), null, 'another harness home: not legacy for codex');
    assert.equal(legacyGlobalSidecar(home, { CLAUDE_CONFIG_DIR: 'relative' }), null);
    writeFileSync(join(home, '.aee', 'registrations.json'), '{}');
    assert.deepEqual(legacyGlobalSidecar(home, env)?.projectState, ['registrations.json'], 'mixed native-home state remains protected and explicit');
    assert.equal(isGlobalSidecar(home, env), true);
    assert.equal(planGlobalAdoption({ harness: 'claude-code', root: home, env }).errors[0].code, 'scope-ambiguous');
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

// ---- INT-09Z-FIN-P2b ----
import { planProjectRegistration } from '../core/services/project.mjs';
import { createHash as hash2 } from 'node:crypto';

test('registration plan refuses a legacy home through the caller predicate (environment-free module)', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    assert.equal(planProjectRegistration({ directory: home, isGlobal: dir => isGlobalSidecar(dir, env) }).errors[0].code, 'global-sidecar');
    assert.notEqual(planProjectRegistration({ directory: home }).errors?.[0]?.code, 'global-sidecar', 'default predicate: marker only');
  } finally { tmp.cleanup(); }
});

test('adoption never absorbs a concurrent change between plan and write', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const consent = { harness: 'claude-code', root: planGlobalAdoption({ harness: 'claude-code', root: home, env }).root };
    const marker = join(home, '.aee', 'global-scope.json');
    // A marker appearing after the final re-plan is never replaced.
    let plan = planGlobalAdoption({ harness: 'claude-code', root: home, env });
    const foreign = '{"schemaVersion":1,"harness":"claude-code"}\n';
    let r = applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: plan.precondition, consent, beforeWrite: () => writeFileSync(marker, foreign, { mode: 0o600 }) });
    assert.equal(r.errors[0].code, 'concurrent-change');
    assert.equal(readFileSync(marker, 'utf8'), foreign, 'foreign marker untouched');
    assert.equal(rollbackGlobalAdoption({ harness: 'claude-code', root: home, env, consent }).errors[0].code, 'not-adopted');
    execFileSync('rm', [marker]);
    // A sidecar change at write time fails the apply and removes only our own marker.
    const before = snapshot(home);
    plan = planGlobalAdoption({ harness: 'claude-code', root: home, env });
    r = applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: plan.precondition, consent, beforeWrite: () => writeFileSync(join(home, '.aee', 'config.json'), readFileSync(join(home, '.aee', 'config.json'), 'utf8') + ' ') });
    assert.equal(r.errors[0].code, 'concurrent-change');
    assert.equal(lstatSync(marker, { throwIfNoEntry: false }), undefined, 'own marker removed');
    assert.notDeepEqual(snapshot(home), before, 'the concurrent edit itself is kept, not reverted');
    assert.equal(readdirSync(join(home, '.aee')).filter(n => n.endsWith('.tmp')).length, 0, 'no temporary residue');
  } finally { tmp.cleanup(); }
});

test('marker, plan and rollback agree on the exact marker bytes', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const plan = planGlobalAdoption({ harness: 'claude-code', root: home, env });
    assert.equal(plan.marker, hash2('sha256').update(adoptionMarker('claude-code')).digest('hex'));
    const consent = { harness: 'claude-code', root: plan.root };
    assert.equal(applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: plan.precondition, consent }).status, 'applied');
    assert.equal(hash2('sha256').update(readFileSync(join(home, '.aee', 'global-scope.json'))).digest('hex'), plan.marker);
    assert.equal(rollbackGlobalAdoption({ harness: 'codex', root: home, env, consent: { harness: 'codex', root: plan.root } }).errors[0].code, 'not-adopted', 'other harness bytes differ');
    assert.equal(rollbackGlobalAdoption({ harness: 'claude-code', root: home, env, consent }).status, 'rolled-back');
  } finally { tmp.cleanup(); }
});

test('CLI harness adopt / unadopt: dry run writes nothing, --yes applies, rollback is exact', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const aee = args => {
      try { return { code: 0, out: JSON.parse(execFileSync(process.execPath, [join(repo, 'cli/aee.mjs'), ...args, '--json'], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) }; }
      catch (error) { return { code: error.status, out: JSON.parse(error.stdout) }; }
    };
    const before = snapshot(home);
    const dry = aee(['harness', 'adopt', 'claude-code', '--root', home, '--dry-run']);
    assert.equal(dry.code, 0, JSON.stringify(dry.out)); assert.equal(dry.out.data.status, 'ready');
    assert.deepEqual(snapshot(home), before, 'dry run writes nothing');
    const applied = aee(['harness', 'adopt', 'claude-code', '--root', home, '--yes']);
    assert.equal(applied.code, 0, JSON.stringify(applied.out)); assert.equal(applied.out.data.status, 'applied');
    assert.deepEqual(snapshot(home).filter(e => e[0] !== '.aee/global-scope.json'), before);
    assert.equal(aee(['harness', 'adopt', 'claude-code', '--root', home, '--yes']).out.error.details.code, 'already-marked');
    const undone = aee(['harness', 'unadopt', 'claude-code', '--root', home, '--yes']);
    assert.equal(undone.code, 0, JSON.stringify(undone.out)); assert.equal(undone.out.data.status, 'rolled-back');
    assert.deepEqual(snapshot(home), before, 'exact previous state');
    const nothing = aee(['harness', 'unadopt', 'claude-code', '--root', home, '--dry-run']);
    assert.equal(nothing.out.error.details.code, 'not-adopted', 'dry run plans truthfully: nothing to roll back');
    writeFileSync(join(home, '.aee', 'global-scope.json'), '{"schemaVersion":1,"harness":"claude-code"}\n', { mode: 0o600 });
    assert.equal(aee(['harness', 'unadopt', 'claude-code', '--root', home, '--dry-run']).out.error.details.code, 'not-adopted', 'foreign marker: refused in dry run too');
    execFileSync('rm', [join(home, '.aee', 'global-scope.json')]);
    const elsewhere = aee(['harness', 'adopt', 'claude-code', '--root', tmp.root, '--dry-run']);
    assert.notEqual(elsewhere.code, 0);
  } finally { tmp.cleanup(); }
});

test('rollback re-verifies the exact bytes before removal (in-place rewrite of the same inode is kept)', () => {
  const { tmp, home, env } = legacyClaudeHome();
  try {
    const plan = planGlobalAdoption({ harness: 'claude-code', root: home, env });
    const consent = { harness: 'claude-code', root: plan.root };
    assert.equal(applyGlobalAdoption({ harness: 'claude-code', root: home, env, expected: plan.precondition, consent }).status, 'applied');
    const marker = join(home, '.aee', 'global-scope.json');
    const before = lstatSync(marker).ino;
    const r = rollbackGlobalAdoption({ harness: 'claude-code', root: home, env, consent, beforeRemove: () => writeFileSync(marker, '{"schemaVersion":1,"harness":"claude-code","adopted":"other"}\n') });
    assert.equal(lstatSync(marker).ino, before, 'same inode, rewritten in place');
    assert.equal(r.errors[0].code, 'concurrent-change');
    assert.ok(lstatSync(marker), 'changed marker kept');
  } finally { tmp.cleanup(); }
});


test('every mixed native-home project artifact refuses project planning and adoption without writes', async () => {
  for (const artifact of PROJECT_STATE) {
    const { tmp, home, env } = legacyClaudeHome();
    const saved = process.env.CLAUDE_CONFIG_DIR;
    try {
      process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
      if (['transactions', 'rules'].includes(artifact)) mkdirSync(join(home, '.aee', artifact));
      else writeFileSync(join(home, '.aee', artifact), '{}');
      const before = snapshot(home);
      assert.deepEqual(legacyGlobalSidecar(home)?.projectState, [artifact]);
      assert.equal(planGlobalAdoption({ harness: 'claude-code', root: home, env }).errors[0].code, 'scope-ambiguous');
      assert.equal(planConfigSet({ directory: home, changes: { telemetry: false } }).errors[0].code, 'global-sidecar');
      assert.equal((await registerProject({ directory: home, expected: 'x', confirmed: true })).errors[0].code, 'global-sidecar');
      assert.equal((await planProjectLifecycle({ directory: home, operation: 'update' })).errors[0].code, 'global-sidecar');
      for (const plan of [planRecovery, planRollback]) assert.equal(plan({ directory: home, transaction: 'abcdef-1234abcd' }).errors[0].code, 'global-sidecar');
      assert.equal(setPin({ directory: home, transaction: 'abcdef-1234abcd', pinned: false, consent: { scope: 'project' } }).errors[0].code, 'global-sidecar');
      for (const argv of [
        ['project', 'recover', '--transaction', 'abcdef-1234abcd', '--action', 'revert'],
        ['config', 'rollback', '--to', 'abcdef-1234abcd'],
      ]) {
        let output = '';
        const code = await runCli(['--json', ...argv, '--yes'], { cwd: home, handlers: HANDLERS, registry: loadRegistry({ handlers: HANDLERS }),
          io: { stdout: s => { output += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
        assert.notEqual(code, 0);
        assert.equal(JSON.parse(output).data.errors[0].code, 'global-sidecar');
      }
      assert.deepEqual(snapshot(home), before);
    } finally { if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved; tmp.cleanup(); }
  }
});
