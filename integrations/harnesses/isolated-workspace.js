// Preparation and protected receipt only. This module never promotes into the owner's project.
// The native caller must verify the effective sandbox and trace before calling receive().
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, readlink, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { canonical } from '../../core/evidence-provenance.mjs';
import { validateResult } from '../../core/mission-policy.mjs';
import { inside, realPathOf, untrustedLocation } from './trusted-exec.js';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_BATCH_BYTES = 256 * 1024 * 1024;
const MAX_ENTRIES = 10000;
const hash = value => createHash('sha256').update(value).digest('hex');
const controls = new Set(['.codex', '.claude', '.mcp.json', '.git', '.agents']);
const loadedNames = new Set(['AGENTS.md', 'CLAUDE.md', 'package.json', '.envrc', '.npmrc', 'Makefile', '.vscode']);
const overlap = (a, b) => inside(a, b) || inside(b, a);
const identity = stat => `${stat.dev}:${stat.ino}`;
const stableMetadata = stat => `${identity(stat)}:${stat.size}:${stat.mode}:${stat.nlink}:${stat.mtimeNs}:${stat.ctimeNs}`;

function relativeFile(file) {
  if (typeof file !== 'string' || !file || path.isAbsolute(file) || path.normalize(file) !== file ||
      file === '.' || file === '..' || file.startsWith(`..${path.sep}`) || file.endsWith(path.sep) || file.includes('\0')) {
    throw new Error('isolated file must be a normalized workspace-relative path');
  }
  return file;
}

async function ancestors(root, file, { missing = false } = {}) {
  const rows = [];
  let current = root;
  for (const part of [null, ...file.split(path.sep).slice(0, -1)]) {
    if (part !== null) current = path.join(current, part);
    let stat;
    try { stat = await lstat(current, { bigint: true }); }
    catch (error) { if (missing && error.code === 'ENOENT') return rows; throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('isolated path traverses a non-directory or symbolic link');
    rows.push({ path: current, identity: identity(stat) });
  }
  return rows;
}

async function unchangedAncestors(rows) {
  for (const row of rows) {
    const stat = await lstat(row.path, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink() || identity(stat) !== row.identity) throw new Error('isolated path parent changed during capture');
  }
}

// O_NOFOLLOW applies only to the last component. Parent identities and both path/fd identities
// are checked as well. This detects observed source mutation; it is not an anchored write API
// and is deliberately never used to install files into a concurrently writable project.
async function regularBytes(root, file) {
  relativeFile(file);
  const parents = await ancestors(root, file);
  const full = path.join(root, file);
  const before = await lstat(full, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n) throw new Error('isolated source must be a regular file with one link');
  if (before.size > BigInt(MAX_FILE_BYTES)) throw new Error('isolated source exceeds the file size limit');
  const handle = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || stableMetadata(opened) !== stableMetadata(before)) throw new Error('isolated source changed before capture');
    // A fixed-size read bounds a growing file; never follow an unbounded descendant-controlled stream.
    const bytes = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < bytes.length) {
      const read = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!read.bytesRead) throw new Error('isolated source shortened during capture');
      offset += read.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const current = await lstat(full, { bigint: true });
    if (stableMetadata(after) !== stableMetadata(before) || stableMetadata(current) !== stableMetadata(before)) throw new Error('isolated source changed during capture');
    await unchangedAncestors(parents);
    if (!inside(await realpath(full), root)) throw new Error('isolated source escapes workspace');
    return { bytes, sha256: hash(bytes), mode: Number(before.mode) & 0o777 };
  } finally { await handle.close(); }
}

export { regularBytes as captureRegularFile };

async function destinationState(root, file) {
  relativeFile(file);
  await ancestors(root, file, { missing: true });
  try {
    const captured = await regularBytes(root, file);
    return { path: file, kind: 'file', sha256: captured.sha256, mode: captured.mode };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // An absent descendant is a baseline state, never permission to create through a later link.
    return { path: file, kind: 'absent' };
  }
}

async function directory(root) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(root) !== root) throw new Error('private root must be a canonical directory');
  if ((info.mode & 0o077) !== 0 || (typeof process.getuid === 'function' && info.uid !== process.getuid())) throw new Error('private root must be owned by this user with no group or other access');
}

export async function isolationTopology({ root, isolationRoot, receiptRoot, protect = [] }) {
  if (![root, isolationRoot, receiptRoot, ...protect].every(p => typeof p === 'string' && path.isAbsolute(p))) throw new Error('isolation paths must be absolute');
  const project = await realpath(root);
  const isolated = await realPathOf(isolationRoot);
  const receipt = await realPathOf(receiptRoot);
  const temps = [...new Set([await realPathOf('/tmp'), await realPathOf(os.tmpdir())])];
  const protectedPaths = await Promise.all(protect.map(realPathOf));
  if (overlap(project, isolated) || overlap(receipt, isolated) || protectedPaths.some(p => overlap(p, isolated))) throw new Error('isolation root overlaps the project or protected state');
  if ([project, isolated, receipt, ...protectedPaths].some(p => temps.some(t => inside(p, t)))) throw new Error('project, isolation and protected state must remain outside temporary writable roots');
  // Canonical destinations alone are insufficient: a writable link on the lexical route is
  // part of the trust boundary too, even when it currently points to protected storage.
  if (await untrustedLocation(isolationRoot, [project, receipt, ...protectedPaths, ...temps])) throw new Error('isolation root traverses the project, protected state or a temporary writable root');
  for (const entry of [root, receiptRoot, ...protect]) {
    if (await untrustedLocation(entry, [isolated, ...temps])) throw new Error('protected path traverses an isolation or temporary writable root');
  }
  return { root: project, isolationRoot: isolated, receiptRoot: receipt, protect: protectedPaths };
}

// The caller may inject the existing workspaceState scanner. The default has the same file-map
// shape, observes all Git metadata, and does not open special files or symbolic-link targets.
export async function isolatedWorkspaceState(root) {
  const state = new Map();
  let count = 0, bytes = 0;
  const walk = async (dir, rel, depth = 0) => {
    if (depth > 64) throw new Error('isolated workspace depth exceeds the limit');
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (++count > MAX_ENTRIES) throw new Error('isolated workspace entry count exceeds the limit');
      const name = rel ? path.join(rel, entry.name) : entry.name;
      const full = path.join(root, name);
      const info = await lstat(full);
      if (info.isSymbolicLink()) state.set(name, `link:${await readlink(full)}`);
      else if (info.isDirectory()) await walk(full, name, depth + 1);
      else if (info.isFile()) {
        if (bytes + info.size > MAX_BATCH_BYTES) throw new Error('isolated workspace byte count exceeds the limit');
        const captured = await regularBytes(root, name);
        if ((bytes += captured.bytes.length) > MAX_BATCH_BYTES) throw new Error('isolated workspace byte count exceeds the limit');
        state.set(name, captured.sha256);
      }
      else state.set(name, `special:${info.mode}`);
    }
  };
  await walk(root, '');
  return state;
}

function classify(file, captured, baseline, ordinaryOutputs) {
  const contextual = ordinaryOutputs.find(o => o.path === file);
  const control = file.split(path.sep).some(p => controls.has(p) || loadedNames.has(p));
  const executable = Boolean(captured.mode & 0o111) || Boolean((baseline.mode ?? 0) & 0o111) || captured.bytes.subarray(0, 2).toString() === '#!';
  // Intended privileged consumption is owner-supplied context, not inferred from an extension.
  return contextual && !control && !executable ? 'ordinary' : 'sensitive';
}

export async function prepareIsolation({ root, mission, isolationRoot, receiptRoot, protect = [], inputEvidence,
  ordinaryOutputs = [], workspaceState = isolatedWorkspaceState, projectKey, parentGeneration = null }) {
  if (!mission || typeof mission.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(mission.id) || !Array.isArray(mission.inputs) || !Array.isArray(mission.outputs) || !mission.outputs.length) throw new Error('invalid isolated mission contract');
  for (const file of [...mission.inputs, ...mission.outputs]) relativeFile(file);
  if (new Set(mission.inputs).size !== mission.inputs.length || new Set(mission.outputs).size !== mission.outputs.length) throw new Error('duplicate isolated mission path');
  if (mission.inputs.some(file => file.split(path.sep).some(p => controls.has(p)))) throw new Error('active project configuration cannot be copied into an isolated workspace');
  if (!Array.isArray(ordinaryOutputs) || new Set(ordinaryOutputs.map(o => o?.path)).size !== ordinaryOutputs.length ||
      ordinaryOutputs.some(o => !o || Object.keys(o).sort().join() !== 'notLoadedByPrivilegedProcesses,path,rationale' ||
        !mission.outputs.includes(o.path) || o.notLoadedByPrivilegedProcesses !== true || typeof o.rationale !== 'string' || !o.rationale.trim())) throw new Error('ordinary output classification requires an explicit consumption-context attestation');
  mission = structuredClone(mission);
  ordinaryOutputs = structuredClone(ordinaryOutputs);
  const topology = await isolationTopology({ root, isolationRoot, receiptRoot, protect });
  root = topology.root;
  const inputs = [];
  let total = 0;
  for (const file of mission.inputs) {
    const captured = await regularBytes(root, file);
    if ((total += captured.bytes.length) > MAX_BATCH_BYTES) throw new Error('isolated input batch exceeds the limit');
    inputs.push({ path: file, ...captured });
  }
  const actualInputs = inputs.map(({ path, sha256 }) => ({ path, sha256 }));
  // Preserve the runner's ordered {path, sha256} evidence contract, using bounded safe reads
  // rather than the legacy snapshot's unbounded path-based readFile on a changing source.
  const recheckedInputs = [];
  for (const file of mission.inputs) recheckedInputs.push({ path: file, sha256: (await regularBytes(root, file)).sha256 });
  if (canonical(recheckedInputs) !== canonical(actualInputs) ||
      (inputEvidence !== undefined && canonical(inputEvidence) !== canonical(actualInputs))) throw new Error('mission input fingerprints changed before isolation');
  const baseline = await Promise.all(mission.outputs.map(file => destinationState(root, file)));
  await directory(topology.isolationRoot);
  await directory(topology.receiptRoot);
  const cwd = await mkdtemp(path.join(topology.isolationRoot, `${mission.id}-`));
  const receiptDir = await mkdtemp(path.join(topology.receiptRoot, `${mission.id}-`));
  // Preserve the original bytes for a later ordinary Git patch. They are data, never executable
  // configuration, and are captured before generation rather than reread from a changed checkout.
  for (const [index, item] of baseline.entries()) if (item.kind === 'file') {
    const captured = await regularBytes(root, item.path);
    if (captured.sha256 !== item.sha256 || captured.mode !== item.mode) throw new Error('output baseline changed before isolated execution');
    item.blob = `${index}.before`;
    const handle = await open(path.join(receiptDir, item.blob), 'wx', 0o600);
    try { await handle.writeFile(captured.bytes); await handle.sync(); } finally { await handle.close(); }
  }
  // The pending receipt is intentionally retained on failure, interruption, or a later rejected run.
  await writeFile(path.join(receiptDir, 'pending.json'), canonical({ version: 1, mission: mission.id, inputEvidence: actualInputs, baseline }) + '\n', { flag: 'wx', mode: 0o600 });
  for (const input of inputs) {
    await mkdir(path.dirname(path.join(cwd, input.path)), { recursive: true, mode: 0o700 });
    await writeFile(path.join(cwd, input.path), input.bytes, { flag: 'wx', mode: 0o600 });
  }
  const before = await workspaceState(cwd, { includeGit: true });
  const verifyInputs = async (expected = actualInputs) => {
    if (canonical(expected) !== canonical(actualInputs)) throw new Error('dispatch input fingerprints differ from the isolated copy');
    const current = [];
    for (const file of mission.inputs) current.push({ path: file, sha256: (await regularBytes(root, file)).sha256 });
    if (canonical(current) !== canonical(actualInputs)) throw new Error('owner inputs changed during isolated execution');
    return true;
  };
  let receiving = false;
  const receive = async (result, { executionKey } = {}) => {
    if (executionKey !== undefined && (typeof executionKey !== 'string' || !/^[a-f0-9]{64}$/.test(executionKey))) throw new Error('invalid runner execution binding');
    if (receiving) throw new Error('isolated receipt already attempted');
    receiving = true;
    validateResult(result, mission);
    if (result.status !== 'completed') throw new Error('blocked isolated result cannot be received for promotion');
    await verifyInputs();
    if (canonical(await Promise.all(mission.outputs.map(file => destinationState(root, file)))) !== canonical(baseline.map(({ blob, ...state }) => state))) throw new Error('owner output destinations changed during isolated execution');
    const after = await workspaceState(cwd, { includeGit: true });
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file)).sort();
    if (changed.some(file => !mission.outputs.includes(file))) throw new Error('undeclared changes in isolated workspace');
    if (mission.outputs.some(file => !changed.includes(file))) throw new Error('declared evidence was not produced by this isolated execution');
    const outputs = [];
    total = 0;
    for (const file of mission.outputs) {
      const captured = await regularBytes(cwd, file);
      if (after.get(file) !== captured.sha256) throw new Error('isolated output changed after the post-execution snapshot');
      if ((total += captured.bytes.length) > MAX_BATCH_BYTES) throw new Error('isolated output batch exceeds the limit');
      const blob = `${outputs.length}.blob`;
      const handle = await open(path.join(receiptDir, blob), 'wx', 0o600);
      try { await handle.writeFile(captured.bytes); await handle.sync(); } finally { await handle.close(); }
      const received = await regularBytes(receiptDir, blob);
      if (received.sha256 !== captured.sha256) throw new Error('protected received bytes differ from captured output');
      outputs.push({ path: file, sha256: received.sha256, bytes: received.bytes.length, blob,
        mode: captured.mode & 0o111 ? 0o755 : 0o644,
        classification: classify(file, captured, baseline.find(b => b.path === file), ordinaryOutputs) });
    }
    // Receipt identity binds stable content/context only; random directories and wall-clock time do not.
    const manifest = { version: 1, status: 'received', mission: hash(canonical(mission)),
      projectKey: projectKey ?? hash(root), parentGeneration, inputEvidence: actualInputs,
      baseline, ordinaryOutputs, result: { status: result.status, evidence: [...result.evidence] }, outputs,
      ...(executionKey === undefined ? {} : { executionKey }) };
    const text = canonical(manifest) + '\n';
    const manifestSha256 = hash(text);
    const handle = await open(path.join(receiptDir, 'manifest.json'), 'wx', 0o600);
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    return { receiptDir, manifest: JSON.parse(text), manifestSha256 };
  };
  return { cwd, receiptDir, inputEvidence: actualInputs.map(e => ({ ...e })), baseline: baseline.map(b => ({ ...b })), verifyInputs, receive };
}
