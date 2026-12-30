import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inspectQuarantine, rebindQuarantine, quarantineClear, quarantineStatus, quarantineWrite, realPathOf, trustSet, workspaceGuard } from '../integrations/harnesses/trusted-exec.js';

async function fixture(fn) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'aee-quarantine-integrity-'));
  const workspace = path.join(base, 'project'), state = path.join(base, 'state');
  await mkdir(workspace); await mkdir(path.join(state, 'quarantine'), { recursive: true });
  const key = createHash('sha256').update(await realPathOf(workspace)).digest('hex');
  try { await fn({ workspace, state, binding: path.join(state, 'quarantine', `${key}.binding.json`) }); }
  finally { await rm(base, { recursive: true, force: true }); }
}

test('corrupt, malformed and unreadable bindings refuse; only ENOENT is absent', async () => {
  for (const content of ['{', 'null', '[]', '{}', '{"trustSet":"short"}']) await fixture(async ({ workspace, state, binding }) => {
    await writeFile(binding, content);
    await assert.rejects(workspaceGuard(workspace, { stateDir: state }), /trust binding (invalid|unreadable)/);
    assert.equal((await quarantineStatus(state, workspace)).status, 'rejected');
  });
  await fixture(async ({ workspace, state, binding }) => {
    await assert.doesNotReject(workspaceGuard(workspace, { stateDir: state }));
    await mkdir(binding);
    await assert.rejects(workspaceGuard(workspace, { stateDir: state }), /trust binding unreadable/);
  });
});

test('dry-run reports a prospective quarantine and changes no state', async () => fixture(async ({ workspace, state, binding }) => {
  await writeFile(binding, '{}');
  const before = await readdir(path.dirname(binding));
  await assert.rejects(workspaceGuard(workspace, { stateDir: state, readOnly: true }), /would be quarantined/);
  assert.equal(await quarantineStatus(state, workspace), null);
  assert.deepEqual(await readdir(path.dirname(binding)), before);
  assert.equal(await readFile(binding, 'utf8'), '{}');
}));

test('acceptance preserves pending quarantine if binding or audit cannot be written', async () => {
  for (const broken of ['binding', 'audit']) await fixture(async ({ workspace, state, binding }) => {
    await quarantineWrite(state, workspace, { status: 'pending', mission: 'm', run: 'r' });
    if (broken === 'binding') await mkdir(binding);
    else {
      await rm(path.join(state, 'quarantine', 'audit.jsonl'));
      await mkdir(path.join(state, 'quarantine', 'audit.jsonl'));
    }
    await assert.rejects(quarantineClear(state, workspace, { event: 'accepted', mission: 'm', run: 'r', binding: { trustSet: await trustSet(workspace) } }));
    assert.equal((await quarantineStatus(state, workspace)).status, 'pending');
  });
});

test('acceptance binds this run and cannot clear another run', async () => fixture(async ({ workspace, state, binding }) => {
  await quarantineWrite(state, workspace, { status: 'pending', mission: 'm', run: 'r' });
  assert.equal(await quarantineClear(state, workspace, { event: 'accepted', run: 'other' }), false);
  assert.equal((await quarantineStatus(state, workspace)).run, 'r');
  const digest = await trustSet(workspace);
  assert.equal(await quarantineClear(state, workspace, { event: 'accepted', mission: 'm', run: 'r', binding: { trustSet: digest } }), true);
  assert.equal(await quarantineStatus(state, workspace), null);
  assert.equal(JSON.parse(await readFile(binding, 'utf8')).trustSet, digest);
  await assert.doesNotReject(workspaceGuard(workspace, { stateDir: state }));
  await mkdir(path.join(workspace, '.agents'));
  await writeFile(path.join(workspace, '.agents', 'entry.md'), 'changed');
  await assert.rejects(workspaceGuard(workspace, { stateDir: state }), /trust set changed/);
}));


test('audit hash chain fingerprints legacy history without retro-attestation and detects mutation', async () => fixture(async ({ workspace, state }) => {
  const log = path.join(state, 'quarantine', 'audit.jsonl');
  const legacy = JSON.stringify({ event: 'historical-release', at: '2020-01-01' }) + '\n';
  await writeFile(log, legacy);
  await quarantineWrite(state, workspace, { status: 'pending', run: 'r' });
  const text = await readFile(log, 'utf8');
  assert.ok(text.startsWith(legacy));
  const rows = text.trim().split('\n').map(JSON.parse);
  assert.equal(rows[1].auditVersion, 2);
  assert.equal(rows[1].legacyUnattested, true);
  assert.equal(rows[1].legacyFingerprint, createHash('sha256').update(legacy).digest('hex'));
  const inspected = await inspectQuarantine(state, workspace);
  assert.equal(inspected.chain.sequence, 1);
  await writeFile(log, text.replace('historical-release', 'altered-release'));
  await assert.rejects(inspectQuarantine(state, workspace), /chain invalid/);
  await assert.rejects(workspaceGuard(workspace, { stateDir: state }), /chain invalid/);
}));

test('inspection-bound owner rebind refuses absent/stale evidence and preserves record until success', async () => fixture(async ({ workspace, state, binding }) => {
  await quarantineWrite(state, workspace, { status: 'rejected', run: 'r' });
  const inspected = await inspectQuarantine(state, workspace);
  await assert.rejects(rebindQuarantine(state, workspace, { owner: false, reason: 'inspected', inspectionHash: inspected.inspectionHash }), /owner attestation/);
  await assert.rejects(rebindQuarantine(state, workspace, { owner: true, reason: 'inspected' }), /fresh inspection/);
  await mkdir(path.join(workspace, '.agents'));
  await writeFile(path.join(workspace, '.agents', 'entry.md'), 'new trust');
  await assert.rejects(rebindQuarantine(state, workspace, { owner: true, reason: 'inspected', inspectionHash: inspected.inspectionHash }), /fresh inspection/);
  assert.ok(await quarantineStatus(state, workspace));
  const fresh = await inspectQuarantine(state, workspace);
  assert.equal((await rebindQuarantine(state, workspace, { owner: true, reason: 'reviewed changed trust', inspectionHash: fresh.inspectionHash })).status, 'rebound');
  assert.equal(await quarantineStatus(state, workspace), null);
  assert.equal(JSON.parse(await readFile(binding, 'utf8')).inspectionHash, fresh.inspectionHash);
  await assert.doesNotReject(workspaceGuard(workspace, { stateDir: state }));
}));

test('audit writer collision fails closed and never clears quarantine', async () => fixture(async ({ workspace, state }) => {
  await quarantineWrite(state, workspace, { status: 'pending', run: 'r' });
  await writeFile(path.join(state, 'quarantine', 'audit.lock'), 'interrupted writer');
  await assert.rejects(quarantineClear(state, workspace, { event: 'accepted', run: 'r' }), /audit writer unavailable/);
  assert.equal((await quarantineStatus(state, workspace)).status, 'pending');
  await rm(path.join(state, 'quarantine', 'audit.lock'));
  await assert.rejects(quarantineClear(state, workspace, { event: 'released', owner: false }), /owner attestation/);
}));

test('complete quarantine mutation lock refuses competing rejection before mutation', async () => fixture(async ({ workspace, state }) => {
  let entered, resume;
  const started = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { resume = resolve; });
  const first = quarantineWrite(state, workspace, { status: 'rejected', run: 'first' }, { faults: { afterLock: async () => { entered(); await held; } } });
  await started;
  try {
    await assert.rejects(quarantineWrite(state, workspace, { status: 'rejected', run: 'second' }), /writer unavailable/);
    assert.equal(await quarantineStatus(state, workspace), null, 'competitor made no record before ownership');
  } finally { resume(); await first; }
  assert.equal((await quarantineStatus(state, workspace)).run, 'first');
  const rows = (await readFile(path.join(state, 'quarantine', 'audit.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row => row.run), ['first']);
}));

test('old acceptance cannot archive a newer rejection while mutation ownership is held', async () => fixture(async ({ workspace, state }) => {
  await quarantineWrite(state, workspace, { status: 'pending', run: 'old' });
  let entered, resume;
  const started = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { resume = resolve; });
  const rejection = quarantineWrite(state, workspace, { status: 'rejected', run: 'new' }, { faults: { afterLock: async () => { entered(); await held; } } });
  await started;
  try {
    await assert.rejects(quarantineClear(state, workspace, { event: 'accepted', run: 'old' }), /writer unavailable/);
  } finally { resume(); await rejection; }
  assert.equal(await quarantineClear(state, workspace, { event: 'accepted', run: 'old' }), false);
  assert.equal((await quarantineStatus(state, workspace)).run, 'new');
  const rows = (await readFile(path.join(state, 'quarantine', 'audit.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row => [row.event, row.run]), [['pending', 'old'], ['rejected', 'new']]);
}));

test('acceptance ownership refuses a new rejection before mutation, whose retry remains blocking', async () => fixture(async ({ workspace, state }) => {
  await quarantineWrite(state, workspace, { status: 'pending', run: 'old' });
  let entered, resume;
  const started = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { resume = resolve; });
  const acceptance = quarantineClear(state, workspace, { event: 'accepted', run: 'old', faults: { afterLock: async () => { entered(); await held; } } });
  await started;
  try {
    await assert.rejects(quarantineWrite(state, workspace, { status: 'rejected', run: 'new' }), /writer unavailable/);
    assert.equal((await quarantineStatus(state, workspace)).run, 'old');
  } finally { resume(); await acceptance; }
  await quarantineWrite(state, workspace, { status: 'rejected', run: 'new' });
  assert.equal((await quarantineStatus(state, workspace)).run, 'new');
  const rows = (await readFile(path.join(state, 'quarantine', 'audit.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row => [row.event, row.run]), [['pending', 'old'], ['accepted', 'old'], ['rejected', 'new']]);
}));
