// INT-09D4.1: observation freshness vs value changes, deterministic clocks and synthetic observations only.
// No provider, LLM, network or polling; the status line capture runs on synthetic stdin in temp stores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeFreshness, snapshotFreshness, FRESHNESS_STATES } from '../core/quota-snapshot.mjs';
import { admitDispatch } from '../core/budget-gate.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { createHandlers } from '../cli/handlers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = iso => Date.parse(iso);
const MAX = 900000; // the policy threshold used in the incident (15 min), unchanged
const snap = (capturedAt, five = 1, reset = '2026-12-27T22:30:00.000Z') => ({ provider: 'claude', source: 'native', capturedAt,
  windows: { fiveHour: { usedPercent: five, resetsAt: reset }, weekly: { usedPercent: 35, resetsAt: '2026-12-29T15:00:00.000Z' } } });
const activity = (observedAt, lastObservation, changedAt = '2026-12-27T17:30:45.952Z') => ({ schemaVersion: 3, sessions: {}, changedAt, responseAt: null, observedAt, lastObservation });

test('INT-09D3 incident regression: unchanged readings after a reset are never fabricated as fresh', () => {
  const stored = snap('2026-12-27T17:30:45.952Z');
  // 17:40: within the policy age → fresh by its own measurement time.
  assert.equal(claudeFreshness({ snapshot: stored, activity: activity('2026-12-27T17:40:00.000Z', 'unchanged'), now: T('2026-12-27T17:40:00Z'), maxAgeMs: MAX }).state, 'fresh');
  // 17:50: the status line keeps receiving the same 1% (responses included) → unchanged-unknown, not fresh, not "no data".
  const f = claudeFreshness({ snapshot: stored, activity: activity('2026-12-27T17:51:45.079Z', 'response-unchanged'), now: T('2026-12-27T17:51:49Z'), maxAgeMs: MAX });
  assert.deepEqual([f.state, f.measuredAt, f.receivedAt, f.providerMeasuredAt], ['unchanged-unknown', '2026-12-27T17:30:45.952Z', '2026-12-27T17:51:45.079Z', null]);
  assert.match(f.next, /owner manual observation.*never generate activity/);
  // No receipt since (session idle) → stale, with a different next action.
  const idle = claudeFreshness({ snapshot: stored, activity: activity('2026-12-27T17:31:00.000Z', 'unchanged'), now: T('2026-12-27T17:51:49Z'), maxAgeMs: MAX });
  assert.equal(idle.state, 'stale');
  assert.match(idle.next, /interactive Claude Code session/);
  // 18:17:39: a genuinely changed reading is stored → fresh again.
  assert.equal(claudeFreshness({ snapshot: snap('2026-12-27T18:17:39.668Z', 2), activity: activity('2026-12-27T18:17:39.668Z', 'changed', '2026-12-27T18:17:39.668Z'), now: T('2026-12-27T18:17:57Z'), maxAgeMs: MAX }).state, 'fresh');
});

test('freshness states: receipt vs measurement, unusable observations, legacy records, invalid and missing', () => {
  const stored = snap('2026-12-27T10:00:00.000Z');
  const at = T('2026-12-27T11:00:00Z');
  // Recent receipt of an older measurement (previous window) → native-unavailable, never fresh.
  assert.equal(claudeFreshness({ snapshot: stored, activity: activity('2026-12-27T10:59:00.000Z', 'older'), now: at, maxAgeMs: MAX }).state, 'native-unavailable');
  assert.equal(claudeFreshness({ snapshot: stored, activity: activity('2026-12-27T10:59:00.000Z', 'regressed'), now: at, maxAgeMs: MAX }).state, 'native-unavailable');
  // A receipt older than the threshold does not count; a receipt before the measurement is ignored.
  assert.equal(claudeFreshness({ snapshot: stored, activity: activity('2026-12-27T10:30:00.000Z', 'unchanged'), now: at, maxAgeMs: MAX }).state, 'stale');
  // Legacy activity record (schema 2, no receipt time) stays conservative.
  assert.equal(claudeFreshness({ snapshot: stored, activity: { schemaVersion: 2, changedAt: stored.capturedAt, responseAt: '2026-12-27T10:59:00.000Z', lastObservation: 'response-unchanged' }, now: at, maxAgeMs: MAX }).state, 'stale');
  assert.equal(claudeFreshness({ snapshot: stored, activity: null, now: at, maxAgeMs: MAX }).state, 'stale');
  assert.equal(claudeFreshness({ snapshot: null, now: at, maxAgeMs: MAX }).state, 'missing');
  assert.equal(claudeFreshness({ snapshot: { provider: 'claude', source: 'native', capturedAt: 'x', windows: {} }, now: at, maxAgeMs: MAX }).state, 'invalid');
  assert.equal(claudeFreshness({ snapshot: { ...stored, source: 'manual' }, now: at, maxAgeMs: MAX }).state, 'invalid'); // a manual file is never a native store
  assert.equal(claudeFreshness({ snapshot: snap('2026-12-27T12:00:00.000Z'), now: at, maxAgeMs: MAX }).state, 'invalid'); // future
  // Window identity and reset metadata are carried through.
  assert.deepEqual(claudeFreshness({ snapshot: stored, now: T('2026-12-27T10:05:00Z'), maxAgeMs: MAX }).windows.fiveHour, { usedPercent: 1, resetsAt: '2026-12-27T22:30:00.000Z' });
  assert.ok(FRESHNESS_STATES.includes('unchanged-fresh'));
});

test('explicit queries vs manual observations: source preserved, never upgraded', () => {
  const codex = { provider: 'codex', source: 'native', capturedAt: '2026-12-27T10:00:00.000Z', limitReached: false, windows: { fiveHour: { usedPercent: 3, resetsAt: '2026-12-27T14:00:00.000Z' } } };
  const q = snapshotFreshness({ snapshot: codex, now: T('2026-12-27T10:05:00Z'), maxAgeMs: MAX }); // read time = measurement time
  assert.deepEqual([q.state, q.basis], ['fresh', 'explicit-query']);
  assert.equal(snapshotFreshness({ snapshot: codex, previous: { ...codex, capturedAt: '2026-12-27T09:55:00.000Z' }, now: T('2026-12-27T10:05:00Z'), maxAgeMs: MAX }).state, 'unchanged-fresh');
  assert.equal(snapshotFreshness({ snapshot: codex, previous: { ...codex, windows: { fiveHour: { usedPercent: 2, resetsAt: '2026-12-27T14:00:00.000Z' } } }, now: T('2026-12-27T10:05:00Z'), maxAgeMs: MAX }).state, 'fresh');
  assert.equal(snapshotFreshness({ snapshot: codex, now: T('2026-12-27T11:00:00Z'), maxAgeMs: MAX }).state, 'stale');
  const manual = { ...snap('2026-12-27T10:00:00.000Z'), source: 'manual' };
  const m = snapshotFreshness({ snapshot: manual, now: T('2026-12-27T10:05:00Z'), maxAgeMs: MAX });
  assert.deepEqual([m.state, m.source], ['fresh', 'manual']);
  assert.match(m.note, /never converted into native/);
  // Fail-closed admission unchanged: the budget gate still refuses a snapshot older than the policy age.
  const policy = { deadline: '2026-12-28T00:00:00.000Z', timeReserveMs: { correction: 0, validation: 0, closure: 0 }, maxSnapshotAgeMs: MAX, correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling: 40, reserve: { correction: 2, validation: 2, closure: 1 } } } };
  const d = admitDispatch({ policy, phase: 'execution', baseline: snap('2026-12-27T17:30:45.952Z'), current: snap('2026-12-27T17:30:45.952Z'), now: T('2026-12-27T17:51:49Z') });
  assert.equal(d.admit, false);
  assert.ok(d.reasons.some(r => /stale snapshot/.test(r)), JSON.stringify(d.reasons));
});

test('status line capture records receipt separately and never re-dates an unchanged value', () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-d41-')));
  try {
    const store = path.join(dir, 'claude.json');
    // Reset times are fixed once: recomputing them per render moves them across a second boundary,
    // which the capture classifies (correctly) as a window reset rather than an unchanged reading.
    const nowSeconds = Math.floor(Date.now() / 1000);
    const fiveHourReset = nowSeconds + 3600, sevenDayReset = nowSeconds + 86400;
    const render = (used, apiMs) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude-capture', '--store', store],
      { input: JSON.stringify({ session_id: 'synthetic', cost: { total_api_duration_ms: apiMs }, rate_limits: { five_hour: { used_percentage: used, resets_at: fiveHourReset }, seven_day: { used_percentage: 5, resets_at: sevenDayReset } } }), encoding: 'utf8' });
    render(1, 10);
    const first = JSON.parse(readFileSync(store, 'utf8'));
    const act1 = JSON.parse(readFileSync(`${store}.activity`, 'utf8'));
    assert.deepEqual([act1.schemaVersion, act1.observedAt, act1.changedAt, act1.lastObservation], [3, first.capturedAt, first.capturedAt, 'new']);
    render(1, 20); // same value after a provider response
    const act2 = JSON.parse(readFileSync(`${store}.activity`, 'utf8'));
    assert.equal(JSON.parse(readFileSync(store, 'utf8')).capturedAt, first.capturedAt); // measurement not re-dated
    assert.equal(act2.lastObservation, 'response-unchanged');
    assert.ok(Date.parse(act2.observedAt) >= Date.parse(first.capturedAt)); // receipt updated on classification change
    render(1, 20); // no new response: classification becomes `unchanged` (receipt updated once)
    const act3 = JSON.parse(readFileSync(`${store}.activity`, 'utf8'));
    assert.equal(act3.lastObservation, 'unchanged');
    render(1, 20); // identical render within a minute: receipt throttled
    assert.equal(JSON.parse(readFileSync(`${store}.activity`, 'utf8')).observedAt, act3.observedAt);
    // The `claude --max-age-seconds` read reports the state and the deterministic next action; it stays fail-closed.
    const old = { ...first, capturedAt: new Date(Date.now() - 120000).toISOString() };
    writeFileSync(store, JSON.stringify(old)); chmodSync(store, 0o600);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', store, '--max-age-seconds', '60'], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /capture is stale \(freshness unchanged-unknown;.*last observation received .*Next: .*owner manual observation/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('doctor reports native quota freshness from the store without refreshing it', async () => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-d41h-')));
  try {
    const handlers = createHandlers({ home, env: {}, managedPaths: [] });
    const registry = loadRegistry({ handlers });
    const doctor = async () => {
      let out = '';
      await runCli(['--json', '-C', home, 'doctor'], { registry, handlers, env: {}, cwd: home, io: { stdout: s => { out += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
      return JSON.parse(out).data.checks.find(c => c.id === 'quota.claude.freshness');
    };
    assert.equal((await doctor()).status, 'unknown'); // missing
    const q = path.join(home, '.claude', 'aee-quota');
    mkdirSync(q, { recursive: true });
    const now = Date.now();
    writeFileSync(path.join(q, 'claude.json'), JSON.stringify(snap(new Date(now - 3600000).toISOString(), 1, new Date(now + 3600000).toISOString())));
    writeFileSync(path.join(q, 'claude.json.activity'), JSON.stringify(activity(new Date(now - 60000).toISOString(), 'unchanged', new Date(now - 3600000).toISOString())));
    const c = await doctor();
    assert.deepEqual([c.status, /unchanged-unknown/.test(c.summary)], ['warn', true]);
    assert.match(c.next, /owner manual observation/);
    writeFileSync(path.join(q, 'claude.json'), JSON.stringify(snap(new Date(now - 1000).toISOString(), 1, new Date(now + 3600000).toISOString())));
    assert.equal((await doctor()).status, 'pass');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('freshness code is pure: no provider call, polling, timer or subprocess', () => {
  const core = readFileSync(path.join(ROOT, 'core/quota-snapshot.mjs'), 'utf8');
  const block = core.slice(core.indexOf('// --- Observation freshness (INT-09D4.1)'));
  assert.doesNotMatch(block, /setTimeout|setInterval|spawn|execFile|fetch\(|import\(/);
  assert.ok(execFileSync);
});
