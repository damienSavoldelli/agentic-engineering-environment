// INT-09Z-B4 (Z-08, Z-09): semantic validation of the acquisition strategy journal and whitelisting of the caller
// strategy descriptor. Isolated private journals, synthetic observations, deterministic clocks; no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, changeStrategy, effectiveSnapshotCommand, readMission } from '../orchestration/native/mission.mjs';

const T = Date.parse('2026-12-01T00:00:00Z'), MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const snap = (minute, five) => ({ provider: 'claude', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(300) }, weekly: { usedPercent: 3, resetsAt: at(10080) } } });
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native', 'manual'], timeReserveMs: { correction: 0, validation: 0, closure: 0 },
  correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };
const SCRIPT = new URL('../scripts/quota-snapshot.mjs', import.meta.url).pathname;
const sha = v => createHash('sha256').update(v).digest('hex');
const canonical = v => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);

async function mission(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-b4-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'm');
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand: [process.execPath, SCRIPT, 'claude', '--store', path.join(root, 'store.json')] }, { now: T, task: 'synthetic' });
  return { root, dir };
}
const rows = async file => (await readFile(file, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
async function rewrite(file, events) {
  let previous = null;
  const out = events.map((e, i) => { const { hash: _h, ...body } = { ...e, sequence: i + 1, previous }; const h = sha(canonical(body)); previous = h; return { ...body, hash: h }; });
  await writeFile(file, out.map(e => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 });
}

test('Z-08: legitimate strategy journals read; re-hashed arbitrary or inconsistent records are refused before execution', async t => {
  const { root, dir } = await mission(t);
  const manual = path.join(root, 'manual.json');
  await changeStrategy(dir, { to: 'prefer-manual', manualFile: manual, reason: 'statusline stale', authorizedBy: 'owner', now: T + MIN });
  await changeStrategy(dir, { to: 'native', reason: 'back to native', authorizedBy: 'owner', now: T + 2 * MIN });
  const record = await readMission(dir);
  assert.deepEqual(await effectiveSnapshotCommand(dir, record), record.snapshotCommand);
  const file = path.join(dir, 'strategies.jsonl');
  const legit = await rows(file);
  const tampered = [
    events => { events[0].command = ['/bin/sh', '-c', 'echo pwned']; },                                   // arbitrary command
    events => { events[0].command = [process.execPath, SCRIPT, 'prefer-manual', '--file', manual, '--', 'codex']; }, // other native arguments
    events => { events[0].command = [process.execPath, '/elsewhere/quota-snapshot.mjs', ...events[0].command.slice(2)]; }, // other script
    events => { events[0].command[4] = 'relative.json'; },                                               // relative manual file
    events => { events[0].from = 'prefer-manual'; },                                                     // inconsistent from
    events => { events[0].to = 'native'; },                                                              // to inconsistent with command
    events => { events[0].authorizedBy = 'agent'; },
    events => { events[0].extra = 'x'; },
    events => { events[1].command = [...events[0].command]; },                                          // no-op record
  ];
  for (const mutate of tampered) {
    const events = structuredClone(legit); mutate(events);
    await rewrite(file, events);
    await assert.rejects(effectiveSnapshotCommand(dir, record), /invalid acquisition strategy record/, mutate.toString());
    // Admission fails closed without running anything (the acquisition never starts).
    await assert.rejects(admit(dir, 'execution', { now: T + 3 * MIN }), /invalid acquisition strategy record/);
  }
  await rewrite(file, legit);
  assert.deepEqual(await effectiveSnapshotCommand(dir, record), record.snapshotCommand, 'restored legitimate journal reads again');
});

test('Z-09: only a whitelisted, valid caller descriptor is persisted in the decision', async t => {
  const { dir } = await mission(t);
  const decisions = async () => rows(path.join(dir, 'decisions.jsonl'));
  await admit(dir, 'execution', { snapshot: snap(1, 11), now: T + 2 * MIN, acquisitionStrategy: { strategy: 'native', origin: 'begun', sequence: null, hash: null, token: 'sk-secret', path: '/Users/x' } });
  let row = (await decisions()).at(-1);
  const text = JSON.stringify(row);
  assert.doesNotMatch(text, /sk-secret|\/Users\/x/);
  assert.equal(row.decision.acquisition?.strategy ?? row.acquisition?.strategy, 'unknown');
  await admit(dir, 'execution', { snapshot: snap(3, 12), now: T + 4 * MIN, acquisitionStrategy: { strategy: 'native', origin: 'begun', sequence: null, hash: null } });
  row = (await decisions()).at(-1);
  const acquisition = row.decision.acquisition ?? row.acquisition;
  assert.deepEqual([acquisition.strategy, acquisition.origin, acquisition.acquiredBy], ['native', 'begun', 'caller']);
  for (const bad of [{ strategy: 'evil', origin: 'begun', sequence: null, hash: null }, { strategy: 'native', origin: 'begun', sequence: 3, hash: null }, ['native'], 'native']) {
    await admit(dir, 'execution', { snapshot: snap(5, 13), now: T + 6 * MIN, acquisitionStrategy: bad });
    const last = (await decisions()).at(-1);
    assert.equal((last.decision.acquisition ?? last.acquisition).strategy, 'unknown', JSON.stringify(bad));
  }
});
