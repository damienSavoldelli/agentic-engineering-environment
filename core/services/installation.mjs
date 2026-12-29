// @ts-check
// Read-only inspection of AEE sidecars (`.aee/`) written by the rc.1 lifecycle
// (core/services/lifecycle.mjs since INT-09E.3, which reuses these rules). Mirrors its configuration schema and manifest validation so
// existing installations stay usable; never writes, prompts or spawns processes.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** rc.1 defaults: the single source, also used by the lifecycle (lifecycle.mjs DEFAULT). */
export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1, mode: 'direct', harness: 'both', methodology: 'none',
  telemetry: false, rtk: false, contextMode: false,
});
export const CONFIG_CHOICES = Object.freeze({
  mode: ['direct', 'native', 'programmatic'],
  harness: ['codex', 'claude-code', 'both'],
  methodology: ['none', 'aidd'],
  dependencies: ['none', 'paseo', 'effect', 'both'],
});
export const CONFIG_BOOLEANS = Object.freeze(['telemetry', 'rtk', 'contextMode']);
export const CONFIG_KEYS = Object.freeze([...Object.keys(DEFAULT_CONFIG), 'dependencies']);
const MANAGED_NAMES = ['config.json', '.gitignore', 'dependencies/package.json'];

/** @param {Buffer|string} data */
export const sha256 = data => createHash('sha256').update(data).digest('hex');

/**
 * @typedef {{ code: string, message: string, path?: string }} Diagnostic
 */

/**
 * Validates a configuration value with the rc.1 rules; the lifecycle refuses on the first error.
 * @param {unknown} value
 * @returns {Diagnostic[]} empty when valid
 */
/**
 * Configuration JSON with the rc.1 integer contract for `schemaVersion` (INT-09E.3.2, shared read/write since
 * INT-09E.6.1, E-15): Python refused `1.0`/`1e0` (`type(x) is not int`). The standard JSON.parse source-text
 * reviver exposes the number lexeme; a fraction or exponent keeps the lexeme string, so validation refuses it.
 * Manifests are not parsed here: rc.1 accepted `1.0` and `true` there (`!= 1`), which is preserved.
 * @param {string} text
 */
export function parseConfigText(text) {
  return JSON.parse(text, (key, value, context) => {
    const source = context?.source;
    return key === 'schemaVersion' && typeof value === 'number' && typeof source === 'string' && /[.eE]/.test(source) ? source : value;
  });
}

export function validateConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [{ code: 'config-shape', message: 'Configuration must be an object' }];
  const record = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(record).filter(k => k !== 'dependencies');
  const expected = Object.keys(DEFAULT_CONFIG);
  if (keys.length !== expected.length || !expected.every(k => keys.includes(k))) {
    return [{ code: 'config-keys', message: 'Configuration requires exactly: ' + expected.join(', ') }];
  }
  const errors = [];
  if (!Number.isInteger(record.schemaVersion) || record.schemaVersion !== 1) errors.push({ code: 'config-schema', message: 'Unsupported configuration schema' });
  for (const key of ['mode', 'harness', 'methodology']) {
    if (!CONFIG_CHOICES[/** @type {'mode'} */ (key)].includes(/** @type {string} */ (record[key]))) errors.push({ code: 'config-value', message: 'Invalid ' + key });
  }
  for (const key of CONFIG_BOOLEANS) if (typeof record[key] !== 'boolean') errors.push({ code: 'config-value', message: 'Expected boolean: ' + key });
  if (Object.hasOwn(record, 'dependencies') && !CONFIG_CHOICES.dependencies.includes(/** @type {string} */ (record.dependencies))) {
    errors.push({ code: 'config-value', message: 'Invalid dependencies selection' });
  }
  return errors;
}

/** @param {string} path */
function lstat(path) {
  try { return lstatSync(path); } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Port of the rc.1 `safe` (shared with lifecycle.mjs): relative, no `..`, no symlink between base and target,
 * resolution inside base. Returns the absolute path or throws.
 * @param {string} base
 * @param {string} name
 */
export function safePath(base, name) {
  // POSIX: backslash is an ordinary character (parity with Python pathlib).
  if (!name || isAbsolute(name) || name.split(sep === '\\' ? /[\\/]/ : '/').includes('..')) throw new Error('Unsafe managed path');
  const target = join(base, name);
  for (let part = target; part.length >= base.length; part = resolve(part, '..')) {
    if (lstat(part)?.isSymbolicLink()) throw new Error('Symlink refused: ' + name);
    if (part === base) break;
  }
  // An absent target cannot escape: no component between base and target is a link.
  // Comparing only existing targets keeps symlinked ancestors of base valid (Python parity).
  if (!lstat(target)) return target;
  const rel = relative(realpathSync(base), realpathSync(target));
  if (rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) throw new Error('Path escapes installation');
  return target;
}

/**
 * @typedef {{ name: string, status: 'unchanged'|'modified'|'missing' }} ManagedEntry
 * @typedef {{
 *   path: string,
 *   status: 'absent'|'installed'|'uninstalled'|'unmanaged'|'invalid',
 *   version: string|null,
 *   fingerprint: string,
 *   config: Record<string, unknown>|null,
 *   entries: ManagedEntry[],
 *   drifted: string[],
 *   errors: Diagnostic[],
 * }} Installation
 */

/**
 * Inspects one sidecar directory. `fingerprint` identifies the exact observed
 * state (manifest bytes or `absent`) and serves as a plan precondition.
 * @param {string} home absolute path of a `.aee` directory
 * @returns {Installation}
 */
export function inspectInstallation(home) {
  /** @type {Installation} */
  const result = { path: home, status: 'absent', version: null, fingerprint: 'absent', config: null, entries: [], drifted: [], errors: [] };
  const invalid = (/** @type {string} */ code, /** @type {string} */ message) => {
    result.status = 'invalid';
    result.errors.push({ code, message });
    return result;
  };
  try {
    const stat = lstat(home);
    if (!stat) return result;
    if (stat.isSymbolicLink()) return invalid('symlink', 'Installation symlink refused');
    if (!stat.isDirectory()) return invalid('not-directory', 'Installation path is not a directory');
    const marker = safePath(home, 'manifest.json');
    if (!lstat(marker)) {
      result.status = 'unmanaged';
      result.errors.push({ code: 'unmanaged', message: 'Existing .aee is not managed by AEE (no manifest)' });
      return result;
    }
    const bytes = readFileSync(marker);
    result.fingerprint = sha256(bytes);
    let manifest;
    try { manifest = JSON.parse(bytes.toString('utf8')); } catch { return invalid('manifest-json', 'Invalid installation manifest'); }
    const keys = manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? Object.keys(manifest).sort() : [];
    if (keys.join() !== 'files,schemaVersion,version' || !(manifest.schemaVersion === 1 || manifest.schemaVersion === true) || typeof manifest.version !== 'string' ||
        !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
      return invalid('manifest-shape', 'Invalid installation manifest');
    }
    for (const [name, digest] of Object.entries(manifest.files)) {
      if (!(MANAGED_NAMES.includes(name) || name.startsWith('kit/'))) return invalid('manifest-entry', 'Invalid managed file');
      safePath(home, name);
      if (typeof digest !== 'string' || digest.length !== 64) return invalid('manifest-hash', 'Invalid managed hash');
    }
    result.version = manifest.version;
    for (const [name, digest] of Object.entries(manifest.files).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const path = safePath(home, name);
      const info = lstat(path);
      /** @type {ManagedEntry['status']} */
      const status = !info?.isFile() ? 'missing' : sha256(readFileSync(path)) === digest ? 'unchanged' : 'modified';
      result.entries.push({ name, status });
      if (status !== 'unchanged') result.drifted.push(name);
    }
    if (manifest.version === 'absent') { result.status = 'uninstalled'; return result; }
    result.status = 'installed';
    if (!Object.hasOwn(manifest.files, 'config.json')) return invalid('config-missing', 'Installed manifest has no configuration');
    if (result.drifted.includes('config.json')) {
      result.errors.push({ code: 'config-drift', message: 'Managed config.json changed since installation' });
      if (!lstat(safePath(home, 'config.json'))?.isFile()) return result;
    }
    let value;
    try { value = parseConfigText(readFileSync(safePath(home, 'config.json'), 'utf8')); } catch { return invalid('config-json', 'Configuration is not valid JSON'); }
    const errors = validateConfig(value);
    if (errors.length) { result.status = 'invalid'; result.errors.push(...errors); return result; }
    result.config = value;
    return result;
  } catch (error) {
    return invalid('inspection', /** @type {Error} */ (error).message);
  }
}
