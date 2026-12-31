// INT-09Z-FIN-P2 (Z-24): one shared scope decision for project services. A sidecar is global when it carries the
// global-scope marker (canonical `harness install`, INT-09C.6D2) or when it is a legacy global sidecar: created by
// `--global-harness` (rc.1 persists no scope), identified only when ROOT is the harness's native configuration home
// (claude-code: CLAUDE_CONFIG_DIR or ~/.claude; codex: CODEX_HOME or ~/.codex, compared by real path), ROOT/.aee is a
// managed sidecar for that harness. Mixed project state is ambiguous and remains protected;
// it is never evidence of project identity. Content alone never establishes scope.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const GLOBAL_MARKER_FILE = 'global-scope.json';
export const PROJECT_STATE = Object.freeze(['registrations.json', 'transactions', 'lock', 'rules', 'retention.json', 'pins.json']);

/** Native configuration home of a global harness, or null. @param {string} harness @param {NodeJS.ProcessEnv} [env] */
export function nativeHome(harness, env = process.env) {
  const [variable, dir] = harness === 'claude-code' ? ['CLAUDE_CONFIG_DIR', '.claude'] : harness === 'codex' ? ['CODEX_HOME', '.codex'] : [];
  if (!variable) return null;
  const configured = env[variable];
  if (configured) return isAbsolute(configured) ? configured : null;
  return join(homedir(), dir);
}

const real = p => { try { return realpathSync.native(p); } catch { return null; } };
const isFile = p => { const s = lstatSync(p, { throwIfNoEntry: false }); return !!s && s.isFile() && !s.isSymbolicLink(); };

/**
 * Legacy global sidecar classification (no marker). Never throws.
 * @param {string} base ROOT holding `.aee` @param {NodeJS.ProcessEnv} [env]
 * @returns {{ harness: string, home: string, projectState?: string[] } | null}
 */
export function legacyGlobalSidecar(base, env = process.env) {
  try {
    const home = join(base, '.aee');
    if (lstatSync(join(home, GLOBAL_MARKER_FILE), { throwIfNoEntry: false })) return null;
    if (!isFile(join(home, 'manifest.json')) || !isFile(join(home, 'config.json'))) return null;
    const harness = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))?.harness;
    const native = typeof harness === 'string' ? nativeHome(harness, env) : null;
    const root = real(base);
    if (!native || !root || real(native) !== root) return null;
    const projectState = PROJECT_STATE.filter(name => lstatSync(join(home, name), { throwIfNoEntry: false }));
    return { harness, home: root, ...(projectState.length ? { projectState } : {}) };
  } catch { return null; }
}

/**
 * True when ROOT/.aee is a global harness sidecar (marked or legacy). Marker access errors propagate, as before.
 * @param {string} base @param {NodeJS.ProcessEnv} [env]
 */
export function isGlobalSidecar(base, env = process.env) {
  if (lstatSync(join(base, '.aee', GLOBAL_MARKER_FILE), { throwIfNoEntry: false })) return true;
  return legacyGlobalSidecar(base, env) !== null;
}
