import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rename, cp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { workspaceIdentityKey, inspectQuarantine, rebindQuarantine, quarantineClear, quarantineStatus, quarantineWrite, realPathOf, trustSet, workspaceGuard } from '../integrations/harnesses/trusted-exec.js';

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


test('enrolled rename preserves legacy keys and quarantine; old path replacement cannot bypass', async () => fixture(async ({ workspace, state }) => {
  const key = await workspaceIdentityKey(workspace, { stateDir: state });
  await quarantineWrite(state, workspace, { status: 'pending', run: 'old' });
  const moved = `${workspace}-moved`;
  await rename(workspace, moved);
  assert.equal(await workspaceIdentityKey(moved, { stateDir: state }), key);
  assert.equal((await quarantineStatus(state, moved)).run, 'old');
  const before = await inspectQuarantine(state, moved);
  await mkdir(workspace);
  assert.equal(await workspaceIdentityKey(workspace, { stateDir: state }), key);
  await assert.rejects(workspaceGuard(workspace, { stateDir: state, readOnly: true }), /quarantined/);
  await rebindQuarantine(state, moved, { owner: true, reason: 'reviewed rename', inspectionHash: before.inspectionHash });
  assert.equal(await quarantineStatus(state, moved), null);
  await assert.doesNotReject(workspaceGuard(moved, { stateDir: state, readOnly: true }));
  await assert.rejects(workspaceGuard(workspace, { stateDir: state, readOnly: true }), /identity changed/);
  assert.equal(await quarantineStatus(state, workspace), null);
}));

test('prospective opt-in is read-only until exact owner rebind, then replacement requires fresh evidence', async () => fixture(async ({ workspace, state }) => {
  const first = await inspectQuarantine(state, workspace);
  assert.deepEqual(await readdir(path.join(state, 'quarantine')), []);
  await assert.rejects(rebindQuarantine(state, workspace, { owner: false, reason: 'opt in', inspectionHash: first.inspectionHash }), /owner/);
  await rebindQuarantine(state, workspace, { owner: true, reason: 'opt in', inspectionHash: first.inspectionHash });
  const old = await inspectQuarantine(state, workspace);
  await rename(workspace, `${workspace}-old`); await mkdir(workspace);
  await assert.rejects(workspaceGuard(workspace, { stateDir: state, readOnly: true }), /identity changed/);
  await assert.rejects(rebindQuarantine(state, workspace, { owner: true, reason: 'replacement', inspectionHash: old.inspectionHash }), /fresh inspection/);
  const fresh = await inspectQuarantine(state, workspace);
  await rebindQuarantine(state, workspace, { owner: true, reason: 'replacement reviewed', inspectionHash: fresh.inspectionHash });
  await assert.doesNotReject(workspaceGuard(workspace, { stateDir: state, readOnly: true }));
}));

test('explicit legacy key relocation preserves store keys and state-root move invalidates inspection', async () => fixture(async ({ workspace, state, binding }) => {
  const oldKey = await workspaceIdentityKey(workspace, { stateDir: state });
  await writeFile(binding, JSON.stringify({ trustSet: await trustSet(workspace) }));
  const destination = `${workspace}-copy`; await cp(workspace, destination, { recursive: true });
  const first = await inspectQuarantine(state, destination, { identityKey: oldKey });
  await rebindQuarantine(state, destination, { identityKey: oldKey, owner: true, reason: 'legacy copy reviewed', inspectionHash: first.inspectionHash });
  assert.equal(await workspaceIdentityKey(destination, { stateDir: state }), oldKey);
  await assert.rejects(workspaceGuard(workspace, { stateDir: state, readOnly: true }), /identity changed/);
  const before = await inspectQuarantine(state, destination);
  const movedState = `${state}-moved`; await rename(state, movedState);
  assert.equal(await workspaceIdentityKey(destination, { stateDir: movedState }), oldKey);
  await assert.rejects(workspaceGuard(destination, { stateDir: movedState, readOnly: true }), /identity changed/);
  await assert.rejects(rebindQuarantine(movedState, destination, { owner: true, reason: 'moved state', inspectionHash: before.inspectionHash }), /fresh inspection/);
  const fresh = await inspectQuarantine(movedState, destination);
  await rebindQuarantine(movedState, destination, { owner: true, reason: 'moved state reviewed', inspectionHash: fresh.inspectionHash });
}));

test('prospective map failure retains blocking state and original key', async () => fixture(async ({ workspace, state }) => {
  const fresh = await inspectQuarantine(state, workspace);
  const temporary = path.join(state, 'quarantine', `identities.json.${process.pid}.tmp`);
  await writeFile(temporary, 'occupied');
  await assert.rejects(rebindQuarantine(state, workspace, { owner: true, reason: 'failure', inspectionHash: fresh.inspectionHash }), /EEXIST/);
  assert.equal(await workspaceIdentityKey(workspace, { stateDir: state }), fresh.evidence.workspaceKey);
  assert.equal((await quarantineStatus(state, workspace)).reason, 'identity-rebind-in-progress');
  assert.equal(await readFile(temporary, 'utf8'), 'occupied');
  await assert.rejects(workspaceGuard(workspace, { stateDir: state, readOnly: true }), /quarantined/);
}));
