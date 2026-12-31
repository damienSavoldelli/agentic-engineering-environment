#!/usr/bin/env node
// INT-09Z-FIN-P1b: deterministic, safe cleanup of the private test state roots (`.aee/test-state/run-*`) that test
// processes create when no AEE_STATE_DIR is set (integrations/harnesses/trusted-exec.js testStateRoot). Maintainer
// tool, source archive only. Dry run by default; `--yes` deletes. Only direct children of the repository's own
// `.aee/test-state` named `run-XXXXXX`, real directories (never symbolic links), owned by the current user, whose
// newest entry is older than the minimum age (active runs kept) and that are not the current AEE_STATE_DIR (compared
// by canonical real path, so a symbolic-link alias is recognized). When in doubt nothing is deleted: any inspection
// error keeps the entry, and deletion re-verifies identity (dev:ino) and age, then moves the directory aside
// atomically and re-verifies identity and age again before removing it (otherwise it is put back, never replacing
// anything created meanwhile at the original name).
// Usage: node scripts/clean-test-state.mjs [--older-than-minutes N (default 120)] [--yes]
import { lstatSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = /^run-[A-Za-z0-9]{6}$/;
const real = p => realpathSync.native(p);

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

/** Canonical real path of an absolute path, through its nearest existing ancestor; null when undecidable. */
function canonical(p) {
  if (!p || !path.isAbsolute(p)) return null;
  let current = path.resolve(p); const rest = [];
  for (;;) {
    try { return path.join(real(current), ...rest.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT') return null;
      const parent = path.dirname(current); if (parent === current) return null;
      rest.push(path.basename(current)); current = parent;
    }
  }
}

const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);

export function plan({ repo, minutes, now = Date.now(), env = process.env, uid = process.getuid?.() }) {
  const aee = path.join(repo, '.aee'); const base = path.join(aee, 'test-state');
  for (const p of [aee, base]) {
    const s = lstatSync(p, { throwIfNoEntry: false });
    if (!s) return { root: base, removable: [], kept: [], identities: {} };
    if (s.isSymbolicLink() || !s.isDirectory()) throw new Error(`refusing: ${p} is not a real directory`);
  }
  const root = real(base);
  if (root !== path.join(real(repo), '.aee', 'test-state')) throw new Error('refusing: test state root resolves outside the repository');
  // An explicit but undecidable AEE_STATE_DIR makes every entry doubtful.
  const explicit = env.AEE_STATE_DIR === undefined || env.AEE_STATE_DIR === '' ? undefined : canonical(env.AEE_STATE_DIR);
  const removable = []; const kept = []; const identities = {};
  for (const name of readdirSync(root).sort()) {
    const p = path.join(root, name);
    let reason = null; let s;
    try {
      s = lstatSync(p);
      reason = !NAME.test(name) ? 'name' : s.isSymbolicLink() || !s.isDirectory() ? 'not-directory'
        : uid !== undefined && s.uid !== uid ? 'owner' : explicit === null ? 'state-dir-undecidable'
        : explicit && (inside(explicit, p) || inside(p, explicit)) ? 'current-state-dir'
        : now - newest(p) < minutes * 60000 ? 'recent' : null;
    } catch { reason = 'uncertain'; }
    if (reason) kept.push({ name, reason });
    else { removable.push(name); identities[name] = `${s.dev}:${s.ino}`; }
  }
  return { root, removable, kept, identities };
}

/** Deletes the planned entries, re-verifying each one; anything that changed is kept and reported. */
export function remove(planned, { minutes, now = Date.now(), beforeRemove, afterMove } = {}) {
  const removed = []; const skipped = [];
  for (const name of planned.removable) {
    const p = path.join(planned.root, name);
    try {
      beforeRemove?.(name);  // test seam: concurrent change between plan and deletion
      const s = lstatSync(p, { throwIfNoEntry: false });
      if (!s || s.isSymbolicLink() || !s.isDirectory() || `${s.dev}:${s.ino}` !== planned.identities[name]) { skipped.push({ name, reason: 'changed' }); continue; }
      if (now - newest(p) < minutes * 60000) { skipped.push({ name, reason: 'recent' }); continue; }
      const aside = path.join(planned.root, `.removing-${name}-${randomBytes(4).toString('hex')}`);
      renameSync(p, aside);
      afterMove?.(name, aside);  // test seam: concurrent change right after the move
      // INT-09Z-FIN-P1c: identity and age are both re-verified on the moved tree; any doubt puts it back.
      const moved = lstatSync(aside);
      const reason = `${moved.dev}:${moved.ino}` !== planned.identities[name] ? 'changed' : Date.now() - newest(aside) < minutes * 60000 ? 'recent' : null;
      if (reason) {
        // Put back only into a free name: never replace something created at the original name meanwhile.
        if (lstatSync(p, { throwIfNoEntry: false })) skipped.push({ name, reason, keptAside: path.basename(aside) });
        else { renameSync(aside, p); skipped.push({ name, reason }); }
        continue;
      }
      rmSync(aside, { recursive: true });
      removed.push(name);
    } catch (error) { skipped.push({ name, reason: 'error', message: String(error.message).slice(0, 200) }); }
  }
  return { removed, skipped };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const options = parse(process.argv.slice(2));
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const planned = plan({ repo, minutes: options.minutes });
  const { identities, ...report } = planned;
  const result = options.yes ? { ...report, ...remove(planned, { minutes: options.minutes }), mode: 'removed' } : { ...report, mode: 'dry-run' };
  console.log(JSON.stringify(result, null, 1));
}
