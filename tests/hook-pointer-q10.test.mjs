// INT-09Z-Q.10: explicit hook-to-mission association through a private pointer; owner-gated re-designation.
// Isolated temp dirs; native Claude store fixtures; synthetic hook input; no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { abandon, begin, hook, resolveHookDir, selectHookMission } from '../orchestration/native/mission.mjs';

const SCRIPT = new URL('../scripts/quota-snapshot.mjs', import.meta.url).pathname;
const now = Date.now(), iso = ms => new Date(ms).toISOString();
const snapshot = used => ({ provider: 'claude', source: 'native', capturedAt: iso(Date.now()),
  windows: { fiveHour: { usedPercent: used, resetsAt: iso(now + 4 * 3600000) }, weekly: { usedPercent: used, resetsAt: iso(now + 86400000) } } });
const policy = { deadline: iso(now + 3600000), maxSnapshotAgeMs: 900000, timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  snapshotSources: ['native'], windows: { fiveHour: { ceiling: 30, reserve: { correction: 2, validation: 2, closure: 1 } }, weekly: { ceiling: 30, reserve: { correction: 1, validation: 1, closure: 1 } } } };
const input = { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'toolu_x', tool_input: { subagent_type: 'general-purpose', description: 'x', prompt: 'x' } };
const rows = async dir => (await readFile(path.join(dir, 'decisions.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
const events = async dir => (await readFile(path.join(dir, 'events.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);

async function setup(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-q10-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = path.join(root, 'claude.json');
  await writeFile(store, JSON.stringify(snapshot(10)), { mode: 0o600 });
  const mission = async name => {
    const dir = path.join(root, name);
    await begin(dir, { policy, baseline: snapshot(5), snapshotCommand: [process.execPath, SCRIPT, 'claude', '--store', store] }, { task: name });
    return dir;
  };
  const fresh = () => writeFile(store, JSON.stringify(snapshot(10)), { mode: 0o600 });
  return { root, mission, fresh, hookDir: path.join(root, 'hook') };
}

test('Q.10: the hook applies the budget of the mission its private pointer designates', async t => {
  const s = await setup(t);
  const A = await s.mission('A');
  assert.equal((await resolveHookDir(s.hookDir)).via, 'none');
  assert.equal((await hook(s.hookDir, input)).code, 0, 'no pointer and no mission: pass through');
  await selectHookMission(s.hookDir, { mission: A });
  assert.deepEqual(await resolveHookDir(s.hookDir), { dir: A, via: 'pointer' });
  await s.fresh();
  const r = await hook(s.hookDir, input);
  assert.equal(r.code, 0, r.message);
  assert.deepEqual((await rows(A)).map(x => [x.via, x.decision.phase, x.decision.admit]), [['hook', 'execution', true]]);
});

test('Q.10: re-designation away from an active mission needs the owner, on the record; a terminal one does not', async t => {
  const s = await setup(t);
  const A = await s.mission('A'), B = await s.mission('B'), C = await s.mission('C');
  await selectHookMission(s.hookDir, { mission: A });
  await assert.rejects(selectHookMission(s.hookDir, { mission: B }), /still active; explicit owner authorization/);
  assert.equal((await resolveHookDir(s.hookDir)).dir, A, 'pointer unchanged');
  const r = await selectHookMission(s.hookDir, { mission: B, reason: 'A blocked by its weekly envelope', authorizedBy: 'owner' });
  assert.equal(r.detached, A);
  const detach = (await events(A)).at(-1);
  assert.deepEqual([detach.kind, detach.actor, detach.data.kind, detach.data.authorizedBy], ['recovery', 'owner', 'hook-detach', 'owner']);
  await s.fresh();
  const rb = await hook(s.hookDir, input);
  assert.equal(rb.code, 0, rb.message);
  assert.equal((await rows(B)).at(-1).via, 'hook', 'the hook now governs B');
  assert.equal((await rows(A)).length, 0, 'nothing written to A by the hook after detachment');
  await abandon(B, { reason: 'done', authorizedBy: 'owner' });
  assert.equal((await selectHookMission(s.hookDir, { mission: C })).detached, undefined, 'away from a terminal mission: no owner action');
  await assert.rejects(selectHookMission(s.hookDir, { mission: B }), /terminal/);
});

test('Q.10: unsafe, invalid or dangling pointers fail closed; the legacy layout is unchanged', async t => {
  const s = await setup(t);
  const A = await s.mission('A');
  await mkdir(s.hookDir, { recursive: true, mode: 0o700 });
  const pointer = path.join(s.hookDir, 'pointer.json');
  const expectClosed = async label => { const r = await hook(s.hookDir, input); assert.equal(r.code, 2, label); assert.match(r.message, /fail closed/, label); };
  await writeFile(pointer, '{not json', { mode: 0o600 }); await expectClosed('invalid JSON');
  await writeFile(pointer, JSON.stringify({ version: 1, mission: A }), { mode: 0o600 }); await chmod(pointer, 0o644); await expectClosed('shared mode');
  await rm(pointer); await symlink(path.join(s.root, 'x.json'), pointer); await expectClosed('symbolic link');
  await rm(pointer); await writeFile(pointer, JSON.stringify({ version: 1, mission: path.join(s.root, 'gone') }), { mode: 0o600 }); await expectClosed('dangling');
  await rm(pointer); await writeFile(pointer, JSON.stringify({ version: 1, mission: 'relative' }), { mode: 0o600 }); await expectClosed('relative path');
  await s.fresh();
  assert.equal((await hook(A, input)).code, 0, 'legacy: the mission directory itself');
  await assert.rejects(selectHookMission(A, { mission: A }), /legacy layout/);
});

test('Q.10b: unreadable pointer replacement, re-designating a detached mission, aliases and concurrent selects', async t => {
  const s = await setup(t);
  const A = await s.mission('A'), B = await s.mission('B');
  await mkdir(s.hookDir, { recursive: true, mode: 0o700 });
  await writeFile(path.join(s.hookDir, 'pointer.json'), '{bad', { mode: 0o600 });
  await assert.rejects(selectHookMission(s.hookDir, { mission: A }), /unreadable; explicit owner authorization/);
  assert.equal((await selectHookMission(s.hookDir, { mission: A, reason: 'replace a corrupt pointer', authorizedBy: 'owner' })).replacedUnreadable, true);
  // An alias of the designated mission is the same mission: no detachment, no owner needed.
  const alias = path.join(s.root, 'alias-A');
  await symlink(A, alias);
  const same = await selectHookMission(s.hookDir, { mission: alias });
  assert.deepEqual([same.mission, same.detached], [A, undefined]);
  // Detach A (owner), then designate A again later: B is active, so detaching B needs the owner too.
  await selectHookMission(s.hookDir, { mission: B, reason: 'switch to B', authorizedBy: 'owner' });
  await assert.rejects(selectHookMission(s.hookDir, { mission: A }), /still active/);
  assert.equal((await selectHookMission(s.hookDir, { mission: A, reason: 'back to A', authorizedBy: 'owner' })).detached, B);
  const history = (await readFile(path.join(s.hookDir, 'pointer-history.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const intents = history.filter(h => h.type === 'intent');
  assert.deepEqual(intents.map(h => [h.mission === A ? 'A' : 'B', h.detach, h.replacedUnreadable]), [['A', false, true], ['A', false, false], ['B', true, false], ['A', true, false]]);
  assert.deepEqual(history.filter(h => h.type === 'commit').map(h => h.id), intents.map(h => h.id), 'every intent committed');
  // One select at a time.
  await writeFile(path.join(s.hookDir, 'select.lock'), '', { mode: 0o600 });
  await assert.rejects(selectHookMission(s.hookDir, { mission: A }), /held or was left by an interrupted select/);
});

test('Q.10c: an interrupted select.lock is recovered only by the owner, preserved, and never while its process may be live', async t => {
  const s = await setup(t);
  const A = await s.mission('A');
  const os = await import('node:os');
  const { recoverSelectLock } = await import('../orchestration/native/mission.mjs');
  await mkdir(s.hookDir, { recursive: true, mode: 0o700 });
  const lock = path.join(s.hookDir, 'select.lock');
  await writeFile(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }), { mode: 0o600 });
  await assert.rejects(recoverSelectLock(s.hookDir, { reason: 'x', authorizedBy: 'owner' }), /live process/);
  const { execFileSync } = await import('node:child_process');
  const dead = Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));
  await writeFile(lock, JSON.stringify({ pid: dead, host: os.hostname(), at: new Date().toISOString() }), { mode: 0o600 });
  await assert.rejects(recoverSelectLock(s.hookDir, { reason: 'x' }), /explicit owner authorization/);
  const r = await recoverSelectLock(s.hookDir, { reason: 'select interrupted by a crash', authorizedBy: 'owner' });
  assert.match(r.preserved, /^select\.lock\.recovered-/);
  assert.equal(JSON.parse(await readFile(path.join(s.hookDir, r.preserved), 'utf8')).pid, dead, 'the interrupted lock is preserved');
  assert.equal((await selectHookMission(s.hookDir, { mission: A })).status, 'selected');
  const history = (await readFile(path.join(s.hookDir, 'pointer-history.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(history[0].type, 'lock-recovery');
});

test('Q.10c: a failed switch voids its recorded detachment; orphaned intents are reconciled from the effective pointer', async t => {
  const s = await setup(t);
  const A = await s.mission('A'), B = await s.mission('B');
  await selectHookMission(s.hookDir, { mission: A });
  await assert.rejects(selectHookMission(s.hookDir, { mission: B, reason: 'switch', authorizedBy: 'owner', faults: { beforeSwitch: () => { throw new Error('injected'); } } }), /injected/);
  assert.equal((await resolveHookDir(s.hookDir)).dir, A, 'no switch happened');
  const evs = await events(A);
  const detach = evs.find(e => e.data.kind === 'hook-detach'), voided = evs.find(e => e.data.kind === 'hook-detach-void');
  assert.ok(detach && voided && detach.data.intent === voided.data.intent, 'the recorded detachment is voided');
  // Orphaned intents (as after a crash): the latest matching the pointer commits; the others abort.
  const history = path.join(s.hookDir, 'pointer-history.jsonl');
  const { appendFile } = await import('node:fs/promises');
  await appendFile(history, JSON.stringify({ type: 'intent', id: 'f'.repeat(32), at: new Date().toISOString(), mission: B, previous: A, detach: false }) + '\n');
  await appendFile(history, JSON.stringify({ type: 'intent', id: 'e'.repeat(32), at: new Date().toISOString(), mission: A, previous: A, detach: false }) + '\n');
  const r = await selectHookMission(s.hookDir, { mission: A });
  assert.deepEqual(r.reconciled, [{ id: 'f'.repeat(32), outcome: 'abort' }, { id: 'e'.repeat(32), outcome: 'commit' }]);
});

test('Q.10c: a switch whose history commit fails is reported, never masked, and reconciled at the next select', async t => {
  const s = await setup(t);
  const A = await s.mission('A'), B = await s.mission('B');
  await selectHookMission(s.hookDir, { mission: A });
  const r = await selectHookMission(s.hookDir, { mission: B, reason: 'switch', authorizedBy: 'owner', faults: { beforeCommit: () => { throw new Error('disk full'); } } });
  assert.deepEqual([r.status, r.historyPending, r.detached], ['selected', true, A]);
  assert.match(r.warning, /pointer switched; history commit pending/);
  assert.equal((await resolveHookDir(s.hookDir)).dir, B, 'the switch is effective');
  const next = await selectHookMission(s.hookDir, { mission: B });
  assert.equal(next.reconciled[0].outcome, 'commit');
  await writeFile(path.join(s.hookDir, 'pointer-history.jsonl'), '{bad\n', { mode: 0o600 });
  await assert.rejects(selectHookMission(s.hookDir, { mission: B }), /history malformed/, 'a malformed history fails closed');
});
