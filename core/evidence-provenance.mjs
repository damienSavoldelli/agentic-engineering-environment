// Minimal provenance captured at the candidate boundary: content binding of the actual candidate
// files and the effective project hook configuration, as hashes only. Read-only; no secrets, prompts,
// environment variables or raw configuration are recorded. Missing sources stay explicit.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const run = promisify(execFile);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

// Binds a non-commit candidate to its content: every tracked or untracked non-ignored file
// (path + SHA-256, symbolic links by target, deleted tracked files marked), excluding the given
// workspace-relative directories (the mission's own state). Ignored files are outside the scope.
export async function contentFingerprint(root, { exclude = [] } = {}) {
  const { stdout } = await run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 1 << 26 });
  const skip = name => exclude.some(dir => name === dir || name.startsWith(`${dir}/`));
  const names = [...new Set(stdout.split('\0').filter(Boolean))].filter(name => !skip(name)).sort();
  const hash = createHash('sha256');
  for (const name of names) {
    const file = path.join(root, name);
    let digest;
    try {
      const info = await lstat(file);
      digest = info.isSymbolicLink() ? `link:${sha256(await readlink(file))}` : info.isFile() ? sha256(await readFile(file)) : 'other';
    } catch (error) { if (error.code !== 'ENOENT') throw error; digest = 'deleted'; }
    hash.update(`${Buffer.byteLength(name)}:${name}${digest.length}:${digest}`);
  }
  return { method: 'git-tracked-and-untracked-non-ignored', files: names.length, sha256: hash.digest('hex') };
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

// Re-verifies a recorded binding; commits are immutable identities and need no rehash.
export async function verifyBinding(binding, root, exclude) {
  if (!binding) return { status: 'not-captured' };
  if (binding.kind === 'commit') return { status: 'commit', commit: binding.commit };
  let current;
  try { current = await contentFingerprint(root, { exclude }); } catch { return { status: 'unverifiable' }; }
  return { status: current.sha256 === binding.sha256 ? 'verified' : 'changed', files: current.files };
}
