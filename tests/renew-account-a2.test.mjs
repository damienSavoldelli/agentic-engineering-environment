// INT-09Z-A2 (Q.6 residuals): an explicit renew records its account observation even when reconciliation refuses
// after retention, and reports (never swallows) an account-registry recording error. Isolated AEE_STATE_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, renew } from '../orchestration/native/mission.mjs';
import { readRegistry } from '../orchestration/native/account-registry.mjs';

const T = Date.parse('2026-12-01T00:00:00Z'), MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const snap = (minute, five, fiveReset = 300) => ({ provider: 'codex', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(fiveReset) }, weekly: { usedPercent: 3, resetsAt: at(10080) } } });
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'], timeReserveMs: { correction: 0, validation: 0, closure: 0 },
  correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };

async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-a2-'));
  const previous = process.env.AEE_STATE_DIR;
  process.env.AEE_STATE_DIR = path.join(root, 'state');
  t.after(async () => { if (previous === undefined) delete process.env.AEE_STATE_DIR; else process.env.AEE_STATE_DIR = previous; await rm(root, { recursive: true, force: true }); });
  const quotas = path.join(root, 'state', 'quotas');
  await mkdir(quotas, { recursive: true });
  await writeFile(path.join(quotas, 'accounts.json'), JSON.stringify({ version: 1, accounts: { codex: 'personal' } }), { mode: 0o600 });
  const dir = path.join(root, 'm');
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic' });
  const mission = JSON.parse(await readFile(path.join(dir, 'mission.json'), 'utf8'));
  return { root, dir, registry: path.join(process.env.AEE_STATE_DIR, 'quotas', mission.account.key) };
}

test('A2: a renew whose reconciliation refuses after retention still records its account observation', async t => {
  const { dir, registry } = await setup(t);
  await admit(dir, 'execution', { snapshot: snap(10, 12), now: T + 11 * MIN });
  // A premature reset (new window identity before the old one could have reset) is retained, then refused.
  await assert.rejects(renew(dir, { snapshot: snap(100, 2, 600), now: T + 101 * MIN }), /premature|ambiguous|regress/);
  const state = await readRegistry(registry);
  assert.ok(Object.values(state.windows.fiveHour ?? {}).some(w => w.capturedAt === at(100)) || state.lastCapturedAt === at(100),
    'the retained reading reached the account registry despite the refusal');
});

test('A2: an account-registry recording error is reported in the renew result, not swallowed', async t => {
  const { dir, registry } = await setup(t);
  await admit(dir, 'execution', { snapshot: snap(10, 12), now: T + 11 * MIN });
  await chmod(registry, 0o500);   // the registry directory becomes unwritable
  t.after(() => chmod(registry, 0o700).catch(() => {}));
  const result = await renew(dir, { snapshot: snap(20, 13), now: T + 21 * MIN });
  assert.equal(result.status, 'unchanged');
  assert.equal(result.admission, false);
  assert.equal(result.accountObservation?.status, 'unavailable', JSON.stringify(result));
  assert.match(result.accountObservation.reason, /./);
  await chmod(registry, 0o700);
  const ok = await renew(dir, { snapshot: snap(30, 14), now: T + 31 * MIN });
  assert.equal(ok.accountObservation.status, 'recorded');
  assert.ok(Number.isSafeInteger(ok.accountObservation.sequence));
});

test('A2: the renew result reports the registry outcome exactly (stale capture is not shown as recorded)', async t => {
  const { dir, registry } = await setup(t);
  await admit(dir, 'execution', { snapshot: snap(10, 12), now: T + 11 * MIN });
  const before = (await readRegistry(registry)).lastCapturedAt;
  const result = await renew(dir, { snapshot: snap(8, 12), now: T + 12 * MIN });   // older than the last account observation
  assert.notEqual(result.accountObservation.status, 'recorded', JSON.stringify(result));
  assert.equal((await readRegistry(registry)).lastCapturedAt, before, 'registry unchanged');
});
