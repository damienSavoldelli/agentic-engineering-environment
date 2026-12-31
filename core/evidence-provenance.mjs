// Minimal provenance captured at the candidate boundary: content binding of the actual candidate
// files and the effective project hook configuration, as hashes only. Read-only; no secrets, prompts,
// environment variables or raw configuration are recorded. Missing sources stay explicit.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const run = promisify(execFile);
// Inspection never runs a configured fsmonitor command (INT-09D3-R1). Not a general hostile-repository guarantee.
const SAFE = ['-c', 'core.fsmonitor=false'];
const sha256 = value => createHash('sha256').update(value).digest('hex');
export const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

// Binds a non-commit candidate to its content: every tracked or untracked non-ignored file
// (path + SHA-256, symbolic links by target, deleted tracked files marked), excluding the given
// workspace-relative directories (the mission's own state). Ignored files are outside the scope.
export async function contentFingerprint(root, { exclude = [] } = {}) {
  const { stdout } = await run('git', [...SAFE, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 1 << 26 });
  const skip = name => exclude.some(dir => name === dir || name.startsWith(`${dir}/`));
  const names = [...new Set(stdout.split('\0').filter(Boolean))].filter(name => !skip(name)).sort();
  const hash = createHash('sha256');
  for (const name of names) {
    const { digest } = await fileContent(root, name);
    hash.update(`${Buffer.byteLength(name)}:${name}${digest.length}:${digest}`);
  }
  return { method: 'git-tracked-and-untracked-non-ignored', files: names.length, sha256: hash.digest('hex') };
}

// Inspect every parent before opening a leaf. A stable symlink parent is recorded as
// a boundary, never traversed. This does not provide same-privilege TOCTOU isolation.
async function fileContent(root, name) {
  const parts = name.split('/');
  if (path.isAbsolute(name) || parts.some(p => !p || p === '.' || p === '..')) throw new Error('invalid candidate path');
  try {
    for (let i = 1; i < parts.length; i++) {
      const parent = path.join(root, ...parts.slice(0, i));
      const info = await lstat(parent);
      if (info.isSymbolicLink()) return { digest: `parent-link:${sha256(await readlink(parent))}` };
      if (!info.isDirectory()) return { digest: 'parent-not-directory' };
    }
    const file = path.join(root, name), info = await lstat(file);
    if (info.isSymbolicLink()) {
      const bytes = Buffer.from(await readlink(file));
      return { digest: `link:${sha256(bytes)}`, bytes, mode: '120000' };
    }
    if (!info.isFile()) return { digest: 'other' };
    const bytes = await readFile(file);
    return { digest: sha256(bytes), bytes, mode: info.mode & 0o111 ? '100755' : '100644' };
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    return { digest: 'deleted' };
  }
}

// Compare raw worktree bytes with Git objects, without trusting the index, stat
// cache, assume-unchanged/skip-worktree flags, clean filters or Git status.
async function matchesCommit(root, commit, exclude) {
  const { stdout } = await run('git', [...SAFE, 'ls-tree', '-rz', '--full-tree', commit], { cwd: root, maxBuffer: 1 << 26 });
  const expected = new Set();
  for (const row of stdout.split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t'), name = row.slice(tab + 1);
    const [mode, type, oid] = row.slice(0, tab).split(' ');
    expected.add(name);
    // Submodule contents have never been included in this file-byte scope.
    if (type === 'commit' && mode === '160000') continue;
    const current = await fileContent(root, name);
    if (!current.bytes || current.mode !== mode) return false;
    const object = createHash(oid.length === 64 ? 'sha256' : 'sha1')
      .update(`blob ${current.bytes.length}\0`).update(current.bytes).digest('hex');
    if (object !== oid) return false;
  }
  const { stdout: names } = await run('git', [...SAFE, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 1 << 26 });
  return names.split('\0').filter(Boolean).every(name => expected.has(name)
    || exclude.some(dir => name === dir || name.startsWith(`${dir}/`)));
}

// Effective project-level Claude Code hook configuration, hashed. User, managed and command-line
// settings are not observed, and a running session may keep hooks loaded before a change.
export async function hookFingerprint(root) {
  const sources = [];
  for (const name of ['.claude/settings.json', '.claude/settings.local.json']) {
    let text;
    try { text = await readFile(path.join(root, name), 'utf8'); } catch (error) {
      sources.push({ file: name, status: error.code === 'ENOENT' ? 'absent' : 'unreadable' }); continue;
    }
    let hooks;
    try { hooks = JSON.parse(text)?.hooks; } catch { sources.push({ file: name, status: 'invalid' }); continue; }
    sources.push(hooks === undefined ? { file: name, status: 'no-hooks' } : { file: name, status: 'present', sha256: sha256(canonical(hooks)) });
  }
  return { scope: 'project-claude-settings', sources,
    limitations: ['user, managed and command-line settings not observed', 'a running session may keep previously loaded hooks'] };
}

// Statuses that refuse a pass verdict and closure, with their diagnostic wording.
export const UNBOUND = { changed: 'content changed', unverifiable: 'content unverifiable',
  'reference-changed': 'reference changed', 'baseline-changed': 'baseline changed' };

// Re-verifies a recorded binding. Mutable Git names are re-resolved: a commit candidate label must
// still name the frozen commit, and the recorded baseline ref must still give the recorded merge base
// (the structural selection scope). Commit bindings also verify the actual worktree bytes.
export async function verifyBinding(binding, root, exclude, { candidate, baseline, worktree = true } = {}) {
  if (binding === undefined || binding === null) return { status: 'not-captured' };
  const commitHash = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
  if (!['commit', 'worktree-content'].includes(binding.kind)
    || (binding.kind === 'commit' ? !commitHash(binding.commit)
      : typeof binding.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(binding.sha256))
    || (baseline?.mergeBase !== undefined && !commitHash(baseline.mergeBase))) return { status: 'unverifiable' };
  const git = async (...args) => (await run('git', [...SAFE, ...args], { cwd: root })).stdout.trim();
  let result;
  if (binding.kind === 'commit') {
    const exists = await git('rev-parse', '--verify', '--quiet', `${binding.commit}^{commit}`).catch(() => null);
    if (exists !== binding.commit) return { status: 'unverifiable' };
    const resolved = candidate === undefined ? binding.commit
      : await git('rev-parse', '--verify', '--quiet', `${candidate}^{commit}`).catch(() => null);
    if (resolved !== binding.commit) return { status: 'reference-changed', commit: binding.commit };
    try {
      if (worktree && !await matchesCommit(root, binding.commit, exclude ?? [])) return { status: 'changed', commit: binding.commit };
    } catch { return { status: 'unverifiable' }; }
    result = { status: 'commit', commit: binding.commit };
  } else {
    let current;
    try { current = await contentFingerprint(root, { exclude }); } catch { return { status: 'unverifiable' }; }
    if (current.sha256 !== binding.sha256) return { status: 'changed', files: current.files };
    result = { status: 'verified', files: current.files };
  }
  if (baseline?.ref && baseline.mergeBase) {
    const base = await git('merge-base', baseline.ref, binding.kind === 'commit' ? binding.commit : 'HEAD').catch(() => null);
    if (base !== baseline.mergeBase) return { ...result, status: 'baseline-changed' };
  }
  return result;
}
