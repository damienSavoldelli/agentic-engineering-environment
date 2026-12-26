import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, realpath, writeFile, chmod, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { admitDispatch, normalizeSnapshot, validateBudgetPolicy } from '../core/budget-gate.mjs';
import { fromCodexRateLimits, fromClaudeStatusline, manualSnapshot } from '../core/quota-snapshot.mjs';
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
