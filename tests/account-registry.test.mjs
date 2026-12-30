// INT-09Z-Q.4: local shared account registry and inter-mission reservations. Every test uses its own isolated
// AEE_STATE_DIR (the owner's real registry is never touched), synthetic observations and deterministic clocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, abandon, adoptRenewal, close, renew, releaseAccountMission, status } from '../orchestration/native/mission.mjs';
import { windowCompliance } from '../orchestration/native/renewal.mjs';
import { appendRegistry, missionKey, readRegistry, registerAdmission, registryDirectory, replayRegistry, reservationClaim, resolveAccount } from '../orchestration/native/account-registry.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const WEEK = 10080;
const snap = (minute, five, week = 3, fiveReset = 300) => ({ provider: 'codex', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(fiveReset) }, weekly: { usedPercent: week, resetsAt: at(WEEK) } } });
// Strict: fiveHour ceiling 45, later reserves 17 at execution (threshold 28); weekly ceiling 60, later 4.
const strict = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'], timeReserveMs: { correction: 0, validation: 0, closure: 0 },
  correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };
const governed = (mode, extra = {}) => ({ ...strict, deadline: null, schemaVersion: 2, budgetMode: mode, ...extra });

async function account(t, config = { version: 1, accounts: { codex: 'personal' } }) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q4-'));
  const previous = process.env.AEE_STATE_DIR;
  process.env.AEE_STATE_DIR = path.join(root, 'state');
  t.after(async () => { if (previous === undefined) delete process.env.AEE_STATE_DIR; else process.env.AEE_STATE_DIR = previous; await rm(root, { recursive: true, force: true }); });
  if (config) {
    const quotas = path.join(root, 'state', 'quotas');
    await (await import('node:fs/promises')).mkdir(quotas, { recursive: true });
    await writeFile(path.join(quotas, 'accounts.json'), JSON.stringify(config), { mode: 0o600 });
  }
  let n = 0;
  return { root, mission: async (policy = strict, baseline = snap(0, 40), options = {}) => {
    const dir = path.join(root, `m${++n}`);
    await begin(dir, { policy, baseline, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: `synthetic ${n}`, ...options });
    return dir;
  } };
}
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const registryOf = async dir => { const m = await json(path.join(dir, 'mission.json')); return { m, dir: path.join(process.env.AEE_STATE_DIR, 'quotas', m.account.key) }; };
const journal = async dir => (await readdir(dir)).filter(n => n.startsWith('registry-')).sort();

test('Q.4 activation is explicit; identity = provider + user alias (hashed); v1 and inactive missions are unaffected', async t => {
  const inactive = await account(t, null);
  const plain = await inactive.mission();
  assert.equal((await json(path.join(plain, 'mission.json'))).accountRegistryVersion, undefined);
  await assert.rejects(stat(path.join(process.env.AEE_STATE_DIR, 'quotas')), { code: 'ENOENT' });
});

test('Q.4 identity, privacy and journal files', async t => {
  const a = await account(t);
  const dir = await a.mission();
  const { m, dir: reg } = await registryOf(dir);
  const resolved = await resolveAccount('codex');
  assert.deepEqual({ ...m.account, enrolment: undefined }, { provider: 'codex', alias: 'personal', key: resolved.key, enrolment: undefined });
  assert.match(m.account.enrolment, /^[a-f0-9]{32}$/);
  assert.equal(await resolveAccount('claude'), null, 'INT-09Z-Q.8: an unlisted provider is not active');
  assert.equal((await json(path.join(a.root, 'm1', 'mission.json'))).accountRegistryVersion, 1);
  const v1 = await a.mission(strict, snap(0, 40), { renewalVersion: 1 });
  assert.equal((await json(path.join(v1, 'mission.json'))).accountRegistryVersion, undefined, 'v1 missions never enrol');
  await admit(dir, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  const text = (await Promise.all((await journal(reg)).map(n => readFile(path.join(reg, n), 'utf8')))).join('');
  assert.doesNotMatch(text, new RegExp(a.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no local path in the hashed journal');
  assert.equal((await json(path.join(reg, 'pointers.json')))[missionKey(m)], path.resolve(dir));
  for (const name of [...await journal(reg), 'head.json', 'pointers.json']) assert.equal((await stat(path.join(reg, name))).mode & 0o077, 0, name);
  // An unsafe owner configuration fails closed.
  await chmod(path.join(process.env.AEE_STATE_DIR, 'quotas', 'accounts.json'), 0o666);
  await assert.rejects(a.mission(), /unsafe accounts configuration/);
});

test('Q.4 R4 counter-example: a peer reservation refuses an incompatible concurrent admission; the registry never authorizes', async t => {
  const a = await account(t);
  const A = await a.mission(), B = await a.mission();
  const first = await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  assert.equal(first.admit, true);
  const { dir: reg } = await registryOf(A);
  const head = await readRegistry(reg);
  // Strict claim = protected later reserves (17) + remaining envelope (28 - 0): exactly the ceiling, no double counting.
  assert.deepEqual(head.missions[missionKey(await json(path.join(A, 'mission.json')))].claim.fiveHour, { protected: 17, envelope: 28 });
  const second = await admit(B, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN + 1000 });
  assert.equal(second.admit, false);
  assert.match(second.reasons.join(), /fiveHour: account capacity reserved by peer missions \(40% used, 45 reserved by 1 peer\(s\), owner reserve 0\)/);
  assert.match(second.next.join(), /other active missions/);
  const last = (await readRegistry(reg));
  assert.equal(last.missions[missionKey(await json(path.join(B, 'mission.json')))].lastPhase, null, 'a refused admission changes no claim');
  // One mission is one peer, whatever the number of admissions (sub-agents).
  await admit(A, 'execution', { snapshot: snap(62, 41), now: T + 63 * MIN });
  assert.equal(Object.keys((await readRegistry(reg)).missions).length, 2);
});

test('Q.4 claims follow the peer mode; owner reserve is the maximum, never summed; windows are independent', () => {
  const hard = { fiveHour: { ...strict.windows.fiveHour, hardCeiling: 50 }, weekly: { ...strict.windows.weekly, hardCeiling: 60 } };
  assert.deepEqual(reservationClaim(strict, 'execution', { fiveHour: 5 }, T).claim.fiveHour, { protected: 17, envelope: 23 });
  assert.deepEqual(reservationClaim(governed('adaptive', { windows: hard }), 'execution', { fiveHour: 5 }, T).claim.fiveHour, { protected: 17, envelope: 28 });
  assert.deepEqual(reservationClaim(governed('advisory'), 'execution', { fiveHour: 5 }, T).claim.fiveHour, { protected: 17, envelope: 0 });
  assert.deepEqual(reservationClaim(strict, 'validation', { fiveHour: 30 }, T).claim.fiveHour, { protected: 3, envelope: 12 });
});

test('Q.4 owner reserve maximum, stale captures and conservative absolute observations', async t => {
  const a = await account(t);
  const A = await a.mission(governed('advisory', { userReserve: { fiveHour: 10 } })), B = await a.mission(governed('advisory', { userReserve: { fiveHour: 5 } }));
  assert.equal((await admit(A, 'execution', { snapshot: snap(60, 50), now: T + 61 * MIN })).admit, true);
  // B: 100 - max(5, 10) - 17 (own protected) - 17 (A protected, advisory: no envelope) = 56 > used 50 -> admitted.
  assert.equal((await admit(B, 'execution', { snapshot: snap(61, 50), now: T + 62 * MIN })).admit, true);
  // A capture older than the latest account observation is refused (a fresh mission, so only the registry decides).
  const D = await a.mission(governed('advisory'));
  const stale = await admit(D, 'execution', { snapshot: snap(59, 50), now: T + 63 * MIN });
  assert.equal(stale.admit, false);
  assert.ok(stale.reasons.includes('snapshot older than the latest account observation'));
  // A lower reading of the same window identity is evaluated at the account high-water mark (conservative).
  const C = await a.mission(governed('advisory'), snap(0, 20));
  const low = await admit(C, 'execution', { snapshot: snap(64, 30), now: T + 65 * MIN });
  // D, enrolled by its refused attempt, reserves nothing (INT-09Z-Q.6 C1): only A and B hold claims.
  assert.match(low.reasons.join(), /fiveHour: account capacity reserved by peer missions \(50% used, 34 reserved by 2 peer\(s\), owner reserve 10\)/);
  assert.ok(!low.reasons.some(r => r.startsWith('weekly:')), 'the weekly window is evaluated independently');
});

test('Q.4 bounded account lock wait refuses closed; the residual lock is preserved, never stolen', async t => {
  const a = await account(t, { version: 1, accounts: { codex: 'personal' }, lockWaitMs: 500 });
  const A = await a.mission();
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  const { dir: reg } = await registryOf(A);
  await writeFile(path.join(reg, 'registry.lock'), '', { mode: 0o600 });
  const started = Date.now();
  const refused = await admit(A, 'execution', { snapshot: snap(62, 41), now: T + 63 * MIN });
  assert.ok(Date.now() - started >= 500);
  assert.equal(refused.admit, false);
  assert.match(refused.reasons.join(), /account registry unavailable: account registry: busy or interrupted/);
  await stat(path.join(reg, 'registry.lock'));
  await unlink(path.join(reg, 'registry.lock'));
  assert.equal((await admit(A, 'execution', { snapshot: snap(64, 41), now: T + 65 * MIN })).admit, true);
});

test('Q.4 interruptions: a registry admission without a mission decision grants nothing and is recorded on the next admission', async t => {
  const a = await account(t);
  const A = await a.mission();
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  const decisions = path.join(A, 'decisions.jsonl');
  await chmod(decisions, 0o400);
  await assert.rejects(admit(A, 'execution', { snapshot: snap(62, 41), now: T + 63 * MIN }));
  await chmod(decisions, 0o600);
  const { dir: reg } = await registryOf(A);
  const orphan = (await readRegistry(reg)).sequence;
  assert.equal((await readFile(decisions, 'utf8')).trim().split('\n').length, 1, 'no phantom mission decision');
  const next = await admit(A, 'execution', { snapshot: snap(64, 41), now: T + 65 * MIN });
  const row = (await readFile(decisions, 'utf8')).trim().split('\n').map(JSON.parse).at(-1);
  assert.deepEqual([next.admit, row.registry.recovered], [true, orphan]);
});

test('Q.4 checkpoint: bounded reads normally, deterministic rebuild when lost or stale; truncated, corrupt or unknown journals refuse', async t => {
  const a = await account(t);
  const A = await a.mission();
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  const { dir: reg } = await registryOf(A);
  const counters = { checkpoint: 0, replay: 0 };
  const head = await readRegistry(reg, counters);
  assert.deepEqual(counters, { checkpoint: 1, replay: 0 });
  await unlink(path.join(reg, 'head.json'));
  const rebuilt = await readRegistry(reg, counters);
  assert.deepEqual([counters.replay, rebuilt.sequence, rebuilt.hash, rebuilt.missions], [1, head.sequence, head.hash, head.missions]);
  const [segment] = await journal(reg), file = path.join(reg, segment), text = await readFile(file, 'utf8');
  await writeFile(file, text.slice(0, -1));
  await assert.rejects(replayRegistry(reg), /truncated journal/);
  const refused = await admit(A, 'execution', { snapshot: snap(62, 41), now: T + 63 * MIN });
  assert.match(refused.reasons.join(), /account registry unavailable: .*truncated/);
  await writeFile(file, text.replace('"kind":"enrol"', '"kind":"enrol","x":1'));
  await assert.rejects(replayRegistry(reg), /corrupt or unchained/);
  await writeFile(file, text.replace(/"version":2/g, '"version":3'));
  await assert.rejects(replayRegistry(reg), /unknown registry version/);
});

test('Q.4 rotation by sequence keeps the chain across segments; a missing segment refuses; nothing is deleted', async t => {
  await account(t);
  const reg = path.join(process.env.AEE_STATE_DIR, 'quotas', 'rotation');
  await (await import('node:fs/promises')).mkdir(reg, { recursive: true });
  let state = await readRegistry(reg);
  const key = 'a'.repeat(64);
  ({ state } = await appendRegistry(reg, state, { kind: 'enrol', mission: key, at: at(1), data: { mode: 'strict', claim: {}, userReserve: {} } }, { rotateEvery: 2 }));
  for (let i = 0; i < 4; i++) ({ state } = await appendRegistry(reg, state, { kind: 'observation', mission: key, at: at(2 + i), data: { observation: { capturedAt: at(2 + i), windows: {} } } }, { rotateEvery: 2 }));
  assert.deepEqual(await journal(reg), ['registry-000000000001.jsonl', 'registry-000000000003.jsonl', 'registry-000000000005.jsonl']);
  const replayed = await replayRegistry(reg);
  assert.deepEqual([replayed.sequence, replayed.hash], [state.sequence, state.hash]);
  await rm(path.join(reg, 'registry-000000000003.jsonl'));
  await assert.rejects(replayRegistry(reg), /gap or overlap/);
});

test('Q.4 lifecycle: expiry or inactivity never release; abandon releases; a terminal peer is proved lazily; owner release only for anomalies', async t => {
  const a = await account(t);
  const expiring = { ...strict, deadline: at(100) };
  const A = await a.mission(expiring), B = await a.mission();
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  // A's deadline has passed: its reservation is kept.
  assert.equal((await admit(B, 'execution', { snapshot: snap(200, 40), now: T + 201 * MIN })).admit, false);
  // A terminal closure whose release could not be written (lock held) is proved and released when it blocks.
  const { dir: reg } = await registryOf(A);
  await writeFile(path.join(reg, 'registry.lock'), '', { mode: 0o600 });
  await abandon(A, { reason: 'synthetic abandonment', authorizedBy: 'owner' });
  await unlink(path.join(reg, 'registry.lock'));
  assert.equal((await readRegistry(reg)).missions[missionKey(await json(path.join(A, 'mission.json')))].status, 'active');
  const admitted = await admit(B, 'execution', { snapshot: snap(210, 40), now: T + 211 * MIN });
  assert.equal(admitted.admit, true);
  assert.equal((await readRegistry(reg)).missions[missionKey(await json(path.join(A, 'mission.json')))].release, 'proved-terminal');
  // Owner release: refused for an active readable mission, accepted once its directory is gone.
  const Bkey = missionKey(await json(path.join(B, 'mission.json')));
  await assert.rejects(releaseAccountMission({ provider: 'codex', missionKey: Bkey, reason: 'x', authorizedBy: 'owner' }), /active and readable/);
  await rm(B, { recursive: true, force: true });
  assert.equal((await releaseAccountMission({ provider: 'codex', missionKey: Bkey, reason: 'mission directory deleted', authorizedBy: 'owner' })).status, 'released');
  await assert.rejects(releaseAccountMission({ provider: 'codex', missionKey: Bkey, reason: 'again', authorizedBy: 'owner' }), /no active reservation/);
});

test('Q.4 peers’ observations of the same window identity close a segment (Q.5 rule) and explicit renew records an account observation', async t => {
  const a = await account(t);
  const A = await a.mission(strict, snap(0, 10)), B = await a.mission(strict, snap(0, 10));
  await admit(A, 'execution', { snapshot: snap(60, 20), now: T + 61 * MIN });
  // B observes the same five-hour identity later; A never observed after its admission.
  assert.equal((await renew(B, { snapshot: snap(200, 25), now: T + 201 * MIN })).status, 'unchanged');
  const { dir: reg } = await registryOf(A);
  assert.equal((await readRegistry(reg)).windows.fiveHour[at(300)].capturedAt, at(200));
  const after = await admit(A, 'validation', { snapshot: snap(320, 9, 3, 600), now: T + 321 * MIN });
  assert.equal(after.windows.fiveHour.ceilingCompliance, 'verified');
});

test('Q.4 correction: a refused or untrusted capture never becomes an account observation', async t => {
  const a = await account(t);
  const A = await a.mission(), B = await a.mission();
  // A capture three days in the future is refused by the mission (clock) and never reaches the registry.
  const future = await admit(A, 'execution', { snapshot: snap(60 + 3 * 1440, 40), now: T + 61 * MIN });
  assert.equal(future.admit, false);
  const { dir: reg } = await registryOf(A);
  assert.equal((await readRegistry(reg)).lastCapturedAt, null);
  // A manual capture the native-only policy does not accept is not recorded either.
  const manual = { ...snap(62, 40), source: 'manual', windows: { fiveHour: { remainingPercent: 60, resetsAt: at(300) }, weekly: { remainingPercent: 97, resetsAt: at(WEEK) } } };
  assert.equal((await admit(A, 'execution', { snapshot: manual, now: T + 63 * MIN })).admit, false);
  assert.equal((await readRegistry(reg)).lastCapturedAt, null);
  // The peer's valid admission is therefore not refused as "older than the latest account observation".
  const valid = await admit(B, 'execution', { snapshot: snap(64, 30), now: T + 65 * MIN });
  assert.ok(!valid.reasons.includes('snapshot older than the latest account observation'));
});

test('Q.4 correction: account observations after now or after the window reset never verify a segment', () => {
  const policy = strict, decisions = [{ type: 'budget', decision: { admit: true, phase: 'execution', reasons: [], source: 'native', at: at(61), windows: {} } }];
  const events = [{ decisions: { count: 1 }, renewed: ['fiveHour'], snapshot: snap(310, 4, 3, 600), segments: { fiveHour: { closed: { reset: at(300) } } } }];
  const of = captured => windowCompliance({ mission: { policy }, decisions, events, readings: [], consumed: { fiveHour: 5, weekly: 1 }, now: T + 320 * MIN,
    accountObservations: { fiveHour: [{ resetsAt: at(300), capturedAt: captured }] } }).fiveHour.state;
  assert.equal(of(at(200)), 'verified');
  assert.equal(of(at(400)), 'unverifiable', 'after now');
  assert.equal(of(at(305)), 'unverifiable', 'after the reset of that identity');
});

test('Q.4 correction: decisions record the account observations they used; closure and status replay them', async t => {
  const a = await account(t);
  const A = await a.mission(strict, snap(0, 10)), B = await a.mission(strict, snap(0, 10));
  await admit(A, 'execution', { snapshot: snap(60, 20), now: T + 61 * MIN });
  await renew(B, { snapshot: snap(200, 25), now: T + 201 * MIN });
  const decision = await admit(A, 'validation', { snapshot: snap(320, 9, 3, 600), now: T + 321 * MIN });
  assert.equal(decision.windows.fiveHour.ceilingCompliance, 'verified');
  const row = (await readFile(path.join(A, 'decisions.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse).at(-1);
  assert.ok(row.accountObservations.fiveHour.some(o => o.resetsAt === at(300) && o.capturedAt === at(200)));
  assert.equal((await status(A, { now: T + 322 * MIN })).compliance.fiveHour, 'verified');
  const closure = await close(A, { candidate: 'unfrozen', snapshot: snap(330, 9, 3, 600), now: T + 331 * MIN });
  assert.equal(closure.budgetCompliance.fiveHour.state, 'verified');
});

test('Q.4 correction: a tampered account key refuses; owner release without a pointer needs explicit confirmation', async t => {
  const a = await account(t);
  const A = await a.mission();
  const file = path.join(A, 'mission.json'), record = await json(file);
  await writeFile(file, JSON.stringify({ ...record, account: { ...record.account, key: 'f'.repeat(64) } }));
  await assert.rejects(admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN }), /mission account identity invalid/);
  await writeFile(file, JSON.stringify(record));
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  const { dir: reg } = await registryOf(A);
  await writeFile(path.join(reg, 'pointers.json'), '{}', { mode: 0o600 });
  const key = missionKey(record);
  await assert.rejects(releaseAccountMission({ provider: 'codex', missionKey: key, reason: 'no pointer', authorizedBy: 'owner' }), /confirm explicitly/);
  assert.equal((await releaseAccountMission({ provider: 'codex', missionKey: key, reason: 'checked: not active', authorizedBy: 'owner', missingPointer: true })).status, 'released');
});

// ---- INT-09Z-Q.6 ----

test('Q.6 C1: a mission never admitted reserves nothing; refused newcomers cannot block a running mission or each other', async t => {
  const a = await account(t);
  const tight = { ...strict, windows: { fiveHour: { ceiling: 30, reserve: { correction: 4, validation: 6, closure: 2 } }, weekly: strict.windows.weekly } };
  const A = await a.mission(tight, snap(0, 60)), B = await a.mission(tight, snap(0, 60));
  assert.equal((await admit(A, 'execution', { snapshot: snap(60, 60), now: T + 61 * MIN })).admit, true);
  const refused = await admit(B, 'execution', { snapshot: snap(61, 60), now: T + 62 * MIN });
  assert.equal(refused.admit, false);
  const { dir: reg } = await registryOf(B);
  assert.equal((await readRegistry(reg)).missions[missionKey(await json(path.join(B, 'mission.json')))].claim, null);
  // Without the fix, B's prospective claim refused A's validation at 70 %.
  assert.equal((await admit(A, 'validation', { snapshot: snap(62, 70), now: T + 63 * MIN })).admit, true);
  // Two newcomers refused at their first attempt do not block each other afterwards.
  const b = await account(t);
  const C = await b.mission(tight, snap(0, 60)), D = await b.mission(tight, snap(0, 60));
  assert.equal((await admit(C, 'execution', { snapshot: snap(70, 97), now: T + 71 * MIN })).admit, false);
  assert.equal((await admit(D, 'execution', { snapshot: snap(72, 97), now: T + 73 * MIN })).admit, false);
  const cReg = (await registryOf(C)).dir;
  assert.deepEqual(Object.values((await readRegistry(cReg)).missions).map(m => m.claim), [null, null]);
});

test('Q.6 C2: a falsified checkpoint is never trusted; bounded validation otherwise; journal state digests are checked on replay', async t => {
  const a = await account(t);
  const A = await a.mission(), B = await a.mission();
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  const { m, dir: reg } = await registryOf(A);
  const counters = { checkpoint: 0, replay: 0 };
  await readRegistry(reg, counters);
  assert.deepEqual(counters, { checkpoint: 1, replay: 0 }, 'bounded validation on the normal path');
  // Falsification: drop A from the checkpoint state, keep sequence and hash.
  const head = await json(path.join(reg, 'head.json'));
  const key = missionKey(m); delete head.missions[key];
  await writeFile(path.join(reg, 'head.json'), JSON.stringify(head), { mode: 0o600 });
  const state = await readRegistry(reg, counters);
  assert.equal(counters.replay, 1, 'falsified checkpoint → replay');
  assert.ok(state.missions[key], 'the replayed state keeps the peer');
  // The admission therefore still sees A's reservation.
  const second = await admit(B, 'execution', { snapshot: snap(62, 60), now: T + 63 * MIN });
  assert.match(second.reasons.join(), /reserved by 1 peer/);
  // A record whose sealed state digest no longer matches its events is refused on replay.
  const [segment] = await journal(reg), file = path.join(reg, segment);
  const rows = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
  const forged = { ...rows[1], data: { ...rows[1].data, mode: 'advisory' } };
  const { hash, ...body } = forged;
  const { createHash } = await import('node:crypto');
  const canon = v => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
  rows[1] = { ...body, hash: createHash('sha256').update(canon(body)).digest('hex') };
  await writeFile(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  await assert.rejects(replayRegistry(reg), /corrupt or unchained|state digest mismatch/);
});

test('Q.6 C3: admissions record exactly the windows the retained reading accepted', async t => {
  const a = await account(t);
  const A = await a.mission(strict, snap(0, 10));
  await admit(A, 'execution', { snapshot: snap(60, 20), now: T + 61 * MIN });
  // fiveHour identity ambiguous (reset 30 s away, premature): refused for that window, weekly accepted.
  const ambiguous = { ...snap(100, 26), windows: { fiveHour: { usedPercent: 26, resetsAt: new Date(T + 300 * MIN + 30000).toISOString() }, weekly: { usedPercent: 4, resetsAt: at(WEEK) } } };
  await admit(A, 'correction', { snapshot: ambiguous, now: T + 101 * MIN });
  const { dir: reg } = await registryOf(A);
  const state = await readRegistry(reg);
  assert.equal(state.windows.fiveHour[new Date(T + 300 * MIN + 30000).toISOString()], undefined, 'the refused fiveHour identity is not recorded');
  assert.equal(state.windows.weekly[at(WEEK)].capturedAt, at(100), 'the accepted weekly window is recorded');
});

test('Q.6 C5: owner adoption of a v1 mission enrols it without a reservation; its terminal closure releases it', async t => {
  const a = await account(t);
  const R = Date.now() - 100 * MIN, m = n => new Date(R + n * MIN).toISOString();
  const real = (minute, five) => ({ provider: 'codex', source: 'native', capturedAt: m(minute), windows: { fiveHour: { usedPercent: five, resetsAt: m(300) }, weekly: { usedPercent: 3, resetsAt: m(WEEK) } } });
  const dir = path.join(a.root, 'v1');
  await begin(dir, { policy: { ...strict, deadline: m(50000) }, baseline: real(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: R, renewalVersion: 1 });
  await admit(dir, 'execution', { snapshot: real(60, 20), now: R + 61 * MIN });
  assert.equal((await json(path.join(dir, 'mission.json'))).accountRegistryVersion, undefined);
  const adopted = await adoptRenewal(dir, { version: 2, authorizedBy: 'owner', reason: 'prospective v2 with registry' });
  assert.equal(adopted.enrolment, 'enrolled');
  const [event] = (await readFile(path.join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const reg = registryDirectory({ key: event.data.account.key });
  const key = missionKey({ ...(await json(path.join(dir, 'mission.json'))), account: event.data.account });
  assert.equal((await readRegistry(reg)).missions[key].claim, null, 'no reservation before a granted admission (C1)');
  const later = await admit(dir, 'execution', { snapshot: real(99, 21), now: Date.now() + 1000 });
  assert.equal(later.admit, true, JSON.stringify(later.reasons));
  assert.ok((await readRegistry(reg)).missions[key].claim, 'the granted admission creates the claim');
  await abandon(dir, { reason: 'synthetic end', authorizedBy: 'owner' });
  assert.equal((await readRegistry(reg)).missions[key].status, 'released');
});

test('Q.6 correction: constraints apply to every granted admission even without an accepted observation window', async t => {
  const a = await account(t);
  const A = await a.mission(), B = await a.mission();
  assert.equal((await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN })).admit, true);
  const mission = await json(path.join(B, 'mission.json'));
  const decision = { admit: true, reasons: [], windows: { fiveHour: { consumed: 0 }, weekly: { consumed: 0 } } };
  const r = await registerAdmission({ account: { ...mission.account, lockWaitMs: 2000 }, mission, missionDir: B, decision, snapshot: snap(62, 60), accepted: [],
    phase: 'execution', at: T + 63 * MIN, lastReference: null });
  assert.match(r.reasons.join(), /account capacity reserved by peer missions/);
});

test('Q.6 correction: an unparseable previous record forces replay; a resealed tail digest with a matching checkpoint is caught at the next enrolment', async t => {
  const a = await account(t);
  const A = await a.mission();
  await admit(A, 'execution', { snapshot: snap(60, 40), now: T + 61 * MIN });
  await admit(A, 'execution', { snapshot: snap(62, 41), now: T + 63 * MIN });
  const { dir: reg } = await registryOf(A);
  const [segment] = await journal(reg), file = path.join(reg, segment), text = await readFile(file, 'utf8');
  const lines = text.trim().split('\n');
  lines[lines.length - 2] = lines[lines.length - 2].slice(0, -5) + 'xxxxx';
  await writeFile(file, lines.join('\n') + '\n');
  const counters = { checkpoint: 0, replay: 0 };
  await assert.rejects(readRegistry(reg, counters), /corrupt/);
  assert.equal(counters.checkpoint, 0, 'the checkpoint is not trusted over a corrupt previous record');
  // Resealed last record with a matching checkpoint: bounded validation cannot see it; a new enrolment replays.
  await writeFile(file, text);
  const rows = text.trim().split('\n').map(JSON.parse);
  const { createHash } = await import('node:crypto');
  const canon = v => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
  const head = await json(path.join(reg, 'head.json'));
  const key = Object.keys(head.missions)[0];
  head.missions[key].claim = { fiveHour: { protected: 0, envelope: 0 }, weekly: { protected: 0, envelope: 0 } };
  const core = { lastCapturedAt: head.lastCapturedAt, windows: head.windows, missions: head.missions };
  const last = rows.at(-1); const { hash, ...body } = last;
  // The record's events are unchanged; only its sealed digest is resealed to match the falsified checkpoint.
  const forged = { ...body, stateDigest: createHash('sha256').update(canon(core)).digest('hex') };
  const sealed = { ...forged, hash: createHash('sha256').update(canon(forged)).digest('hex') };
  rows[rows.length - 1] = sealed;
  await writeFile(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  await writeFile(path.join(reg, 'head.json'), JSON.stringify({ ...head, hash: sealed.hash }), { mode: 0o600 });
  const B = await a.mission();
  const refused = await admit(B, 'execution', { snapshot: snap(64, 41), now: T + 65 * MIN });
  assert.equal(refused.admit, false);
  assert.match(refused.reasons.join(), /account registry unavailable: .*(state digest mismatch|corrupt)/);
});

test('Q.6 correction: admit and renew record the same windows from the same capture (accepted plus renewed)', async t => {
  const recorded = async verb => {
    const a = await account(t);
    const A = await a.mission(strict, snap(0, 10));
    await admit(A, 'execution', { snapshot: snap(60, 20), now: T + 61 * MIN });
    const capture = snap(320, 9, 3, 600);   // renews fiveHour; weekly accepted
    if (verb === 'admit') await admit(A, 'validation', { snapshot: capture, now: T + 321 * MIN });
    else await renew(A, { snapshot: capture, now: T + 321 * MIN });
    const state = await readRegistry((await registryOf(A)).dir);
    return Object.fromEntries(Object.entries(state.windows).map(([name, ids]) => [name, Object.entries(ids).filter(([, o]) => o.capturedAt === at(320)).map(([reset]) => reset)]));
  };
  const viaAdmit = await recorded('admit'), viaRenew = await recorded('renew');
  assert.deepEqual(viaAdmit, viaRenew);
  assert.deepEqual(viaAdmit, { fiveHour: [at(600)], weekly: [at(WEEK)] });
});

test('INT-09Z-Q.8: a claude-only activation never enrols a codex mission (O3 finding), and a listed provider still does', async t => {
  const a = await account(t, { version: 1, accounts: { claude: 'default' } });
  const codexMission = await a.mission(strict, snap(0, 10));
  assert.equal((await json(path.join(codexMission, 'mission.json'))).account ?? null, null, 'codex mission not enrolled');
  await admit(codexMission, 'execution', { snapshot: snap(60, 12), now: T + 61 * MIN });
  await assert.rejects(stat(path.join(process.env.AEE_STATE_DIR, 'quotas', (await import('../orchestration/native/account-registry.mjs')).accountKey('codex', 'default'))), { code: 'ENOENT' });
  const both = await account(t, { version: 1, accounts: { claude: 'default', codex: 'personal' } });
  const listed = await both.mission(strict, snap(0, 10));
  assert.equal((await json(path.join(listed, 'mission.json'))).account.alias, 'personal');
});
