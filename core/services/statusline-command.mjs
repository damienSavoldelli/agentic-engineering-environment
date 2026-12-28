// @ts-check
// Status line command helpers shared by the status line service and the lifecycles (INT-09E.5). Read-only:
// never writes, never follows a symbolic link, never throws.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const CAPTURE_MODE = 'claude-capture';

/** Script path registered in an AEE status line command (`node script claude-capture --store S`), or null. */
export function registeredScript(command) {
  if (typeof command !== 'string') return null;
  const tokens = [];
  let current = '', quote = null, started = false;
  for (const c of command) {
    if (quote) { if (c === quote) quote = null; else current += c; continue; }
    if (c === "'" || c === '"') { quote = c; started = true; continue; }
    if (/\s/.test(c)) { if (started) { tokens.push(current); current = ''; started = false; } continue; }
    current += c; started = true;
  }
  if (quote) return null;
  if (started) tokens.push(current);
  return tokens[2] === CAPTURE_MODE ? tokens[1] : null;
}

const readRegular = path => {
  try {
    const entry = lstatSync(path);
    if (!entry.isFile()) return null;
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
};

/**
 * Capture scripts the Claude status line of `claudeDir` may run: the AEE-recorded installation and the live
 * `settings.json` value, both checked (either one being active protects the script). Real paths when they exist.
 * @param {string} claudeDir
 */
export function activeCaptureScripts(claudeDir) {
  const state = readRegular(join(claudeDir, 'aee-quota', 'state.json'));
  const settings = readRegular(join(claudeDir, 'settings.json'));
  return [registeredScript(state?.installed?.command), registeredScript(settings?.statusLine?.command)]
    .filter(Boolean).map(p => realOrResolved(/** @type {string} */ (p)));
}

/** Real path of `p` when it exists, otherwise its absolute form (comparison key for capture scripts). */
export function realOrResolved(p) {
  try { return realpathSync(p); } catch { return resolve(p); }
}
