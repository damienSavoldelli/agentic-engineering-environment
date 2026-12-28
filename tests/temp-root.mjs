// Canonical per-suite temporary root with validated, explicitly scoped cleanup
// (pattern established in INT-09C.1). Only the exact directory created here is removed.
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** @param {string} prefix e.g. 'aee-int09c2-' */
export function createTempRoot(prefix) {
  if (!/^aee-[a-z0-9-]+-$/.test(prefix)) throw new Error('Unexpected fixture prefix');
  const parent = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(parent, prefix)));
  const cleanup = () => {
    const stat = lstatSync(root, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isSymbolicLink() || !stat.isDirectory() || dirname(root) !== parent || !basename(root).startsWith(prefix) ||
        basename(root).length !== prefix.length + 6 || realpathSync(root) !== root) {
      throw new Error('Refusing to clean unexpected fixture root');
    }
    rmSync(root, { recursive: true });
  };
  return { root, cleanup };
}
