// INT-09Z-Q.9: registries manageable whatever the current configuration (provider removed from accounts.json), and
// a configuration naming no provider is not reported active. Isolated AEE_STATE_DIR; synthetic observations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit } from '../orchestration/native/mission.mjs';
import { accountKey } from '../orchestration/native/account-registry.mjs';
import { accountDisable, accountRelease, accountStatus, accountVerify } from '../core/services/quota-account.mjs';

const T = Date.now() - 10 * 60000, MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const snap = (minute, five) => ({ provider: 'codex', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(300) }, weekly: { usedPercent: 3, resetsAt: at(10080) } } });
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'], timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };

async function state(t, accounts) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q9-'));
  const previous = process.env.AEE_STATE_DIR;
  const env = { ...process.env, AEE_STATE_DIR: path.join(root, 'state') };
  process.env.AEE_STATE_DIR = env.AEE_STATE_DIR;
  t.after(async () => { if (previous === undefined) delete process.env.AEE_STATE_DIR; else process.env.AEE_STATE_DIR = previous; await rm(root, { recursive: true, force: true }); });
  const quotas = path.join(env.AEE_STATE_DIR, 'quotas');
  await mkdir(quotas, { recursive: true });
  const config = path.join(quotas, 'accounts.json');
  const write = value => writeFile(config, JSON.stringify(value), { mode: 0o600 });
  if (accounts) await write({ version: 1, accounts });
  return { root, env, quotas, write };
}

test('Q.9: the registry of a provider removed from accounts.json stays visible, verifiable and releasable by key', async t => {
  const s = await state(t, { claude: 'default', codex: 'personal' });
  const dir = path.join(s.root, 'm');
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic codex' });
  assert.equal((await admit(dir, 'execution', { snapshot: snap(5, 12), now: T + 6 * MIN })).admit, true);
  const key = accountKey('codex', 'personal');
  assert.deepEqual(JSON.parse(await readFile(path.join(s.quotas, key, 'account.json'), 'utf8')), { version: 1, provider: 'codex', alias: 'personal', key });
  // The owner removes codex from the configuration while the mission still reserves.
  await s.write({ version: 1, accounts: { claude: 'default' } });
  const status = await accountStatus({ env: s.env });
  const listed = status.registries.find(r => r.key === key);
  assert.deepEqual([listed.provider, listed.alias, listed.configured, listed.missions.active, listed.missions.reserving], ['codex', 'personal', false, 1, 1]);
  assert.equal((await accountVerify({ provider: 'codex', env: s.env })).status, 'refused', 'not reachable through the provider any more');
  const verified = await accountVerify({ key, env: s.env });
  assert.deepEqual([verified.status, verified.consistent, verified.provider], ['valid', true, 'codex']);
  assert.equal((await accountDisable({ env: s.env })).status, 'refused', 'disable still refused while a registry holds an active mission');
  const mission = JSON.parse(await readFile(path.join(dir, 'mission.json'), 'utf8')).account;
  const missionKey = (await import('../orchestration/native/account-registry.mjs')).missionKey(JSON.parse(await readFile(path.join(dir, 'mission.json'), 'utf8')));
  assert.ok(mission);
  assert.match((await accountRelease({ key, mission: missionKey, reason: 'x', env: s.env })).errors[0].message, /active and readable/, 'an active readable mission is still refused');
  await rm(dir, { recursive: true, force: true });   // the mission vanished
  assert.equal((await accountRelease({ key, mission: missionKey, reason: 'mission directory removed', env: s.env })).status, 'updated');
  assert.equal((await accountStatus({ env: s.env })).registries.find(r => r.key === key).missions.active, 0);
  assert.equal((await accountDisable({ env: s.env })).status, 'updated');
  await stat(path.join(s.quotas, key, 'registry-000000000001.jsonl'));   // journals preserved
});

test('Q.9: a configuration naming no provider is not active, and journals kept after disable stay listed', async t => {
  const s = await state(t, {});
  const status = await accountStatus({ env: s.env });
  assert.deepEqual([status.active, status.providers], [false, []]);
  assert.match(status.note, /no provider is enabled/);
  assert.equal((await accountRelease({ key: 'z', mission: 'a'.repeat(64), reason: 'x', env: s.env })).status, 'refused', 'invalid key refused');
});

test('Q.9: the canonical CLI accepts --registry-key for verify and release', async t => {
  const s = await state(t, {});
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const cli = new URL('../cli/aee.mjs', import.meta.url).pathname;
  const run = args => promisify(execFile)(process.execPath, [cli, ...args, '--json'], { env: s.env }).then(r => JSON.parse(r.stdout), e => JSON.parse(e.stdout));
  const missing = await run(['quota', 'account', 'verify', '--registry-key', 'b'.repeat(64)]);
  assert.notEqual(missing.error, null, 'refused');
  assert.match(JSON.stringify(missing), /no account registry with this key/);
  const dry = await run(['quota', 'account', 'release', '--registry-key', 'b'.repeat(64), '--mission', 'a'.repeat(64), '--reason', 'x', '--dry-run']);
  assert.equal(dry.data.dryRun, true);
});

test('Q.8b-2: journals stay listed after disable; a symlinked registry directory is never followed', async t => {
  const s = await state(t, { claude: 'default', codex: 'personal' });
  const dir = path.join(s.root, 'm');
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic codex' });
  await admit(dir, 'execution', { snapshot: snap(5, 12), now: T + 6 * MIN });
  const key = accountKey('codex', 'personal');
  await rm(dir, { recursive: true, force: true });
  const missionKeyOf = (await import('../orchestration/native/account-registry.mjs')).readRegistry;
  const state0 = await missionKeyOf(path.join(s.quotas, key));
  const [mk] = Object.keys(state0.missions);
  assert.equal((await accountRelease({ provider: 'codex', mission: mk, reason: 'gone', env: s.env })).status, 'updated');
  assert.equal((await accountDisable({ env: s.env })).status, 'updated');
  const after = await accountStatus({ env: s.env });
  assert.equal(after.active, false);
  const listed = after.registries.find(r => r.key === key);
  assert.deepEqual([listed.provider, listed.missions.active, listed.missions.released], ['codex', 0, 1], 'journals kept after disable stay listed');
  assert.match(listed.next, /giving this registry key to --registry-key\.$/);
  const { redactText } = await import('../cli/result.mjs');
  assert.equal(redactText(listed.next), listed.next, 'the hint survives the CLI redaction');
  const { symlink } = await import('node:fs/promises');
  const fake = 'c'.repeat(64);
  await symlink(path.join(s.quotas, key), path.join(s.quotas, fake));
  const unsafe = (await accountStatus({ env: s.env })).registries.find(r => r.key === fake);
  assert.deepEqual([unsafe.registry, unsafe.missions], ['unsafe', undefined], 'symlink listed as unsafe, never read');
});
