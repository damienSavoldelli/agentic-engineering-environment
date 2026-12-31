// INT-09D4.3 targeted regressions: acquisition diagnostics and classes, window identity across native
// and manual readings, auditable acquisition strategy changes and canonical renewal. Synthetic only:
// no provider call, no real quota reset, no global configuration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { admitDispatch, quotaMovement, resetIdentity, APPROXIMATE_RESET_MS } from '../core/budget-gate.mjs';
import { acquire, acquisitionCategory, admit, begin, changeStrategy, effectiveSnapshotCommand, readMission, renew } from '../orchestration/native/mission.mjs';
import { redactDiagnostic, classifyCodexFailure, codexFailure } from '../scripts/quota-snapshot.mjs';
import { missionRenew } from '../core/services/mission.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/quota-snapshot.mjs');
const T = Date.parse('2026-12-28T10:00:00.000Z');
const at = minutes => new Date(T + minutes * 60000).toISOString();
const policy = { deadline: at(600), maxSnapshotAgeMs: 900000, timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  snapshotSources: ['native', 'manual'], windows: { fiveHour: { ceiling: 30, reserve: { correction: 2, validation: 2, closure: 1 } } } };
const snap = (minutes, used, resetsAt, source = 'native') => ({ provider: 'claude', source, capturedAt: at(minutes), windows: { fiveHour: { usedPercent: used, resetsAt } } });
const tmp = async t => { const d = await mkdtemp(path.join(os.tmpdir(), 'aee-d43-')); t.after(() => rm(d, { recursive: true, force: true })); return d; };

test('window identity compares instants; manual readings are approximate within a bounded tolerance only', () => {
  assert.equal(resetIdentity('2026-12-28T14:30:00Z', '2026-12-28T14:30:00.000Z'), 'same');
  assert.equal(resetIdentity('2026-12-28T14:30:00Z', '2026-12-28T14:30:05Z'), 'different'); // two exact readings
  assert.equal(resetIdentity('2026-12-28T14:30:00Z', '2026-12-28T14:30:05Z', { approximate: true }), 'same');
  assert.equal(resetIdentity('2026-12-28T14:30:00Z', new Date(Date.parse('2026-12-28T14:30:00Z') + APPROXIMATE_RESET_MS + 1000).toISOString(), { approximate: true }), 'different');
  assert.equal(resetIdentity('not a time', '2026-12-28T14:30:00Z', { approximate: true }), 'different');
});

test('admission: manual reading of the same window keeps high-water accounting; a far reset still refuses', () => {
  const baseline = snap(0, 20, at(270));
  const near = admitDispatch({ policy, phase: 'execution', baseline, current: snap(5, 24, new Date(T + 270 * 60000 + 40000).toISOString(), 'manual'), now: T + 6 * 60000 });
  assert.equal(near.admit, true, near.reasons.join());
  assert.equal(near.windows.fiveHour.consumed, 4);
  assert.equal(near.windows.fiveHour.baselineWindow, undefined);
  const far = admitDispatch({ policy, phase: 'execution', baseline, current: snap(5, 24, at(290), 'manual'), now: T + 6 * 60000 });
  assert.deepEqual(far.reasons, ['fiveHour: unexpected reset']);
  // Two native readings: no tolerance, a different instant is never treated as the same window.
  const exact = admitDispatch({ policy, phase: 'execution', baseline, current: snap(5, 24, new Date(T + 270 * 60000 + 1000).toISOString()), now: T + 6 * 60000 });
  assert.deepEqual(exact.reasons, ['fiveHour: unexpected reset']);
  const movement = quotaMovement(baseline, snap(5, 24, new Date(T + 270 * 60000 + 40000).toISOString(), 'manual'));
  assert.deepEqual([movement.status, movement.windows.fiveHour.status, movement.windows.fiveHour.delta], ['observed', 'observed', null]);
});

test('renewal: an approximate manual timestamp of the same window is not proof of a new window', async t => {
  const dir = await tmp(t);
  await begin(dir, { policy, baseline: snap(0, 20, at(270)), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic' });
  const r = await renew(dir, { snapshot: snap(1, 20, new Date(T + 270 * 60000 + 30000).toISOString(), 'manual'), now: T + 2 * 60000 });
  assert.equal(r.status, 'unchanged');
});

test('codex acquisition failure: bounded, redacted, classified stderr; exit non-zero; no fallback', async t => {
  const dir = await tmp(t);
  const bin = path.join(dir, 'codex');
  const home = os.homedir();
  await writeFile(bin, `#!/bin/sh\necho "warn: token=abcd1234secret path ${home}/.codex/state.sqlite user me@example.com" >&2\necho "${'x'.repeat(5000)}" >&2\necho "error: unable to open database file ${home}/.codex/state_5.sqlite" >&2\nexit 1\n`);
  await chmod(bin, 0o700);
  const r = spawnSync(process.execPath, [SCRIPT, 'codex', '--codex-bin', bin], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  const line = r.stderr.trim();
  assert.match(line, /^acquisition failed: codex app-server exited \(1\) before answering \(cause: state-database; stderr: /);
  assert.doesNotMatch(line, new RegExp(home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(line, /abcd1234secret|me@example\.com/);
  assert.ok(line.length < 1000, `bounded: ${line.length}`);
  assert.match(line, /sandbox permissions are not widened/);
  assert.match(line, /request native approval for the same acquisition command/);
  assert.doesNotMatch(line, /ordinary terminal/);
  const native = await acquire([process.execPath, SCRIPT, 'codex', '--codex-bin', bin]);
  assert.equal(native.snapshot, undefined);
  assert.equal(native.category, 'acquisition-failed');
  assert.match(native.error, /cause: state-database/);
});

test('Codex recovery advice preserves the observed cause and requires owner authority and native approval', () => {
  for (const [evidence, cause] of [
    ['failed to open goals DB: unable to open database file', 'state-database'],
    ['failed to connect to control socket: Operation not permitted', 'permission'],
    ['unexpected startup failure', 'other'],
    ['', 'no-diagnostic'],
  ]) {
    const message = codexFailure('exited (1) before answering', evidence).message;
    assert.match(message, new RegExp(`cause: ${cause}`));
    assert.match(message, /native approval/);
    assert.match(message, /authorized by the owner and supported by the harness/);
    assert.match(message, /stop if refused/);
    assert.doesNotMatch(message, /ordinary terminal/);
  }
  assert.match(codexFailure('exited (1)', 'authentication required').message, /cause: authentication/);
  assert.match(codexFailure('exited (1)', 'network unavailable').message, /cause: network/);
});

test('acquisition classes distinguish failure, unavailable native evidence, stale and invalid evidence', async t => {
  assert.equal(acquisitionCategory('acquisition failed: codex app-server did not answer in time (cause: no-diagnostic)'), 'acquisition-failed');
  assert.equal(acquisitionCategory('native evidence unavailable: codex rate limits not provided (x)'), 'native-unavailable');
  assert.equal(acquisitionCategory('unreliable quota measurement: no claude capture stored yet (subscriber response with AEE status line required)'), 'native-unavailable');
  assert.equal(acquisitionCategory('unreliable quota measurement: claude capture is stale (freshness unchanged-unknown; 900s old)'), 'stale');
  assert.equal(acquisitionCategory('unreliable quota measurement: codex fiveHour usage unavailable'), 'invalid');
  const dir = await tmp(t);
  const bad = await acquire([process.execPath, '-e', 'process.stdout.write("{\\"provider\\":\\"claude\\"}")']);
  assert.equal(bad.category, 'invalid');
  assert.match(bad.error, /^invalid evidence/);
  assert.equal(classifyCodexFailure(''), 'no-diagnostic');
  assert.equal(classifyCodexFailure('Operation not permitted'), 'permission');
  assert.equal(redactDiagnostic('Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz /Users/someone/x', '/nonexistent'), 'Authorization: Bearer [redacted] /Users/~/x');
  void dir;
});

test('acquisition strategy: owner-authorized, append-only, hash-linked, no policy or source change', async t => {
  const dir = await tmp(t);
  const nativeCommand = [process.execPath, SCRIPT, 'claude', '--store', path.join(dir, 'store.json')];
  const strict = { ...policy, snapshotSources: ['native'] };
  await begin(dir, { policy: strict, baseline: snap(0, 20, at(270)), snapshotCommand: nativeCommand }, { now: T, task: 'synthetic' });
  const before = await readFile(path.join(dir, 'mission.json'), 'utf8');
  await assert.rejects(changeStrategy(dir, { to: 'prefer-manual', manualFile: '/abs/manual.json', reason: 'x' }), /explicit owner authorization/);
  await assert.rejects(changeStrategy(dir, { to: 'custom', reason: 'x', authorizedBy: 'owner' }), /--to must be one of/);
  await assert.rejects(changeStrategy(dir, { to: 'prefer-manual', manualFile: 'relative.json', reason: 'x', authorizedBy: 'owner' }), /absolute/);
  const changed = await changeStrategy(dir, { to: 'prefer-manual', manualFile: '/abs/manual.json', reason: 'sandboxed acquisition failure', authorizedBy: 'owner', now: T + 60000 });
  assert.equal(changed.status, 'changed');
  assert.match(changed.note, /no source permission was added/);
  const mission = await readMission(dir);
  assert.deepEqual(await effectiveSnapshotCommand(dir, mission), [process.execPath, SCRIPT, 'prefer-manual', '--file', '/abs/manual.json', '--', 'claude', '--store', path.join(dir, 'store.json')]);
  assert.equal(await readFile(path.join(dir, 'mission.json'), 'utf8'), before); // original policy, baseline, command unchanged
  assert.equal((await changeStrategy(dir, { to: 'prefer-manual', manualFile: '/abs/manual.json', reason: 'again', authorizedBy: 'owner' })).status, 'unchanged');
  const back = await changeStrategy(dir, { to: 'native', reason: 'terminal available', authorizedBy: 'owner', now: T + 120000 });
  assert.equal(back.sequence, 2);
  assert.deepEqual(await effectiveSnapshotCommand(dir, mission), nativeCommand);
  // Tampering with the journal fails closed for every acquisition reader.
  const file = path.join(dir, 'strategies.jsonl');
  const rows = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
  rows[1].command = [process.execPath, '-e', 'evil'];
  await writeFile(file, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`, { mode: 0o600 });
  await assert.rejects(effectiveSnapshotCommand(dir, mission), /invalid acquisition strategy record 2/);
  await assert.rejects(admit(dir, 'execution', { now: T + 180000 }), /invalid acquisition strategy record/);
});

test('strategy refuses commands other than the delivered snapshot script', async t => {
  const dir = await tmp(t);
  await begin(dir, { policy, baseline: snap(0, 20, at(270)), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: T, task: 'synthetic' });
  await assert.rejects(changeStrategy(dir, { to: 'prefer-manual', manualFile: '/abs/m.json', reason: 'x', authorizedBy: 'owner' }), /only the delivered quota-snapshot.mjs/);
});

test('canonical renew: tracked acquisition through the effective strategy; unavailable records nothing and never admits', async t => {
  const dir = await tmp(t);
  await begin(dir, { policy, baseline: snap(0, 20, at(270)), snapshotCommand: [process.execPath, '-e', 'process.stderr.write("acquisition failed: synthetic\\n"); process.exit(1)'] }, { now: T, task: 'synthetic' });
  const spawned = [];
  const r = await missionRenew({ dir, exec: { onSpawn: c => spawned.push(c), timeoutMs: 10000 } });
  assert.equal(r.status, 'refused');
  assert.equal(r.admission, false);
  assert.equal(r.acquisition.category, 'acquisition-failed');
  assert.equal(spawned.length, 1);
  assert.equal(await readFile(path.join(dir, 'renewals.jsonl'), 'utf8'), '');
  assert.equal(await readFile(path.join(dir, 'decisions.jsonl'), 'utf8'), '');
  const ok = await missionRenew({ dir, snapshot: snap(1, 21, at(270)), now: T + 2 * 60000 });
  assert.deepEqual([ok.status, ok.admission, ok.recorded], ['unchanged', false, false]);
});

test('snapshot script keeps exit semantics when invoked through a symlinked path (correction B1)', async t => {
  const dir = await tmp(t);
  await symlink(path.join(ROOT, 'scripts'), path.join(dir, 's'));
  for (const script of [SCRIPT, path.join(dir, 's', 'quota-snapshot.mjs')]) {
    const r = spawnSync(process.execPath, [script, 'bogus'], { encoding: 'utf8' });
    assert.equal(r.status, 1, script);
    assert.match(r.stderr, /^usage: quota-snapshot\.mjs/);
  }
});
