import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isolationTopology, isolatedWorkspaceState, prepareIsolation } from '../integrations/harnesses/isolated-workspace.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const completed = outputs => ({ status: 'completed', summary: 'Produced the declared outputs', evidence: outputs });
const ordinary = file => ({ path: file, rationale: 'Owner-designated inert artifact; never consumed by privileged loaders', notLoadedByPrivilegedProcesses: true });

async function fixture(t, overrides = {}) {
  // Production rejects /tmp and TMPDIR; keep this owned, temporary fixture in the ignored sidecar.
  const sidecar = path.resolve('.aee');
  await mkdir(sidecar, { recursive: true });
  const base = await mkdtemp(path.join(sidecar, 'isolation-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'project');
  await mkdir(root);
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src', 'input.txt'), 'authorized input\n');
  const mission = { id: 'm', adapter: 'codex', executionConfig: { sandbox: 'workspace-write' },
    prompt: 'Produce the declared artifacts', acceptance: ['Exact declared files'], inputs: ['src/input.txt'], outputs: ['out/result.md'], dependsOn: [], ...overrides };
  const options = { root, mission, isolationRoot: path.join(base, 'workspaces'), receiptRoot: path.join(base, 'receipts'), protect: [path.join(base, 'controller')] };
  const put = async (directory, file, content, mode) => { await mkdir(path.dirname(path.join(directory, file)), { recursive: true }); await writeFile(path.join(directory, file), content, mode ? { mode } : {}); };
  return { base, root, mission, options, put };
}

test('isolated preparation copies declared inputs only; received bytes never change the owner project', async t => {
  const f = await fixture(t);
  await f.put(f.root, '.codex/config.toml', 'owner configuration\n');
  await f.put(f.root, '.env.private', 'owner private data\n');
  const prepared = await prepareIsolation({ ...f.options, ordinaryOutputs: [ordinary('out/result.md')] });
  assert.deepEqual(await readdir(prepared.cwd), ['src']);
  assert.equal(await readFile(path.join(prepared.cwd, 'src/input.txt'), 'utf8'), 'authorized input\n');
  await f.put(prepared.cwd, 'out/result.md', 'received bytes\n');
  const receipt = await prepared.receive(completed(f.mission.outputs));
  assert.equal(receipt.manifest.status, 'received');
  assert.equal(receipt.manifest.outputs[0].classification, 'ordinary');
  assert.equal(await readFile(path.join(receipt.receiptDir, '0.blob'), 'utf8'), 'received bytes\n');
  assert.equal(digest(await readFile(path.join(receipt.receiptDir, 'manifest.json'))), receipt.manifestSha256);
  assert.deepEqual(receipt.manifest.baseline, [{ path: 'out/result.md', kind: 'absent' }]);
  await assert.rejects(lstat(path.join(f.root, 'out/result.md')), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(f.root, '.codex/config.toml'), 'utf8'), 'owner configuration\n');
  await f.put(prepared.cwd, 'out/result.md', 'late surviving descendant\n');
  assert.equal(await readFile(path.join(receipt.receiptDir, '0.blob'), 'utf8'), 'received bytes\n', 'receipt never rereads the sandbox after capture');
  await assert.rejects(prepared.receive(completed(f.mission.outputs)), /already attempted/);
});

test('equivalent received content and context have one deterministic batch fingerprint', async t => {
  const f = await fixture(t);
  const receipts = [];
  for (let i = 0; i < 2; i++) {
    const prepared = await prepareIsolation(f.options);
    await f.put(prepared.cwd, 'out/result.md', 'same bytes\n');
    receipts.push(await prepared.receive(completed(f.mission.outputs)));
  }
  assert.notEqual(receipts[0].receiptDir, receipts[1].receiptDir);
  assert.equal(receipts[0].manifestSha256, receipts[1].manifestSha256);
  assert.equal(receipts[0].manifest.outputs[0].classification, 'sensitive', 'unknown consumption context is conservative');
});

test('topology rejects writable temporary roots and overlap with project, receipt or controller', async t => {
  const f = await fixture(t);
  for (const options of [
    { isolationRoot: path.join(f.root, 'scratch') },
    { receiptRoot: path.join(f.options.isolationRoot, 'receipt') },
    { protect: [path.join(f.options.isolationRoot, 'controller')] },
  ]) await assert.rejects(isolationTopology({ ...f.options, ...options }), /overlaps/);
  for (const options of [{ isolationRoot: os.tmpdir() }, { receiptRoot: path.join(os.tmpdir(), 'receipt') }]) {
    await assert.rejects(isolationTopology({ ...f.options, ...options }), /temporary writable roots/);
  }
  await assert.rejects(isolationTopology({ ...f.options, isolationRoot: 'relative' }), /absolute/);
});

test('canonical storage does not trust a lexical alias traversing writable temporary storage', async t => {
  const f = await fixture(t);
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'aee-isolation-alias-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  await symlink(f.base, path.join(temporary, 'alias'));
  for (const options of [
    { isolationRoot: path.join(temporary, 'alias', 'workspaces') },
    { receiptRoot: path.join(temporary, 'alias', 'receipts') },
    { root: path.join(temporary, 'alias', 'project') },
    { protect: [path.join(temporary, 'alias', 'controller')] },
  ]) await assert.rejects(isolationTopology({ ...f.options, ...options }), /traverses/);
});

test('existing shared roots are refused without changing their permissions', async t => {
  const f = await fixture(t);
  await mkdir(f.options.receiptRoot, { mode: 0o755 });
  await chmod(f.options.receiptRoot, 0o755);
  await assert.rejects(prepareIsolation(f.options), /no group or other access/);
  assert.equal((await lstat(f.options.receiptRoot)).mode & 0o777, 0o755);
});

test('configuration is preserved at source but never copied under active loader paths', async t => {
  const f = await fixture(t, { inputs: ['.codex/config.toml'] });
  await f.put(f.root, '.codex/config.toml', 'owner\n');
  await assert.rejects(prepareIsolation(f.options), /active project configuration/);
  assert.equal(await readFile(path.join(f.root, '.codex/config.toml'), 'utf8'), 'owner\n');
});

test('input path indirections and hard links are rejected without following their contents', async t => {
  const f = await fixture(t);
  await f.put(f.base, 'outside.txt', 'outside\n');
  await symlink(path.join(f.base, 'outside.txt'), path.join(f.root, 'linked.txt'));
  await symlink(path.join(f.root, 'src'), path.join(f.root, 'redirect'));
  await link(path.join(f.root, 'src/input.txt'), path.join(f.root, 'hard.txt'));
  for (const file of ['linked.txt', 'redirect/input.txt', 'hard.txt']) {
    await assert.rejects(prepareIsolation({ ...f.options, mission: { ...f.mission, inputs: [file] } }), /regular file with one link|symbolic link/);
  }
});

test('dispatch fingerprints and later owner-input changes fail closed', async t => {
  const f = await fixture(t);
  await assert.rejects(prepareIsolation({ ...f.options, inputEvidence: [{ path: 'src/input.txt', sha256: '0'.repeat(64) }] }), /fingerprints changed/);
  const prepared = await prepareIsolation(f.options);
  await assert.rejects(prepared.verifyInputs([{ path: 'src/input.txt', sha256: '0'.repeat(64) }]), /differ from the isolated copy/);
  await f.put(f.root, 'src/input.txt', 'concurrent owner edit\n');
  await f.put(prepared.cwd, 'out/result.md', 'generated\n');
  await assert.rejects(prepared.receive(completed(f.mission.outputs)), /owner inputs changed/);
  assert.equal(await readFile(path.join(f.root, 'src/input.txt'), 'utf8'), 'concurrent owner edit\n');
});

test('concurrent destination changes prevent receipt acceptance and preserve owner bytes', async t => {
  const f = await fixture(t);
  await f.put(f.root, 'out/result.md', 'old owner bytes\n');
  const prepared = await prepareIsolation(f.options);
  await f.put(prepared.cwd, 'out/result.md', 'generated\n');
  await f.put(f.root, 'out/result.md', 'concurrent owner bytes\n');
  await assert.rejects(prepared.receive(completed(f.mission.outputs)), /owner output destinations changed/);
  assert.equal(await readFile(path.join(f.root, 'out/result.md'), 'utf8'), 'concurrent owner bytes\n');
  await assert.rejects(lstat(path.join(prepared.receiptDir, 'manifest.json')), { code: 'ENOENT' });
});

test('undeclared changes and evidence not produced by this run cannot receive a manifest', async t => {
  const f = await fixture(t);
  const prepared = await prepareIsolation(f.options);
  await f.put(prepared.cwd, 'out/result.md', 'generated\n');
  await f.put(prepared.cwd, '.git/config', 'untrusted metadata\n');
  await assert.rejects(prepared.receive(completed(f.mission.outputs)), /undeclared changes/);
  const noChange = await prepareIsolation({ ...f.options, mission: { ...f.mission, inputs: ['src/input.txt'], outputs: ['src/input.txt'] } });
  await assert.rejects(noChange.receive(completed(['src/input.txt'])), /not produced by this isolated execution/);
});

test('invalid or blocked structured results retain a pending receipt and never receive accepted bytes', async t => {
  const f = await fixture(t);
  for (const result of [{ ...completed(f.mission.outputs), extra: true }, { status: 'blocked', summary: 'Cannot meet acceptance', evidence: [] }]) {
    const prepared = await prepareIsolation(f.options);
    await f.put(prepared.cwd, 'out/result.md', 'generated\n');
    await assert.rejects(prepared.receive(result), /invalid structured result|blocked isolated result/);
    assert.deepEqual(await readdir(prepared.receiptDir), ['pending.json']);
  }
});

test('descendant mutation between post-execution snapshot and capture is detected', async t => {
  const f = await fixture(t);
  let captures = 0;
  const workspaceState = async cwd => {
    const state = await isolatedWorkspaceState(cwd);
    if (++captures === 2) await f.put(cwd, 'out/result.md', 'changed after snapshot\n');
    return state;
  };
  const prepared = await prepareIsolation({ ...f.options, workspaceState });
  await f.put(prepared.cwd, 'out/result.md', 'generated before snapshot\n');
  await assert.rejects(prepared.receive(completed(f.mission.outputs)), /changed after the post-execution snapshot/);
});

test('symlink output and source hard-link substitution cannot enter the protected receipt', async t => {
  const f = await fixture(t);
  for (const kind of ['symlink', 'hardlink']) {
    const prepared = await prepareIsolation(f.options);
    await mkdir(path.join(prepared.cwd, 'out'));
    if (kind === 'symlink') await symlink(path.join(f.root, 'src/input.txt'), path.join(prepared.cwd, 'out/result.md'));
    else await link(path.join(f.root, 'src/input.txt'), path.join(prepared.cwd, 'out/result.md'));
    await assert.rejects(prepared.receive(completed(f.mission.outputs)), /regular file with one link/);
    assert.deepEqual(await readdir(prepared.receiptDir), ['pending.json']);
  }
});

test('classification needs owner context and overrides known controls, execution mode and shebang bytes', async t => {
  const outputs = ['out/report.data', 'out/script.data', '.codex/config.toml', 'out/executable.data'];
  const f = await fixture(t, { outputs });
  await f.put(f.root, 'out/executable.data', 'old executable\n', 0o755);
  await chmod(path.join(f.root, 'out/executable.data'), 0o755);
  const prepared = await prepareIsolation({ ...f.options, ordinaryOutputs: outputs.map(ordinary) });
  await f.put(prepared.cwd, outputs[0], 'ordinary artifact\n');
  await f.put(prepared.cwd, outputs[1], '#!/bin/sh\nexit 0\n');
  await f.put(prepared.cwd, outputs[2], 'untrusted configuration\n');
  await f.put(prepared.cwd, outputs[3], 'new content\n');
  const { manifest } = await prepared.receive(completed(outputs));
  assert.deepEqual(manifest.outputs.map(o => o.classification), ['ordinary', 'sensitive', 'sensitive', 'sensitive']);
  for (const ordinaryOutputs of [[{ path: outputs[0] }], [ordinary('not-declared')], [{ ...ordinary(outputs[0]), notLoadedByPrivilegedProcesses: false }]]) {
    await assert.rejects(prepareIsolation({ ...f.options, ordinaryOutputs }), /consumption-context attestation/);
  }
});

test('path traversal and source size limits are rejected before creating a workspace', async t => {
  const f = await fixture(t);
  for (const file of ['../outside', '/absolute', '.', 'a/../b', 'out/']) {
    await assert.rejects(prepareIsolation({ ...f.options, mission: { ...f.mission, outputs: [file] } }), /normalized workspace-relative path/);
  }
  await truncate(path.join(f.root, 'src/input.txt'), 64 * 1024 * 1024 + 1);
  await assert.rejects(prepareIsolation(f.options), /exceeds the file size limit/);
});
