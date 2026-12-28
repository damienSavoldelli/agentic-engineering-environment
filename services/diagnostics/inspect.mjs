// @ts-check
// Read-only local evidence for status, doctor and permissions (INT-09D1).
// Reads a fixed, bounded set of files once; never writes, prompts, spawns processes or contacts a network.
// Secret-bearing configuration (e.g. settings `env`, MCP credentials) is never projected.
import { constants } from 'node:fs';
import { access, lstat, open } from 'node:fs/promises';
import path from 'node:path';

/** Optional dependency pins; mirrors core/services/lifecycle.mjs PINS (drift-tested; pure-import rule). */
export const PINS = Object.freeze({ paseo: { '@getpaseo/client': '0.22.4' }, effect: { effect: '4.2.2', '@effect/sql-sqlite-node': '4.2.2' } });
const SELECTION = { mode: ['direct', 'native', 'programmatic'], harness: ['codex', 'claude-code', 'both'], methodology: ['none', 'aidd'] };
const FLAGS = ['telemetry', 'rtk', 'contextMode'];
const DEPENDENCIES = ['none', 'paseo', 'effect', 'both'];
const CLAUDE_MODES = ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'dontAsk', 'auto'];
const CODEX_APPROVAL = ['untrusted', 'on-failure', 'on-request', 'never'];
const CODEX_SANDBOX = ['read-only', 'workspace-write', 'danger-full-access'];
const MAX_FILE = 1024 * 1024;
const MAX_RULES = 200;
export const MANAGED_SETTINGS = Object.freeze(['/Library/Application Support/ClaudeCode/managed-settings.json', '/etc/claude-code/managed-settings.json']);

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Open with O_NOFOLLOW (a symbolic link as the final component is refused, not followed) and check type
 * and size on the opened descriptor, so a file swapped after the check cannot bypass them. Parent
 * directories are resolved normally (e.g. a symlinked dotfiles directory).
 * @returns {Promise<{state: 'absent'|'present'|'symlink'|'unreadable'|'too-large'|'not-file', text?: string}>}
 */
export async function readBounded(file) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { state: 'absent' };
    if (e.code === 'ELOOP' || e.code === 'EMLINK') return { state: 'symlink' };
    return { state: 'unreadable' };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { state: 'not-file' };
    if (info.size > MAX_FILE) return { state: 'too-large' };
    const buffer = Buffer.alloc(MAX_FILE + 1);
    const { bytesRead } = await handle.read(buffer, 0, MAX_FILE + 1, 0);
    if (bytesRead > MAX_FILE) return { state: 'too-large' };
    return { state: 'present', text: buffer.subarray(0, bytesRead).toString('utf8') };
  } catch {
    return { state: 'unreadable' };
  } finally {
    await handle.close().catch(() => {});
  }
}

async function readJson(file) {
  const r = await readBounded(file);
  if (r.state !== 'present') return { state: r.state, value: null };
  try {
    return { state: 'present', value: JSON.parse(r.text ?? '') };
  } catch {
    return { state: 'invalid', value: null };
  }
}

/** PATH lookup without spawning. */
async function which(name, envPath) {
  for (const dir of String(envPath ?? '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, name);
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate;
  }
  return null;
}

const strings = list => (Array.isArray(list) ? list.filter(r => typeof r === 'string').slice(0, MAX_RULES).map(r => r.slice(0, 300)) : []);
const commandsOf = hooks => (Array.isArray(hooks) ? hooks.flatMap(h => (Array.isArray(h?.hooks) ? h.hooks : [])).map(h => (typeof h?.command === 'string' ? h.command : '')) : []);

/** Safe projection of one Claude Code settings file (no env, no MCP, no command strings). */
export function projectClaudeSettings(value) {
  if (!isObject(value)) return { valid: false };
  const p = isObject(value.permissions) ? value.permissions : {};
  const events = {};
  let aeeOwned = 0;
  let missionHook = false;
  if (isObject(value.hooks)) {
    for (const [event, list] of Object.entries(value.hooks)) {
      const cmds = commandsOf(list);
      events[event] = cmds.length;
      for (const c of cmds) {
        if (/[/\\]\.aee[/\\]|mission\.mjs|quota-snapshot\.mjs/.test(c)) aeeOwned++;
        if (/mission\.mjs['"]?\s+hook\b/.test(c)) missionHook = true;
      }
    }
  }
  const status = isObject(value.statusLine) ? value.statusLine : null;
  return {
    valid: true,
    defaultMode: p.defaultMode === undefined ? null : CLAUDE_MODES.includes(p.defaultMode) ? p.defaultMode : 'unrecognized',
    allow: strings(p.allow), ask: strings(p.ask), deny: strings(p.deny),
    additionalDirectories: Array.isArray(p.additionalDirectories) ? p.additionalDirectories.length : 0,
    disableAllHooks: typeof value.disableAllHooks === 'boolean' ? value.disableAllHooks : null,
    sandboxEnabled: isObject(value.sandbox) && typeof value.sandbox.enabled === 'boolean' ? value.sandbox.enabled : null,
    hooks: { events, aeeOwned, missionHook },
    statusLine: { configured: Boolean(status), aeeOwned: Boolean(status && typeof status.command === 'string' && /quota-snapshot\.mjs['"]?\s+claude-capture\b/.test(status.command)) },
  };
}

/** Top-level Codex settings by line scan (not a TOML parser); unrecognized values are never echoed. */
export function projectCodexConfig(text) {
  const top = [];
  let section = null;
  let trustedProjects = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) { section = header[1]; continue; }
    if (section === null) top.push(line);
    else if (/^projects\./.test(section) && /^trust_level\s*=\s*"trusted"$/.test(line)) trustedProjects++;
  }
  const value = key => {
    const m = top.map(l => new RegExp(`^${key}\\s*=\\s*"([^"]*)"$`).exec(l)).find(Boolean);
    return m ? m[1] : null;
  };
  const approval = value('approval_policy');
  const sandbox = value('sandbox_mode');
  return {
    approvalPolicy: approval === null ? null : CODEX_APPROVAL.includes(approval) ? approval : 'unrecognized',
    sandboxMode: sandbox === null ? null : CODEX_SANDBOX.includes(sandbox) ? sandbox : 'unrecognized',
    trustedProjects,
  };
}

/** AEE project/global sidecar state (same states as the facade, read-only). */
async function sidecar(base) {
  const home = path.join(base, '.aee');
  const info = await lstat(home).catch(() => null);
  if (!info) return { state: 'not-installed', version: null };
  if (info.isSymbolicLink()) return { state: 'symlink', version: null };
  if (!info.isDirectory()) return { state: 'invalid', version: null };
  const manifest = await readJson(path.join(home, 'manifest.json'));
  if (manifest.state === 'absent') return { state: 'unmanaged', version: null };
  const m = manifest.value;
  if (manifest.state !== 'present' || !isObject(m) || m.schemaVersion !== 1 || typeof m.version !== 'string' || !isObject(m.files)) return { state: 'invalid', version: null };
  return { state: m.version === 'absent' ? 'uninstalled' : 'installed', version: m.version === 'absent' ? null : m.version };
}

/** Validated projection of an AEE selection (config.json); invalid fields are reported, not echoed. */
export function projectSelection(value) {
  if (!isObject(value)) return { valid: false, problems: ['configuration is not an object'], selection: null };
  const problems = [];
  const keys = ['schemaVersion', ...Object.keys(SELECTION), ...FLAGS];
  const extra = Object.keys(value).filter(k => !keys.includes(k) && k !== 'dependencies');
  if (extra.length) problems.push(`unknown keys: ${extra.length}`);
  for (const k of keys) if (!Object.hasOwn(value, k)) problems.push(`missing ${k}`);
  if (value.schemaVersion !== 1) problems.push('unsupported schemaVersion');
  const selection = {};
  for (const [k, choices] of Object.entries(SELECTION)) {
    if (choices.includes(value[k])) selection[k] = value[k];
    else { selection[k] = null; problems.push(`invalid ${k}`); }
  }
  for (const k of FLAGS) {
    if (typeof value[k] === 'boolean') selection[k] = value[k];
    else { selection[k] = null; problems.push(`invalid ${k}`); }
  }
  const dep = value.dependencies ?? 'none';
  selection.dependencies = DEPENDENCIES.includes(dep) ? dep : null;
  if (selection.dependencies === null) problems.push('invalid dependencies');
  return { valid: problems.length === 0, problems, selection };
}

/**
 * Collect evidence once. All paths are explicit; nothing is resolved from user input beyond -C/--root.
 * @param {{ cwd: string, home: string, env?: Record<string, string|undefined>, kitRoot: string,
 *   managedPaths?: readonly string[], claudeRoot?: string|null, codexRoot?: string|null }} input
 */
export async function inspectEnvironment(input) {
  const env = input.env ?? {};
  const claudeRoot = input.claudeRoot ?? (env.CLAUDE_CONFIG_DIR || path.join(input.home, '.claude'));
  const codexRoot = input.codexRoot ?? (env.CODEX_HOME || path.join(input.home, '.codex'));
  const [python3, version, project, configJson] = await Promise.all([
    which('python3', env.PATH), readBounded(path.join(input.kitRoot, 'VERSION')), sidecar(input.cwd), readJson(path.join(input.cwd, '.aee', 'config.json')),
  ]);
  const config = project.state === 'installed' ? { state: configJson.state, ...(configJson.state === 'present' ? projectSelection(configJson.value) : { valid: false, problems: [`config.json ${configJson.state}`], selection: null }) } : { state: 'not-applicable', valid: false, problems: [], selection: null };
  const claudeFiles = [
    ...(input.managedPaths ?? MANAGED_SETTINGS).map(p => ({ scope: 'managed', path: p })),
    { scope: 'local', path: path.join(input.cwd, '.claude', 'settings.local.json') },
    { scope: 'project', path: path.join(input.cwd, '.claude', 'settings.json') },
    { scope: 'user', path: path.join(claudeRoot, 'settings.json') },
  ];
  const claudeScopes = await Promise.all(claudeFiles.map(async f => {
    const r = await readJson(f.path);
    const settings = r.state === 'present' ? projectClaudeSettings(r.value) : null;
    return { scope: f.scope, path: f.path, state: settings && !settings.valid ? 'invalid' : r.state, settings: settings?.valid ? settings : null };
  }));
  // Native Claude quota capture (default store of the AEE status line) and its activity record; read-only.
  const quotaStore = path.join(claudeRoot, 'aee-quota', 'claude.json');
  const [quotaSnapshot, quotaActivity] = await Promise.all([readJson(quotaStore), readJson(`${quotaStore}.activity`)]);
  const codexFile = path.join(codexRoot, 'config.toml');
  const codexText = await readBounded(codexFile);
  return {
    runtime: { node: process.versions.node, nodeMajor: Number(process.versions.node.split('.')[0]), python3 },
    kit: { root: input.kitRoot, version: version.state === 'present' ? (version.text ?? '').trim() : null },
    project: { directory: input.cwd, sidecar: project, config },
    claude: { root: claudeRoot, scopes: claudeScopes.filter(s => s.scope !== 'managed' || s.state !== 'absent'), globalSidecar: await sidecar(claudeRoot),
      quota: { store: quotaStore, state: quotaSnapshot.state, snapshot: quotaSnapshot.value, activity: quotaActivity.state === 'present' ? quotaActivity.value : null } },
    codex: { root: codexRoot, config: { path: codexFile, state: codexText.state, ...(codexText.state === 'present' ? projectCodexConfig(codexText.text) : { approvalPolicy: null, sandboxMode: null, trustedProjects: 0 }) }, globalSidecar: await sidecar(codexRoot) },
  };
}

/** Package metadata only (never imports optional packages). */
export async function inspectPins(sdkRoot) {
  const packages = {};
  for (const pins of Object.values(PINS)) {
    for (const [name, expected] of Object.entries(pins)) {
      const meta = await readJson(path.join(sdkRoot, 'node_modules', ...name.split('/'), 'package.json'));
      const v = isObject(meta.value) ? meta.value : {};
      packages[name] = { expected, installed: typeof v.version === 'string' ? v.version : null, matches: v.name === name && v.version === expected };
    }
  }
  return packages;
}

/** Whether an explicit executable is runnable (no spawn). */
export async function executable(file) {
  return access(file, constants.X_OK).then(() => true, () => false);
}
