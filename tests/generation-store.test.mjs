import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile, utimes, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { canonical } from '../core/evidence-provenance.mjs';
import { maintainGeneration, assertPublicationAuthorization, exportGeneration, publishGeneration, readGeneration, readGenerationFile, readCurrentGenerationFiles } from '../integrations/harnesses/generation-store.js';
import { projectGenerationKey } from '../integrations/harnesses/generation-runtime.js';
import { exportProjectGeneration, inspectGeneration, publishProjectReceipt } from '../core/services/generation.mjs';
import { inspectQuarantine, rebindQuarantine, workspaceGuard, resolveTrustedGit, trustedEnv, writableRoots } from '../integrations/harnesses/trusted-exec.js';

const run = promisify(execFile);
const sha = data => createHash('sha256').update(data).digest('hex');
const REF = 'refs/aee/generations/current';

// Synthetic fixture under the repository's untracked sidecar: never /tmp, which is sandbox-writable.
async function fixture(t) {
  await mkdir(path.resolve('.aee'), { recursive: true });
  const base = await realpath(await mkdtemp(path.join(path.resolve('.aee'), 'generation-store-test-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const f = { base, project: path.join(base, 'project'), receipts: path.join(base, 'receipts'), owner: path.join(base, 'owner'),
    repo: path.join(base, 'state', 'generations', 'p.git'), state: path.join(base, 'state'), isolated: path.join(base, 'isolated') };
  for (const dir of [f.project, f.receipts, f.owner, f.state, f.isolated]) await mkdir(dir, { recursive: true, mode: 0o700 });
  const roots = await writableRoots(f.project);
  f.gitPath = await resolveTrustedGit({ roots, env: await trustedEnv(roots) });
  f.projectKey = await projectGenerationKey(f.project);
  f.opts = extra => ({ repo: f.repo, gitPath: f.gitPath, projectKey: f.projectKey, ...extra });
  let n = 0;
  // A protected receipt in the exact contract produced by isolated-workspace.js.
  f.receipt = async (outputs, { parent = null, ordinary = true, mutate } = {}) => {
    const dir = path.join(f.receipts, `r${++n}`); await mkdir(dir, { mode: 0o700 });
    const rows = [], baseline = [];
    for (const [i, o] of outputs.entries()) {
      const data = Buffer.from(o.data), mode = o.mode ?? 0o644;
      await writeFile(path.join(dir, `${i}.blob`), data, { mode: 0o600 });
      rows.push({ path: o.path, sha256: sha(data), bytes: data.length, blob: `${i}.blob`, mode, classification: o.classification ?? 'ordinary' });
      if (o.before === undefined) baseline.push({ path: o.path, kind: 'absent' });
      else {
        const before = Buffer.from(o.before);
        await writeFile(path.join(dir, `${i}.before`), before, { mode: 0o600 });
        baseline.push({ path: o.path, kind: 'file', sha256: sha(before), mode: o.beforeMode ?? 0o644, blob: `${i}.before` });
      }
    }
    const manifest = { version: 1, status: 'received', mission: sha(`mission-${n}`), projectKey: f.projectKey, parentGeneration: parent, inputEvidence: [], baseline,
      ordinaryOutputs: ordinary ? rows.filter(r => r.classification === 'ordinary').map(r => ({ path: r.path, rationale: 'Fixture data read only by sandboxed missions', notLoadedByPrivilegedProcesses: true })) : [],
      result: { status: 'completed', evidence: rows.map(r => r.path) }, outputs: rows };
    mutate?.(manifest);
    const text = Buffer.from(canonical(manifest) + '\n');
    await writeFile(path.join(dir, 'manifest.json'), text, { mode: 0o600 });
    return { receiptDir: dir, manifestSha256: sha(text) };
  };
  f.ref = async () => (await readFile(path.join(f.repo, REF), 'utf8')).trim();
  return f;
}

test('publication chains cumulative pinned generations by compare-and-swap and keeps original baselines', async t => {
  const f = await fixture(t);
  assert.equal(await readGeneration(f.opts()), null);
  const binary = Buffer.from([0, 255, 10, 13, 0, 1]);
  const first = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'data/a.txt', data: 'one\n', before: 'owner\n' }, { path: 'bin.dat', data: binary }]) }));
  assert.equal(await f.ref(), first.oid);
  assert.equal(first.manifest.parent, null);
  assert.deepEqual(first.manifest.authority, { promotion: 'ordinary-contract', execution: 'not-authorized' });
  assert.deepEqual(await readGenerationFile(f.opts({ oid: first.oid, path: 'bin.dat' })), binary);
  // A receipt not derived from the pinned parent output is refused before any object or ref change.
  await assert.rejects(publishGeneration(f.opts({ expectedOid: first.oid, receipt: await f.receipt([{ path: 'data/a.txt', data: 'x\n', before: 'owner\n' }], { parent: first.oid }) })), /baseline differs from the pinned parent/);
  await assert.rejects(publishGeneration(f.opts({ expectedOid: first.oid, receipt: await f.receipt([{ path: 'data/a.txt', data: 'x\n' }], { parent: first.oid }) })), /baseline differs from the pinned parent/);
  const second = await publishGeneration(f.opts({ expectedOid: first.oid, receipt: await f.receipt([{ path: 'data/a.txt', data: 'two\n', before: 'one\n' }], { parent: first.oid }) }));
  assert.equal(second.manifest.parent, first.oid);
  assert.deepEqual(second.files.map(r => r.path), ['bin.dat', 'data/a.txt']);
  const a = second.files.find(r => r.path === 'data/a.txt');
  assert.equal(a.baseline.sha256, sha('owner\n'), 'cumulative baseline stays the original owner bytes');
  assert.equal((await readGeneration(f.opts())).oid, second.oid);
  assert.equal((await readGeneration(f.opts({ oid: first.oid }))).oid, first.oid, 'accepted ancestry is still verifiable');
  await assert.rejects(readGeneration(f.opts({ oid: '0'.repeat(40) })), /not in published ancestry/);
  // Idempotence: replaying the consumed receipt against the new current value is a CAS conflict.
  const stale = await f.receipt([{ path: 'other.txt', data: 'late\n' }], { parent: first.oid });
  await assert.rejects(publishGeneration(f.opts({ expectedOid: first.oid, receipt: stale })), e => e.code === 'AEE_GENERATION_CONFLICT');
  await assert.rejects(publishGeneration(f.opts({ expectedOid: second.oid, receipt: stale })), /invalid receipt project, parent or contract/);
  assert.equal(await f.ref(), second.oid);
  // A foreign project key never reads or publishes another project's generations.
  await assert.rejects(readGeneration(f.opts({ projectKey: sha('other') })), /manifest contract mismatch/);
});

test('owner patch export is binary, explicit, limited to accepted ancestry and applies only to the original baseline', async t => {
  const f = await fixture(t);
  const binary = Buffer.from([0, 1, 2, 254, 255, 0]);
  const first = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'notes.txt', data: 'generated\n', before: 'owner\n' }, { path: 'blob.bin', data: binary }]) }));
  const second = await publishGeneration(f.opts({ expectedOid: first.oid, receipt: await f.receipt([{ path: 'notes.txt', data: 'generated twice\n', before: 'generated\n' }], { parent: first.oid }) }));
  await run('git', ['init', '--template=', '-q', f.owner]);
  await writeFile(path.join(f.owner, 'notes.txt'), 'owner\n');
  await run('git', ['-C', f.owner, '-c', 'core.hooksPath=/dev/null', 'add', 'notes.txt']);
  const patch = path.join(f.base, 'owner.patch');
  const exported = await exportGeneration(f.opts({ outputFile: patch }));
  assert.equal(exported.oid, second.oid);
  assert.equal(exported.patchSha256, sha(await readFile(patch)));
  await assert.rejects(exportGeneration(f.opts({ outputFile: patch })), /EEXIST/, 'an existing patch is never overwritten');
  await assert.rejects(exportGeneration(f.opts({ outputFile: path.join(os.tmpdir(), 'aee-export.patch') })), /protected explicit output path/);
  await assert.rejects(exportGeneration(f.opts({ oid: 'a'.repeat(40), outputFile: path.join(f.base, 'x.patch') })), /accepted ancestry/);
  const ancestor = await exportGeneration(f.opts({ oid: first.oid, outputFile: path.join(f.base, 'first.patch') }));
  assert.equal(ancestor.oid, first.oid);
  // Explicit owner inspection and application; the patch carries exact binary bytes.
  await run('git', ['-C', f.owner, 'apply', '--check', '--index', patch]);
  await run('git', ['-C', f.owner, 'apply', '--index', patch]);
  assert.equal(await readFile(path.join(f.owner, 'notes.txt'), 'utf8'), 'generated twice\n');
  assert.deepEqual(await readFile(path.join(f.owner, 'blob.bin')), binary);
  // A changed checkout is detected by the owner's explicit check before any write.
  await writeFile(path.join(f.owner, 'notes.txt'), 'owner edit\n');
  await assert.rejects(run('git', ['-C', f.owner, 'apply', '--check', path.join(f.base, 'first.patch')]));
  assert.equal(await readFile(path.join(f.owner, 'notes.txt'), 'utf8'), 'owner edit\n');
});

test('ordinary promotion needs a safe attestation; sensitive promotion needs a bound owner batch authorization', async t => {
  const f = await fixture(t);
  await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'a.txt', data: 'x' }], { ordinary: false }) })), /consumption-context attestation/);
  for (const unsafe of [{ path: '.codex/config.toml', data: 'x' }, { path: 'run.txt', data: '#!/bin/sh\n' }, { path: 'tool.txt', data: 'x', mode: 0o755 }])
    await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([unsafe]) })), /consumption-context attestation/, unsafe.path);
  const sensitive = await f.receipt([{ path: 'scripts/build.sh', data: '#!/bin/sh\necho ok\n', mode: 0o755, classification: 'sensitive' }]);
  await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: sensitive })), /batch authorization/);
  const review = path.join(f.base, 'review.md'); await writeFile(review, 'Reviewed build script.\n');
  const authorization = async manifestSha256 => {
    const file = path.join(f.base, `auth-${manifestSha256.slice(0, 8)}.json`);
    await writeFile(file, JSON.stringify({ manifestSha256, ownerAttested: true, review: { path: review, sha256: sha('Reviewed build script.\n') } }));
    return file;
  };
  await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: sensitive, authorizationFile: await authorization(sha('other')) })), /does not bind exact received outputs/);
  const published = await publishGeneration(f.opts({ expectedOid: null, receipt: sensitive, authorizationFile: await authorization(sensitive.manifestSha256) }));
  assert.equal(published.manifest.authority.promotion, 'owner-batch');
  assert.equal(published.manifest.authority.execution, 'not-authorized', 'publication never authorizes execution');
});

test('changed receipt bytes, tampered store metadata and interrupted initialization fail closed', async t => {
  const f = await fixture(t);
  const r = await f.receipt([{ path: 'a.txt', data: 'exact\n' }]);
  await writeFile(path.join(r.receiptDir, '0.blob'), 'other\n');
  await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: r })), /receipt output bytes changed/);
  const good = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'a.txt', data: 'exact\n' }]) }));
  await writeFile(path.join(f.repo, 'refs/aee/generations/current.lock'), good.oid + '\n', { mode: 0o600 });
  await assert.rejects(readGeneration(f.opts()), /unexpected generation ref or active\/interrupted lock/);
  await rm(path.join(f.repo, 'refs/aee/generations/current.lock'));
  const config = path.join(f.repo, 'config'), original = await readFile(config);
  await writeFile(config, original.toString() + '[core]\n\thooksPath = hooks\n');
  await assert.rejects(readGeneration(f.opts()), /control metadata changed/);
  await writeFile(config, original);
  await chmod(f.repo, 0o755);
  await assert.rejects(readGeneration(f.opts()), /private owner directories/);
  await chmod(f.repo, 0o700);
  assert.equal((await readGeneration(f.opts())).oid, good.oid);
  // An interrupted first initialization leaves its lock: later use stays blocked for owner inspection.
  const g = await fixture(t), repo = path.join(g.state, 'generations', 'interrupted.git');
  await mkdir(repo, { recursive: true, mode: 0o700 }); await writeFile(path.join(repo, 'aee-init.lock'), 'initialization pending\n', { mode: 0o600 });
  await assert.rejects(publishGeneration({ ...g.opts({ repo }), expectedOid: null, receipt: await g.receipt([{ path: 'a.txt', data: 'x' }]) }), /unexpected metadata or an active\/interrupted lock/);
  await assert.rejects(readGeneration({ ...g.opts({ repo: path.join(os.tmpdir(), 'aee-generations.git') }) }), /sandbox-writable storage|not canonical/);
});

test('owner routes inspect, publish a deferred receipt and export without touching the checkout', async t => {
  const f = await fixture(t);
  const saved = { state: process.env.AEE_STATE_DIR, isolation: process.env.AEE_ISOLATION_DIR };
  process.env.AEE_STATE_DIR = f.state; process.env.AEE_ISOLATION_DIR = f.isolated;
  t.after(() => { for (const [k, v] of [['AEE_STATE_DIR', saved.state], ['AEE_ISOLATION_DIR', saved.isolation]]) v === undefined ? delete process.env[k] : process.env[k] = v; });
  f.repo = path.join(f.state, 'generations', `${f.projectKey}.git`);
  assert.equal((await inspectGeneration({ cwd: f.project })).status, 'empty');
  assert.match((await exportProjectGeneration({ cwd: f.project, outputFile: path.join(f.base, 'none.patch') })).errors[0].message, /no published generation to export/);
  const receipt = await f.receipt([{ path: 'report.md', data: '# Report\n' }]);
  assert.match((await publishProjectReceipt({ cwd: f.project, receiptDir: receipt.receiptDir })).errors[0].message, /explicit owner attestation/);
  const prospective = await publishProjectReceipt({ cwd: f.project, receiptDir: receipt.receiptDir, ownerAttested: true, dryRun: true });
  assert.deepEqual([prospective.status, prospective.parent, prospective.files], ['would-publish', null, ['report.md']]);
  await assert.rejects(readFile(path.join(f.repo, 'HEAD')), /ENOENT/, 'dry-run creates no protected store');
  const published = await publishProjectReceipt({ cwd: f.project, receiptDir: receipt.receiptDir, ownerAttested: true });
  assert.equal(published.status, 'published');
  assert.equal(published.executionAuthorized, false);
  const again = await publishProjectReceipt({ cwd: f.project, receiptDir: receipt.receiptDir, ownerAttested: true });
  assert.equal(again.status, 'refused', 'a deferred receipt is published once');
  const inspected = await inspectGeneration({ cwd: f.project });
  assert.deepEqual([inspected.status, inspected.generation, inspected.files.map(r => r.path)], ['published', published.generation, ['report.md']]);
  assert.match((await exportProjectGeneration({ cwd: f.project, outputFile: 'relative.patch' })).errors[0].message, /explicit absolute new patch path/);
  const patch = path.join(f.base, 'route.patch');
  const dry = await exportProjectGeneration({ cwd: f.project, outputFile: patch, dryRun: true });
  assert.equal(dry.status, 'would-export');
  await assert.rejects(readFile(patch), /ENOENT/, 'dry-run writes no patch');
  const exported = await exportProjectGeneration({ cwd: f.project, outputFile: patch });
  assert.equal(exported.status, 'exported');
  assert.equal(exported.oid, published.generation);
  assert.ok(exported.ownerNext.every(step => step.startsWith('git apply')));
  assert.match(await readFile(patch, 'utf8'), /\+# Report/);
  assert.deepEqual(await (await import('node:fs/promises')).readdir(f.project), [], 'routes never write the project checkout');
});

test('Git resolution falls back only to fixed developer-tool locations on macOS, under the same checks', async t => {
  const roots = await writableRoots(process.cwd()), env = { PATH: '' };
  await assert.rejects(resolveTrustedGit({ roots, env, platform: 'linux' }), /no trusted executable git/);
  await assert.rejects(resolveTrustedGit({ roots, env, platform: 'darwin', candidates: [path.join(os.tmpdir(), 'git')] }), /no trusted executable git/);
  const f = await fixture(t), fake = path.join(f.base, 'git'); await writeFile(fake, 'x'); await chmod(fake, 0o755);
  // Same executable checks: a candidate inside a sandbox-writable root is never trusted.
  await assert.rejects(resolveTrustedGit({ roots, env, platform: 'darwin', candidates: [fake] }), /no trusted executable git/);
  const outside = await writableRoots(f.project);
  assert.equal(await resolveTrustedGit({ roots: outside, env, platform: 'darwin', candidates: [path.join(f.base, 'missing'), fake] }), fake);
});

test('INT-09Z-B2 (Z-41): control names any case, fold/normalization collisions, byte ordering, early authorization', async t => {
  const f = await fixture(t);
  // Control files are recognized whatever their case: never promoted as ordinary outputs.
  for (const p of ['.Claude/settings.json', 'claude.md', 'sub/.MCP.json', 'PACKAGE.JSON']) {
    await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: p, data: 'x\n' }]) })), /safe consumption-context attestation/, p);
  }
  // Paths colliding under case folding or normalization, and non-NFC paths, are refused.
  for (const pair of [['README.md', 'readme.md'], ['A/x.txt', 'a/y.txt'], ['straße.txt', 'STRASSE.txt']]) {
    await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt(pair.map(p => ({ path: p, data: 'x\n' }))) })), /collide/, pair.join());
  }
  await assert.rejects(publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'é.txt', data: 'x\n' }]) })), /invalid generation output path/);
  assert.equal(await readGeneration(f.opts()), null, 'nothing published');
  // Byte ordering, independent of locale; a later receipt colliding with the cumulative generation is refused.
  const names = ['b.txt', 'A.txt', '_x.txt', 'z.txt', 'é.txt', 'Zed.txt'];
  const first = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt(names.map(p => ({ path: p, data: `${p}\n` }))) }));
  assert.deepEqual(first.manifest.files.map(x => x.path), [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  for (const dryRun of [true, false]) {
    await assert.rejects(publishGeneration(f.opts({ expectedOid: first.oid, dryRun, receipt: await f.receipt([{ path: 'B.TXT', data: 'y\n' }], { parent: first.oid }) })), /collide/);
  }
  assert.equal(await f.ref(), first.oid);
  // Early authorization check (before any generation runs).
  const auth = path.join(f.owner, 'auth.json'); await writeFile(auth, '{}\n', { mode: 0o600 });
  await assertPublicationAuthorization(auth);
  await assert.rejects(assertPublicationAuthorization('auth.json'), /absolute.*nothing launched/);
  await assert.rejects(assertPublicationAuthorization(path.join(f.owner, 'missing.json')), /unreadable.*nothing launched/);
  await assert.rejects(assertPublicationAuthorization(path.join(os.tmpdir(), 'auth.json')), /sandbox-writable.*nothing launched/);
  await assert.rejects(assertPublicationAuthorization(auth, [f.owner]), /sandbox-writable/);
});


test('current generation batch captures only requested verified bytes without a reusable trust token', async t => {
  const f = await fixture(t);
  assert.deepEqual(await readCurrentGenerationFiles(f.opts({ paths: ['a.txt'] })), { generation: null, files: new Map() });
  const g = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([
    { path: 'a.txt', data: 'one' }, { path: 'nested/b.bin', data: Buffer.from([0, 255]) }, { path: 'unrequested.txt', data: 'private' }
  ]) }));
  const batch = await readCurrentGenerationFiles(f.opts({ paths: ['a.txt', 'nested/b.bin', 'missing.txt', 'a.txt'] }));
  assert.equal(batch.generation.oid, g.oid);
  assert.deepEqual([...batch.files.keys()], ['a.txt', 'nested/b.bin']);
  assert.deepEqual(batch.files.get('nested/b.bin'), Buffer.from([0, 255]));
  batch.files.get('a.txt').fill(0);
  const again = await readCurrentGenerationFiles(f.opts({ paths: ['a.txt'] }));
  assert.equal(again.files.get('a.txt').toString(), 'one', 'caller mutation is never reused as trusted content');
  await assert.rejects(readCurrentGenerationFiles(f.opts({ paths: ['../escape'] })), /invalid generation output path/);
  await assert.rejects(readCurrentGenerationFiles(f.opts({ paths: ['a.txt'], oid: g.oid })), /does not accept a caller pin/);
  await assert.rejects(readCurrentGenerationFiles(f.opts({ paths: ['a.txt'], projectKey: '0'.repeat(64) })), /contract mismatch/);
  await assert.rejects(readCurrentGenerationFiles(f.opts({ paths: Array(10001).fill('a.txt') })), /bounded/);
});

test('batch fails closed on corruption outside requested paths and on changed store control metadata', async t => {
  const f = await fixture(t);
  const g = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([
    { path: 'requested.txt', data: 'good' }, { path: 'other.txt', data: 'not requested' }
  ]) }));
  const oid = g.files.find(x => x.path === 'other.txt').blobOid;
  const blob = path.join(f.repo, 'objects', oid.slice(0, 2), oid.slice(2));
  const original = await readFile(blob);
  await chmod(blob, 0o600); await writeFile(blob, 'corrupt');
  await assert.rejects(readCurrentGenerationFiles(f.opts({ paths: ['requested.txt'] })), /generation Git cat-file failed/);
  await writeFile(blob, original);
  const metadata = path.join(f.repo, 'config');
  const before = await readFile(metadata); await writeFile(metadata, '[alias]\n');
  await assert.rejects(readCurrentGenerationFiles(f.opts({ paths: ['requested.txt'] })), /control metadata changed/);
  await writeFile(metadata, before);
  assert.equal((await readCurrentGenerationFiles(f.opts({ paths: ['requested.txt'] }))).files.get('requested.txt').toString(), 'good');
});


test('owner maintenance packs ancestry, prunes abandoned objects and recovers only exact stale locks', async t => {
  const f = await fixture(t);
  const first = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'a.txt', data: 'one', before: 'original' }]) }));
  const second = await publishGeneration(f.opts({ expectedOid: first.oid, receipt: await f.receipt([{ path: 'a.txt', data: 'two', before: 'one' }], { parent: first.oid }) }));
  const orphanFile = path.join(f.base, 'abandoned'); await writeFile(orphanFile, 'abandoned data');
  const orphan = (await run(f.gitPath, ['--git-dir', f.repo, 'hash-object', '-w', orphanFile])).stdout.trim();
  const maintain = extra => maintainGeneration(f.opts({ ownerAttested: true, writersStopped: true, ...extra }));
  await assert.rejects(maintainGeneration(f.opts({ dryRun: true })), /owner attestation/);
  const lock = path.join(f.repo, REF + '.lock');
  await writeFile(lock, second.oid + '\n', { mode: 0o600 });
  await assert.rejects(maintain({ dryRun: true }), /recent or live/);
  const old = new Date(Date.now() - 7200000); await utimes(lock, old, old);
  const oldPlan = await maintain({ dryRun: true });
  await writeFile(orphanFile, 'another abandoned object');
  await run(f.gitPath, ['--git-dir', f.repo, 'hash-object', '-w', orphanFile]);
  await assert.rejects(maintain({ planSha256: oldPlan.planSha256 }), /exact dry-run plan/);
  const before = await maintain({ dryRun: true });
  assert.equal((await readFile(lock, 'utf8')).trim(), second.oid);
  assert.deepEqual(before.plan.ancestry, [second.oid, first.oid]);
  await assert.rejects(maintain({ planSha256: 'a'.repeat(64) }), /exact dry-run plan/);
  const result = await maintain({ planSha256: before.planSha256 });
  assert.equal(result.recoveredLock, true);
  assert.ok(result.prunedLooseObjects > 0);
  await assert.rejects(run(f.gitPath, ['--git-dir', f.repo, 'cat-file', '-e', orphan]));
  assert.equal((await readGeneration(f.opts({ oid: first.oid }))).oid, first.oid);
  assert.equal((await readGeneration(f.opts())).oid, second.oid);
  assert.equal((await readGenerationFile(f.opts({ oid: first.oid, path: 'a.txt' }))).toString(), 'one');
  const third = await publishGeneration(f.opts({ expectedOid: second.oid, receipt: await f.receipt([{ path: 'a.txt', data: 'three', before: 'two' }], { parent: second.oid }) }));
  await writeFile(path.join(f.repo, 'objects/pack/tmp_pack_Interrupted'), 'partial interrupted pack');
  await assert.rejects(readGeneration(f.opts()), /unexpected packed object metadata/);
  const again = await maintain({ dryRun: true }); await maintain({ planSha256: again.planSha256 });
  assert.equal((await readdir(path.join(f.repo, 'objects/pack'))).length, 2, 'old packs consolidated');
  assert.equal((await readGeneration(f.opts({ oid: first.oid }))).oid, first.oid);
  assert.equal((await readGeneration(f.opts())).oid, third.oid);
  await writeFile(path.join(f.repo, 'objects/info/alternates'), '/untrusted');
  await assert.rejects(maintain({ dryRun: true }), /alternate object metadata/);
});


test('enrolled relocation uses the existing generation key and store without migration', async t => {
  const f = await fixture(t);
  const generation = await publishGeneration(f.opts({ expectedOid: null, receipt: await f.receipt([{ path: 'a.txt', data: 'retained' }]) }));
  const inspection = await inspectQuarantine(f.state, f.project);
  await rebindQuarantine(f.state, f.project, { owner: true, reason: 'prospective enrolment', inspectionHash: inspection.inspectionHash });
  const moved = `${f.project}-moved`; await rename(f.project, moved);
  assert.equal(await projectGenerationKey(moved, { stateDir: f.state }), f.projectKey);
  await assert.rejects(workspaceGuard(moved, { stateDir: f.state, readOnly: true }), /identity changed/);
  const fresh = await inspectQuarantine(f.state, moved);
  await rebindQuarantine(f.state, moved, { owner: true, reason: 'reviewed relocation', inspectionHash: fresh.inspectionHash });
  const key = await projectGenerationKey(moved, { stateDir: f.state });
  assert.equal((await readGeneration({ ...f.opts(), projectKey: key })).oid, generation.oid);
  assert.equal((await readGenerationFile({ ...f.opts(), projectKey: key, oid: generation.oid, path: 'a.txt' })).toString(), 'retained');
});
