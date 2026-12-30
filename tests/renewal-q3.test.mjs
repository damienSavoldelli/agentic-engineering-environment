// INT-09Z-Q.3: automatic reconciliation inside admissions, v2 default, owner adoption, segmented closure and
// status. Isolated private journals, synthetic observations and deterministic clocks: no provider call, no
// real reset, no wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, renew, close, status, adoptRenewal, adoptContinuity, recover, validateLifecycleEvents } from '../orchestration/native/mission.mjs';
import { chmod } from 'node:fs/promises';
import { accountingMission, digest, effectiveRenewalContract } from '../orchestration/native/renewal.mjs';
import { checkBudget } from '../core/services/budget.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const WEEK = 10080;
const snap = (minute, fiveReset, five, week = 3, weekReset = WEEK) => ({ provider: 'codex', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(fiveReset) }, weekly: { usedPercent: week, resetsAt: at(weekReset) } } });
// Strict schema-1 policy: fiveHour execution threshold 45 - 17 = 28, validation 42, closure 45.
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } },
    weekly: { ceiling: 12, reserve: { correction: 1, validation: 2, closure: 1 } } } };

// The snapshot command counts its invocations and prints the current synthetic reading.
async function mission(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q3-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'mission'), reading = path.join(root, 'reading.json'), counter = path.join(root, 'count');
  await writeFile(counter, '');
  const command = [process.execPath, '-e', 'const fs=require("node:fs");fs.appendFileSync(process.argv[2],"x");process.stdout.write(fs.readFileSync(process.argv[1]))', reading, counter];
  await begin(dir, { policy, baseline: snap(0, 300, 10), snapshotCommand: command }, { now: T, task: 'synthetic', ...options });
  return { dir, set: s => writeFile(reading, JSON.stringify(s)), acquisitions: async () => (await readFile(counter, 'utf8')).length };
}
const rows = async (dir, name) => (await readFile(path.join(dir, name), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const json = async (dir, name) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
const journals = dir => Promise.all(['mission.json', 'decisions.jsonl', 'renewals.jsonl', 'observations.jsonl', 'events.jsonl'].map(n => readFile(path.join(dir, n), 'utf8')));

test('Q.3 new missions default to renewal contract v2; v1 stays explicit and unchanged', async t => {
  assert.equal((await json((await mission(t)).dir, 'mission.json')).renewalVersion, 2);
  const v1 = await mission(t, { renewalVersion: 1 });
  assert.equal((await json(v1.dir, 'mission.json')).renewalVersion, 1);
  await v1.set(snap(60, 300, 20)); await admit(v1.dir, 'execution', { now: T + 61 * MIN });
  await v1.set(snap(320, 600, 9));
  const refused = await admit(v1.dir, 'validation', { now: T + 321 * MIN });
  assert.deepEqual([refused.admit, refused.reconciliation], [false, undefined], 'v1 never reconciles automatically');
  assert.match(refused.next.join(), /close and begin a new mission/);
  assert.deepEqual(await rows(v1.dir, 'renewals.jsonl'), []);
});

test('Q.3 admission reconciles a legitimate reset automatically with one shared acquisition, then decides on the cumulative state', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 20));
  assert.equal((await admit(m.dir, 'execution', { now: T + 61 * MIN })).admit, true);
  const acquisitions = await m.acquisitions(), observations = (await rows(m.dir, 'observations.jsonl')).length;
  await m.set(snap(320, 600, 9));
  const decision = await admit(m.dir, 'validation', { now: T + 321 * MIN });
  assert.equal(await m.acquisitions(), acquisitions + 1, 'one native acquisition per admission');
  assert.equal((await rows(m.dir, 'observations.jsonl')).length, observations + 1, 'the observation is retained once');
  const [event] = await rows(m.dir, 'renewals.jsonl');
  assert.deepEqual([event.version, event.renewed, event.segments.fiveHour.carried], [2, ['fiveHour'], 10]);
  assert.deepEqual(decision.reconciliation, { status: 'renewed', renewed: ['fiveHour'], sequence: 1, hash: event.hash });
  assert.deepEqual([decision.admit, decision.windows.fiveHour.consumed, decision.windows.fiveHour.carried], [true, 19, 10]);
  const last = (await rows(m.dir, 'decisions.jsonl')).at(-1);
  assert.deepEqual([last.renewal, last.reconciliation.status], [{ sequence: 1, hash: event.hash }, 'renewed']);
  // Write/replay symmetry: the read-only status replays the journals to the same cumulative value.
  const view = await status(m.dir, { now: T + 322 * MIN });
  assert.deepEqual([view.contracts.renewal, view.accounting.fiveHour.consumed, view.accounting.fiveHour.segments], [2, 19, 2]);
});

test('Q.3 a reconciled renewal is kept when the admission refuses; nothing is reset or granted', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 30)); await admit(m.dir, 'execution', { now: T + 61 * MIN });
  await m.set(snap(320, 600, 9));
  const refused = await admit(m.dir, 'execution', { now: T + 321 * MIN });
  assert.deepEqual([refused.admit, refused.reasons, refused.reconciliation.status], [false, ['fiveHour: execution budget exhausted (29/28)'], 'renewed']);
  assert.equal((await rows(m.dir, 'renewals.jsonl')).length, 1);
  // The next admission in the same window neither renews again nor lowers the cumulative value.
  await m.set(snap(330, 600, 9));
  const again = await admit(m.dir, 'execution', { now: T + 331 * MIN });
  assert.deepEqual([again.reconciliation.status, again.windows.fiveHour.consumed, again.admit], ['unchanged', 29, false]);
  assert.equal((await rows(m.dir, 'renewals.jsonl')).length, 1);
});

test('Q.3 invalid reset evidence is never reconciled; the refusal advises v2 recovery, not a new mission', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 20)); await admit(m.dir, 'execution', { now: T + 61 * MIN });
  // Premature: the established reset (minute 300) has not elapsed at capture.
  await m.set(snap(250, 600, 4));
  const refused = await admit(m.dir, 'validation', { now: T + 251 * MIN });
  assert.equal(refused.admit, false);
  assert.equal(refused.reconciliation.status, 'refused');
  assert.match(refused.reconciliation.reason, /reset is ambiguous, premature or regressing/);
  assert.ok(refused.reasons.some(r => /unexpected reset/.test(r)));
  assert.match(refused.next.join(), /renewal contract v2/);
  assert.doesNotMatch(refused.next.join(), /begin a new mission/);
  assert.deepEqual(await rows(m.dir, 'renewals.jsonl'), []);
  // The mission stays readable and a later valid observation reconciles once.
  await m.set(snap(320, 600, 9));
  const later = await admit(m.dir, 'validation', { now: T + 321 * MIN });
  assert.deepEqual([later.admit, later.reconciliation.status, later.windows.fiveHour.consumed], [true, 'renewed', 19]);
});

test('Q.3 interruptions between observation, renewal and decision are deterministic and idempotent', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 20)); await admit(m.dir, 'execution', { now: T + 61 * MIN });
  // (a) Observation retained, no renewal (premature evidence stands for an interruption after the observation).
  await assert.rejects(renew(m.dir, { snapshot: snap(250, 600, 4), now: T + 251 * MIN }), /premature/);
  assert.deepEqual(await rows(m.dir, 'renewals.jsonl'), []);
  // (b) Renewal recorded by explicit renew, decision never taken (interruption after the event).
  assert.equal((await renew(m.dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN })).status, 'renewed');
  // (c) The next admission reconciles nothing more and counts the closed segment exactly once.
  await m.set(snap(320, 600, 9));
  const decision = await admit(m.dir, 'validation', { now: T + 321 * MIN });
  assert.deepEqual([decision.reconciliation.status, decision.windows.fiveHour.carried, decision.windows.fiveHour.consumed], ['unchanged', 10, 19]);
  assert.equal((await rows(m.dir, 'renewals.jsonl')).length, 1);
  assert.deepEqual(await renew(m.dir, { snapshot: snap(330, 600, 9), now: T + 331 * MIN }), { status: 'unchanged', renewed: [], admission: false });
});

test('Q.3 closure admission reconciles too, and the closure report uses segmented accounting', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 20)); await admit(m.dir, 'execution', { now: T + 61 * MIN });
  await m.set(snap(320, 600, 9));
  const closure = await close(m.dir, { candidate: 'unfrozen', admitClosure: true, now: T + 321 * MIN });
  const decisions = await rows(m.dir, 'decisions.jsonl');
  assert.deepEqual([decisions.at(-1).decision.phase, decisions.at(-1).reconciliation.status], ['closure', 'renewed']);
  assert.equal(closure.status, 'incomplete');
  const w = closure.quota.windows.fiveHour;
  assert.deepEqual([w.status, w.basis, w.carried, w.segments, w.delta, w.bound], ['measured', 'consumed-since-baseline-segmented', 10, 2, 19, 'lower-bound']);
  assert.deepEqual(w.unobserved, [{ from: at(61), to: at(300) }]);
  assert.equal(closure.quota.windows.weekly.delta, 0);
});

test('Q.3 status is read-only: no acquisition, reconciliation, authorization or write', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 20)); await admit(m.dir, 'execution', { now: T + 61 * MIN });
  await m.set(snap(320, 600, 9));
  const before = await journals(m.dir), acquisitions = await m.acquisitions(), names = await readdir(m.dir);
  const view = await status(m.dir, { now: T + 321 * MIN });
  assert.deepEqual(await journals(m.dir), before);
  assert.equal(await m.acquisitions(), acquisitions);
  assert.deepEqual(await readdir(m.dir), names);
  assert.deepEqual([view.contracts, view.accounting.fiveHour.consumed, view.accounting.fiveHour.segments], [{ renewal: 2, continuity: 1 }, 10, 1]);
});

test('Q.3 owner adoption makes v2 effective prospectively for a v1 mission; mission.json and history stay intact', async t => {
  // Adoption is stamped with the wall clock: earlier records lie in the past, later transitions after it.
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q3-')); t.after(() => rm(root, { recursive: true, force: true }));
  const R = Date.now() - 100 * MIN, m = n => new Date(R + n * MIN).toISOString();
  const real = (minute, reset, five, week = 3) => ({ provider: 'codex', source: 'native', capturedAt: m(minute),
    windows: { fiveHour: { usedPercent: five, resetsAt: m(reset) }, weekly: { usedPercent: week, resetsAt: m(WEEK) } } });
  const dir = path.join(root, 'mission');
  await begin(dir, { policy: { ...policy, deadline: m(50000) }, baseline: real(0, 300, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: R, renewalVersion: 1 });
  assert.equal((await admit(dir, 'execution', { snapshot: real(60, 300, 20), now: R + 61 * MIN })).admit, true);
  const record = await readFile(path.join(dir, 'mission.json'), 'utf8');
  await assert.rejects(adoptRenewal(dir, { version: 2, reason: 'no owner' }), /explicit owner/);
  await assert.rejects(adoptRenewal(dir, { version: 3, authorizedBy: 'owner', reason: 'x' }), /explicit owner/);
  const adopted = await adoptRenewal(dir, { version: 2, authorizedBy: 'owner', reason: 'prospective v2 reconciliation' });
  assert.deepEqual([adopted.status, adopted.admission], ['adopted', false]);
  const [event] = await rows(dir, 'events.jsonl');
  assert.deepEqual([event.kind, event.data.version, event.data.previousVersion, event.data.historyCounts], ['renewal-policy', 2, 1, { decisions: 1, observations: 1, renewals: 0 }]);
  assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), record, 'mission.json is never rewritten');
  assert.equal((await adoptRenewal(dir, { version: 2, authorizedBy: 'owner', reason: 'again' })).status, 'unchanged');
  // Earlier accounting is unchanged (one segment); later resets are reconciled under v2.
  const decision = await admit(dir, 'validation', { snapshot: real(320, 600, 9), now: R + 321 * MIN });
  assert.deepEqual([decision.admit, decision.reconciliation.status, decision.windows.fiveHour.consumed], [true, 'renewed', 19]);
  assert.equal((await status(dir, { now: R + 322 * MIN })).contracts.renewal, 2);
  // The advisory reader refuses an adopted mission rather than reading it under v1.
  assert.equal(checkBudget({ missionDir: dir, phase: 'execution', current: real(325, 600, 9), now: R + 325 * MIN }).status, 'invalid');
});

test('Q.3 adoption is refused after a renewal event, for a v2 mission (unchanged), and when it would precede recorded evidence', async t => {
  const renewed = await mission(t, { renewalVersion: 1 });
  assert.equal((await renew(renewed.dir, { snapshot: snap(310, 600, 4), now: T + 311 * MIN })).status, 'renewed');
  await assert.rejects(adoptRenewal(renewed.dir, { version: 2, authorizedBy: 'owner', reason: 'too late' }), /without renewal events/);
  const v2 = await mission(t);
  assert.equal((await adoptRenewal(v2.dir, { version: 2, authorizedBy: 'owner', reason: 'already v2' })).status, 'unchanged');
  // A record dated after now cannot be sealed by an adoption made now (common resolver rule).
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q3-')); t.after(() => rm(root, { recursive: true, force: true }));
  const R = Date.now(), m = n => new Date(R + n * MIN).toISOString();
  const real = (minute, five) => ({ provider: 'codex', source: 'native', capturedAt: m(minute),
    windows: { fiveHour: { usedPercent: five, resetsAt: m(300) }, weekly: { usedPercent: 3, resetsAt: m(WEEK) } } });
  const dir = path.join(root, 'mission');
  await begin(dir, { policy: { ...policy, deadline: m(50000) }, baseline: real(0, 10), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: R, renewalVersion: 1 });
  assert.equal((await renew(dir, { snapshot: real(2, 10), now: R + 2 * MIN + 1000 })).status, 'unchanged');
  await assert.rejects(adoptRenewal(dir, { version: 2, authorizedBy: 'owner', reason: 'would precede evidence' }), /precedes recorded evidence/);
  assert.equal(await readFile(path.join(dir, 'events.jsonl'), 'utf8'), '');
});

test('Q.3 forged or incompatible renewal adoptions are refused; unknown contracts stay refused', () => {
  const adoption = (data, at = new Date(T).toISOString()) => ({ kind: 'renewal-policy', at, data: { version: 2, previousVersion: 1, authorizedBy: 'owner', reason: 'r',
    historicalEvidence: digest({}), historyCounts: { decisions: 0, observations: 0, renewals: 0 }, ...data } });
  const v1 = { renewalVersion: 1 }, v2 = { renewalVersion: 2 };
  assert.equal(effectiveRenewalContract(v1, [adoption({})]), 2);
  assert.equal(accountingMission(v1, [adoption({})]).renewalVersion, 2);
  assert.equal(accountingMission(v1, []), v1, 'no adoption: the same record');
  for (const [mission, rows] of [[v2, [adoption({})]], [v1, [adoption({}), adoption({})]], [v1, [adoption({ previousVersion: 2 })]],
    [v1, [adoption({ historyCounts: { decisions: 0, observations: 0, renewals: 1 } })]], [v1, [adoption({ version: 3 })]]]) {
    assert.throws(() => effectiveRenewalContract(mission, rows), /ambiguous or incompatible renewal contract adoption/);
  }
  // The lifecycle chain refuses a rehashed renewal-policy record that is not a sealed v1 -> v2 adoption.
  const row = (data, sequence = 1, previous = null) => { const body = { type: 'lifecycle-event', version: 1, sequence, previous, kind: 'renewal-policy', actor: 'owner', at: new Date(T).toISOString(),
    data: { version: 2, previousVersion: 1, authorizedBy: 'owner', reason: 'r', historicalEvidence: digest({}), historyCounts: { decisions: 0, observations: 0, renewals: 0 }, ...data } };
    return { ...body, hash: digest(body) }; };
  validateLifecycleEvents([row({})]);
  for (const data of [{ historyCounts: { decisions: 0, observations: 0, renewals: 2 } }, { previousVersion: 2 }, { authorizedBy: 'agent' }, { version: 1 }]) {
    assert.throws(() => validateLifecycleEvents([row(data)]), /invalid lifecycle event chain/);
  }
});

// ---- Correction 1: every reader replays an adopted mission under its effective contract ----

async function adoptedBlocked(t, { admitFirst = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-q3-')); t.after(() => rm(root, { recursive: true, force: true }));
  const R = Date.now() - 100 * MIN, m = n => new Date(R + n * MIN).toISOString();
  const real = (minute, reset, five) => ({ provider: 'codex', source: 'native', capturedAt: m(minute),
    windows: { fiveHour: { usedPercent: five, resetsAt: m(reset) }, weekly: { usedPercent: 3, resetsAt: m(WEEK) } } });
  const dir = path.join(root, 'mission'), command = [process.execPath, '-e', 'process.exit(1)'];
  await begin(dir, { policy: { ...policy, deadline: m(50000) }, baseline: real(0, 300, 10), snapshotCommand: command }, { now: R, renewalVersion: 1 });
  if (admitFirst) await admit(dir, 'execution', { snapshot: real(60, 300, 30), now: R + 61 * MIN });
  await adoptRenewal(dir, { version: 2, authorizedBy: 'owner', reason: 'prospective' });
  return { root, dir, command, R, real };
}

test('Q.3 correction: recover replays an adopted mission holding a v2 renewal (reaches its own eligibility checks)', async t => {
  const f = await adoptedBlocked(t);
  const refused = await admit(f.dir, 'execution', { snapshot: f.real(320, 600, 9), now: f.R + 321 * MIN });
  assert.deepEqual([refused.admit, refused.reconciliation.status], [false, 'renewed']);
  await assert.rejects(recover(f.dir, { into: path.join(f.root, 'next'), budget: { policy: { ...policy, deadline: new Date(f.R + 50000 * MIN).toISOString() }, snapshotCommand: f.command },
    candidate: 'c', criteriaHash: 'a'.repeat(64), reason: 'synthetic', authorizedBy: 'owner' }), /criteria continuity unavailable/);
  // The read-only status replays it too.
  assert.equal((await status(f.dir, { now: f.R + 322 * MIN })).accounting.fiveHour.consumed, 29);
});

test('Q.3 correction: continuity adoption replays an adopted mission holding a v2 renewal', async t => {
  const f = await adoptedBlocked(t, { admitFirst: false });
  assert.equal((await renew(f.dir, { snapshot: f.real(310, 600, 4), now: f.R + 311 * MIN })).status, 'renewed');
  // Not "invalid renewal chain": the adoption is evaluated (and here refused, being later than the future-dated renewal).
  await assert.rejects(adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'after renewal' }), /precedes recorded evidence/);
});

test('Q.3 real interruptions: a failed renewal append or decision append leaves a replayable mission that reconciles once', async t => {
  const m = await mission(t);
  await m.set(snap(60, 300, 20)); await admit(m.dir, 'execution', { now: T + 61 * MIN });
  const renewals = path.join(m.dir, 'renewals.jsonl'), decisionsFile = path.join(m.dir, 'decisions.jsonl');
  // (1) Interruption after the observation, before the renewal event.
  await m.set(snap(320, 600, 9));
  await chmod(renewals, 0o400);
  await assert.rejects(admit(m.dir, 'validation', { now: T + 321 * MIN }));
  await chmod(renewals, 0o600);
  assert.deepEqual([(await rows(m.dir, 'renewals.jsonl')).length, (await rows(m.dir, 'decisions.jsonl')).length], [0, 1]);
  // (2) Interruption after the renewal event, before the decision.
  await chmod(decisionsFile, 0o400);
  await assert.rejects(admit(m.dir, 'validation', { now: T + 322 * MIN }));
  await chmod(decisionsFile, 0o600);
  assert.deepEqual([(await rows(m.dir, 'renewals.jsonl')).length, (await rows(m.dir, 'decisions.jsonl')).length], [1, 1]);
  // (3) Resumption: no second renewal, the closed segment counted once, grants only by the decision.
  const decision = await admit(m.dir, 'validation', { now: T + 323 * MIN });
  assert.deepEqual([decision.admit, decision.reconciliation.status, decision.windows.fiveHour.consumed], [true, 'unchanged', 19]);
  assert.equal((await rows(m.dir, 'renewals.jsonl')).length, 1);
});

test('Q.3/Q.5: integrity errors abort the admission; out-of-order decision clocks no longer block v2 reconciliation (audited)', async t => {
  // Invalid recorded window evidence is an integrity error: nothing is decided or renewed.
  const a = await mission(t);
  await a.set(snap(60, 300, 20)); await admit(a.dir, 'execution', { now: T + 61 * MIN });
  const [row] = await rows(a.dir, 'decisions.jsonl');
  await writeFile(path.join(a.dir, 'decisions.jsonl'), `${JSON.stringify({ ...row, decision: { ...row.decision, windows: { fiveHour: { used: 101, resetsAt: at(300) } } } })}\n`);
  await a.set(snap(320, 600, 9));
  const observations = (await rows(a.dir, 'observations.jsonl')).length;
  // Refused by the replay before any write (or, failing that, by the eligibility integrity check).
  await assert.rejects(admit(a.dir, 'validation', { now: T + 321 * MIN }), /successful admission contradicts retained accounting|invalid recorded window evidence/);
  assert.equal((await rows(a.dir, 'observations.jsonl')).length, observations, 'no observation recorded');
  assert.equal((await rows(a.dir, 'decisions.jsonl')).length, 1, 'no decision recorded');
  assert.deepEqual(await rows(a.dir, 'renewals.jsonl'), []);
  // A decision recorded with an earlier explicit clock is accepted history, not corruption. Since INT-09Z-Q.5 the
  // v2 reconciliation proceeds and records the temporal disorder for audit; nothing is rewritten or reset.
  const b = await mission(t);
  await b.set(snap(60, 300, 20)); await admit(b.dir, 'execution', { now: T + 61 * MIN });
  assert.equal((await admit(b.dir, 'execution', { now: T + 30 * MIN, snapshot: snap(29, 300, 20) })).admit, true);
  await b.set(snap(320, 600, 9));
  const later = await admit(b.dir, 'validation', { now: T + 321 * MIN });
  assert.deepEqual([later.reconciliation.status, later.reconciliation.historyOrder, later.admit, later.windows.fiveHour.consumed],
    ['renewed', { status: 'out-of-order', decisions: 1 }, true, 19]);
  assert.equal((await status(b.dir, { now: T + 322 * MIN })).admissions, 3);
});
