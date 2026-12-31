// INT-09Z-A3: Z-11 (lock-free reports and an append in flight; explicit owner recovery of an invalid strategy journal)
// and Z-12 (prefer-manual selection reason recorded). Isolated temp dirs, synthetic observations; no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { begin, admit, changeStrategy, effectiveSnapshotCommand, missionEvidence, readMission, recoverStrategyJournal, renew, selectionReason, status } from '../orchestration/native/mission.mjs';
import { preferManualSelection, SELECTION_REASONS } from '../core/quota-snapshot.mjs';

const T = Date.parse('2026-12-01T00:00:00Z'), MIN = 60000;
const at = n => new Date(T + n * MIN).toISOString();
const snap = (minute, five, source = 'native') => ({ provider: 'claude', source, capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: five, resetsAt: at(300) }, weekly: { usedPercent: 3, resetsAt: at(10080) } } });
const policy = { deadline: at(50000), maxSnapshotAgeMs: 900000, snapshotSources: ['native', 'manual'], timeReserveMs: { correction: 0, validation: 0, closure: 0 },
  correction: { maxCycles: 1 }, windows: { fiveHour: { ceiling: 45, reserve: { correction: 6, validation: 8, closure: 3 } }, weekly: { ceiling: 60, reserve: { correction: 1, validation: 2, closure: 1 } } } };
const SCRIPT = new URL('../scripts/quota-snapshot.mjs', import.meta.url).pathname;
const sha = v => createHash('sha256').update(v).digest('hex');

async function mission(t, snapshotCommand) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-a3-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'm');
  await begin(dir, { policy, baseline: snap(0, 10), snapshotCommand: snapshotCommand ?? [process.execPath, SCRIPT, 'claude', '--store', path.join(root, 'store.json')] }, { now: T, task: 'synthetic' });
  return { root, dir };
}

test('Z-11: a report meeting an append in flight settles; a persistent truncation still fails closed', async t => {
  const { dir } = await mission(t);
  await admit(dir, 'execution', { snapshot: snap(1, 11), now: T + 2 * MIN });
  const file = path.join(dir, 'decisions.jsonl');
  const before = await readFile(file, 'utf8');
  const row = before.trim().split('\n').at(-1);
  // An append in flight: the last record without its newline, completed 30 ms later.
  await writeFile(file, before + row, { mode: 0o600 });
  const completion = new Promise(resolve => setTimeout(() => appendFile(file, '\n').then(resolve), 30));
  const evidence = await missionEvidence(dir);
  await completion;
  assert.equal(evidence.decisions.length, 2);
  assert.ok((await status(dir, { now: T + 3 * MIN })).admissions >= 1);
  // Persistent truncation: same fail-closed diagnostic as before (nothing masked).
  await writeFile(file, before + '{"partial":', { mode: 0o600 });
  await assert.rejects(missionEvidence(dir), /truncated record in decisions\.jsonl line 2; preserve/);
  await assert.rejects(status(dir, { now: T + 3 * MIN }), /truncated record in decisions\.jsonl/);
  // A malformed complete line is never retried into success.
  await writeFile(file, before + '{"partial":\n', { mode: 0o600 });
  await assert.rejects(missionEvidence(dir), /malformed record in decisions\.jsonl line 2/);
});

test('Z-11: explicit owner recovery quarantines only an invalid strategy journal, preserved, hashed and visible', async t => {
  const { root, dir } = await mission(t);
  await assert.rejects(recoverStrategyJournal(dir, { reason: 'x', authorizedBy: 'owner' }), /no acquisition strategy journal; nothing changed/);
  await changeStrategy(dir, { to: 'prefer-manual', manualFile: path.join(root, 'manual.json'), reason: 'synthetic', authorizedBy: 'owner', now: T + MIN });
  await assert.rejects(recoverStrategyJournal(dir, { reason: 'x', authorizedBy: 'owner' }), /journal is valid; nothing changed/);
  const journal = path.join(dir, 'strategies.jsonl');
  const corrupt = (await readFile(journal, 'utf8')).replace('"prefer-manual"', '"evil"');
  await writeFile(journal, corrupt, { mode: 0o600 });
  const record = await readMission(dir);
  await assert.rejects(effectiveSnapshotCommand(dir, record), /invalid acquisition strategy record 1/);
  await assert.rejects(admit(dir, 'execution', { snapshot: snap(2, 11), now: T + 3 * MIN }), /invalid acquisition strategy record/, 'default stays fail-closed, even with a supplied snapshot');
  await assert.rejects(recoverStrategyJournal(dir, { reason: 'x', authorizedBy: 'agent' }), /explicit owner authorization/);
  await assert.rejects(recoverStrategyJournal(dir, { reason: ' ', authorizedBy: 'owner' }), /explicit owner authorization/);
  const result = await recoverStrategyJournal(dir, { reason: 'journal edited by hand; inspected', authorizedBy: 'owner', now: T + 4 * MIN });
  assert.equal(result.status, 'recovered');
  assert.equal(result.sha256, sha(corrupt));
  const kept = path.join(dir, result.quarantined);
  assert.equal(await readFile(kept, 'utf8'), corrupt, 'the invalid journal is preserved byte for byte');
  assert.equal((await stat(kept)).mode & 0o077, 0);
  assert.deepEqual(await effectiveSnapshotCommand(dir, record), record.snapshotCommand, 'acquisition returns to the begun command');
  assert.equal((await admit(dir, 'execution', { snapshot: snap(5, 12), now: T + 6 * MIN })).admit, true);
  const evidence = await missionEvidence(dir);
  assert.deepEqual(evidence.quarantinedStrategies.map(q => [q.file, q.sha256]), [[result.quarantined, sha(corrupt)]]);
  assert.equal((await status(dir, { now: T + 7 * MIN })).quarantinedStrategies.length, 1);
  assert.ok(evidence.events.some(e => e.kind === 'recovery' && e.actor === 'owner' && e.data.kind === 'strategy-journal-quarantine'));
  // Renewal eligibility tolerates the quarantined file.
  assert.equal((await renew(dir, { snapshot: snap(8, 13), now: T + 9 * MIN })).status, 'unchanged');
  assert.ok((await readdir(dir)).includes(result.quarantined));
});

test('Z-12: prefer-manual selection reasons (closed set) and their parsing', () => {
  const native = snap(10, 20), newer = snap(12, 25, 'manual');
  const cases = [
    [{ native: undefined, manual: newer }, 'native-unavailable', 'manual'],
    [{ native, manual: snap(9, 25, 'manual') }, 'manual-not-newer', 'native'],
    [{ native: { ...native, limitReached: true }, manual: newer }, 'native-limit-reached', 'native'],
    [{ native, manual: snap(12, 15, 'manual') }, 'manual-below-native', 'native'],
    [{ native, manual: newer }, 'manual-selected', 'manual'],
  ];
  for (const [input, reason, source] of cases) {
    const r = preferManualSelection({ ...input, now: T + 20 * MIN });
    assert.deepEqual([r.reason, r.snapshot.source], [reason, source], reason);
    assert.ok(SELECTION_REASONS.includes(reason));
  }
  assert.equal(selectionReason('noise\naee-quota-selection: manual-selected\n'), 'manual-selected');
  assert.equal(selectionReason('aee-quota-selection: anything-else\n'), null);
  assert.equal(selectionReason(''), null);
});

test('Z-12: the native helper records the selection reason; a caller descriptor carries it only when valid', async t => {
  const { root, dir } = await mission(t, [process.execPath, SCRIPT, 'prefer-manual', '--file', '/nonexistent/manual.json', '--', 'claude', '--store', '/nonexistent/store.json']);
  // Native fails and no manual file: no snapshot, no selection reason fabricated.
  const refused = await admit(dir, 'execution', { now: T + MIN });
  assert.equal(refused.admit, false);
  const rows = async () => (await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal((await rows()).at(-1).acquisition.selection, undefined);
  // Caller descriptors: a valid selection is kept with prefer-manual only.
  await admit(dir, 'execution', { snapshot: snap(1, 11), now: T + 2 * MIN, acquisitionStrategy: { strategy: 'prefer-manual', origin: 'begun', sequence: null, hash: null, selection: 'manual-selected' } });
  assert.equal((await rows()).at(-1).acquisition.selection, 'manual-selected');
  await admit(dir, 'execution', { snapshot: snap(2, 11), now: T + 3 * MIN, acquisitionStrategy: { strategy: 'native', origin: 'begun', sequence: null, hash: null, selection: 'manual-selected' } });
  assert.equal((await rows()).at(-1).acquisition.strategy, 'unknown');
  await admit(dir, 'execution', { snapshot: snap(3, 11), now: T + 4 * MIN, acquisitionStrategy: { strategy: 'prefer-manual', origin: 'begun', sequence: null, hash: null, selection: 'invented' } });
  assert.equal((await rows()).at(-1).acquisition.strategy, 'unknown');
  void root;
});

test('INT-09Z-A4: selection from the last exact tagged line only; recorded only for prefer-manual; quarantine tolerated only when recorded', async t => {
  assert.equal(selectionReason('x\raee-quota-selection: manual-selected\r\naee-quota-selection: native-unavailable\n'), 'native-unavailable');
  assert.equal(selectionReason('aee-quota-selection: manual-selected\raee-quota-selection: manual-absent\n'), null, 'a carriage return cannot forge a line');
  // A custom begun command printing a tag gets no selection (not a prefer-manual strategy).
  const tagger = [process.execPath, '-e', `process.stderr.write('aee-quota-selection: manual-selected\\n'); process.stdout.write(JSON.stringify(${JSON.stringify(snap(1, 11))}))`];
  const { dir } = await mission(t, tagger);
  await admit(dir, 'execution', { now: T + 2 * MIN });
  const last = JSON.parse((await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).trim().split('\n').at(-1));
  assert.equal(last.acquisition.strategy, 'custom');
  assert.equal(last.acquisition.selection, undefined);
  // An unrecorded file with a quarantine-looking name is unknown evidence for renewal.
  await writeFile(path.join(dir, 'strategies.invalid-2026-12-01T00-00-00-000Z.jsonl'), 'x\n', { mode: 0o600 });
  await assert.rejects(renew(dir, { snapshot: snap(3, 12), now: T + 4 * MIN }), /unknown mission evidence/);
});

test('INT-09Z-A4: the service acquisition path records the prefer-manual selection reason', async t => {
  const { missionAdmit } = await import('../core/services/mission.mjs');
  const { root, dir } = await mission(t);
  const store = path.join(root, 'store.json');
  await writeFile(store, JSON.stringify(snap(2, 12)), { mode: 0o600 });
  await changeStrategy(dir, { to: 'prefer-manual', manualFile: path.join(root, 'absent-manual.json'), reason: 'synthetic', authorizedBy: 'owner', now: T + MIN });
  const result = await missionAdmit({ dir, phase: 'execution', exec: { timeoutMs: 10000, onSpawn: () => {} } });
  void result;
  const last = JSON.parse((await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).trim().split('\n').at(-1));
  assert.deepEqual([last.acquisition.strategy, last.acquisition.selection, last.acquisition.acquiredBy], ['prefer-manual', 'manual-absent', 'caller']);
});
