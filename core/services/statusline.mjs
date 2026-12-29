// @ts-check
// Claude Code quota status line configuration (INT-09E.3.2): the single implementation of the service
// formerly in scripts/claude_quota.py. It changes exactly one native setting (`statusLine`) after explicit
// consent, keeps a private backup and restoration state, and never reads credentials, transcripts or other
// settings values beyond detection. Presentation and prompts live in scripts/statusline.mjs.
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync,
  writeSync, existsSync, accessSync, constants, fchmodSync, readSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { pyDumps } from './lifecycle.mjs';
import { registeredNode, registeredScript } from './statusline-command.mjs';

export { registeredScript };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const FALLBACK_SCRIPT = join(ROOT, 'scripts/quota-snapshot.mjs');
/**
 * INT-09E.5/6.1 (E-11): a program installation is a kit built with the `user` distribution profile, identified from
 * its own embedded inventory, which never lists the maintainer archive builder (`distribution/profiles.json`). Its
 * directory disappears when that program version is removed, so it is never registered as the status line capture:
 * the version-independent harness kit (`<claude-dir>/.aee/kit`) is. A development checkout or a full source
 * distribution lists the builder and keeps the historical checkout fallback. An unreadable inventory counts as a
 * program installation (the conservative choice: it only requires the harness kit).
 */
export const PROGRAM_INSTALLATION = (() => {
  try { return !JSON.parse(readFileSync(join(ROOT, 'distribution/files.json'), 'utf8')).includes('scripts/build-archive.py'); }
  catch { return true; }
})();
const SCHEMA = 1;
const CAPTURE_MODE = 'claude-capture';
// Capability markers of the INT-08A capture; an older kit lacks them and is not selected.
const KIT_MARKER = 'claudeActivity';
const KIT_CORE_MARKER = 'response-unchanged';
// Settings files that take precedence over user settings for statusLine (read-only detection).
export const MANAGED_SETTINGS = ['/Library/Application Support/ClaudeCode/managed-settings.json', '/etc/claude-code/managed-settings.json'];

/** An unresolved native configuration conflict; nothing was written. */
export class Conflict extends Error {}
const conflict = message => { throw new Conflict(message); };

export const defaultClaudeDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

/** @param {string} claudeDir */
export function paths(claudeDir) {
  // Native statusline commands must work from any project cwd, including spaces.
  // Like Python Path.absolute(): made absolute but not normalized, so `a/../b` keeps the OS meaning when `a` is a link.
  const dir = (isAbsolute(claudeDir) ? claudeDir : `${process.cwd()}/${claudeDir}`).replace(/\/+$/, '') || '/';
  const under = (base, ...names) => [base === '/' ? '' : base, ...names].join('/');
  const priv = under(dir, 'aee-quota');
  return { claudeDir: dir, settings: under(dir, 'settings.json'), private: priv, store: under(priv, 'claude.json'),
    activity: under(priv, 'claude.json.activity'), state: under(priv, 'state.json'),
    // Stable installation written by the global claude-code harness lifecycle.
    kitScript: under(dir, '.aee', 'kit', 'scripts', 'quota-snapshot.mjs') };
}

const lstat = p => { try { return lstatSync(p); } catch { return null; } };
const isLink = p => lstat(p)?.isSymbolicLink() === true;
const isFile = p => { try { return statSync(p).isFile(); } catch { return false; } };
const exists = p => existsSync(p);

/** First `name` executable on PATH, as written in PATH (like Python shutil.which), or null. */
export function which(name, env = process.env) {
  for (const dir of String(env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try { accessSync(candidate, constants.X_OK); if (statSync(candidate).isFile()) return candidate; } catch { /* next */ }
  }
  return null;
}

/** Prefer the stable installed kit over a checkout only when the kit carries the current capture behaviour. */
export function captureScript(p, fallback) {
  const kit = p.kitScript;
  const core = join(dirname(dirname(kit)), 'core', 'quota-snapshot.mjs');
  try {
    if ([kit, core].every(f => isFile(f) && !isLink(f))) {
      const script = readFileSync(kit);
      if (script.includes(CAPTURE_MODE) && script.includes(KIT_MARKER) && readFileSync(core).includes(KIT_CORE_MARKER)) return [kit, 'installed-kit'];
    }
  } catch { /* fall back */ }
  return [fallback, 'checkout'];
}

/** Higher-precedence settings files that define statusLine; such a value prevents AEE captures. */
export function overridingSettings(projectDir = null, managed = null) {
  const found = [];
  const candidates = [...(managed ?? MANAGED_SETTINGS)];
  if (projectDir !== null) candidates.push(join(projectDir, '.claude', 'settings.json'), join(projectDir, '.claude', 'settings.local.json'));
  for (const path of candidates) {
    let value;
    // Strict UTF-8 (as rc.1 read_text): undecodable bytes are `unreadable`, never guessed after a lossy decode.
    try { value = isFile(path) ? JSON.parse(UTF8.decode(readFileSync(path))) : null; } catch { found.push({ path, statusLine: 'unreadable' }); continue; }
    if (value && typeof value === 'object' && !Array.isArray(value) && 'statusLine' in value) found.push({ path, statusLine: 'defined' });
  }
  return found;
}

/** POSIX shell quoting identical to Python shlex.quote / shlex.join. */
const quote = s => (s === '' ? "''" : /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`);
export const command = (node, script, store) => [node, script, CAPTURE_MODE, '--store', store].map(String).map(quote).join(' ');
export const desiredStatusLine = (node, script, store) => ({ type: 'command', command: command(node, script, store), padding: 0 });

function regular(path, label) {
  if (isLink(path)) conflict(label + ' is a symbolic link; refused');
  if (exists(path) && !isFile(path)) conflict(label + ' is not a regular file');
}
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/**
 * Strict read of a native JSON file: invalid UTF-8 refuses (rc.1 refused it too, never a lossy U+FFFD rewrite),
 * and so do the number cases the JavaScript rewrite would alter, detected from the number lexeme (standard
 * JSON.parse source access): an integer beyond 2^53, an overflow to Infinity, an underflow of a non-zero literal
 * to 0 (e.g. `1e-400`) and a negative float zero (`-0.0`, `-0e0`, written `0` by JSON.stringify; rc.1 kept it).
 * The integer literal `-0` is written `0`, as rc.1 (Python int has no negative zero). Other numbers are
 * preserved as the same IEEE-754 double (`0.1` stays `0.1`), as with rc.1; a float written `1.0` is still written
 * `1` (same value, documented). No universal textual preservation is claimed.
 */
function parseJson(raw, label) {
  let text;
  try { text = UTF8.decode(raw); } catch { return conflict(label + ' is not valid UTF-8; nothing changed'); }
  let unsafe = null;
  let value;
  try {
    value = JSON.parse(text, (key, v, context) => {
      const source = context?.source;
      if (typeof v === 'number' && typeof source === 'string'
          && (!Number.isFinite(v) || (!/[.eE]/.test(source) && !Number.isSafeInteger(v))
            || (Object.is(v, -0) && /[.eE]/.test(source)) || (v === 0 && /[1-9]/.test(source.split(/[eE]/)[0])))) unsafe ??= source;
      return v;
    });
  } catch { return conflict(label + ' is not valid JSON'); }
  if (unsafe !== null) conflict(`${label} contains a number that cannot be preserved exactly (${unsafe.slice(0, 40)}); nothing changed`);
  return value;
}

/** @returns {[Buffer|null, Record<string, any>]} */
export function readSettings(p) {
  regular(p.settings, 'Claude settings');
  if (!exists(p.settings)) return [null, {}];
  const raw = readFileSync(p.settings);
  const value = parseJson(raw, 'Claude settings');
  if (!value || typeof value !== 'object' || Array.isArray(value)) conflict('Claude settings must be a JSON object');
  return [raw, value];
}

export function readState(p) {
  regular(p.state, 'AEE quota state');
  if (!exists(p.state)) return {};
  const value = parseJson(readFileSync(p.state), 'AEE quota state');
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== SCHEMA) conflict('Invalid AEE quota state; inspect ' + p.state);
  return value;
}

function privateDir(path) {
  if (isLink(path)) conflict('AEE quota directory is a symbolic link; refused');
  if (!exists(path)) mkdirSync(path, { mode: 0o700 });
  if (statSync(path).mode & 0o077) conflict('AEE quota directory must be private (mode 0700)');
}

/** Temporary sibling, explicit mode, fsync, then rename (never a partial file in place). */
function atomicWrite(path, data, mode) {
  const temp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}`);
  let fd = openSync(temp, 'wx', 0o600);
  try {
    fchmodSync(fd, mode);
    writeSync(fd, data);
    fsyncSync(fd);
    closeSync(fd); fd = -1;
    renameSync(temp, path);
  } catch (error) {
    if (fd !== -1) closeSync(fd);
    try { unlinkSync(temp); } catch { /* already gone */ }
    throw error;
  }
}

/** Python json.dumps(value, indent=2, ensure_ascii=False): non-ASCII kept, insertion order. */
const settingsBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

export function writeSettings(p, original, value) {
  // Refuse if Claude Code or the owner changed the file since it was read.
  const current = exists(p.settings) ? readFileSync(p.settings) : null;
  if (!(current === null ? original === null : original !== null && current.equals(original))) conflict('Claude settings changed during configuration; retry');
  const mode = original !== null ? statSync(p.settings).mode & 0o777 : 0o600;
  atomicWrite(p.settings, settingsBytes(value), mode);
}

const writeState = (p, value) => atomicWrite(p.state, Buffer.from(pyDumps({ ...value, schemaVersion: SCHEMA }, { indent: 2 }) + '\n'), 0o600);

/** Last change versus last provider response with an unchanged reading (diagnostic, never freshness). */
function provenance(p) {
  const none = { changedAt: null, responseAt: null, lastObservation: null };
  try {
    if (isLink(p.activity) || !isFile(p.activity) || statSync(p.activity).mode & 0o077) return none;
    const raw = JSON.parse(readFileSync(p.activity, 'utf8'));
    const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return { changedAt: value.changedAt ?? null, responseAt: value.responseAt ?? null, lastObservation: value.lastObservation ?? null };
  } catch { return none; }
}

const STALE_NEXT = 'an owner manual observation (quota-snapshot.mjs prefer-manual) accepted by the budget policy, '
  + 'or a changed reading in an interactive Claude Code session with the AEE status line '
  + '(a provider response alone does not prove an unchanged reading fresh)';

/** Freshness of the stored capture; reading never re-dates it. */
export function storeStatus(p, maxAgeSeconds, now = null) {
  const unavailable = reason => ({ available: false, freshness: 'unavailable', reason, next: STALE_NEXT });
  if (isLink(p.store) || (exists(p.store) && !isFile(p.store))) return unavailable('store is not a regular file');
  if (!exists(p.store)) return unavailable('no capture yet (subscriber response with the AEE status line required)');
  if (statSync(p.store).mode & 0o077) return unavailable('store is not private');
  let snapshot, captured;
  try {
    snapshot = JSON.parse(readFileSync(p.store, 'utf8'));
    captured = Date.parse(String(snapshot.capturedAt)) / 1000;
    if (typeof snapshot.capturedAt !== 'string' || !Number.isFinite(captured)) throw new Error('invalid');
  } catch { return unavailable('invalid store'); }
  const age = Math.trunc((now ?? Date.now() / 1000) - captured);
  const fresh = age >= 0 && age <= maxAgeSeconds;
  const windows = snapshot.windows && typeof snapshot.windows === 'object' ? Object.keys(snapshot.windows).sort() : [];
  /** @type {Record<string, any>} */
  const result = { available: true, capturedAt: snapshot.capturedAt, ageSeconds: age, fresh, freshness: fresh ? 'fresh' : 'stale',
    source: snapshot.source ?? null, windows, ...provenance(p) };
  if (!fresh) result.next = age >= 0 ? STALE_NEXT : 'capture time is in the future; check the host clock';
  return result;
}

const deepEqual = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a); const kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
};

/** Read-only detection of the native status line and AEE ownership. */
export function inspect(p, node, script, maxAgeSeconds = 300, projectDir = null, managed = null) {
  const [selected, scriptKind] = captureScript(p, script);
  const [, settings] = readSettings(p);
  const state = readState(p);
  const current = settings.statusLine;
  const desired = desiredStatusLine(node, selected, p.store);
  const installed = state.installed;
  const kind = current === undefined || current === null ? 'absent' : installed !== undefined && installed !== null && deepEqual(current, installed) ? 'aee' : 'custom';
  const overrides = overridingSettings(projectDir, managed);
  let nodeAvailable = false;
  try { accessSync(node, constants.X_OK); nodeAvailable = isFile(node); } catch { nodeAvailable = false; }
  const scriptAvailable = isFile(selected);
  const capture = storeStatus(p, maxAgeSeconds);
  const currentScript = kind === 'aee' ? registeredScript(current?.command) : null;
  // INT-09E.6.1 (E-10): the registered Node is an absolute PATH entry (kept: a manager-stable link such as
  // /opt/homebrew/bin/node survives upgrades, a realpath would not); a removed or moved Node is reported.
  const currentNode = kind === 'aee' ? registeredNode(current?.command) : null;
  let currentNodeAvailable = null;
  if (currentNode !== null) { try { accessSync(currentNode, constants.X_OK); currentNodeAvailable = isFile(currentNode); } catch { currentNodeAvailable = false; } }
  const currentScriptAvailable = currentScript === null ? null : isFile(currentScript);
  const scriptStable = scriptKind === 'installed-kit' || !PROGRAM_INSTALLATION;
  let next;
  if (currentNodeAvailable === false) next = `Owner: the Node executable registered for the status line no longer exists (${currentNode}; Node removed, moved or switched by a version manager); preview, then enable --yes with the Node to use (--node ABS, default: node on PATH) to re-register`;
  else if (currentScriptAvailable === false) next = 'Owner: the registered capture script no longer exists (removed program version or harness kit); install the Claude Code harness resources if needed, preview, then enable --yes to re-register';
  else if (overrides.length) next = 'Owner: inspect overriddenBy settings before changing the user statusLine; use a manual observation meanwhile';
  else if (!nodeAvailable) next = 'Owner: select an existing executable with --node, preview, then enable --yes to register its path';
  else if (!scriptAvailable) next = 'Owner: restore a reviewed kit, preview, then enable --yes; use a manual observation meanwhile';
  else if (!scriptStable) next = 'Owner: install the Claude Code harness resources (aee harness install claude-code --root <claude-dir>), then preview and enable --yes: a program version directory is not registered';
  else if (kind !== 'aee') next = 'Owner: preview before enable --yes (custom statusLine needs --replace-existing), or retain it and use a manual observation';
  else if (!deepEqual(current, desired)) next = 'Owner: preview then enable --yes to register the selected kit and Node paths';
  else if (capture.next) next = capture.next;
  else next = 'Use the budget admission command; a fresh capture alone does not grant execution';
  return { settings: p.settings, statusLine: kind, current: current ?? null, desired, enabled: kind === 'aee',
    upToDate: kind === 'aee' && deepEqual(current, desired), declined: Boolean(state.declinedAt),
    staleOwnership: installed !== undefined && installed !== null && kind !== 'aee', hooksDisabled: settings.disableAllHooks === true,
    script: selected, scriptSource: scriptKind, scriptStable, currentScript, currentScriptAvailable, currentNode, currentNodeAvailable, overriddenBy: overrides, nodeAvailable, scriptAvailable, next, store: p.store, capture };
}

/** Deterministic enable plan; throws Conflict for anything not explicitly resolved. */
export function planEnable(p, node, script, replaceExisting = false) {
  const info = inspect(p, node, script);
  if (!info.scriptStable) conflict(`Status line refused: the capture script would live in this program version directory (${dirname(dirname(info.script))}), which disappears when that version is removed. Install the Claude Code harness resources first (aee harness install claude-code --root ${p.claudeDir}), then enable again; nothing changed`);
  if (info.upToDate) return { action: 'none', reason: 'already enabled', before: info.current, after: info.current };
  if (info.statusLine === 'aee') return { action: 'update', before: info.current, after: info.desired };
  if (info.statusLine === 'custom') {
    if (info.staleOwnership && !replaceExisting) conflict('Status line changed since AEE enabled it; resolve manually or pass --replace-existing');
    if (!replaceExisting) conflict('Existing custom statusLine; nothing changed. Pass --replace-existing to back it up and replace it (disable restores it), or keep it and use manual quota snapshots');
    return { action: 'replace', before: info.current, after: info.desired };
  }
  return { action: 'enable', before: null, after: info.desired };
}

const stamp = (d, utc) => {
  const pad = n => String(n).padStart(2, '0');
  const [y, mo, da, h, mi, s] = utc ? [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
    : [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
  return utc ? `${y}-${pad(mo)}-${pad(da)}T${pad(h)}:${pad(mi)}:${pad(s)}Z` : `${y}${pad(mo)}${pad(da)}T${pad(h)}${pad(mi)}${pad(s)}`;
};

export function enable(p, node, script, replaceExisting = false) {
  const plan = planEnable(p, node, script, replaceExisting);
  if (plan.action === 'none') return plan;
  privateDir(p.private);
  const [original, settings] = readSettings(p);
  let state = readState(p);
  if (plan.action === 'enable' || plan.action === 'replace') {
    // One full backup per activation; the previous value is what disable restores.
    let backup = null;
    if (original !== null) {
      for (;;) {
        const name = `settings.backup-${stamp(new Date(), false)}-${randomBytes(4).toString('hex')}.json`;
        try { closeSync(openSync(join(p.private, name), 'wx', 0o600)); backup = name; break; } catch (error) { if (/** @type {any} */ (error).code !== 'EEXIST') throw error; }
      }
      atomicWrite(join(p.private, backup), original, 0o600);
    }
    state = { previous: { present: 'statusLine' in settings, value: settings.statusLine ?? null }, backup, settingsCreated: original === null };
  }
  writeState(p, { ...state, installed: plan.after, declinedAt: null });
  settings.statusLine = plan.after;
  try {
    writeSettings(p, original, settings);
  } catch (error) {
    // Settings untouched: keep state consistent with an un-enabled configuration.
    if (plan.action !== 'update') writeState(p, { ...state, installed: null });
    throw error;
  }
  return { ...plan, backup: state.backup ?? null };
}

/** Restore the status line recorded before activation; other settings are preserved. */
export function disable(p) {
  const state = readState(p);
  if (!state.installed) return { action: 'none', reason: 'AEE status line not enabled' };
  const [original, settings] = readSettings(p);
  const current = settings.statusLine;
  let action;
  if (current === undefined || current === null) action = 'forget'; // removed by the owner: do not resurrect anything
  else if (!deepEqual(current, state.installed)) conflict('Status line changed since AEE enabled it; nothing restored. Resolve manually.');
  else {
    action = 'restore';
    const previous = state.previous ?? {};
    if (previous.present) settings.statusLine = previous.value;
    else delete settings.statusLine;
    if (!Object.keys(settings).length && state.settingsCreated) {
      if (!readFileSync(p.settings).equals(/** @type {Buffer} */ (original))) conflict('Claude settings changed during configuration; retry');
      unlinkSync(p.settings);
    } else writeSettings(p, original, settings);
  }
  writeState(p, { ...state, installed: null, previous: null });
  for (const stored of [p.store, p.activity]) if (isFile(stored) && !isLink(stored)) unlinkSync(stored);
  return { action, restored: (state.previous ?? {}).present ?? false, backup: state.backup ?? null };
}

/** Record the owner's refusal; no native setting is touched. */
export function decline(p) {
  const state = readState(p);
  if (state.installed) conflict('AEE status line is enabled; disable it instead of declining');
  privateDir(p.private);
  writeState(p, { ...state, declinedAt: stamp(new Date(), true) });
  return { action: 'declined' };
}


const ACTIONS = ['status', 'preview', 'enable', 'disable', 'decline'];

/** Reads one line from `fd` synchronously (menu answers); EOF refuses like Python input(). */
function readLine(fd) {
  const bytes = [];
  const one = Buffer.alloc(1);
  for (;;) {
    let n = 0;
    try { n = readSync(fd, one, 0, 1, null); } catch (error) { if (/** @type {any} */ (error).code === 'EAGAIN') continue; throw error; }
    if (n === 0) { if (!bytes.length) throw new Error('EOF when reading a line'); break; }
    if (one[0] === 10) break;
    bytes.push(one[0]);
  }
  return Buffer.from(bytes).toString('utf8').replace(/\r$/, '');
}

/**
 * CLI adapter (formerly the `claude-quota` presentation of scripts/aee.py): normalized argv
 * `[action] [--claude-dir D] [--node ABS] [--yes] [--replace-existing] [--max-age-seconds N] [--interactive]`.
 * Never throws; returns the process-style outcome. The interactive menu writes prompts to `write`.
 * @param {string[]} argv @param {{ cwd?: string, env?: Record<string, string|undefined>, stdinFd?: number, write?: (s: string) => void }} [options]
 */
export function runStatusline(argv, { cwd = process.cwd(), env = process.env, stdinFd = 0, write = s => process.stdout.write(s),
  guard = () => {} } = {}) {
  let stdout = '';
  const print = text => { stdout += text + '\n'; };
  try {
    /** @type {Record<string, any>} */
    const args = { maxAgeSeconds: 300 };
    for (let i = 0; i < argv.length; i++) {
      const token = argv[i];
      if (['--claude-dir', '--node', '--max-age-seconds'].includes(token)) {
        const value = argv[++i];
        if (value === undefined) throw new Error(`argument ${token}: expected one argument`);
        args[token.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      } else if (['--yes', '--replace-existing', '--interactive'].includes(token)) {
        args[token.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = true;
      } else if (ACTIONS.includes(token) && args.action === undefined) args.action = token;
      else throw new Error(`unrecognized arguments: ${token}`);
    }
    const maxAge = Number(args.maxAgeSeconds);
    if (!Number.isInteger(maxAge) || maxAge <= 0) throw new Error('--max-age-seconds must be positive');
    if (args.interactive && args.action) throw new Error('--interactive replaces the action');
    if (args.node && !isAbsolute(args.node)) throw new Error('--node must be absolute');
    const p = paths(args.claudeDir ? (isAbsolute(args.claudeDir) ? args.claudeDir : `${cwd}/${args.claudeDir}`) : defaultClaudeDir(env));
    const node = args.node ?? which('node', env);
    if (!node || !isAbsolute(node)) throw new Error('Absolute Node executable required (--node)');
    const script = FALLBACK_SCRIPT;
    const action = args.action ?? (args.interactive ? 'configure' : 'status');
    if (action === 'configure') return { code: 0, stdout: stdout + menu(p, node, script, args, cwd, stdinFd, write, guard), stderr: '' };
    if (['enable', 'disable', 'decline'].includes(action) && !args.yes) throw new Error(`Consent required: rerun with --yes to ${action} (preview shows the change)`);
    const result = action === 'status' ? inspect(p, node, script, maxAge, cwd)
      : action === 'preview' ? planEnable(p, node, script, Boolean(args.replaceExisting))
      : action === 'enable' ? enable(p, node, script, Boolean(args.replaceExisting))
      : action === 'disable' ? disable(p) : decline(p);
    print(pyDumps(result, { indent: 2 }));
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    return { code: 1, stdout, stderr: `ERROR: ${/** @type {any} */ (error)?.message ?? error}\n` };
  }
}

/** `guard()` is called right before a writing step so the entry can defer signals for that transaction only:
 * prompts stay interruptible by Ctrl-C (they write nothing). */
function menu(p, node, script, args, cwd, fd, write, guard) {
  const info = inspect(p, node, script, Number(args.maxAgeSeconds), cwd);
  write(`Claude Code status line: ${info.statusLine}${info.upToDate ? ' (AEE, up to date)' : ''}${info.declined ? '; previously declined' : ''}\n`);
  if (info.hooksDisabled) write('Note: disableAllHooks is set; Claude Code will not run status line commands.\n');
  const ask = prompt => { write(prompt); return readLine(fd); };
  for (;;) {
    const choice = ask('Quota monitoring: [e]nable, [p]review, [d]ecline, [s]kip: ').trim().toLowerCase().slice(0, 1);
    let plan;
    if (choice === 'p' || choice === 'e') {
      try { plan = planEnable(p, node, script, Boolean(args.replaceExisting)); } catch (error) {
        if (error instanceof Conflict) { write('Conflict: ' + error.message + '\n'); continue; }
        throw error;
      }
    }
    if (choice === 'p') write(pyDumps({ ...plan, settings: p.settings, store: p.store }, { indent: 2 }) + '\n');
    else if (choice === 'e') {
      if (ask(`Modify statusLine in ${p.settings} (backup kept)? Type yes: `).trim() !== 'yes') { write('No change made.\n'); return ''; }
      guard();
      write(pyDumps(enable(p, node, script, Boolean(args.replaceExisting)), { indent: 2 }) + '\n');
      return '';
    } else if (choice === 'd') { guard(); write(pyDumps(decline(p), { indent: 2 }) + '\n'); return ''; }
    else if (choice === 's') { write('Skipped; nothing recorded.\n'); return ''; }
  }
}
