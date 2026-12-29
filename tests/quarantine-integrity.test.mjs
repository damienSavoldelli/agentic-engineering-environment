import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { quarantineClear, quarantineStatus, quarantineWrite, realPathOf, trustSet, workspaceGuard } from '../integrations/harnesses/trusted-exec.js';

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
