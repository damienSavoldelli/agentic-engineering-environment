// D4.2: isolated journals, synthetic observations and deterministic clocks; no provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { begin, admit, renew, close, status } from '../orchestration/native/mission.mjs';
import { admitDispatch, quotaMovement } from '../core/budget-gate.mjs';
import { accountingObservation, retainedAccounting, resolveRenewals } from '../orchestration/native/renewal.mjs';

const T = Date.parse('2026-12-01T00:00:00Z');
const at = n => new Date(T + n * 60000).toISOString();
const snap = (minute, fiveReset = 60, weekReset = 120, five = 80, week = 20) => ({
  provider: 'codex', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(fiveReset) }, weekly: { usedPercent: week, resetsAt: at(weekReset) } },
});
const p = { deadline: at(500), maxSnapshotAgeMs: 900000, snapshotSources: ['native'],
  timeReserveMs: { correction: 900000, validation: 600000, closure: 300000 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } },
    weekly: { ceiling: 12, reserve: { correction: 1, validation: 2, closure: 1 } } } };

async function fixture(t, baseline = snap(0), policy = p) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-renewal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // This suite qualifies renewal contract v1 (new missions default to v2 since INT-09Z-Q.3).
  await begin(dir, { policy, baseline, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic', renewalVersion: 1 });
  return dir;
}
const json = async (dir, name) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
const events = async dir => (await readFile(path.join(dir, 'renewals.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);

test('renewal matrix: five-hour, weekly, both, neither; each unchanged anchor preserves consumption', async t => {
  for (const [label, baseline, current, expected, usage] of [
    ['five', snap(0), snap(61, 360, 120, 2, 23), ['fiveHour'], [0, 3]],
    ['week', snap(0, 240, 60, 70), snap(61, 240, 10080, 73, 2), ['weekly'], [3, 0]],
    ['both', snap(0, 60, 60), snap(61, 360, 10080, 2, 2), ['fiveHour', 'weekly'], [0, 0]],
    ['neither', snap(0), snap(1, 60, 120, 81, 21), [], [1, 1]],
  ]) await t.test(label, async t => {
    const dir = await fixture(t, baseline);
    const original = await readFile(path.join(dir, 'mission.json'), 'utf8');
    const result = await renew(dir, { snapshot: current, now: Date.parse(current.capturedAt) });
    assert.deepEqual(result.renewed, expected);
    assert.equal(result.admission, false);
    assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), original);
    assert.equal(await readFile(path.join(dir, 'decisions.jsonl'), 'utf8'), '');
    const rows = await events(dir);
    assert.equal(rows.length, expected.length ? 1 : 0);
    const state = resolveRenewals(await json(dir, 'mission.json'), [], rows);
    const decision = admitDispatch({ policy: p, baseline, current, windowBaselines: state.windowBaselines, phase: 'execution', now: Date.parse(current.capturedAt) });
    assert.equal(decision.admit, true);
    assert.deepEqual([decision.windows.fiveHour.consumed, decision.windows.weekly.consumed], usage);
    const q = quotaMovement(baseline, current, state);
    assert.deepEqual([q.windows.fiveHour.delta, q.windows.weekly.delta], usage);
    assert.equal(q.missionAttribution, 'not-inferred');
    assert.equal((await stat(path.join(dir, 'renewals.jsonl'))).mode & 0o777, 0o600);
  });
});

test('previous refusal is preserved; renewal alone grants nothing; first later admission permanently seals eligibility', async t => {
  const dir = await fixture(t, snap(0, 60, 240, 96, 20));
  const failed = await admit(dir, 'execution', { snapshot: snap(1, 60, 240, 96, 20), now: T + 60000 });
  assert.equal(failed.admit, false);
  const before = await readFile(path.join(dir, 'decisions.jsonl'), 'utf8');
  await renew(dir, { snapshot: snap(61, 360, 240, 2, 22), now: T + 61 * 60000 });
  assert.equal(await readFile(path.join(dir, 'decisions.jsonl'), 'utf8'), before);
  assert.equal((await status(dir)).lastDecision.admit, false);
  assert.equal((await admit(dir, 'execution', { snapshot: snap(62, 360, 240, 4, 23), now: T + 62 * 60000 })).admit, true);
  await assert.rejects(renew(dir, { snapshot: snap(361, 660, 480, 2, 1), now: T + 361 * 60000 }), /historical admission succeeded/);
  assert.equal((await events(dir)).length, 1);
});

test('any successful phase permanently prevents renewal, including an older success followed by a refusal', async t => {
  for (const phase of ['execution', 'validation', 'correction', 'closure']) await t.test(phase, async t => {
    const dir = await fixture(t);
    assert.equal((await admit(dir, phase, { snapshot: snap(1), now: T + 60000 })).admit, true);
    await admit(dir, 'execution', { snapshot: snap(61, 360, 120, 2, 20), now: T + 61 * 60000 });
    await assert.rejects(renew(dir, { snapshot: snap(61, 360, 120, 2, 20), now: T + 61 * 60000 }), /permanently forbidden/);
  });
});

test('invalid acquisition, sources, provider, freshness, resets, deadlines and reserves refuse without changing evidence', async t => {
  const cases = [
    ['stale', snap(61, 360, 240, 2, 20), 80],
    ['future', snap(80, 360, 240, 2, 20), 61],
    ['missing', { provider: 'codex' }, 61],
    ['unauthorized', { ...snap(61, 360, 240, 2, 20), source: 'manual', windows: { fiveHour: { remainingPercent: 98, resetsAt: at(360) }, weekly: { remainingPercent: 80, resetsAt: at(240) } } }, 61],
    ['provider', { ...snap(61, 360, 240, 2, 20), provider: 'claude' }, 61],
    ['premature', snap(59, 360, 240, 2, 20), 59],
    ['regressing identity', snap(61, 30, 240, 2, 20), 61],
    ['expired same identity', snap(61, 60, 240, 80, 20), 61],
    ['unchanged usage decrease', snap(61, 360, 240, 2, 19), 61],
    ['missing window', { ...snap(61), windows: { fiveHour: { usedPercent: 2, resetsAt: at(360) } } }, 61],
    ['provider capacity', { ...snap(61, 360, 240, 99, 20), limitReached: true }, 61],
    ['deadline', snap(480, 780, 10080, 2, 20), 480],
    ['unchanged window budget', snap(61, 360, 240, 2, 28), 61],
  ];
  for (const [label, snapshot, minute] of cases) await t.test(label, async t => {
    const dir = await fixture(t, snap(0, 60, 240));
    const before = await readFile(path.join(dir, 'mission.json'), 'utf8');
    await assert.rejects(renew(dir, { snapshot, now: T + minute * 60000 }));
    assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), before);
    assert.equal((await events(dir)).length, 0);
  });
});

test('closed, frozen, active, missing, unsafe and inconsistent records fail closed', async t => {
  for (const [name, content] of [['closure.json', '{}'], ['candidates.jsonl', ''], ['gates.jsonl', ''], ['active', 'unknown'], ['mission.json', '{}'], ['decisions.jsonl', '{'], ['renewals.jsonl', '{']]) await t.test(name, async t => {
    const dir = await fixture(t);
    await writeFile(path.join(dir, name), content, { mode: 0o600 });
    await assert.rejects(renew(dir, { snapshot: snap(61, 360, 120, 2, 20), now: T + 61 * 60000 }));
  });
  const dir = await fixture(t);
  await rm(path.join(dir, 'decisions.jsonl'));
  await assert.rejects(renew(dir, { snapshot: snap(61), now: T + 61 * 60000 }), /ENOENT/);
  await symlink(path.join(dir, 'mission.json'), path.join(dir, 'decisions.jsonl'));
  await assert.rejects(renew(dir, { snapshot: snap(61), now: T + 61 * 60000 }), /unsafe native record/);
  const active = await fixture(t);
  const mission = await json(active, 'mission.json');
  await writeFile(path.join(active, 'mission.json'), JSON.stringify({ ...mission, active: true }), { mode: 0o600 });
  await assert.rejects(renew(active, { snapshot: snap(61), now: T + 61 * 60000 }), /ambiguous mission identity/);
  delete mission.prerequisites;
  await writeFile(path.join(active, 'mission.json'), JSON.stringify(mission), { mode: 0o600 });
  await assert.rejects(renew(active, { snapshot: snap(61), now: T + 61 * 60000 }), /ambiguous mission identity/);
});

test('admission/renewal races serialize: no admission may cross an in-flight renewal', async t => {
  const dir = await fixture(t);
  let contender;
  const result = await renew(dir, { now: T + 61 * 60000, get snapshot() {
    contender = admit(dir, 'execution', { snapshot: snap(61, 360, 120, 2, 20), now: T + 61 * 60000 });
    // Attach immediately: the expected conflict must not become an unhandled rejection.
    contender.catch(() => {});
    return snap(61, 360, 120, 2, 20);
  } });
  assert.equal(result.status, 'renewed');
  await assert.rejects(contender, /busy or interrupted/);
  assert.equal(await readFile(path.join(dir, 'decisions.jsonl'), 'utf8'), '');
  assert.equal((await admit(dir, 'execution', { snapshot: snap(62, 360, 120, 3, 21), now: T + 62 * 60000 })).admit, true);
});

test('a first successful admission wins its lock before a competing renewal; no anchor is changed', async t => {
  const dir = await fixture(t);
  let contender;
  const decision = await admit(dir, 'execution', { now: T + 60000, get snapshot() {
    contender = renew(dir, { snapshot: snap(61, 360, 120, 2, 20), now: T + 61 * 60000 });
    contender.catch(() => {});
    return snap(1);
  } });
  assert.equal(decision.admit, true);
  await assert.rejects(contender, /busy or interrupted/);
  assert.equal((await events(dir)).length, 0);
});

test('unchanged-window regressions against a previous renewal observation are refused, not merely compared to its original anchor', async t => {
  const dir = await fixture(t, snap(0, 60, 240));
  await renew(dir, { snapshot: snap(61, 360, 240, 2, 23), now: T + 61 * 60000 });
  await assert.rejects(renew(dir, { snapshot: snap(62, 360, 240, 3, 21), now: T + 62 * 60000 }), /regressed against recorded evidence/);
  const regressed = await admit(dir, 'execution', { snapshot: snap(62, 360, 240, 3, 21), now: T + 62 * 60000 });
  assert.equal(regressed.admit, false);
  assert.match(regressed.reasons.join('; '), /observation regressed after renewal/);
  assert.equal((await events(dir)).length, 1);
});

test('repeated renewal is idempotent; interrupted lock or journal refuses with no automatic repair', async t => {
  const dir = await fixture(t, snap(0, 60, 240));
  const options = { snapshot: snap(61, 360, 240, 2, 22), now: T + 61 * 60000 };
  await renew(dir, options);
  const before = await readFile(path.join(dir, 'renewals.jsonl'), 'utf8');
  assert.equal((await renew(dir, options)).status, 'unchanged');
  assert.equal(await readFile(path.join(dir, 'renewals.jsonl'), 'utf8'), before);
  await writeFile(path.join(dir, 'transition.lock'), '', { mode: 0o600 });
  await assert.rejects(renew(dir, options), /busy or interrupted/);
  await assert.rejects(admit(dir, 'execution', options), /busy or interrupted/);
  assert.equal(await readFile(path.join(dir, 'transition.lock'), 'utf8'), '');
  await rm(path.join(dir, 'transition.lock')); // fixture restoration only, never production repair
  await writeFile(path.join(dir, 'renewals.jsonl'), before + '{', { mode: 0o600 });
  await assert.rejects(renew(dir, options), /truncated/);
  await assert.rejects(admit(dir, 'execution', options), /truncated/);
  assert.equal(await readFile(path.join(dir, 'renewals.jsonl'), 'utf8'), before + '{');
});

test('multi-event anchors retain history and policy; closure reports renewal-based quota without hiding the original', async t => {
  const dir = await fixture(t, snap(0, 60, 120));
  const original = await readFile(path.join(dir, 'mission.json'), 'utf8');
  await renew(dir, { snapshot: snap(61, 360, 120, 2, 23), now: T + 61 * 60000 });
  await renew(dir, { snapshot: snap(121, 360, 10080, 4, 2), now: T + 121 * 60000 });
  const rows = await events(dir);
  assert.deepEqual(rows.map(r => r.renewed), [['fiveHour'], ['weekly']]);
  assert.equal(rows[1].previous, rows[0].hash);
  assert.deepEqual(rows[1].policy, p);
  assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), original);
  const result = await admit(dir, 'execution', { snapshot: snap(122, 360, 10080, 5, 3), now: T + 122 * 60000 });
  assert.deepEqual([result.windows.fiveHour.consumed, result.windows.weekly.consumed], [3, 1]);
  const closed = await close(dir, { candidate: 'unfrozen', snapshot: snap(122, 360, 10080, 5, 3), now: T + 122 * 60000 });
  assert.equal(closed.renewal.count, 2);
  assert.deepEqual([closed.quota.windows.fiveHour.delta, closed.quota.windows.weekly.delta], [3, 1]);
});

test('legacy records are not migrated; existing refusal permits renewal, missing decisions cannot establish eligibility', async t => {
  const dir = await fixture(t, snap(0, 60, 240, 96, 20));
  const mission = await json(dir, 'mission.json');
  delete mission.renewalVersion;
  await writeFile(path.join(dir, 'mission.json'), JSON.stringify(mission), { mode: 0o600 });
  await rm(path.join(dir, 'renewals.jsonl'));
  assert.equal((await admit(dir, 'execution', { snapshot: snap(1, 60, 240, 96, 20), now: T + 60000 })).admit, false);
  await renew(dir, { snapshot: snap(61, 360, 240, 2, 20), now: T + 61 * 60000 });
  assert.deepEqual(await json(dir, 'mission.json'), mission);
  const rows = await events(dir);
  rows[0].snapshot.windows.fiveHour.usedPercent = 0;
  await writeFile(path.join(dir, 'renewals.jsonl'), JSON.stringify(rows[0]) + '\n', { mode: 0o600 });
  await assert.rejects(admit(dir, 'execution', { snapshot: snap(62, 360, 240, 3, 21), now: T + 62 * 60000 }), /invalid renewal chain/);
});

test('authorized manual renewal stays manual and never produces measured quota consumption', async t => {
  const dir = await fixture(t, snap(0, 60, 240), { ...p, snapshotSources: ['native', 'manual'] });
  const manual = { provider: 'codex', source: 'manual', capturedAt: at(61), windows: {
    fiveHour: { remainingPercent: 98, resetsAt: at(360) }, weekly: { remainingPercent: 78, resetsAt: at(240) },
  } };
  await renew(dir, { snapshot: manual, now: T + 61 * 60000 });
  assert.equal((await events(dir))[0].snapshot.source, 'manual');
  const current = snap(62, 360, 240, 3, 23);
  const decision = await admit(dir, 'execution', { snapshot: current, now: T + 62 * 60000 });
  assert.equal(decision.windows.fiveHour.baselineSource, 'manual');
  const closed = await close(dir, { candidate: 'unfrozen', snapshot: current, now: T + 62 * 60000 });
  assert.equal(closed.quota.status, 'observed');
  assert.equal(closed.quota.windows.fiveHour.delta, null);
});

test('unavailable acquisition appends nothing; supported native renew CLI acquires a synthetic fresh snapshot', async t => {
  const unavailable = await fixture(t);
  await assert.rejects(renew(unavailable, { now: T + 61 * 60000 }), /acquisition unavailable/);
  assert.equal((await events(unavailable)).length, 0);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-renewal-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const now = Date.now(), iso = ms => new Date(ms).toISOString();
  const baseline = { ...snap(0), capturedAt: iso(now - 120000), windows: {
    fiveHour: { usedPercent: 96, resetsAt: iso(now - 60000) }, weekly: { usedPercent: 20, resetsAt: iso(now + 86400000) },
  } };
  const current = { ...baseline, capturedAt: iso(now), windows: { ...baseline.windows, fiveHour: { usedPercent: 2, resetsAt: iso(now + 18000000) } } };
  await begin(dir, { policy: { ...p, deadline: iso(now + 3600000) }, baseline,
    snapshotCommand: [process.execPath, '-e', 'process.stdout.write(process.argv[1])', JSON.stringify(current)] }, { now: now - 120000 });
  const command = new URL('../orchestration/native/mission.mjs', import.meta.url).pathname;
  const { stdout } = await promisify(execFile)(process.execPath, [command, 'renew', '--dir', dir]);
  const result = JSON.parse(stdout);
  assert.equal(result.status, 'renewed');
  assert.equal(result.admission, false);
  assert.deepEqual(result.renewed, ['fiveHour']);
});

test('admission evidence binds its renewal anchor chain; losing the journal cannot silently restore the original anchors', async t => {
  const dir = await fixture(t);
  await renew(dir, { snapshot: snap(61, 360, 120, 2, 20), now: T + 61 * 60000 });
  await admit(dir, 'execution', { snapshot: snap(62, 360, 120, 3, 21), now: T + 62 * 60000 });
  const row = JSON.parse((await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).trim());
  assert.equal(row.renewal.sequence, 1);
  assert.equal(row.renewal.hash, (await events(dir))[0].hash);
  await writeFile(path.join(dir, 'renewals.jsonl'), '', { mode: 0o600 });
  await assert.rejects(status(dir), /renewal reference is missing|invalid observation chain/);
});

test('expired idle Codex projections never become renewal resets: preserve consumption for both windows independently', async t => {
  const reserve = { correction: 1, validation: 1, closure: 1 };
  const policy = { ...p, deadline: at(30000), windows: { fiveHour: { ceiling: 20, reserve }, weekly: { ceiling: 20, reserve } } };
  for (const [name, baseline, minute, reset, otherRenewed] of [
    ['fiveHour', snap(0, 300, 180, 0, 5), 301, 400, ['weekly']],
    ['weekly', snap(0, 300, 10080, 5, 0), 10081, 10180, ['fiveHour']],
  ]) await t.test(name, async t => {
    const current = name === 'fiveHour' ? snap(minute, reset, 10260, 20, 2) : snap(minute, 10300, reset, 2, 20);
    const dir = await fixture(t, baseline, policy);
    const original = await readFile(path.join(dir, 'mission.json'), 'utf8');
    await assert.rejects(renew(dir, { snapshot: current, now: T + minute * 60000 }), new RegExp(`${name}: execution budget exhausted \\(20/17\\)`));
    assert.equal((await events(dir)).length, 0);
    assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), original);

    // A genuine independent reset may still renew; the idle window must keep
    // its original zero anchor and ten consumed points, not re-anchor to ten.
    const lowDir = await fixture(t, baseline, policy);
    const low = structuredClone(current);
    low.windows[name].usedPercent = 10;
    const result = await renew(lowDir, { snapshot: low, now: T + minute * 60000 });
    assert.deepEqual(result.renewed, otherRenewed);
    const admitted = await admit(lowDir, 'execution', { snapshot: low, now: T + minute * 60000 });
    assert.equal(admitted.admit, true);
    assert.equal(admitted.windows[name].baselineUsed, 0);
    assert.equal(admitted.windows[name].consumed, 10);
    assert.equal(admitted.windows[name].baselineWindow, 'idle-slid');
  });
});

test('R1 accounting transition matrix: raw readings never lower retained usage or advance an established identity', () => {
  const baseline = snap(0, 300, 10080, 0, 0);
  const mission = { baseline, policy: p };
  const sequences = [
    [[10, 100, false], [10, 100, false], [5, 100, true], [12, 100, false]],
    [[10, 100, false], [5, 110, true], [15, 110, true], [10, 100, false], [11, 100, false]],
    [[10, 100, false], [5, 110, true], [6, 120, true], [9, 100, true], [10, 100, false]],
    [[0, 50, false], [0, 100, false], [10, 100, false], [5, 110, true]],
  ];
  for (const name of ['fiveHour', 'weekly']) for (const sequence of sequences) {
    let state = retainedAccounting(mission, [], []), high = 0;
    const anchor = state[name].anchor;
    const initialReset = name === 'fiveHour' ? 300 : 10080;
    const other = name === 'fiveHour' ? 'weekly' : 'fiveHour';
    for (const [used, shift, blocked] of sequence) {
      const current = structuredClone(state[name].anchor);
      current.windows[name] = { used, resetsAt: at(initialReset + shift) };
      const result = accountingObservation(state, current);
      assert.equal(result.conflicts.length > 0, blocked, JSON.stringify({ name, used, shift }));
      if (!blocked) high = Math.max(high, used);
      assert.equal(result.state[name].high, high);
      assert.equal(result.state[name].anchor, anchor);
      assert.equal(result.state[other].high, 0);
      state = result.state;
    }
  }
});

test('R1 retained observation replay rejects shifted drops and permits only legitimate explicit renewal to advance the anchor', async t => {
  const policy = { ...p, deadline: at(30000) };
  const dir = await fixture(t, snap(0, 300, 180, 0, 80), policy);
  await renew(dir, { snapshot: snap(301, 400, 10260, 10, 2), now: T + 301 * 60000 });
  const original = await readFile(path.join(dir, 'mission.json'), 'utf8');
  for (const [minute, used, reset] of [[302, 5, 410], [303, 6, 420], [304, 9, 400]]) {
    const r = await admit(dir, 'execution', { snapshot: snap(minute, reset, 10260, used, 3), now: T + minute * 60000 });
    assert.equal(r.admit, false);
    assert.match(r.reasons.join('; '), /accounting observation/);
  }
  await assert.rejects(renew(dir, { snapshot: snap(350, 650, 10260, 2, 4), now: T + 350 * 60000 }), /ambiguous|premature/);
  const r = await renew(dir, { snapshot: snap(401, 700, 10260, 2, 4), now: T + 401 * 60000 });
  assert.deepEqual(r.renewed, ['fiveHour']);
  const admitted = await admit(dir, 'execution', { snapshot: snap(402, 700, 10260, 3, 5), now: T + 402 * 60000 });
  assert.equal(admitted.admit, true);
  assert.equal(admitted.windows.fiveHour.consumed, 1);
  assert.equal(admitted.windows.weekly.consumed, 3);
  assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), original);
});

test('R1 later admission observations also establish a monotonic high-water mark without renewal events', async t => {
  const dir = await fixture(t, snap(0, 300, 10080, 0, 0));
  for (const [minute, used, reset, expected] of [[1, 10, 400, true], [2, 12, 400, true], [3, 11, 400, false], [4, 5, 410, false], [5, 12, 400, true]]) {
    const r = await admit(dir, 'execution', { snapshot: snap(minute, reset, 10080, used, 0), now: T + minute * 60000 });
    assert.equal(r.admit, expected);
  }
  await assert.rejects(renew(dir, { snapshot: snap(401, 700, 10080, 2, 0), now: T + 401 * 60000 }), /permanently forbidden/);
});

test('R2 all acquisition boundaries share retained accounting: renew, admit, close and subsequent operations', async t => {
  const dir = await fixture(t, snap(0, 300, 10080, 0, 0));
  // A non-mutating renewal inspection is still an observed high-water reading.
  assert.equal((await renew(dir, { snapshot: snap(1, 300, 10080, 10, 4), now: T + 60000 })).status, 'unchanged');
  assert.equal((await admit(dir, 'execution', { snapshot: snap(2, 300, 10080, 5, 3), now: T + 120000 })).admit, false);
  assert.equal((await admit(dir, 'execution', { snapshot: snap(3, 300, 10080, 12, 5), now: T + 180000 })).admit, true);
  const first = await close(dir, { candidate: 'unfrozen', snapshot: snap(4, 300, 10080, 20, 6), now: T + 240000 });
  assert.equal(first.quota.windows.fiveHour.delta, 20);
  for (const [minute, five, week, reset] of [[5, 15, 6, 300], [6, 21, 5, 300], [7, 15, 6, 310]]) {
    const later = await close(dir, { candidate: 'unfrozen', snapshot: snap(minute, reset, 10080, five, week), now: T + minute * 60000 });
    assert.equal(later.quota.status, 'invalid');
  }
  assert.equal((await admit(dir, 'execution', { snapshot: snap(8, 300, 10080, 20, 6), now: T + 480000 })).admit, false, 'valid higher five-hour reading from partially refused closure retained independently');
  const recovered = await admit(dir, 'execution', { snapshot: snap(9, 300, 10080, 21, 6), now: T + 540000 });
  assert.equal(recovered.admit, true);
  const readings = (await readFile(path.join(dir, 'observations.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual([...new Set(readings.map(r => r.transition))].sort(), ['admit', 'close', 'renew']);
  assert.equal(readings[0].snapshot.windows.fiveHour.usedPercent, 10);
  assert.equal(readings[1].snapshot.windows.fiveHour.usedPercent, 5, 'raw lower reading preserved, not substituted for effective state');
});

test('R2 observation continuity spans authorized window renewal and rejects a UI-only simultaneous reset', async t => {
  const dir = await fixture(t, snap(0, 60, 120, 80, 20));
  await renew(dir, { snapshot: snap(1, 60, 120, 81, 21), now: T + 60000 });
  await renew(dir, { snapshot: snap(61, 360, 120, 2, 23), now: T + 61 * 60000 });
  assert.equal((await admit(dir, 'execution', { snapshot: snap(62, 360, 120, 3, 22), now: T + 62 * 60000 })).admit, false);
  // The owner's 01:14 UI observation is a scenario, never native renewal proof.
  const ui = { ...snap(63, 663, 10143, 0, 0), source: 'manual', windows: {
    fiveHour: { remainingPercent: 100, resetsAt: at(663) }, weekly: { remainingPercent: 100, resetsAt: at(10143) },
  } };
  await assert.rejects(renew(dir, { snapshot: ui, now: T + 63 * 60000 }), /source|ambiguous|premature/);
  assert.equal((await events(dir)).length, 1);
  assert.equal((await admit(dir, 'execution', { snapshot: snap(64, 360, 120, 4, 23), now: T + 64 * 60000 })).admit, true);
});

test('R3 complete/partial/invalid windows retain independently while admission remains strict', async t => {
  const policy = { ...p, windows: { fiveHour: { ...p.windows.fiveHour, ceiling: 80 }, weekly: { ...p.windows.weekly, ceiling: 80 } } };
  for (const good of ['fiveHour', 'weekly']) for (const missing of [true, false]) await t.test(`${good}/${missing ? 'missing' : 'invalid'} peer`, async t => {
    const dir = await fixture(t, snap(0, 300, 10080, 0, 0), policy);
    const bad = good === 'fiveHour' ? 'weekly' : 'fiveHour';
    const partial = snap(1, 300, 10080, 20, 20);
    if (missing) delete partial.windows[bad];
    else partial.windows[bad] = { usedPercent: 'unknown', resetsAt: 'invalid' };
    await close(dir, { candidate: 'unfrozen', snapshot: partial, now: T + 60000 });
    const low = snap(2, 300, 10080, 0, 0); low.windows[good].usedPercent = 15;
    const refused = await admit(dir, 'execution', { snapshot: low, now: T + 120000 });
    assert.equal(refused.admit, false);
    assert.match(refused.reasons.join('; '), new RegExp(`${good}: accounting observation`));
    const high = snap(3, 300, 10080, 0, 0); high.windows[good].usedPercent = 21;
    assert.equal((await admit(dir, 'execution', { snapshot: high, now: T + 180000 })).admit, true);
    const rows = (await readFile(path.join(dir, 'observations.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(rows[0].accepted, [good]);
    assert.equal(rows[0].snapshot.windows[good].usedPercent, 20);
  });
});

test('R3 globally invalid provenance/provider/time never contributes evidence', async t => {
  for (const [label, change, now] of [
    ['provider', s => ({ ...s, provider: 'claude' }), 1],
    ['future', s => ({ ...s, capturedAt: at(20) }), 1],
    ['stale', s => s, 20],
    ['source', s => ({ ...s, source: 'manual', windows: { fiveHour: { remainingPercent: 80, resetsAt: at(300) }, weekly: { remainingPercent: 80, resetsAt: at(10080) } } }), 1],
    ['header', s => ({ ...s, capturedAt: 'invalid' }), 1],
  ]) await t.test(label, async t => {
    const dir = await fixture(t, snap(0, 300, 10080, 0, 0));
    await close(dir, { candidate: 'unfrozen', snapshot: change(snap(1, 300, 10080, 20, 20)), now: T + now * 60000 });
    assert.equal((await admit(dir, 'execution', { snapshot: snap(now + 1, 300, 10080, 1, 1), now: T + (now + 1) * 60000 })).admit, true);
  });
});
