// @ts-check
// INT-09C.1 read-only project and configuration application services.
// Deterministic: explicit absolute paths only, no environment or home-directory
// lookup, no writes, prompts, child processes or provider contact. Results are
// structured data; presentation, gates and exit codes belong to the CLI adapter (D0).
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONFIG_KEYS, DEFAULT_CONFIG, inspectInstallation, safePath, sha256, validateConfig,
} from './installation.mjs';

/** @typedef {import('./installation.mjs').Diagnostic} Diagnostic */
/** @typedef {import('./installation.mjs').Installation} Installation */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const HARNESSES = Object.freeze(['codex', 'claude-code']);
export const LEDGER = 'registrations.json';
export const OVERRIDE_SOURCES = Object.freeze(['command-line', 'environment']);
const PRECEDENCE = ['command-line', 'environment', 'project', 'default'];
const ROLES = ['explorer', 'executor', 'validator', 'reviewer'];
const PROFILE_SOURCE = role => `integrations/harnesses/claude-code/profiles/${role}.md`;
export const HOOK_ID = 'claude-code:hook:mission-admission';
const HOOK_MATCHER = 'Agent|Task';
// Exact documented command (integrations/harnesses/claude-code/README.md); any other
// command naming mission.mjs is a collision, never adoptable.
export const HOOK_COMMANDS = Object.freeze([
  'node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook --dir "$CLAUDE_PROJECT_DIR"/.aee/native/current',
]);

/** @param {string} path */
function lstat(path) {
  try { return lstatSync(path); } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
    throw error;
  }
}

/** @param {unknown} value */
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** Canonical JSON (sorted keys) so entry fingerprints ignore formatting. @param {unknown} value @returns {string} */
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (object(value)) {
    const record = /** @type {Record<string, unknown>} */ (value);
    return '{' + Object.keys(record).sort().map(k => JSON.stringify(k) + ':' + canonical(record[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/**
 * Validates an explicit project directory.
 * @param {unknown} directory
 * @returns {{ ok: true, path: string } | { ok: false, error: Diagnostic }}
 */
function projectDirectory(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) return { ok: false, error: { code: 'directory-not-absolute', message: 'An explicit absolute project directory is required' } };
  const path = resolve(directory);
  const stat = lstat(path);
  if (!stat) return { ok: false, error: { code: 'directory-missing', message: 'Project directory does not exist' } };
  if (stat.isSymbolicLink()) return { ok: false, error: { code: 'directory-symlink', message: 'Symlinked project root refused' } };
  if (!stat.isDirectory()) return { ok: false, error: { code: 'directory-not-directory', message: 'Project path is not a directory' } };
  return { ok: true, path };
}

/**
 * Inspects explicitly supplied harness roots (never the user's home implicitly).
 * @param {{ harness: string, root: string }[]} roots
 */
export function discoverHarnessInstallations(roots = []) {
  const counts = new Map();
  for (const { harness } of roots) counts.set(harness, (counts.get(harness) || 0) + 1);
  return roots.map(({ harness, root }) => {
    /** @type {Diagnostic[]} */
    const errors = [];
    if (!HARNESSES.includes(harness)) errors.push({ code: 'harness-unsupported', message: 'Unsupported harness' });
    if (typeof root !== 'string' || !isAbsolute(root)) errors.push({ code: 'root-not-absolute', message: 'Harness root must be absolute' });
    if (counts.get(harness) > 1) errors.push({ code: 'ambiguous-harness-root', message: 'Several roots supplied for one harness' });
    if (errors.length) return { harness, root, status: errors.some(e => e.code === 'ambiguous-harness-root') ? 'ambiguous' : 'invalid', installation: null, errors };
    const stat = lstat(root);
    if (stat?.isSymbolicLink()) return { harness, root, status: 'invalid', installation: null, errors: [{ code: 'root-symlink', message: 'Symlinked installation root refused' }] };
    const installation = inspectInstallation(join(resolve(root), '.aee'));
    if (installation.status === 'installed' && installation.config && installation.config.harness !== harness) {
      return { harness, root, status: 'invalid', installation, errors: [{ code: 'harness-mismatch', message: 'Global harness mismatch; use the matching root and scope' }] };
    }
    return { harness, root, status: installation.status, installation, errors: installation.errors };
  });
}

/**
 * Reads the AEE ownership ledger (`.aee/registrations.json`) without repair.
 * @param {string} home
 * @returns {{ status: 'absent'|'valid'|'invalid', fingerprint: string, entries: Record<string, { path: string, fingerprint: string }>, error?: Diagnostic }}
 */
export function readLedger(home) {
  try {
    const path = safePath(home, LEDGER);
    const stat = lstat(path);
    if (!stat) return { status: 'absent', fingerprint: 'absent', entries: {} };
    if (!stat.isFile()) return { status: 'invalid', fingerprint: 'invalid', entries: {}, error: { code: 'ledger-invalid', message: 'Registration ledger is not a file' } };
    const bytes = readFileSync(path);
    const fingerprint = sha256(bytes);
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); } catch { value = null; }
    const valid = object(value) && Object.keys(value).sort().join() === 'entries,schemaVersion' && value.schemaVersion === 1 && object(value.entries) &&
      Object.values(value.entries).every(e => object(e) && Object.keys(e).sort().join() === 'fingerprint,path' &&
        typeof e.path === 'string' && typeof e.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(e.fingerprint));
    if (!valid) return { status: 'invalid', fingerprint, entries: {}, error: { code: 'ledger-invalid', message: 'Invalid registration ledger' } };
    return { status: 'valid', fingerprint, entries: value.entries };
  } catch (error) {
    return { status: 'invalid', fingerprint: 'invalid', entries: {}, error: { code: 'ledger-invalid', message: /** @type {Error} */ (error).message } };
  }
}

/**
 * Reads a JSON settings file inside the project; never repairs.
 * @param {string} directory @param {string} name
 */
export function readSettings(directory, name) {
  const path = safePath(directory, name);
  const stat = lstat(path);
  if (!stat) return { status: 'absent', value: null };
  if (!stat.isFile()) return { status: 'invalid', value: null };
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return object(value) ? { status: 'valid', value } : { status: 'invalid', value: null };
  } catch { return { status: 'invalid', value: null }; }
}

/**
 * Per-entry fingerprint of one hook within its matcher group (formatting-independent).
 * @param {unknown} matcher @param {unknown} hook
 */
export const hookFingerprint = (matcher, hook) => sha256(canonical({ matcher: matcher ?? null, hook }));
export const HOOK_MATCHER_VALUE = HOOK_MATCHER;

/**
 * Finds AEE mission-admission hook candidates in a Claude settings object.
 * @param {Record<string, any>} settings
 */
export function hookCandidates(settings) {
  const found = [];
  let foreign = 0;
  const groups = object(settings.hooks) && Array.isArray(settings.hooks.PreToolUse) ? settings.hooks.PreToolUse : [];
  groups.forEach((group, g) => {
    const hooks = object(group) && Array.isArray(group.hooks) ? group.hooks : [];
    hooks.forEach((hook, h) => {
      const command = object(hook) && typeof hook.command === 'string' ? hook.command : '';
      if (!/mission\.mjs/.test(command)) { foreign += 1; return; }
      const compatible = group.matcher === HOOK_MATCHER && hook.type === 'command' &&
        Object.keys(hook).every(k => ['type', 'command', 'timeout'].includes(k)) && HOOK_COMMANDS.includes(command);
      found.push({ location: `hooks.PreToolUse[${g}].hooks[${h}]`, group: g, index: h, compatible, fingerprint: hookFingerprint(group.matcher, hook) });
    });
  });
  return { found, foreign };
}

/**
 * @typedef {{
 *   id: string, harness: string, kind: 'agent-profile'|'hook', path: string, location?: string,
 *   status: 'absent'|'aee-unrecorded'|'collision'|'owned'|'drifted'|'missing'|'duplicate'|'invalid',
 *   fingerprint: string|null, recorded: string|null, adoptable: boolean,
 * }} RegistrationEntry
 */

/**
 * Recognizes project-scope native registrations AEE can own (Claude Code agent
 * profiles and the mission-admission hook), compares them with the ownership ledger
 * and reports drift per managed entry. Presence never implies the entry is active.
 * Foreign entries are counted, never echoed (their content may be private).
 * @param {{ directory: string }} input
 */
export function inspectRegistrations({ directory }) {
  const dir = projectDirectory(directory);
  if (!dir.ok) return { status: 'invalid', entries: [], foreign: null, ledger: null, diagnostics: [dir.error] };
  const home = join(dir.path, '.aee');
  const installation = inspectInstallation(home);
  const ledger = installation.status === 'installed' || installation.status === 'uninstalled' ? readLedger(home) : { status: 'absent', fingerprint: 'absent', entries: {} };
  /** @type {Diagnostic[]} */
  const diagnostics = [];
  if (ledger.error) diagnostics.push(ledger.error);
  /** @type {RegistrationEntry[]} */
  const entries = [];
  const record = (/** @type {Omit<RegistrationEntry, 'status'|'recorded'|'adoptable'>} */ entry, /** @type {{ compatible: boolean, fingerprint: string }[]} */ candidates, /** @type {boolean} */ containerInvalid) => {
    const recorded = ledger.entries[entry.id]?.fingerprint ?? null;
    /** @type {RegistrationEntry['status']} */
    let status;
    if (ledger.status === 'invalid' || containerInvalid) status = 'invalid';
    else if (candidates.length > 1) status = 'duplicate';
    else if (!candidates.length) status = recorded ? 'missing' : 'absent';
    else if (recorded) status = candidates[0].fingerprint === recorded ? 'owned' : 'drifted';
    else status = candidates[0].compatible ? 'aee-unrecorded' : 'collision';
    const fingerprint = candidates.length === 1 && status !== 'invalid' ? candidates[0].fingerprint : null;
    entries.push({ ...entry, status, fingerprint, recorded, adoptable: status === 'aee-unrecorded' && installation.status === 'installed' });
  };

  // Agent profiles: compatible only when byte-identical to a known AEE profile
  // (this distribution or the project's intact installed kit copy).
  const agentsDir = join(dir.path, '.claude/agents');
  let agentsInvalid = false;
  let foreignProfiles = 0;
  try {
    const stat = lstat(agentsDir);
    if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) agentsInvalid = true;
    else if (stat) {
      safePath(dir.path, '.claude/agents');
      foreignProfiles = readdirSync(agentsDir).filter(n => !ROLES.some(r => n === `aee-${r}.md`)).length;
    }
  } catch { agentsInvalid = true; }
  for (const role of ROLES) {
    const rel = `.claude/agents/aee-${role}.md`;
    const known = new Set([sha256(readFileSync(join(ROOT, PROFILE_SOURCE(role))))]);
    const kitCopy = installation.entries.find(e => e.name === 'kit/' + PROFILE_SOURCE(role));
    if (kitCopy?.status === 'unchanged') known.add(sha256(readFileSync(join(home, kitCopy.name))));
    /** @type {{ compatible: boolean, fingerprint: string }[]} */
    let candidates = [];
    let invalid = agentsInvalid;
    if (!invalid) {
      try {
        const path = safePath(dir.path, rel);
        const stat = lstat(path);
        if (stat && !stat.isFile()) invalid = true;
        else if (stat) { const fp = sha256(readFileSync(path)); candidates = [{ compatible: known.has(fp), fingerprint: fp }]; }
      } catch { invalid = true; }
    }
    record({ id: `claude-code:agent-profile:aee-${role}`, harness: 'claude-code', kind: 'agent-profile', path: rel, fingerprint: null }, candidates, invalid);
  }

  // Mission-admission hook: documented location is the untracked settings.local.json.
  let foreignHooks = 0;
  let local;
  try { local = readSettings(dir.path, '.claude/settings.local.json'); } catch { local = { status: 'invalid', value: null }; }
  const localHooks = local.status === 'valid' ? hookCandidates(/** @type {Record<string, any>} */ (local.value)) : { found: [], foreign: 0 };
  foreignHooks += localHooks.foreign;
  record({ id: HOOK_ID, harness: 'claude-code', kind: 'hook', path: '.claude/settings.local.json', fingerprint: null,
    ...(localHooks.found.length === 1 ? { location: localHooks.found[0].location } : {}) }, localHooks.found, local.status === 'invalid');
  if (local.status === 'invalid') diagnostics.push({ code: 'settings-invalid', message: 'Claude settings.local.json is unreadable or invalid; not repaired', path: '.claude/settings.local.json' });
  try {
    const shared = readSettings(dir.path, '.claude/settings.json');
    if (shared.status === 'invalid') diagnostics.push({ code: 'settings-invalid', message: 'Claude settings.json is unreadable or invalid; not repaired', path: '.claude/settings.json' });
    if (shared.status === 'valid') {
      const sharedHooks = hookCandidates(/** @type {Record<string, any>} */ (shared.value));
      foreignHooks += sharedHooks.foreign;
      if (sharedHooks.found.length) diagnostics.push({ code: 'hook-in-shared-settings', message: 'Mission hook found in shared settings.json; not adoptable (documented location is settings.local.json)', path: '.claude/settings.json' });
    }
  } catch { diagnostics.push({ code: 'settings-invalid', message: 'Claude settings.json path refused', path: '.claude/settings.json' }); }

  for (const id of Object.keys(ledger.entries)) {
    if (!entries.some(e => e.id === id)) diagnostics.push({ code: 'ledger-unknown-entry', message: 'Ledger records an unsupported registration: ' + id });
  }
  const status = ledger.status === 'invalid' || diagnostics.some(d => d.code === 'ledger-unknown-entry') ? 'invalid' : 'ok';
  return { status, installation: installation.status, ledger: { status: ledger.status, fingerprint: ledger.fingerprint }, entries,
    foreign: { agentProfiles: foreignProfiles, hooks: foreignHooks }, diagnostics };
}

/**
 * Deterministic project discovery. The project root is the explicit directory
 * (rc.1 semantics: no implicit walk-up); enclosing installations are reported.
 * @param {{ directory: string, harnessRoots?: { harness: string, root: string }[] }} input
 */
export function discoverProject({ directory, harnessRoots = [] }) {
  const dir = projectDirectory(directory);
  const harnesses = discoverHarnessInstallations(harnessRoots);
  if (!dir.ok) return { status: 'invalid', directory, installation: null, markers: null, enclosing: [], harnesses, registrations: null, diagnostics: [dir.error] };
  /** @type {Diagnostic[]} */
  const diagnostics = [];
  const enclosing = [];
  for (let child = dir.path, parent = dirname(child); parent !== child; child = parent, parent = dirname(parent)) {
    if (lstat(join(parent, '.aee/manifest.json'))?.isFile()) enclosing.push(parent);
  }
  if (enclosing.length) diagnostics.push({ code: 'nested-installation', message: 'Project lies inside another AEE installation; the explicit directory is used' });
  const installation = inspectInstallation(join(dir.path, '.aee'));
  const registrations = inspectRegistrations({ directory: dir.path });
  const markers = { git: !!lstat(join(dir.path, '.git')), aee: installation.status !== 'absent', claude: !!lstat(join(dir.path, '.claude')), codex: !!lstat(join(dir.path, '.codex')) };
  const status = installation.status === 'invalid' || installation.status === 'unmanaged' ? 'invalid' : 'ok';
  return { status, directory: dir.path, installation, markers, enclosing, harnesses, registrations, diagnostics: [...diagnostics, ...installation.errors] };
}

/**
 * Resolves effective project configuration with per-key provenance.
 * Precedence: command-line > environment > project > default (cli-contract §3.3).
 * Harness (global) sidecar configurations are reported per root; they configure
 * harness resources and do not feed project values. Invalid or ambiguous input
 * yields no effective value (no fallback).
 * @param {{ directory: string, overrides?: { source: string, key: string, value: unknown }[], harnessRoots?: { harness: string, root: string }[] }} input
 */
export function resolveConfiguration({ directory, overrides = [], harnessRoots = [] }) {
  const global = discoverHarnessInstallations(harnessRoots).map(h => ({ harness: h.harness, root: h.root, status: h.status,
    config: h.installation?.config ?? null, source: h.installation?.config ? join(h.root, '.aee/config.json') : null, errors: h.errors }));
  const dir = projectDirectory(directory);
  if (!dir.ok) return { status: 'invalid', effective: null, scopes: { global, project: null }, errors: [dir.error] };
  const installation = inspectInstallation(join(dir.path, '.aee'));
  /** @type {Diagnostic[]} */
  const errors = [];
  if (installation.status === 'invalid' || installation.status === 'unmanaged') errors.push(...installation.errors);
  /** @type {Map<string, { source: string, value: unknown }>} */
  const given = new Map();
  for (const item of overrides) {
    if (!object(item) || !OVERRIDE_SOURCES.includes(item.source)) { errors.push({ code: 'override-source', message: 'Unsupported override source' }); continue; }
    if (!CONFIG_KEYS.includes(item.key) || item.key === 'schemaVersion') { errors.push({ code: 'override-key', message: 'Unsupported configuration key: ' + String(item.key) }); continue; }
    const slot = item.source + ':' + item.key;
    const prior = given.get(slot);
    if (prior && canonical(prior.value) !== canonical(item.value)) errors.push({ code: 'ambiguous-override', message: `Conflicting ${item.source} values for ${item.key}` });
    given.set(slot, { source: item.source, value: item.value });
  }
  if (installation.status === 'installed' && !installation.config) {
    errors.push({ code: 'config-unavailable', message: 'Installed project configuration is missing or unreadable; no fallback to defaults' });
  }
  const projectConfig = installation.status === 'installed' ? installation.config : null;
  const project = { status: installation.status, source: projectConfig ? join(dir.path, '.aee/config.json') : null,
    drifted: installation.drifted.includes('config.json'), config: projectConfig };
  if (errors.length) {
    return { status: errors.some(e => e.code === 'ambiguous-override') ? 'ambiguous' : 'invalid', effective: null, scopes: { global, project }, errors };
  }
  /** @type {Record<string, { value: unknown, source: string, overridden: { source: string, value: unknown }[] }>} */
  const effective = {};
  for (const key of CONFIG_KEYS.filter(k => k !== 'schemaVersion')) {
    const layers = [];
    for (const source of PRECEDENCE) {
      if (source === 'default') layers.push({ source, value: key === 'dependencies' ? 'none' : DEFAULT_CONFIG[/** @type {keyof typeof DEFAULT_CONFIG} */ (key)] });
      else if (source === 'project') { if (projectConfig && Object.hasOwn(projectConfig, key)) layers.push({ source, value: projectConfig[key] }); }
      else if (given.has(source + ':' + key)) layers.push(/** @type {{ source: string, value: unknown }} */ (given.get(source + ':' + key)));
    }
    effective[key] = { value: layers[0].value, source: layers[0].source, overridden: layers.slice(1) };
  }
  const flat = Object.fromEntries([['schemaVersion', 1], ...Object.entries(effective).map(([k, v]) => [k, v.value])]);
  const invalid = validateConfig(flat);
  if (invalid.length) return { status: 'invalid', effective: null, scopes: { global, project }, errors: invalid };
  /** @type {Diagnostic[]} */
  const warnings = [];
  if (project.drifted) warnings.push({ code: 'config-drift', message: 'Project config.json differs from its managed hash; update/apply operations will refuse' });
  if (installation.status !== 'installed') warnings.push({ code: 'not-installed', message: 'No installed project configuration; defaults apply' });
  return { status: project.drifted ? 'drifted' : 'ok', effective, scopes: { global, project }, errors: [], warnings };
}

/**
 * Prepares and validates a configuration change without applying it. The plan
 * carries the exact preconditions an apply step must re-verify.
 * @param {{ directory: string, changes: Record<string, unknown> }} input
 */
export function planConfigChange({ directory, changes }) {
  const dir = projectDirectory(directory);
  if (!dir.ok) return { status: 'refused', errors: [dir.error] };
  const home = join(dir.path, '.aee');
  const installation = inspectInstallation(home);
  if (installation.status !== 'installed') {
    return { status: 'refused', errors: installation.errors.length ? installation.errors : [{ code: 'not-installed', message: 'Configuration changes require an installed project' }] };
  }
  if (installation.drifted.length) return { status: 'refused', errors: [{ code: 'managed-drift', message: 'Managed files changed: ' + installation.drifted.join(', ') }] };
  if (!object(changes) || !Object.keys(changes).length) return { status: 'refused', errors: [{ code: 'changes-empty', message: 'No configuration change supplied' }] };
  const unknown = Object.keys(changes).filter(k => !CONFIG_KEYS.includes(k) || k === 'schemaVersion');
  if (unknown.length) return { status: 'refused', errors: [{ code: 'config-key', message: 'Unsupported configuration key: ' + unknown.join(', ') }] };
  const before = /** @type {Record<string, unknown>} */ (installation.config);
  const after = { ...before, ...changes };
  const errors = validateConfig(after);
  if (errors.length) return { status: 'refused', errors };
  const diff = Object.keys(changes).sort().filter(k => canonical(before[k]) !== canonical(after[k]))
    .map(key => ({ key, before: Object.hasOwn(before, key) ? before[key] : null, after: after[key] }));
  const precondition = { installation: installation.fingerprint, config: sha256(readFileSync(safePath(home, 'config.json'))) };
  return { status: diff.length ? 'ready' : 'unchanged', before, after, diff, precondition, errors: [] };
}

/**
 * Plans explicit project registration (rc.1 project sidecar install). Collision
 * with an unmanaged `.aee`, managed drift or invalid state refuses.
 * INT-09Z-FIN-P2b: `isGlobal` is the caller-supplied scope predicate (callers pass scope.isGlobalSidecar, which
 * recognizes legacy global sidecars at a harness native home); this module stays environment-free (C1-08).
 * @param {{ directory: string, isGlobal?: (dir: string) => boolean }} input
 */
export function planProjectRegistration({ directory, isGlobal = dir => !!lstat(join(dir, '.aee', 'global-scope.json')) }) {
  const dir = projectDirectory(directory);
  if (!dir.ok) return { status: 'refused', action: null, precondition: null, errors: [dir.error] };
  const installation = inspectInstallation(join(dir.path, '.aee'));
  const version = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();
  const base = { directory: dir.path, precondition: installation.fingerprint, installed: installation.version, version };
  if (installation.status === 'unmanaged') return { ...base, status: 'refused', action: null, errors: [{ code: 'collision-unmanaged', message: 'Existing .aee is not managed by AEE; not taken over' }] };
  if (isGlobal(dir.path)) return { ...base, status: 'refused', action: null, errors: [{ code: 'global-sidecar', message: 'This directory holds a global harness sidecar; it is not a project' }] };
  if (installation.status === 'invalid') return { ...base, status: 'refused', action: null, errors: installation.errors };
  if (installation.drifted.length) return { ...base, status: 'refused', action: null, errors: [{ code: 'managed-drift', message: 'Managed files changed: ' + installation.drifted.join(', ') }] };
  if (installation.status === 'installed') {
    const warnings = installation.version === version ? [] : [{ code: 'version-skew', message: 'Installed resources differ from this program version; update is a separate operation' }];
    return { ...base, status: 'registered', action: null, errors: [], warnings };
  }
  return { ...base, status: 'ready', action: 'register', errors: [] };
}
