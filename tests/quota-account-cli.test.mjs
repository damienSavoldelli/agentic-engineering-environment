// INT-09Z-Q.6 C4: registry management through the canonical AEE CLI, without manual JSON. Isolated AEE_STATE_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit } from '../orchestration/native/mission.mjs';

const CLI = new URL('../cli/aee.mjs', import.meta.url).pathname;
async function aee(env, ...args) {
  try { const r = await promisify(execFile)(process.execPath, [CLI, ...args, '--json'], { env: { ...process.env, ...env } }); return { code: 0, out: JSON.parse(r.stdout) }; }
  catch (error) { let out = null; try { out = JSON.parse(error.stdout); } catch {} return { code: error.code, out }; }
}

test('Q.6 C4: status, enable (explicit confirmation), verify, disable refusal while active, release usage', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q6-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { AEE_STATE_DIR: path.join(root, 'state') };
  let r = await aee(env, 'quota', 'account', 'status');
  assert.equal(r.code, 0);
  assert.equal(r.out.data.active, false);
  // Without --yes the confirmation gate refuses and nothing is written.
  r = await aee(env, 'quota', 'account', 'enable', '--provider', 'codex');
  assert.notEqual(r.code, 0);
  await assert.rejects(stat(path.join(root, 'state', 'quotas', 'accounts.json')), { code: 'ENOENT' });
  r = await aee(env, 'quota', 'account', 'enable', '--provider', 'codex', '--alias', 'personal', '--dry-run');
  assert.equal(r.code, 0);
  assert.equal(r.out.data.dryRun, true);
  await assert.rejects(stat(path.join(root, 'state', 'quotas', 'accounts.json')), { code: 'ENOENT' });
  r = await aee(env, 'quota', 'account', 'enable', '--provider', 'codex', '--alias', 'personal', '--lock-wait-ms', '1500', '--yes');
  assert.equal(r.code, 0, JSON.stringify(r.out));
  const file = path.join(root, 'state', 'quotas', 'accounts.json');
  assert.equal((await stat(file)).mode & 0o077, 0);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 1, accounts: { codex: 'personal' }, lockWaitMs: 1500 });
  assert.equal((await aee(env, 'quota', 'account', 'enable', '--provider', 'codex', '--alias', 'bad alias', '--yes')).code === 0, false);
  // An enrolled active mission: status shows it, verify is consistent, disable is refused.
  process.env.AEE_STATE_DIR = env.AEE_STATE_DIR;
  t.after(() => { delete process.env.AEE_STATE_DIR; });
  const T = Date.now() - 10 * 60000, iso = n => new Date(T + n * 60000).toISOString();
  const snap = (m, f) => ({ provider: 'codex', source: 'native', capturedAt: iso(m), windows: { fiveHour: { usedPercent: f, resetsAt: iso(300) }, weekly: { usedPercent: 3, resetsAt: iso(10080) } } });
  const policy = { deadline: iso(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'], timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };
  const dir = path.join(root, 'm');
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T });
  assert.equal((await admit(dir, 'execution', { snapshot: snap(5, 12), now: T + 6 * 60000 })).admit, true);
  r = await aee(env, 'quota', 'account', 'status');
  const view = r.out.data.accounts[0];
  assert.deepEqual([view.provider, view.alias, view.missions.active, view.missions.reserving, view.checkpoint], ['codex', 'personal', 1, 1, 'valid']);
  r = await aee(env, 'quota', 'account', 'verify', '--provider', 'codex');
  assert.deepEqual([r.code, r.out.data.status, r.out.data.consistent], [0, 'valid', true]);
  r = await aee(env, 'quota', 'account', 'disable', '--yes');
  assert.notEqual(r.code, 0);
  assert.match(JSON.stringify(r.out), /active missions/);
  await stat(file);
  r = await aee(env, 'quota', 'account', 'release', '--provider', 'codex', '--mission', 'nope', '--reason', 'x', '--yes');
  assert.notEqual(r.code, 0);
});
