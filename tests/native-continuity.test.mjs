import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { admitDispatch, normalizeSnapshot, windowContinuity, quotaMovement } from '../core/budget-gate.mjs';
import { accountingObservation, retainedAccounting, evaluateAccountingAdmission } from '../orchestration/native/renewal.mjs';
import { begin, admit, renew, advance, recordIntervention, readMission, adoptContinuity, missionEvidence, close } from '../orchestration/native/mission.mjs';

// Fix one suite anchor so native lifecycle fixtures stay fresh without regenerating window identity.
const T = Date.now();
const R = T + 5 * 3600000 - 5 * 60000;
const at = n => new Date(n).toISOString();
const sample = (used = 4, delta = 0, captured = T, provider = 'codex') => ({ provider, source: 'native', capturedAt: at(captured), windows: {
  fiveHour: { usedPercent: used, resetsAt: at(R + delta) }, weekly: { usedPercent: 27, resetsAt: '2027-01-04T00:16:05.000Z' }
} });
const policy = () => ({ deadline: at(R + 86400000), maxSnapshotAgeMs: 120000, snapshotSources: ['native'],
  timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 25, reserve: { correction: 2, validation: 4, closure: 3 } }, weekly: { ceiling: 8, reserve: { correction: 1, validation: 1, closure: 1 } } } });
function stateFor(base) {
  const b = normalizeSnapshot(base);
  return Object.fromEntries(Object.entries(b.windows).map(([name, w]) => [name, { anchor: b, high: w.used, reset: w.used > 0 ? w.resetsAt : null, projection: w.resetsAt }]));
}
function compare(base, current, version, now = Date.parse(current.capturedAt), state = stateFor(base)) {
  const gate = admitDispatch({ policy: policy(), phase: 'execution', baseline: base, current, now, continuityVersion: version, retainedWindows: state });
  const accounted = accountingObservation(state, normalizeSnapshot(current), [], undefined, version, now);
  return { gate, accounted };
}

test('recorded one-second variation has consistent versioned admission/accounting, without modifying raw samples', () => {
  const base = sample(), next = sample(4, -1000, T + 631);
  const original = JSON.stringify([base, next]);
  assert.equal(compare(base, next, 1).gate.admit, false);
  const result = compare(base, next, 2);
  assert.equal(result.gate.admit, true);
  assert.deepEqual(result.accounted.conflicts, []);
  assert.equal(result.accounted.state.fiveHour.reset, at(R));
  assert.equal(JSON.stringify([base, next]), original);
  assert.equal(quotaMovement(base, next, { continuityVersion: 2 }).windows.fiveHour.delta, 0);
});

test('fixed positive anchor permits repeated bounded metadata changes but never cumulative drift', () => {
  const base = sample(); let state = stateFor(base);
  for (const [i, delta] of [-1000, -1000, 1000, 0, -1000].entries()) {
    const result = compare(base, sample(4 + i, delta, T + 1000 + i), 2, T + 1001 + i, state);
    assert.equal(result.gate.admit, true);
    assert.deepEqual(result.accounted.conflicts, []);
    state = result.accounted.state;
    assert.equal(state.fiveHour.reset, at(R));
  }
  const drift = compare(base, sample(9, -2000, T + 2000), 2, T + 2001, state);
  assert.equal(drift.gate.admit, false);
  assert.match(drift.accounted.conflicts.join(), /identity ambiguous/);
  assert.equal(drift.accounted.state.fiveHour.reset, at(R));
});

test('earliest expiry, genuine successors, usage regression and provider/window incompatibility fail closed', () => {
  const base = sample();
  for (const next of [sample(5, 0, R - 1000), sample(5, 1000, R - 1000), sample(5, 18000000, R + 1), sample(3, -1000, T + 1), sample(5, -1000, T + 1, 'claude')]) {
    const result = compare(base, next, 2);
    assert.equal(result.gate.admit, false);
    assert.ok(result.accounted.conflicts.length > 0);
  }
  const missing = sample(5, 0, T + 1); delete missing.windows.fiveHour;
  assert.equal(compare(base, missing, 2).gate.admit, false);
  const weekly = sample(5, -1000, T + 1); weekly.windows.weekly.resetsAt = '2027-01-04T00:16:04.000Z';
  assert.equal(compare(base, weekly, 2).gate.admit, false);
  assert.equal(compare(sample(4, 0, T, 'claude'), sample(5, -1000, T + 1, 'claude'), 2).gate.admit, false);
});

test('explicit clocks and existing manual/idle rules remain distinct from native positive-anchor uncertainty', () => {
  const base = sample(), next = sample(5, -1000, T + 1000);
  assert.equal(compare(base, next, 2, T).gate.admit, false);
  const manual = { ...next, source: 'manual', windows: { ...next.windows, fiveHour: { remainingPercent: 95, resetsAt: at(R - 1000) }, weekly: { remainingPercent: 73, resetsAt: '2027-01-04T00:16:05.000Z' } } };
  const accepted = admitDispatch({ policy: { ...policy(), snapshotSources: ['native', 'manual'] }, phase: 'execution', baseline: base, current: manual, now: T + 2000, continuityVersion: 2 });
  assert.equal(accepted.admit, true);
  const idle = sample(0, 0), slid = sample(1, 2000, T + 3000);
  const result = compare(idle, slid, 2);
  assert.equal(result.gate.admit, true); assert.deepEqual(result.accounted.conflicts, []);
});

async function fixture(t, continuityVersion = 2) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-continuity-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const baseline = sample(4, 0, Date.now());
  const budget = { policy: policy(), baseline, snapshotCommand: [process.execPath, '-e', 'throw Error("no native acquisition expected")'] };
  return { root, dir: path.join(root, 'mission'), baseline, budget, continuityVersion };
}

test('prospective owner adoption preserves historical verdicts and constrains future usage by rejected raw high-water', async t => {
  const f = await fixture(t, 1);
  await begin(f.dir, f.budget, { continuityVersion: 1 });
  for (const used of [4, 8]) {
    const next = sample(used, -1000, Date.now());
    assert.equal((await admit(f.dir, 'execution', { snapshot: next })).admit, false);
  }
  const names = ['mission.json', 'decisions.jsonl', 'observations.jsonl'];
  const original = await Promise.all(names.map(n => readFile(path.join(f.dir, n), 'utf8')));
  await assert.rejects(adoptContinuity(f.dir, { version: 2, reason: 'prospective qualified contract' }), /owner/);
  const adopted = await adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'prospective qualified contract' });
  assert.equal(adopted.admission, false);
  assert.deepEqual(await Promise.all(names.map(n => readFile(path.join(f.dir, n), 'utf8'))), original);
  const low = await admit(f.dir, 'execution', { snapshot: sample(7, -1000, Date.now()) });
  assert.equal(low.admit, false);
  assert.match(low.reasons.join(), /regressed|unexpected reset/);
});

test('owner adoption admits matching high-water observation, retains rejected records and cannot follow successful admission', async t => {
  const f = await fixture(t, 1); await begin(f.dir, f.budget, { continuityVersion: 1 });
  await admit(f.dir, 'execution', { snapshot: sample(8, -1000, Date.now()) });
  const prior = await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8');
  await adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'qualified prospective contract' });
  const result = await admit(f.dir, 'execution', { snapshot: sample(9, -1000, Date.now()) });
  assert.equal(result.admit, true);
  assert.ok((await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8')).startsWith(prior));
  const rows = (await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(rows[0].decision.admit, false); assert.equal(rows[0].continuityVersion, 1);
  assert.equal(rows[1].continuityVersion, 2);
  await assert.rejects(adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'too late' }), /historical admission/);
});

test('adoption rejects unresolved out-of-interval historical metadata instead of laundering it', async t => {
  const f = await fixture(t, 1); await begin(f.dir, f.budget, { continuityVersion: 1 });
  await admit(f.dir, 'execution', { snapshot: sample(8, -2000, Date.now()) });
  await assert.rejects(adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'not resolved' }), /ambiguous/);
});

test('never-admitted renewal validates refused-entry and approval instrumentation, then proves a real reset', async t => {
  const f = await fixture(t);
  const p = { ...f.budget.policy, deadline: at(R + 86400000) };
  const rootBudget = { ...f.budget, policy: p };
  await advance(f.dir, { phase: 'execution', budget: rootBudget, beginOptions: { continuityVersion: 2 }, actor: 'agent' });
  await recordIntervention(f.dir, { kind: 'native-approval-request', actor: 'agent' });
  const decisions = await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8');
  const future = sample(2, 18000000, R + 2000);
  const result = await renew(f.dir, { snapshot: future, now: R + 2001 });
  assert.equal(result.status, 'renewed'); assert.equal(result.admission, false);
  assert.equal(await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8'), decisions);
  assert.equal((await readMission(f.dir)).baseline.windows.fiveHour.resetsAt, at(R));
});

test('renewal rejects active, ambiguous, malformed and unknown evidence without native acquisition', async t => {
  for (const variant of ['successful', 'manual', 'unknown', 'malformed', 'active-event']) {
    // Renewal contract v1 eligibility (v2, the default since INT-09Z-Q.3, reconciles during an active mission).
    const f = await fixture(t); await begin(f.dir, f.budget, { renewalVersion: 1 });
    if (variant === 'successful') await admit(f.dir, 'execution', { snapshot: sample(4, 0, Date.now()) });
    if (variant === 'manual') await recordIntervention(f.dir, { kind: 'manual-terminal-intervention', actor: 'owner' });
    if (variant === 'unknown') await writeFile(path.join(f.dir, 'unknown.json'), '{}');
    if (variant === 'malformed') await writeFile(path.join(f.dir, 'events.jsonl'), '{');
    if (variant === 'active-event') await advance(f.dir, { phase: 'correction', actor: 'agent' });
    await assert.rejects(renew(f.dir, { snapshot: sample(2, 18000000, R + 2000), now: R + 2001 }), /refused|lifecycle event|truncated/);
  }
});


test('empty instrumentation is renewable for both implementation and explicit analysis modes', async t => {
  for (const mode of ['implementation', 'analysis']) {
    const f = await fixture(t); await begin(f.dir, f.budget, { mode });
    assert.equal((await readFile(path.join(f.dir, 'events.jsonl'), 'utf8')), '');
    const result = await renew(f.dir, { snapshot: sample(2, 18000000, R + 2000), now: R + 2001 });
    assert.equal(result.status, 'renewed'); assert.equal(result.admission, false);
  }
});

test('prospective adoption: a transition dated before the adoption is refused before any write and the mission stays readable (INT-09Z-Q.2)', async t => {
  const f = await fixture(t, 1); await begin(f.dir, f.budget, { continuityVersion: 1 });
  const originalNow = Date.now();
  await adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'prospective only' });
  const names = ['decisions.jsonl', 'observations.jsonl'];
  const before = await Promise.all(names.map(n => readFile(path.join(f.dir, n), 'utf8')));
  await assert.rejects(admit(f.dir, 'execution', { now: originalNow - 1, snapshot: sample(4, -1000, originalNow - 2) }), /ambiguous or retroactive/);
  assert.deepEqual(await Promise.all(names.map(n => readFile(path.join(f.dir, n), 'utf8'))), before);
  const later = await admit(f.dir, 'execution', { snapshot: sample(4, -1000, Date.now()) });
  // Readable and decided as expected (INT-09Z-Q.3 strengthens the Q.2 readability check to the verdict).
  assert.deepEqual([later.admit, later.reasons], [true, []], 'the mission remains readable and admits after the refused backdated transition');
});


test('manual-established approximate identity survives later native observations without native-quantum reinterpretation', () => {
  const base = sample(0), initial = stateFor(base);
  const raw = sample(4, 60000, T + 100);
  const manual = { ...raw, source: 'manual', windows: Object.fromEntries(Object.entries(raw.windows).map(([name, w]) => [name, { remainingPercent: 100 - w.usedPercent, resetsAt: w.resetsAt }])) };
  const established = accountingObservation(initial, normalizeSnapshot(manual), [], undefined, 2, T + 100);
  assert.deepEqual(established.conflicts, []);
  assert.equal(established.state.fiveHour.approximate, true);
  const native = sample(5, 90000, T + 200);
  const next = accountingObservation(established.state, normalizeSnapshot(native), [], undefined, 2, T + 200);
  assert.deepEqual(next.conflicts, []);
  assert.equal(next.state.fiveHour.reset, at(R + 60000));
  assert.equal(next.state.fiveHour.approximate, true);
  const p = policy(); p.snapshotSources = ['native', 'manual'];
  const admitted = admitDispatch({ policy: p, phase: 'execution', baseline: base, current: native, now: T + 200, continuityVersion: 2, retainedWindows: established.state });
  assert.equal(admitted.admit, true);
  assert.equal(quotaMovement(base, native, { continuityVersion: 2, retainedWindows: established.state }).windows.fiveHour.status, 'measured');
  const drift = sample(6, 361000, T + 300); // beyond five-minute manual uncertainty around the fixed identity
  assert.equal(accountingObservation(next.state, normalizeSnapshot(drift), [], undefined, 2, T + 300).conflicts.length, 1);
  assert.equal(accountingObservation(next.state, normalizeSnapshot(sample(4, 90000, T + 300)), [], undefined, 2, T + 300).conflicts.length, 1);
});

test('closure uses the prospectively adopted contract for conflict checks and leaves prior refusals unchanged', async t => {
  const f = await fixture(t, 1);
  await begin(f.dir, f.budget, { continuityVersion: 1 });
  assert.equal((await admit(f.dir, 'execution', { snapshot: sample(8, -1000, Date.now()) })).admit, false);
  const refused = await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8');
  await adoptContinuity(f.dir, { version: 2, authorizedBy: 'owner', reason: 'Synthetic prospective closure regression' });
  assert.equal((await admit(f.dir, 'execution', { snapshot: sample(9, -1000, Date.now()) })).admit, true);
  const result = await close(f.dir, { candidate: 'unfrozen-fixture', snapshot: sample(10, -1000, Date.now()) });
  assert.notEqual(result.status, 'closed', 'Synthetic quota-path test does not qualify an unfrozen candidate');
  assert.equal(result.quota.status, 'measured');
  assert.equal(result.quota.windows.fiveHour.delta, 6);
  assert.ok((await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8')).startsWith(refused));
});
