#!/usr/bin/env node
// INT-09Z-FIN-P1b: deterministic, safe cleanup of the private test state roots (`.aee/test-state/run-*`) that test
// processes create when no AEE_STATE_DIR is set (integrations/harnesses/trusted-exec.js testStateRoot). Maintainer
// tool, source archive only. Dry run by default; `--yes` deletes. Only direct children of the repository's own
// `.aee/test-state` named `run-XXXXXX`, real directories (never symbolic links), owned by the current user, whose
// newest entry is older than the minimum age (active runs kept) and that are not the current AEE_STATE_DIR.
// Usage: node scripts/clean-test-state.mjs [--older-than-minutes N (default 120)] [--yes]
import { lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = /^run-[A-Za-z0-9]{6}$/;

function parse(argv) {
  const options = { minutes: 120, yes: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--yes') options.yes = true;
    else if (argv[i] === '--older-than-minutes' && /^\d+$/.test(argv[i + 1] ?? '')) options.minutes = Number(argv[++i]);
    else throw new Error('usage: node scripts/clean-test-state.mjs [--older-than-minutes N] [--yes]');
  }
  return options;
}

/** Newest modification time in a tree, without following symbolic links. */
function newest(dir) {
  let latest = lstatSync(dir).mtimeMs;
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name); const s = lstatSync(p);
    latest = Math.max(latest, s.isDirectory() && !s.isSymbolicLink() ? newest(p) : s.mtimeMs);
  }
  return latest;
}

export function plan({ repo, minutes, now = Date.now(), env = process.env, uid = process.getuid?.() }) {
  const aee = path.join(repo, '.aee'); const base = path.join(aee, 'test-state');
  for (const p of [aee, base]) {
    const s = lstatSync(p, { throwIfNoEntry: false });
    if (!s) return { root: base, removable: [], kept: [] };
    if (s.isSymbolicLink() || !s.isDirectory()) throw new Error(`refusing: ${p} is not a real directory`);
  }
  const root = realpathSync(base);
  if (root !== path.join(realpathSync(repo), '.aee', 'test-state')) throw new Error('refusing: test state root resolves outside the repository');
  const explicit = env.AEE_STATE_DIR && path.isAbsolute(env.AEE_STATE_DIR) ? path.resolve(env.AEE_STATE_DIR) : null;
  const removable = []; const kept = [];
  for (const name of readdirSync(root).sort()) {
    const p = path.join(root, name); const s = lstatSync(p);
    const reason = !NAME.test(name) ? 'name' : s.isSymbolicLink() || !s.isDirectory() ? 'not-directory'
      : uid !== undefined && s.uid !== uid ? 'owner' : explicit && (explicit === p || explicit.startsWith(p + path.sep)) ? 'current-state-dir'
      : now - newest(p) < minutes * 60000 ? 'recent' : null;
    (reason ? kept : removable).push(reason ? { name, reason } : name);
  }
  return { root, removable, kept };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const options = parse(process.argv.slice(2));
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const result = plan({ repo, minutes: options.minutes });
  if (options.yes) for (const name of result.removable) rmSync(path.join(result.root, name), { recursive: true });
  console.log(JSON.stringify({ ...result, mode: options.yes ? 'removed' : 'dry-run' }, null, 1));
}
