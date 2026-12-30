// Protected output generations. CAS publication never writes the owner's worktree or a commit.
import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { canonical } from '../../core/evidence-provenance.mjs';
import { assertTrustedExecutable, realPathOf, trustedEnv, untrustedLocation } from './trusted-exec.js';
const REF = 'refs/aee/generations/current';
const HEAD = 'ref: refs/aee/unborn\n';
const CONFIG = '[core]\n\trepositoryformatversion = 0\n\tbare = true\n\tlogallrefupdates = false\n\tfilemode = false\n\thooksPath = /dev/null\n\tfsmonitor = false\n\tattributesFile = /dev/null\n[protocol]\n\tallow = never\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n';
const MARKER = canonical({ version: 1, kind: 'aee-protected-generations' }) + '\n';
const MAX_FILE = 64 * 1024 * 1024, MAX_BYTES = 256 * 1024 * 1024, MAX_FILES = 10000;
const sha = data => createHash('sha256').update(data).digest('hex');
const digest = value => /^[a-f0-9]{64}$/.test(value ?? '');
const isOid = value => /^[a-f0-9]{40}$/.test(value ?? '');
const exact = (object, keys) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).sort().join() === [...keys].sort().join();
// INT-09Z-B2 (Z-41): control names are matched case-insensitively (APFS and other case-insensitive volumes resolve
// `.Claude` to `.claude`), paths must be NFC and must not collide under case folding or normalization, and every
// ordering is a locale-independent byte comparison (manifests are identical whatever the locale or ICU data).
const foldName = name => name.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
const controls = new Set(['.codex', '.claude', '.mcp.json', '.agents', 'AGENTS.md', 'CLAUDE.md', 'package.json', '.envrc', '.npmrc', 'Makefile', '.vscode'].map(foldName));
const isControl = part => controls.has(foldName(part));
const byBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
function assertNoFoldCollisions(paths) {
  const seen = new Map();
  for (const file of paths) {
    const parts = file.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const exactPrefix = parts.slice(0, i).join('/'), key = foldName(exactPrefix), other = seen.get(key);
      if (other !== undefined && other !== exactPrefix) throw new Error('generation output paths collide on a case-insensitive or normalization-insensitive volume');
      seen.set(key, exactPrefix);
    }
  }
}
function safePath(file) {
  if (typeof file !== 'string' || !file || path.posix.isAbsolute(file) || path.posix.normalize(file) !== file || file === '.' || file === '..' || file.startsWith('../') || file.endsWith('/') ||
      /[\\\x00-\x1f\x7f]/.test(file) || file.split('/').some(p => p.toLowerCase() === '.git') || Buffer.from(file).toString() !== file || file.normalize('NFC') !== file) throw new Error('invalid generation output path');
  return file;
}
async function noLinks(file, missing = false) {
  let current = path.parse(file).root;
  for (const part of file.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part); let s;
    try { s = await lstat(current); } catch (e) { if (missing && e.code === 'ENOENT') return; throw e; }
    if (s.isSymbolicLink() || (s.isFile() && s.nlink !== 1)) throw new Error('generation storage traverses a symbolic or hard link');
  }
}
async function bytes(file, maximum = MAX_FILE) {
  await noLinks(file); const before = await lstat(file, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(maximum)) throw new Error('generation input is not a bounded regular file');
  const sig = s => `${s.dev}:${s.ino}:${s.mode}:${s.size}:${s.nlink}:${s.mtimeNs}:${s.ctimeNs}`;
  const h = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (sig(await h.stat({ bigint: true })) !== sig(before)) throw new Error('generation input changed before read');
    const data = Buffer.alloc(Number(before.size)); let at = 0;
    while (at < data.length) { const r = await h.read(data, at, data.length - at, at); if (!r.bytesRead) throw new Error('generation input shortened'); at += r.bytesRead; }
    if (sig(await h.stat({ bigint: true })) !== sig(before) || sig(await lstat(file, { bigint: true })) !== sig(before)) throw new Error('generation input changed during read');
    await noLinks(file); return data;
  } finally { await h.close(); }
}
async function context(o) {
  if (typeof o.repo !== 'string' || !path.isAbsolute(o.repo) || typeof o.gitPath !== 'string' || !path.isAbsolute(o.gitPath)) throw new Error('absolute protected repository and Git executable required');
  const roots = [...new Set([await realPathOf('/tmp'), await realPathOf(os.tmpdir()), ...await Promise.all((o.sandboxRoots ?? []).map(realPathOf))])];
  if (await untrustedLocation(o.repo, roots)) throw new Error('generation repository traverses sandbox-writable storage');
  await noLinks(o.repo, true); if (await realPathOf(o.repo) !== o.repo) throw new Error('generation repository path is not canonical');
  if (o.projectKey !== undefined && !digest(o.projectKey)) throw new Error('invalid generation project key');
  const env = await trustedEnv(roots, o.env ?? process.env);
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_ALLOW_PROTOCOL: '' });
  await assertTrustedExecutable(o.gitPath, { roots, env }); return { ...o, env, roots };
}
async function privateDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 }); await noLinks(dir); const s = await lstat(dir);
  if (!s.isDirectory() || (s.mode & 0o077) || (typeof process.getuid === 'function' && s.uid !== process.getuid())) throw new Error('generation store requires private owner directories');
}
async function durable(file, data) { const h = await open(file, 'wx', 0o600); try { await h.writeFile(data); await h.sync(); } finally { await h.close(); } }
async function initialize(c) {
  await mkdir(path.dirname(c.repo), { recursive: true, mode: 0o700 }); await noLinks(path.dirname(c.repo));
  try { await mkdir(c.repo, { mode: 0o700 }); } catch (e) { if (e.code === 'EEXIST') return; throw e; }
  const lock = path.join(c.repo, 'aee-init.lock'); await durable(lock, 'initialization pending\n');
  // No git init templates or imported config. Interrupted initialization remains blocked.
  for (const dir of ['objects', 'objects/info', 'objects/pack', 'refs', 'refs/aee', 'refs/aee/generations']) await privateDir(path.join(c.repo, dir));
  for (const [file, text] of [['HEAD', HEAD], ['config', CONFIG], ['aee-store.json', MARKER]]) await durable(path.join(c.repo, file), text);
  await unlink(lock); // This call's live initialization lock only.
}
async function guard(c) {
  await noLinks(c.repo); const s = await lstat(c.repo);
  if (!s.isDirectory() || (s.mode & 0o077) || (typeof process.getuid === 'function' && s.uid !== process.getuid())) throw new Error('generation store requires private owner directories');
  if ((await readdir(c.repo)).some(n => !['HEAD', 'config', 'aee-store.json', 'objects', 'refs'].includes(n))) throw new Error('generation store has unexpected metadata or an active/interrupted lock');
  if ((await bytes(path.join(c.repo, 'config'), 4096)).toString() !== CONFIG || (await bytes(path.join(c.repo, 'HEAD'), 128)).toString() !== HEAD || (await bytes(path.join(c.repo, 'aee-store.json'), 128)).toString() !== MARKER) throw new Error('generation store control metadata changed');
  let count = 0;
  const walk = async (dir, rel) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (++count > MAX_FILES * (c.maintenance ? 80 : 8)) throw new Error('generation store entry count exceeds limit');
      const name = `${rel}/${e.name}`, file = path.join(c.repo, name), stat = await lstat(file);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) throw new Error('unsafe generation store entry');
      if (name.startsWith('objects/info/')) throw new Error('alternate object metadata is unsupported');
      if (name.startsWith('objects/pack/')) {
        if (!( /^objects\/pack\/pack-[a-f0-9]{40}\.(pack|idx)$/.test(name) || (c.maintenance && /^objects\/pack\/tmp_(pack|idx)_[A-Za-z0-9]+$/.test(name))) || !stat.isFile()) throw new Error('unexpected packed object metadata');
        if (stat.size > MAX_BYTES * 8) throw new Error('generation pack exceeds bound');
        if (c.maintenance) continue;
        const peer = file.replace(/\.(pack|idx)$/, name.endsWith('.pack') ? '.idx' : '.pack');
        await noLinks(peer); if (!(await lstat(peer)).isFile()) throw new Error('incomplete generation pack');
      }
      if (name === REF + '.lock' && c.maintenanceLock !== undefined && sha(await bytes(file, 4096)) === c.maintenanceLock) continue;
      if (name.startsWith('refs/') && !['refs/aee', 'refs/aee/generations', REF].includes(name)) throw new Error('unexpected generation ref or active/interrupted lock');
      if (stat.isDirectory()) await walk(file, name);
    }
  };
  await walk(path.join(c.repo, 'objects'), 'objects'); await walk(path.join(c.repo, 'refs'), 'refs');
}
async function git(c, command, args = [], input) {
  await guard(c);
  return new Promise((resolve, reject) => {
    const child = execFile(c.gitPath, ['--git-dir', c.repo, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'pack.writeReverseIndex=false', command, ...args],
      { cwd: c.repo, env: c.env, encoding: 'buffer', maxBuffer: MAX_BYTES * 2, timeout: c.timeoutMs ?? 30000, ...(c.signal ? { signal: c.signal } : {}) },
      (error, stdout) => error ? reject(Object.assign(new Error(`generation Git ${command} failed (${error.code ?? 'unknown'})`), { cause: error })) : resolve(stdout));
    child.stdin?.on('error', () => {}); child.stdin?.end(input);
  });
}
async function blob(c, data) { return (await git(c, 'hash-object', ['-w', '--stdin'], data)).toString().trim(); }
async function tree(c, files) {
  const nodes = new Map();
  for (const file of files) {
    const parts = file.path.split('/'); let cursor = nodes;
    for (const part of parts.slice(0, -1)) {
      if (cursor.has(part) && !(cursor.get(part) instanceof Map)) throw new Error('generation path would delete an inherited file');
      if (!cursor.has(part)) cursor.set(part, new Map()); cursor = cursor.get(part);
    }
    if (cursor.has(parts.at(-1))) throw new Error('generation path conflicts with an inherited directory');
    cursor.set(parts.at(-1), { oid: file.oid, mode: file.mode ?? 0o644 });
  }
  const build = async entries => {
    const rows = [];
    for (const [name, value] of [...entries].sort(([a], [b]) => byBytes(a, b))) rows.push(`${value instanceof Map ? '040000 tree' : value.mode & 0o111 ? '100755 blob' : '100644 blob'} ${value instanceof Map ? await build(value) : value.oid}\t${name}\0`);
    return (await git(c, 'mktree', ['-z'], Buffer.from(rows.join('')))).toString().trim();
  };
  return build(nodes);
}
async function list(c, object, recursive = false) {
  return (await git(c, 'ls-tree', [...(recursive ? ['-r'] : []), '-z', object])).toString().split('\0').filter(Boolean).map(row => {
    const m = /^(\d+) (blob|tree) ([a-f0-9]{40})\t(.+)$/s.exec(row);
    if (!m) throw new Error('invalid generation tree entry');
    return { mode: m[1], type: m[2], oid: m[3], path: m[4] };
  });
}
async function currentOid(c) {
  try { const text = (await bytes(path.join(c.repo, REF), 64)).toString(); if (!/^[a-f0-9]{40}\n$/.test(text)) throw new Error('invalid direct generation ref'); return text.trim(); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
async function generation(c, object, capture) {
  if (!isOid(object)) throw new Error('invalid pinned generation object');
  const root = await list(c, object);
  if (root.length !== 3 || root.find(r => r.path === 'manifest.json')?.type !== 'blob' || root.find(r => r.path === 'outputs')?.type !== 'tree' || root.find(r => r.path === 'baseline')?.type !== 'tree') throw new Error('invalid generation root tree');
  const text = await git(c, 'cat-file', ['blob', root.find(r => r.path === 'manifest.json').oid]);
  if (text.length > 1024 * 1024) throw new Error('generation manifest exceeds limit');
  let m; try { m = JSON.parse(text); } catch { throw new Error('invalid generation manifest'); }
  if (!exact(m, ['version', 'kind', 'projectKey', 'parent', 'receipt', 'files', 'outputsTree', 'baselineTree', 'authority']) || m.version !== 1 || m.kind !== 'aee-output-generation' || !(m.projectKey === null || digest(m.projectKey)) ||
      !(m.parent === null || isOid(m.parent)) || !exact(m.receipt, ['manifestSha256', 'mission', ...(Object.hasOwn(m.receipt ?? {}, 'executionKey') ? ['executionKey'] : [])]) || !digest(m.receipt.manifestSha256) || !digest(m.receipt.mission) ||
      (Object.hasOwn(m.receipt, 'executionKey') && (typeof m.receipt.executionKey !== 'string' || !digest(m.receipt.executionKey))) || !Array.isArray(m.files) || !m.files.length || m.files.length > MAX_FILES ||
      !isOid(m.outputsTree) || !isOid(m.baselineTree) || m.authority?.execution !== 'not-authorized' || (c.projectKey !== undefined && m.projectKey !== c.projectKey) || canonical(m) + '\n' !== text.toString()) throw new Error('generation manifest contract mismatch');
  if (root.find(r => r.path === 'outputs').oid !== m.outputsTree || root.find(r => r.path === 'baseline').oid !== m.baselineTree) throw new Error('generation subtree binding mismatch');
  const out = await list(c, m.outputsTree, true), before = await list(c, m.baselineTree, true); let total = 0; const paths = new Set();
  for (const f of m.files) {
    safePath(f.path);
    if (!exact(f, ['path', 'sha256', 'bytes', 'blobOid', 'mode', 'classification', 'baseline']) || ![0o644, 0o755].includes(f.mode) || paths.has(f.path) || !digest(f.sha256) || !isOid(f.blobOid) || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || f.bytes > MAX_FILE ||
        !['ordinary', 'sensitive'].includes(f.classification) || (total += f.bytes) > MAX_BYTES) throw new Error('invalid generation file record');
    paths.add(f.path); const row = out.find(r => r.path === f.path);
    if (!row || row.mode !== (f.mode & 0o111 ? '100755' : '100644') || row.type !== 'blob' || row.oid !== f.blobOid) throw new Error('generation output tree differs from manifest');
    const data = await git(c, 'cat-file', ['blob', row.oid]);
    if (data.length !== f.bytes || sha(data) !== f.sha256) throw new Error('generation output bytes differ from manifest');
    capture?.(f.path, data);
    if (f.baseline?.kind === 'file') {
      const b = f.baseline;
      if (!exact(b, ['kind', 'sha256', 'mode', 'bytes', 'blobOid']) || !digest(b.sha256) || !isOid(b.blobOid) || !Number.isSafeInteger(b.mode) || b.mode < 0 || b.mode > 0o777 || !Number.isSafeInteger(b.bytes) || b.bytes < 0 || b.bytes > MAX_FILE) throw new Error('invalid generation baseline');
      const prior = before.find(r => r.path === f.path);
      if (!prior || prior.mode !== (b.mode & 0o111 ? '100755' : '100644') || prior.type !== 'blob' || prior.oid !== b.blobOid) throw new Error('generation baseline tree differs from manifest');
      const original = await git(c, 'cat-file', ['blob', prior.oid]);
      if (original.length !== b.bytes || sha(original) !== b.sha256) throw new Error('generation baseline bytes differ from manifest');
    } else if (!exact(f.baseline, ['kind']) || f.baseline.kind !== 'absent') throw new Error('invalid generation baseline');
  }
  if (out.length !== m.files.length || before.length !== m.files.filter(f => f.baseline.kind === 'file').length) throw new Error('generation contains undeclared paths');
  return { oid: object, manifest: m, files: m.files, outputsTree: m.outputsTree, baselineTree: m.baselineTree, manifestSha256: sha(text) };
}
export async function readGeneration(options) {
  if (options.oid !== undefined && !isOid(options.oid)) throw new Error('invalid requested generation object');
  const c = await context(options);
  try { await lstat(c.repo); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  await guard(c); const object = await currentOid(c);
  if (options.oid === undefined) return object === null ? null : generation(c, object);
  // A prepared but uncommitted CAS object is not proof of publication. Match only the current
  // generation or its accepted ancestry, as the existing owner export path does.
  let next = object; const seen = new Set();
  while (next !== null && !seen.has(next) && seen.size < MAX_FILES) {
    seen.add(next); const g = await generation(c, next);
    if (next === options.oid) return g;
    next = g.manifest.parent;
  }
  throw new Error('requested generation is not in published ancestry');
}
// One operation, no reusable trust token or caller-supplied manifest. Captured bytes are
// returned only after the entire pinned generation and final store guard have passed.
export async function readCurrentGenerationFiles(options) {
  if (options.oid !== undefined) throw new Error('current generation read does not accept a caller pin');
  if (!Array.isArray(options.paths) || options.paths.length > MAX_FILES) throw new Error('bounded generation paths required');
  const paths = new Set(options.paths.map(safePath));
  const c = await context(options), files = new Map();
  try { await lstat(c.repo); } catch (e) { if (e.code === 'ENOENT') return { generation: null, files }; throw e; }
  await guard(c);
  const object = await currentOid(c);
  if (object === null) return { generation: null, files };
  const pinned = await generation(c, object, (name, data) => { if (paths.has(name)) files.set(name, data); });
  await guard(c);
  return { generation: pinned, files };
}
export async function readGenerationFile(options) {
  const c = await context(options); safePath(options.path); const pinned = await generation(c, options.oid), f = pinned.files.find(f => f.path === options.path);
  if (!f) throw new Error('file is not part of the pinned generation');
  const data = await git(c, 'cat-file', ['blob', f.blobOid]);
  if (data.length !== f.bytes || sha(data) !== f.sha256) throw new Error('pinned generation bytes changed'); return data;
}
async function receipt(c, supplied) {
  if (!supplied || typeof supplied.receiptDir !== 'string' || !path.isAbsolute(supplied.receiptDir) || !digest(supplied.manifestSha256)) throw new Error('protected receipt and fingerprint required');
  if (await untrustedLocation(supplied.receiptDir, c.roots)) throw new Error('receipt traverses sandbox-writable storage');
  const text = await bytes(path.join(supplied.receiptDir, 'manifest.json'), 1024 * 1024);
  if (sha(text) !== supplied.manifestSha256) throw new Error('protected receipt fingerprint changed');
  let m; try { m = JSON.parse(text); } catch { throw new Error('invalid receipt manifest'); }
  if (!exact(m, ['version', 'status', 'mission', 'projectKey', 'parentGeneration', 'inputEvidence', 'baseline', 'ordinaryOutputs', 'result', 'outputs', ...(Object.hasOwn(m ?? {}, 'executionKey') ? ['executionKey'] : [])]) || m.version !== 1 || m.status !== 'received' || !digest(m.mission) || !digest(m.projectKey) ||
      (Object.hasOwn(m, 'executionKey') && (typeof m.executionKey !== 'string' || !digest(m.executionKey))) ||
      (c.projectKey !== undefined && m.projectKey !== c.projectKey) || m.parentGeneration !== c.expectedOid || !Array.isArray(m.inputEvidence) || !Array.isArray(m.baseline) || !Array.isArray(m.ordinaryOutputs) ||
      !Array.isArray(m.outputs) || !m.outputs.length || m.outputs.length > MAX_FILES || m.result?.status !== 'completed' || !Array.isArray(m.result.evidence) || canonical(m) + '\n' !== text.toString()) throw new Error('invalid receipt project, parent or contract');
  const files = [], paths = new Set(); let total = 0;
  for (const o of m.outputs) {
    safePath(o.path);
    if (!exact(o, ['path', 'sha256', 'bytes', 'blob', 'mode', 'classification']) || paths.has(o.path) || !digest(o.sha256) || !Number.isSafeInteger(o.bytes) || o.bytes < 0 || o.bytes > MAX_FILE ||
        !/^\d+\.blob$/.test(o.blob) || ![0o644, 0o755].includes(o.mode) || !['ordinary', 'sensitive'].includes(o.classification)) throw new Error('invalid receipt output');
    paths.add(o.path); const content = await bytes(path.join(supplied.receiptDir, o.blob));
    if (content.length !== o.bytes || sha(content) !== o.sha256 || (total += content.length) > MAX_BYTES) throw new Error('receipt output bytes changed');
    const states = m.baseline.filter(b => b.path === o.path); if (states.length !== 1) throw new Error('missing receipt baseline');
    const b = states[0]; let baseline, original = null;
    if (b.kind === 'file') {
      if (!exact(b, ['path', 'kind', 'sha256', 'mode', 'blob']) || !digest(b.sha256) || !/^\d+\.before$/.test(b.blob) || !Number.isSafeInteger(b.mode) || b.mode < 0 || b.mode > 0o777) throw new Error('existing output requires protected baseline bytes');
      original = await bytes(path.join(supplied.receiptDir, b.blob)); if (sha(original) !== b.sha256) throw new Error('protected baseline bytes changed');
      baseline = { kind: 'file', sha256: b.sha256, mode: b.mode, bytes: original.length };
    } else { if (!exact(b, ['path', 'kind']) || b.kind !== 'absent') throw new Error('invalid absent baseline'); baseline = { kind: 'absent' }; }
    if (o.classification === 'ordinary') {
      const a = m.ordinaryOutputs.filter(a => a.path === o.path);
      if (a.length !== 1 || !exact(a[0], ['path', 'rationale', 'notLoadedByPrivilegedProcesses']) || a[0].notLoadedByPrivilegedProcesses !== true || typeof a[0].rationale !== 'string' || !a[0].rationale.trim() ||
          o.path.split('/').some(isControl) || ((baseline.mode ?? 0) & 0o111) || (o.mode & 0o111) || content.subarray(0, 2).toString() === '#!') throw new Error('ordinary output lacks a safe consumption-context attestation');
    }
    files.push({ ...o, content, baseline, original });
  }
  assertNoFoldCollisions(files.map(f => f.path));
  if (m.baseline.length !== files.length || m.result.evidence.length !== files.length || new Set(m.result.evidence).size !== files.length || m.result.evidence.some(p => !paths.has(p))) throw new Error('receipt contains undeclared or omitted outputs');
  return { manifest: m, files, manifestSha256: supplied.manifestSha256 };
}
/** INT-09Z-B2 (Z-41): owner authorization checked before any generation runs: absolute, outside sandbox-writable
 * storage (the same roots as publication), and a bounded regular file. The binding to the outputs is checked at
 * publication, as before. */
export async function assertPublicationAuthorization(authorizationFile, sandboxRoots = []) {
  if (typeof authorizationFile !== 'string' || !path.isAbsolute(authorizationFile)) throw new Error('publication authorization must be an absolute owner-selected path; nothing launched');
  const roots = [...new Set([await realPathOf('/tmp'), await realPathOf(os.tmpdir()), ...await Promise.all(sandboxRoots.map(realPathOf))])];
  if (await untrustedLocation(authorizationFile, roots)) throw new Error('publication authorization is in sandbox-writable storage; nothing launched');
  await bytes(authorizationFile, 1024 * 1024).catch(e => { throw new Error(`publication authorization unreadable (${e.code ?? e.message}); nothing launched`); });
}
async function authority(c, received, authorizationFile) {
  if (!received.files.some(f => f.classification === 'sensitive')) return { promotion: 'ordinary-contract', execution: 'not-authorized' };
  if (typeof authorizationFile !== 'string' || !path.isAbsolute(authorizationFile) || await untrustedLocation(authorizationFile, c.roots)) throw new Error('sensitive generation requires protected owner-selected batch authorization');
  const text = await bytes(authorizationFile, 1024 * 1024); let a;
  try { a = JSON.parse(text); } catch { throw new Error('invalid batch promotion authorization'); }
  if (!exact(a, ['manifestSha256', 'ownerAttested', 'review']) || a.ownerAttested !== true || a.manifestSha256 !== received.manifestSha256 || !exact(a.review, ['path', 'sha256']) ||
      typeof a.review.path !== 'string' || !path.isAbsolute(a.review.path) || !digest(a.review.sha256) || await untrustedLocation(a.review.path, c.roots)) throw new Error('batch authorization does not bind exact received outputs and protected review');
  if (sha(await bytes(a.review.path)) !== a.review.sha256) throw new Error('batch promotion review evidence changed');
  return { promotion: 'owner-batch', execution: 'not-authorized', authorizationSha256: sha(text), reviewSha256: a.review.sha256 };
}
export async function publishGeneration(options) {
  if (options.expectedOid !== null && !isOid(options.expectedOid)) throw new Error('explicit expected generation object or null required');
  const c = await context(options), received = await receipt(c, options.receipt), permission = await authority(c, received, options.authorizationFile);
  if (options.dryRun === true) {
    // Prospective only: no initialization, object, ref or receipt change.
    let previousOid = null;
    try { await lstat(c.repo); await guard(c); previousOid = await currentOid(c); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (previousOid !== options.expectedOid) throw Object.assign(new Error('generation compare-and-swap conflict; no publication'), { code: 'AEE_GENERATION_CONFLICT' });
    const prior = new Map(((previousOid === null ? null : await generation(c, previousOid))?.files ?? []).map(f => [f.path, f]));
    assertNoFoldCollisions([...new Set([...prior.keys(), ...received.files.map(f => f.path)])]);
    for (const f of received.files) {
      const p = prior.get(f.path);
      if (p && !(f.baseline.kind === 'file' && f.baseline.sha256 === p.sha256 && f.baseline.bytes === p.bytes)) throw new Error('incoming baseline differs from the pinned parent output');
    }
    return { dryRun: true, wouldPublish: true, parent: previousOid, receiptSha256: received.manifestSha256, files: received.files.map(f => f.path), authority: permission };
  }
  await initialize(c); await guard(c); const previousOid = await currentOid(c);
  if (previousOid !== options.expectedOid) throw Object.assign(new Error('generation compare-and-swap conflict; no publication'), { code: 'AEE_GENERATION_CONFLICT' });
  const previous = previousOid === null ? null : await generation(c, previousOid), files = new Map((previous?.files ?? []).map(f => [f.path, structuredClone(f)]));
  for (const f of received.files) {
    const prior = files.get(f.path);
    if (prior && !(f.baseline.kind === 'file' && f.baseline.sha256 === prior.sha256 && f.baseline.bytes === prior.bytes)) throw new Error('incoming baseline differs from the pinned parent output');
    const baseline = prior?.baseline ?? (f.baseline.kind === 'file' ? { ...f.baseline, blobOid: await blob(c, f.original) } : f.baseline);
    files.set(f.path, { path: f.path, sha256: f.sha256, bytes: f.bytes, blobOid: await blob(c, f.content), mode: f.mode, classification: f.classification, baseline });
  }
  const cumulative = [...files.values()].sort((a, b) => byBytes(a.path, b.path));
  assertNoFoldCollisions(cumulative.map(f => f.path));
  if (cumulative.length > MAX_FILES || cumulative.reduce((sum, f) => sum + f.bytes, 0) > MAX_BYTES) throw new Error('cumulative generation exceeds limits');
  const outputsTree = await tree(c, cumulative.map(f => ({ path: f.path, oid: f.blobOid, mode: f.mode }))),
    baselineTree = await tree(c, cumulative.filter(f => f.baseline.kind === 'file').map(f => ({ path: f.path, oid: f.baseline.blobOid, mode: f.baseline.mode & 0o111 ? 0o755 : 0o644 })));
  const manifest = { version: 1, kind: 'aee-output-generation', projectKey: received.manifest.projectKey, parent: previousOid, receipt: { manifestSha256: received.manifestSha256, mission: received.manifest.mission,
      ...(received.manifest.executionKey === undefined ? {} : { executionKey: received.manifest.executionKey }) },
    files: cumulative, outputsTree, baselineTree, authority: permission };
  const m = await blob(c, Buffer.from(canonical(manifest) + '\n'));
  const entries = [`100644 blob ${m}\tmanifest.json`, `040000 tree ${outputsTree}\toutputs`, `040000 tree ${baselineTree}\tbaseline`];
  const object = (await git(c, 'mktree', ['-z'], Buffer.from(entries.join('\0') + '\0'))).toString().trim(), prepared = await generation(c, object);
  try { await git(c, 'update-ref', ['--no-deref', REF, object, previousOid ?? '0'.repeat(40)]); }
  catch (e) { throw Object.assign(new Error('generation compare-and-swap failed; inspect current ref and preserve prepared objects'), { code: 'AEE_GENERATION_CONFLICT', preparedOid: object, cause: e }); }
  if (await currentOid(c) !== object) throw new Error('generation publication could not be verified; inspect current ref before retrying');
  return prepared;
}
export async function exportGeneration(options) {
  const c = await context(options);
  try { await lstat(c.repo); } catch (e) { if (e.code === 'ENOENT') throw new Error('no published generation to export'); throw e; }
  await guard(c); const active = await currentOid(c);
  if (active === null) throw new Error('no published generation to export');
  const wanted = options.oid ?? active; let pinned = null, next = active; const visited = new Set();
  while (next !== null && !visited.has(next) && visited.size < MAX_FILES) {
    visited.add(next); const g = await generation(c, next); if (next === wanted) { pinned = g; break; } next = g.manifest.parent;
  }
  if (!pinned) throw new Error('export requires a published current generation or its accepted ancestry');
  if (typeof options.outputFile !== 'string' || !path.isAbsolute(options.outputFile) || await untrustedLocation(options.outputFile, c.roots)) throw new Error('export requires a protected explicit output path');
  await noLinks(options.outputFile, true);
  if (options.dryRun === true) { try { await lstat(options.outputFile); throw Object.assign(new Error('export output already exists'), { code: 'EEXIST' }); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  const data = await git(c, 'diff', ['--binary', '--full-index', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', pinned.baselineTree, pinned.outputsTree]);
  if (options.dryRun !== true) await durable(options.outputFile, data);
  return { ...(options.dryRun === true ? { dryRun: true } : {}), oid: pinned.oid, patchSha256: sha(data), bytes: data.length, baselineTree: pinned.baselineTree, outputsTree: pinned.outputsTree };
}

// Explicit owner maintenance. No checkout, receipt, quarantine or published ancestry is removed.
// A Git ref lock has no reliable owner PID: recovery therefore requires stopped writers,
// an hour-old lock, and the exact dry-run plan, never an automatic age-only unlink.
export async function maintainGeneration(options) {
  if (options.ownerAttested !== true || options.writersStopped !== true) throw new Error('maintenance requires owner attestation and stopped writers');
  const c = { ...await context(options), maintenance: true };
  const lockFile = path.join(c.repo, REF + '.lock');
  let staleLock = null;
  try {
    const data = await bytes(lockFile, 4096), stat = await lstat(lockFile, { bigint: true });
    if (Date.now() - Number(stat.mtimeMs) < 3600000) throw new Error('current.lock is recent or live; stop writers and wait before recovery');
    staleLock = { sha256: sha(data), inode: String(stat.ino), mtimeNs: String(stat.mtimeNs), bytes: data.length };
    c.maintenanceLock = staleLock.sha256;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  await guard(c);
  const current = await currentOid(c), ancestry = [], visited = new Set();
  let next = current;
  while (next !== null) {
    if (visited.has(next) || visited.size >= MAX_FILES) throw new Error('invalid or excessive generation ancestry');
    visited.add(next); const g = await generation(c, next); ancestry.push(next); next = g.manifest.parent;
  }
  const loose = []; let total = 0;
  for (const dir of (await readdir(path.join(c.repo, 'objects'))).sort(byBytes)) {
    if (['info', 'pack'].includes(dir)) continue;
    if (!/^[a-f0-9]{2}$/.test(dir)) throw new Error('unexpected loose object directory');
    for (const name of (await readdir(path.join(c.repo, 'objects', dir))).sort(byBytes)) {
      if (!/^[a-f0-9]{38}$/.test(name)) throw new Error('unexpected loose object metadata');
      const file = path.join(c.repo, 'objects', dir, name), data = await bytes(file);
      if ((total += data.length) > MAX_BYTES * 2) throw new Error('maintenance loose bytes exceed bound');
      loose.push({ path: `objects/${dir}/${name}`, sha256: sha(data), bytes: data.length });
    }
  }
  const packs = [];
  for (const name of (await readdir(path.join(c.repo, 'objects/pack'))).sort(byBytes)) {
    const file = path.join(c.repo, 'objects/pack', name), stat = await lstat(file, { bigint: true });
    packs.push({ name, bytes: String(stat.size), inode: String(stat.ino), mtimeNs: String(stat.mtimeNs) });
  }
  const plan = { version: 1, operation: 'pack-and-prune-loose', projectKey: c.projectKey ?? null, current, ancestry, staleLock, loose, packs,
    retention: 'all published ancestry, original baselines and receipt bindings; external receipts and quarantines unchanged' };
  const planSha256 = sha(canonical(plan));
  if (options.dryRun === true) return { dryRun: true, planSha256, plan };
  if (!digest(options.planSha256) || options.planSha256 !== planSha256) throw new Error('maintenance requires an unchanged exact dry-run plan');
  if (staleLock !== null) {
    const stat = await lstat(lockFile, { bigint: true });
    if (String(stat.ino) !== staleLock.inode || String(stat.mtimeNs) !== staleLock.mtimeNs || sha(await bytes(lockFile, 4096)) !== staleLock.sha256) throw new Error('current.lock changed');
    await unlink(lockFile);
  }
  const owned = Buffer.from(`aee owner maintenance ${process.pid} ${planSha256}\n`);
  await durable(lockFile, owned); c.maintenanceLock = sha(owned);
  try {
    await guard(c);
    if (await currentOid(c) !== current) throw new Error('generation changed before maintenance');
    // Generation parents are manifest fields, not Git edges: every accepted root is explicit.
    let packed = null;
    if (ancestry.length) {
      packed = (await git(c, 'pack-objects', ['--revs', path.join(c.repo, 'objects/pack/pack')], Buffer.from(ancestry.join('\n') + '\n'))).toString().trim();
      if (!isOid(packed)) throw new Error('invalid maintenance pack identifier');
      for (const name of await readdir(path.join(c.repo, 'objects/pack'))) if (name === `pack-${packed}.idx`) await git(c, 'verify-pack', [path.join(c.repo, 'objects/pack', name)]);
      for (const oid of ancestry) await generation(c, oid);
    }
    let pruned = 0;
    await guard(c);
    for (const item of loose) {
      if (await currentOid(c) !== current) throw new Error('generation changed during maintenance');
      const file = path.join(c.repo, item.path);
      if (sha(await bytes(file)) !== item.sha256) throw new Error('loose object changed during maintenance');
      await unlink(file); pruned++;
    }
    // The verified new pack contains every retained root. Remove only old snapshotted pairs.
    const obsolete = packs.filter(p => ![`pack-${packed}.pack`, `pack-${packed}.idx`].includes(p.name));
    for (const entry of obsolete) {
      const stat = await lstat(path.join(c.repo, 'objects/pack', entry.name), { bigint: true });
      if (String(stat.ino) !== entry.inode || String(stat.mtimeNs) !== entry.mtimeNs || String(stat.size) !== entry.bytes) throw new Error('packed object changed during maintenance');
    }
    for (const entry of obsolete) await unlink(path.join(c.repo, 'objects/pack', entry.name));
    for (const oid of ancestry) await generation(c, oid);
    return { dryRun: false, planSha256, current, retainedGenerations: ancestry.length, prunedLooseObjects: pruned, recoveredLock: staleLock !== null };
  } finally {
    if (sha(await bytes(lockFile, 4096)) === c.maintenanceLock) await unlink(lockFile);
  }
}
