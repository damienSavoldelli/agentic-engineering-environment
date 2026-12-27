import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, realpath, writeFile, chmod, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { admitDispatch, normalizeSnapshot, validateBudgetPolicy } from '../core/budget-gate.mjs';
import { fromCodexRateLimits, fromClaudeStatusline, manualSnapshot, claudeStoreUpdate, storedClaudeSnapshot, claudeObservation, claudeActivity, advanceActivity, preferManual } from '../core/quota-snapshot.mjs';
import { quotaMovement, nextActions } from '../core/budget-gate.mjs';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../scripts/quota-snapshot.mjs', import.meta.url));
const T0 = Date.parse('2026-12-26T20:00:00Z');
const sec = minutes => Math.floor((T0 + minutes * 60000) / 1000);
const at = minutes => new Date(T0 + minutes * 60000).toISOString();
// Shape observed from the live Codex app-server (identities replaced).
const codexResult = (used5 = 40, usedWeek = 10, extra = {}) => ({ ordinaryUsageAllowed: true, accountId: 'synthetic-account',
  rateLimits: { limitId: 'codex', primary: { usedPercent: used5, windowDurationMins: 300, resetsAt: sec(300) },
    secondary: { usedPercent: usedWeek, windowDurationMins: 10080, resetsAt: sec(9000) }, rateLimitReachedType: null, spendControlReached: false, ...extra } });
const zero = { correction: 0, validation: 0, closure: 0 };
const policy = (extra = {}) => ({ deadline: at(60), timeReserveMs: zero, maxSnapshotAgeMs: 120000, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 20, reserve: { correction: 1, validation: 2, closure: 1 } }, weekly: { ceiling: 20, reserve: zero } }, ...extra });

test('codex native rate limits become used-point snapshots keyed by declared window duration, without identities', () => {
  const snap = fromCodexRateLimits(codexResult(97, 38), T0);
  assert.deepEqual(snap, { provider: 'codex', source: 'native', capturedAt: at(0), limitReached: false,
    windows: { fiveHour: { usedPercent: 97, resetsAt: at(300) }, weekly: { usedPercent: 38, resetsAt: new Date(sec(9000) * 1000).toISOString() } } });
  assert.equal(normalizeSnapshot(snap).windows.fiveHour.used, 97, 'native codex reports used, not remaining');
  assert.ok(!JSON.stringify(snap).includes('synthetic-account'));
  const swapped = codexResult();
  [swapped.rateLimits.primary, swapped.rateLimits.secondary] = [swapped.rateLimits.secondary, swapped.rateLimits.primary];
  assert.equal(fromCodexRateLimits(swapped, T0).windows.weekly.usedPercent, 10);
  const byId = { ...codexResult(1, 1), rateLimitsByLimitId: { codex: codexResult(55, 5).rateLimits } };
  assert.equal(fromCodexRateLimits(byId, T0).windows.fiveHour.usedPercent, 55, 'metered codex bucket preferred');
  for (const [extra, label] of [[{ rateLimitReachedType: 'rate_limit_reached' }, 'reached type'], [{ spendControlReached: true }, 'spend control']]) {
    assert.equal(fromCodexRateLimits(codexResult(1, 1, extra), T0).limitReached, true, label);
  }
  assert.equal(fromCodexRateLimits({ ...codexResult(), ordinaryUsageAllowed: false }, T0).limitReached, true);
  for (const broken of [null, {}, { rateLimits: { primary: null, secondary: null } },
    codexResult(40, 10, { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: null } }),
    codexResult(40, 10, { primary: { usedPercent: 40, windowDurationMins: 60, resetsAt: sec(60) } }),
    codexResult(40, 10, { primary: { usedPercent: 40.5, windowDurationMins: 300, resetsAt: sec(300) } }),
    codexResult(40, 10, { secondary: { usedPercent: 4, windowDurationMins: 300, resetsAt: sec(300) } })]) {
    assert.throws(() => fromCodexRateLimits(broken, T0), /unreliable quota measurement/);
  }
});

test('claude status line rate_limits convert with conservative rounding; absent data is unreliable', () => {
  const snap = fromClaudeStatusline({ rate_limits: { five_hour: { used_percentage: 41.2, resets_at: sec(120) }, seven_day: { used_percentage: 9, resets_at: sec(5000) } } }, T0);
  assert.deepEqual(snap.windows.fiveHour, { usedPercent: 42, resetsAt: at(120) });
  assert.equal(snap.source, 'native');
  assert.equal(fromClaudeStatusline({ rate_limits: { five_hour: { used_percentage: 130, resets_at: sec(1) } } }, T0).windows.fiveHour.usedPercent, 100);
  for (const broken of [{}, { rate_limits: null }, { rate_limits: {} }, { rate_limits: { five_hour: { used_percentage: 4 } } },
    { rate_limits: { five_hour: { used_percentage: null, resets_at: sec(1) } } }]) {
    assert.throws(() => fromClaudeStatusline(broken, T0), /unreliable quota measurement/);
  }
});

test('manual fallback keeps provider display semantics and is always labelled manual', () => {
  const display = { provider: 'codex', capturedAt: at(0), windows: { fiveHour: { remainingPercent: 60, resetsAt: at(300) } } };
  assert.equal(normalizeSnapshot(manualSnapshot(display)).windows.fiveHour.used, 40);
  assert.equal(manualSnapshot(display).source, 'manual');
  assert.throws(() => manualSnapshot({ ...display, source: 'native' }), /source must be manual/);
  assert.throws(() => manualSnapshot({ ...display, windows: { fiveHour: { usedPercent: 40, resetsAt: at(300) } } }), /invalid quota snapshot/);
});

const native = (minute, used5, usedWeek = 10, extra = {}) => ({ ...fromCodexRateLimits(codexResult(used5, usedWeek, extra), T0 + minute * 60000) });
const admit = request => admitDispatch({ policy: policy(), phase: 'execution', baseline: native(0, 40), current: native(19, 45), now: T0 + 20 * 60000, ...request });

test('gate refuses exhausted provider windows while preserving mandatory reserves', () => {
  assert.equal(admit({}).admit, true);
  assert.equal(admit({}).source, 'native');
  // 96% used: mission ceiling has room, but execution must leave 4 points for correction, validation and closure.
  const high = { baseline: native(0, 95), current: native(19, 96) };
  assert.match(admit(high).reasons.join(), /fiveHour: execution provider capacity exhausted \(96% used, 4 reserved\)/);
  assert.equal(admit({ ...high, phase: 'validation' }).admit, true, 'validation may use its own reserve');
  assert.equal(admit({ baseline: native(0, 99), current: native(19, 99), phase: 'closure' }).admit, true);
  assert.equal(admit({ baseline: native(0, 99), current: native(19, 100), phase: 'closure' }).admit, false);
  assert.match(admit({ current: native(19, 45, 10, { rateLimitReachedType: 'rate_limit_reached' }) }).reasons.join(), /codex reports a usage limit reached/);
  assert.match(admit({ current: native(19, 45), now: T0 + 301 * 60000, policy: policy({ deadline: at(400), maxSnapshotAgeMs: 300 * 60000 }) }).reasons.join(),
    /fiveHour: reset time passed/);
  assert.match(admit({ current: native(10, 45) }).reasons.join(), /stale snapshot/);
});

test('owner controls accepted sources; a manual fallback needs an appended, dated exception', () => {
  const nativeOnly = policy({ snapshotSources: ['native'] });
  const manual = manualSnapshot({ provider: 'codex', capturedAt: at(19), windows: {
    fiveHour: { remainingPercent: 55, resetsAt: at(300) }, weekly: { remainingPercent: 90, resetsAt: new Date(sec(9000) * 1000).toISOString() } } });
  assert.equal(admit({ policy: nativeOnly }).admit, true);
  assert.match(admit({ policy: nativeOnly, current: manual }).reasons.join(), /snapshot source manual not accepted/);
  const { source, ...legacy } = manual;
  assert.match(admit({ policy: nativeOnly, current: legacy }).reasons.join(), /source unspecified not accepted/);
  assert.equal(admit({ current: legacy }).admit, true, 'policies without snapshotSources keep the legacy contract');
  const fallback = policy({ snapshotSources: ['native'], overrides: [{ at: at(15), snapshotSources: ['native', 'manual'], reason: 'Owner: Codex app-server down' }] });
  assert.equal(admit({ policy: fallback, current: manual }).admit, true);
  assert.equal(admit({ policy: fallback, current: { ...manual, capturedAt: at(14) }, now: T0 + 14.5 * 60000 }).admit, false, 'exception applies from its time');
  assert.match(admit({ policy: nativeOnly, baseline: manualSnapshot({ ...manual, capturedAt: at(0) }) }).reasons.join(), /baseline snapshot source manual/);
  const manualBaseline = manualSnapshot({ ...manual, capturedAt: at(0), windows: { ...manual.windows, fiveHour: { remainingPercent: 60, resetsAt: at(300) } } });
  assert.equal(admit({ policy: fallback, baseline: manualBaseline, current: manual }).admit, true, 'exception covers a manual baseline');
  for (const invalid of [{ snapshotSources: [] }, { snapshotSources: ['api'] }, { snapshotSources: ['native', 'native'] },
    { overrides: [{ at: at(1), snapshotSources: ['manual'], reason: ' ' }] }, { overrides: [{ at: at(1), snapshotSources: ['scraped'], reason: 'x' }] }]) {
    assert.throws(() => validateBudgetPolicy(policy(invalid)), /invalid budget/);
  }
});

// Fake app-server speaking the documented JSON-RPC sequence; no provider is contacted.
async function fakeCodex(dir, body) {
  const bin = path.join(dir, 'codex');
  await writeFile(bin, `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin });
const result = ${JSON.stringify(body)};
rl.on('line', line => { const m = JSON.parse(line);
  if (process.argv[2] !== 'app-server') process.exit(2);
  if (m.id === 1) console.log(JSON.stringify({ id: 1, result: { userAgent: 'fake' } }));
  if (m.id === 2) console.log(JSON.stringify({ id: 2, method: 'account/rateLimits/updated', params: {} }));
  if (m.id === 2) console.log(JSON.stringify(result.error ? { id: 2, error: result.error } : { id: 2, result })); });
`);
  await chmod(bin, 0o755);
  return bin;
}

test('acquisition command prints a native snapshot, fails closed, and drives runner admission', async t => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-quota-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const now = Date.now(), soon = Math.floor(now / 1000) + 3600;
  const live = used => ({ ordinaryUsageAllowed: true, accountId: 'synthetic-account', rateLimits: {
    primary: { usedPercent: used, windowDurationMins: 300, resetsAt: soon }, secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: soon + 86400 } } });
  const ok = await fakeCodex(dir, live(30));
  const { stdout } = await run(process.execPath, [SCRIPT, 'codex', '--codex-bin', ok]);
  const snap = JSON.parse(stdout);
  assert.deepEqual([snap.provider, snap.source, snap.windows.fiveHour.usedPercent], ['codex', 'native', 30]);
  assert.ok(!stdout.includes('synthetic-account'));
  await assert.rejects(run(process.execPath, [SCRIPT, 'codex', '--codex-bin', 'codex']), /usage/, 'relative binaries are refused');
  const failing = path.join(dir, 'failing');
  await mkdir(failing);
  await assert.rejects(run(process.execPath, [SCRIPT, 'codex', '--codex-bin', await fakeCodex(failing, { error: { message: 'not signed in' } })]), /not signed in/);
  const manualFile = path.join(dir, 'manual.json');
  await writeFile(manualFile, JSON.stringify({ provider: 'claude', capturedAt: new Date(now).toISOString(), windows: { fiveHour: { usedPercent: 3, resetsAt: new Date(soon * 1000).toISOString() } } }));
  assert.equal(JSON.parse((await run(process.execPath, [SCRIPT, 'manual', '--file', manualFile])).stdout).source, 'manual');
  // Status line copies carry their write time: an unrefreshed copy is stale for the gate.
  const statusFile = path.join(dir, 'statusline.json');
  await writeFile(statusFile, JSON.stringify({ rate_limits: { five_hour: { used_percentage: 12.5, resets_at: soon } } }));
  const old = new Date(Math.floor((now - 3600000) / 1000) * 1000);
  await utimes(statusFile, old, old);
  const status = JSON.parse((await run(process.execPath, [SCRIPT, 'claude-statusline', '--file', statusFile])).stdout);
  assert.deepEqual([status.capturedAt, status.windows.fiveHour.usedPercent], [old.toISOString(), 13]);

  // Runner: the acquisition command is the snapshot reader; 97% used refuses execution dispatch.
  const exhausted = path.join(dir, 'exhausted');
  await mkdir(exhausted);
  const hotBin = await fakeCodex(exhausted, live(97));
  const reader = bin => async () => JSON.parse((await run(process.execPath, [SCRIPT, 'codex', '--codex-bin', bin])).stdout);
  const dispatched = [];
  const plan = { concurrency: 1, deadlineMs: 10000, timeoutMs: 5000, missions: [{ id: 'deliver', adapter: 'codex', prompt: 'Synthetic only',
    acceptance: ['Receipt'], dependsOn: [], inputs: [], outputs: ['deliver.md'] }] };
  const report = await orchestrate(plan, { cwd: dir, adapters: { codex: async ({ mission }) => { dispatched.push(mission.id); return { status: 'completed', summary: 'x', evidence: [] }; } },
    budget: { policy: policy({ deadline: new Date(now + 600000).toISOString(), snapshotSources: ['native'] }), baseline: await reader(hotBin)(), snapshot: reader(hotBin) } });
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /budget refused execution: fiveHour: execution provider capacity exhausted \(97% used, 4 reserved\)/);
  assert.deepEqual(dispatched, []);
});

const claudeSnap = (used5, reset5 = 120, capturedMin = 0, weekly = true) => fromClaudeStatusline({ rate_limits: {
  five_hour: { used_percentage: used5, resets_at: sec(reset5) }, ...(weekly ? { seven_day: { used_percentage: 9, resets_at: sec(5000) } } : {}) } }, T0 + capturedMin * 60000);

test('shared Claude store fixture matches the snapshot accepted for writing and reading', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/claude-quota-store.json', import.meta.url), 'utf8'));
  const observed = claudeSnap(40);
  assert.equal(claudeStoreUpdate(null, observed), true);
  assert.deepEqual(fixture, observed);
  assert.deepEqual(storedClaudeSnapshot(fixture), observed);
});

test('claude store accepts only new information: unchanged, lower or older readings never re-date it', () => {
  const stored = claudeSnap(40);
  assert.equal(claudeStoreUpdate(null, stored), true);
  assert.equal(claudeStoreUpdate(stored, claudeSnap(40, 120, 5)), false, 'unchanged reading keeps the old capture time');
  assert.equal(claudeStoreUpdate(stored, claudeSnap(39.2, 120, 5)), false, 'stale lower render from another session');
  assert.equal(claudeStoreUpdate(stored, claudeSnap(41, 120, 5)), true);
  assert.equal(claudeStoreUpdate(stored, claudeSnap(2, 420, 5)), true, 'new window after reset');
  assert.equal(claudeStoreUpdate(claudeSnap(2, 420), claudeSnap(60, 120, 5)), false, 'previous window is older');
  assert.equal(claudeStoreUpdate(stored, claudeSnap(41, 120, 5, false)), false, 'fewer windows never replace');
});

const capture = (store, input) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [SCRIPT, 'claude-capture', '--store', store]);
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.on('error', reject);
  child.on('close', code => resolve({ code, out: out.trim() }));
  child.stdin.end(input);
});

test('status line capture stores a private normalized snapshot atomically; reading keeps capture time and checks freshness', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-claude-store-'));
  const store = path.join(dir, 'claude.json');
  const reset = Math.floor(Date.now() / 1000) + 3600;
  const payload = used => JSON.stringify({ session_id: 'synthetic-session', transcript_path: '/private/transcript', model: { id: 'x' },
    rate_limits: { five_hour: { used_percentage: used, resets_at: reset }, seven_day: { used_percentage: 3, resets_at: reset + 86400 } } });
  try {
    assert.deepEqual(await capture(store, 'not json'), { code: 0, out: 'quota: unavailable' });
    await assert.rejects(stat(store), { code: 'ENOENT' });
    assert.deepEqual(await capture(store, payload(10.5)), { code: 0, out: 'quota 5h 11% · 7d 3%' });
    assert.equal((await stat(store)).mode & 0o777, 0o600);
    const first = await readFile(store, 'utf8');
    for (const secret of ['synthetic-session', 'transcript', 'model']) assert.ok(!first.includes(secret), secret);
    await new Promise(r => setTimeout(r, 20));
    await capture(store, payload(10.5));
    await capture(store, payload(9));
    assert.equal(await readFile(store, 'utf8'), first, 'no refresh on unchanged or lower readings');
    const { stdout } = await run(process.execPath, [SCRIPT, 'claude', '--store', store, '--max-age-seconds', '60']);
    assert.deepEqual(JSON.parse(stdout), JSON.parse(first));
    const old = JSON.parse(first);
    old.capturedAt = new Date(Date.now() - 120000).toISOString();
    await writeFile(store, JSON.stringify(old));
    await assert.rejects(run(process.execPath, [SCRIPT, 'claude', '--store', store, '--max-age-seconds', '60']), /stale/);
    assert.equal(JSON.parse((await run(process.execPath, [SCRIPT, 'claude', '--store', store])).stdout).capturedAt, old.capturedAt);
    await chmod(store, 0o644);
    await assert.rejects(run(process.execPath, [SCRIPT, 'claude', '--store', store]), /private/);
    await rm(store);
    await assert.rejects(run(process.execPath, [SCRIPT, 'claude', '--store', store]), /no claude capture stored yet/);
    await writeFile(store, JSON.stringify({ ...old, source: 'manual' }), { mode: 0o600 });
    await assert.rejects(run(process.execPath, [SCRIPT, 'claude', '--store', store]), /native claude snapshot required/);
    await assert.rejects(run(process.execPath, [SCRIPT, 'claude-capture', '--store', 'relative.json']), /usage/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('claude observations are classified: a provider response alone never re-dates, expired windows never re-date', () => {
  const stored = claudeSnap(40);
  assert.equal(claudeObservation(null, stored), 'new');
  assert.equal(claudeObservation(stored, claudeSnap(40, 120, 5)), 'unchanged', 'repeated render is not a refresh');
  assert.equal(claudeObservation(stored, claudeSnap(40, 120, 5), { responded: true }), 'response-unchanged');
  assert.equal(claudeStoreUpdate(stored, claudeSnap(40, 120, 5), { responded: true }), false, 'freshness not established: conservative');
  assert.equal(claudeObservation(stored, claudeSnap(41, 120, 5)), 'changed');
  assert.equal(claudeObservation(stored, claudeSnap(2, 420, 5)), 'reset');
  assert.equal(claudeObservation(stored, claudeSnap(39, 120, 5), { responded: true }), 'regressed', 'evidence never accepts a lower reading');
  assert.equal(claudeObservation(claudeSnap(2, 420), claudeSnap(60, 120, 5), { responded: true }), 'older');
  assert.equal(claudeObservation(stored, claudeSnap(40, 120, 121), { responded: true }), 'expired', 'pre-reset state after the reset time');
  assert.equal(claudeObservation(null, claudeSnap(40, 120, 121)), 'expired');
});

test('activity evidence: only an advance of the same session API duration counts; identifiers are digested', () => {
  const input = (id, apiMs) => ({ session_id: id, cost: { total_api_duration_ms: apiMs } });
  const a = claudeActivity(input('synthetic-session', 100));
  assert.match(a.key, /^[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(a).includes('synthetic'));
  assert.equal(claudeActivity({ session_id: 'x' }), null);
  assert.equal(claudeActivity(input('x', -1)), null);
  let step = advanceActivity({}, a);
  assert.equal(step.responded, false, 'first render of a session is not evidence');
  step = advanceActivity({ sessions: step.sessions }, claudeActivity(input('synthetic-session', 100)));
  assert.equal(step.responded, false, 'same API duration: no response since the previous render');
  assert.equal(advanceActivity({ sessions: step.sessions }, claudeActivity(input('other', 900))).responded, false, 'other session has no baseline');
  assert.equal(advanceActivity({ sessions: step.sessions }, claudeActivity(input('synthetic-session', 150))).responded, true);
  let sessions = {};
  for (let i = 0; i < 40; i++) sessions = advanceActivity({ sessions }, claudeActivity(input(`s${i}`, i))).sessions;
  assert.equal(Object.keys(sessions).length, 32, 'bounded');
});

test('capture never re-dates an unchanged reading on a provider response alone and records provenance', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-claude-refresh-'));
  const store = path.join(dir, 'claude.json');
  const reset = Math.floor(Date.now() / 1000) + 3600;
  const payload = apiMs => JSON.stringify({ session_id: 'synthetic-session', cost: { total_api_duration_ms: apiMs },
    rate_limits: { five_hour: { used_percentage: 20, resets_at: reset }, seven_day: { used_percentage: 3, resets_at: reset + 86400 } } });
  const activity = async () => JSON.parse(await readFile(`${store}.activity`, 'utf8'));
  try {
    await capture(store, payload(100));
    const first = JSON.parse(await readFile(store, 'utf8'));
    assert.equal((await stat(`${store}.activity`)).mode & 0o777, 0o600);
    assert.ok(!(await readFile(`${store}.activity`, 'utf8')).includes('synthetic-session'));
    assert.equal((await activity()).changedAt, first.capturedAt);
    await new Promise(r => setTimeout(r, 15));
    await capture(store, payload(100));
    assert.deepEqual(JSON.parse(await readFile(store, 'utf8')), first, 'render without a response keeps the capture time');
    assert.equal((await activity()).lastObservation, 'unchanged');
    await new Promise(r => setTimeout(r, 15));
    await capture(store, payload(250));
    const refreshed = JSON.parse(await readFile(store, 'utf8'));
    assert.deepEqual(refreshed, first, 'a response without a changed reading keeps the capture time (freshness not established)');
    const record = await activity();
    assert.equal(record.lastObservation, 'response-unchanged');
    assert.equal(record.changedAt, first.capturedAt);
    assert.ok(Date.parse(record.responseAt) > Date.parse(first.capturedAt), 'response recorded as diagnostic only');
    const old = { ...refreshed, capturedAt: new Date(Date.now() - 120000).toISOString() };
    await writeFile(store, JSON.stringify(old));
    await assert.rejects(run(process.execPath, [SCRIPT, 'claude', '--store', store, '--max-age-seconds', '60']), /stale .*Next: .*prefer-manual/s);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('prefer-manual: an explicit owner observation stays manual, is chosen only when newer or native fails, and fails closed when invalid', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-prefer-manual-'));
  const store = path.join(dir, 'claude.json');
  const file = path.join(dir, 'manual.json');
  const now = Date.now();
  const native = { provider: 'claude', source: 'native', capturedAt: new Date(now - 60000).toISOString(),
    windows: { fiveHour: { usedPercent: 20, resetsAt: new Date(now + 3600000).toISOString() } } };
  const manual = { ...native, source: 'manual', capturedAt: new Date(now - 1000).toISOString() };
  const cmd = ['prefer-manual', '--file', file, '--', 'claude', '--store', store];
  try {
    await assert.rejects(run(process.execPath, [SCRIPT, ...cmd]), /no claude capture stored yet/, 'no file and no native: refused');
    await writeFile(file, JSON.stringify(manual));
    assert.deepEqual(JSON.parse((await run(process.execPath, [SCRIPT, ...cmd])).stdout), manual, 'native unavailable: manual, still labelled manual');
    await writeFile(store, JSON.stringify(native), { mode: 0o600 });
    assert.equal(JSON.parse((await run(process.execPath, [SCRIPT, ...cmd])).stdout).source, 'manual', 'newer owner reading');
    await writeFile(file, JSON.stringify({ ...manual, capturedAt: new Date(now - 120000).toISOString() }));
    assert.equal(JSON.parse((await run(process.execPath, [SCRIPT, ...cmd])).stdout).source, 'native', 'older owner reading never masks native');
    await writeFile(file, JSON.stringify({ ...manual, source: 'native' }));
    await assert.rejects(run(process.execPath, [SCRIPT, ...cmd]), /source must be manual/, 'a manual file cannot claim native');
    await writeFile(file, JSON.stringify({ ...manual, provider: 'codex', windows: { fiveHour: { remainingPercent: 80, resetsAt: manual.windows.fiveHour.resetsAt } } }));
    await assert.rejects(run(process.execPath, [SCRIPT, ...cmd]), /does not match native/);
    await rm(file);
    assert.equal(JSON.parse((await run(process.execPath, [SCRIPT, ...cmd])).stdout).source, 'native', 'absent file: native only');
    await assert.rejects(run(process.execPath, [SCRIPT, 'prefer-manual', '--file', file, '--', 'manual', '--file', file]), /usage/);
  } finally { await rm(dir, { recursive: true, force: true }); }
  assert.throws(() => preferManual({ native: undefined, manual: { ...manual, capturedAt: new Date(now + 60000).toISOString() }, now }), /future/);
  const under = { ...manual, windows: { fiveHour: { usedPercent: 15, resetsAt: manual.windows.fiveHour.resetsAt } } };
  assert.equal(preferManual({ native, manual: under, now }).source, 'native', 'newer owner reading below native in the same window is not used');
  assert.equal(preferManual({ native: { ...native, limitReached: true }, manual, now }).source, 'native', 'native reached limit is never masked');
  const nextWindow = { ...under, windows: { fiveHour: { usedPercent: 1, resetsAt: new Date(now + 7200000).toISOString() } } };
  assert.equal(preferManual({ native, manual: nextWindow, now }).source, 'manual', 'a different window is not an under-report');
});

test('manual readings are never measured consumption; rejected admission names an owner action', () => {
  const nat = (used, min = 0) => ({ provider: 'codex', source: 'native', capturedAt: at(min), windows: { fiveHour: { usedPercent: used, resetsAt: at(300) } } });
  const man = (remaining, min = 0) => ({ provider: 'codex', source: 'manual', capturedAt: at(min), windows: { fiveHour: { remainingPercent: remaining, resetsAt: at(300) } } });
  const measured = quotaMovement(nat(10), nat(14, 5));
  assert.deepEqual([measured.status, measured.windows.fiveHour.delta], ['measured', 4]);
  for (const [b, c] of [[man(90), man(90, 5)], [nat(10), man(86, 5)], [man(90), nat(14, 5)]]) {
    const m = quotaMovement(b, c);
    assert.equal(m.status, 'observed');
    assert.equal(m.windows.fiveHour.status, 'observed');
    assert.equal(m.windows.fiveHour.delta, null, 'fixed owner readings are not a consumption delta');
    assert.equal(m.missionAttribution, 'not-inferred');
  }
  assert.equal(quotaMovement(nat(10), null).status, 'unavailable');
  const five = extra => policy({ windows: { fiveHour: { ceiling: 20, reserve: zero } }, ...extra });
  const stale = admitDispatch({ policy: five({ snapshotSources: ['native'] }), phase: 'execution', baseline: nat(10), current: man(80, 1), now: T0 + 10 * 60000 });
  assert.equal(stale.admit, false);
  assert.ok(stale.next.some(n => /snapshotSources/.test(n)) && stale.next.some(n => /obtain a current observation.*response alone/.test(n)), stale.next.join('\n'));
  assert.ok(!stale.next.some(n => /valid baseline/.test(n)), 'only the applicable actions');
  assert.equal(admitDispatch({ policy: five(), phase: 'execution', baseline: nat(10), current: nat(11, 1), now: T0 + 2 * 60000 }).next, undefined);
  assert.match(nextActions(['fiveHour: execution provider capacity exhausted (97% used, 4 reserved)']).join(), /no override creates provider capacity/);
  assert.match(nextActions(['fiveHour: unexpected reset']).join(), /begin a new mission/);
});

test('rounded readings: strict thresholds keep true consumption below the ceiling despite ceiling-rounded ends', () => {
  // Claude fractions round up at both ends, so the integer delta can under-read by <1 point; admission
  // requires delta < threshold, i.e. delta <= threshold - 1, so true consumption stays < threshold.
  const p = policy({ windows: { fiveHour: { ceiling: 5, reserve: zero } } });
  const base = claudeSnap(40.1), cur = claudeSnap(44.9, 120, 1);
  assert.equal(normalizeSnapshot(cur).windows.fiveHour.used - normalizeSnapshot(base).windows.fiveHour.used, 4);
  assert.equal(admitDispatch({ policy: p, phase: 'execution', baseline: base, current: cur, now: T0 + 90000 }).admit, true, 'true 4.8 < 5');
  assert.equal(admitDispatch({ policy: p, phase: 'execution', baseline: base, current: claudeSnap(45.01, 120, 1), now: T0 + 90000 }).admit, false, 'displayed 46-41=5 refused');
});
