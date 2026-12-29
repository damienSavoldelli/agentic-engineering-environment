// @ts-check
// Offline AEE project/global sidecar lifecycle (INT-09E.3): the single implementation of the rc.1
// lifecycle formerly in scripts/aee.py. Same argv, manifests, byte formats, snapshots, rollback,
// collision and symbolic-link protections, messages and exit codes (0 success, 1 refused/failed,
// 2 usage). `python3 aee install|update|validate|status|config|uninstall|rollback` routes here.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync,
  statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, parseConfigText, safePath, validateConfig } from './installation.mjs';
import { captureDependency, realOrResolved } from './statusline-command.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT = DEFAULT_CONFIG; // single source of the default selection (installation.mjs)
export const PINS = { paseo: { '@getpaseo/client': '0.22.4' }, effect: { effect: '4.2.2', '@effect/sql-sqlite-node': '4.2.2' } };
export const COMMANDS = ['install', 'update', 'validate', 'status', 'config', 'uninstall', 'rollback'];
const VALUE_OPTIONS = { '--project': null, '--global-harness': ['codex', 'claude-code'], '--global-root': null,
  '--migrate-from': null, '--dependencies': ['none', 'paseo', 'effect', 'both'], '--config': null };
const FLAG_OPTIONS = ['--interactive', '--dry-run'];
const USAGE = 'usage: aee {install,update,validate,status,config,uninstall,rollback} [--project P] '
  + '[--global-harness {codex,claude-code} --global-root R] [--migrate-from DIR] [--dependencies {none,paseo,effect,both}] '
  + '[--config F] [--interactive] [--dry-run]';

class Refusal extends Error {}
class Usage extends Error {}
const refuse = message => { throw new Refusal(message); };

// ---- Python-compatible JSON (json.dumps with ensure_ascii, default separators) ----
const pyString = s => JSON.stringify(s).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
/** @param {any} v @param {{ indent?: number|null, sortKeys?: boolean }} o @param {number} level @returns {string} */
export function pyDumps(v, { indent = null, sortKeys = false } = {}, level = 0) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : JSON.stringify(v);
  if (typeof v === 'string') return pyString(v);
  const items = Array.isArray(v) ? v.map(x => pyDumps(x, { indent, sortKeys }, level + 1))
    : (sortKeys ? Object.keys(v).sort() : Object.keys(v)).map(k => `${pyString(k)}: ${pyDumps(v[k], { indent, sortKeys }, level + 1)}`);
  const [open, close] = Array.isArray(v) ? ['[', ']'] : ['{', '}'];
  if (!items.length) return open + close;
  if (indent === null) return open + items.join(', ') + close;
  const pad = ' '.repeat(indent * (level + 1));
  return `${open}\n${pad}${items.join(`,\n${pad}`)}\n${' '.repeat(indent * level)}${close}`;
}
export const encoded = value => Buffer.from(pyDumps(value, { indent: 2, sortKeys: true }) + '\n');
const digest = data => createHash('sha256').update(data).digest('hex');
const readJson = path => {
  const text = readFileSync(path, 'utf8');
  try { return JSON.parse(text); } catch (error) { throw new Refusal(`Invalid JSON: ${path}`); }
};
/**
 * Configuration reads keep the rc.1 integer contract for `schemaVersion` (Python refused `1.0` or `1e0`,
 * `type(x) is not int`): the standard JSON.parse source-text reviver exposes the number lexeme, and a JSON
 * number is an integer literal exactly when it has no fraction or exponent part. Such a value is kept as its
 * lexeme string, so validation refuses it. Without source access (older runtimes) the value is unchanged.
 * Manifests are read with plain readJson: rc.1 accepted `1.0` there (`!= 1` comparison).
 */
const readConfigJson = path => {
  const text = readFileSync(path, 'utf8');
  try { return parseConfigText(text); } catch (error) { throw new Refusal(`Invalid JSON: ${path}`); }
};

/** Configuration validation: the shared rc.1 rules of installation.mjs, first error refuses. */
export function config(value) {
  const errors = validateConfig(value);
  if (errors.length) refuse(errors[0].code === 'config-shape' ? 'Configuration requires exactly: ' + Object.keys(DEFAULT).join(', ') : errors[0].message);
  return value;
}

// ---- Paths ----
const isLink = p => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const isFile = p => { try { return statSync(p).isFile(); } catch { return false; } };
const isDir = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
const exists = p => existsSync(p);
/** Non-strict resolution like Python Path.resolve(): real path of the existing prefix plus the rest. */
function resolveLoose(p) {
  const absolute = resolve(p);
  const rest = [];
  let current = absolute;
  for (;;) {
    try { return join(realpathSync(current), ...rest.reverse()); } catch { /* keep walking */ }
    const parent = dirname(current);
    if (parent === current) return absolute;
    rest.push(basename(current));
    current = parent;
  }
}

/** Managed path under `base`: the shared safePath (relative, no '..', no symbolic link from `base` down to
 * the target, no escape), plus the rc.1 refusal of an empty or '.'-only name that safePath alone allows. */
export function safe(base, name) {
  if (!String(name).split('/').some(p => p && p !== '.')) refuse('Unsafe managed path');
  return safePath(base, String(name));
}

/** Installed manifest, or null when absent; refuses unmanaged or invalid installations. */
export function state(home) {
  if (isLink(home)) refuse('Installation symlink refused');
  const marker = safe(home, 'manifest.json');
  if (exists(home) && !exists(marker)) refuse('Existing .aee is unmanaged; choose another project or move it explicitly');
  if (!exists(marker)) return null;
  const value = readJson(marker);
  const keys = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).sort().join(',') : '';
  if (keys !== 'files,schemaVersion,version' || value.schemaVersion !== 1) refuse('Invalid installation manifest');
  if (!value.files || typeof value.files !== 'object' || Array.isArray(value.files)) refuse('Invalid installation manifest');
  for (const [name, sha] of Object.entries(value.files)) {
    if (!(['config.json', '.gitignore', 'dependencies/package.json'].includes(name) || name.startsWith('kit/'))) refuse('Invalid managed file');
    safe(home, name);
    if (typeof sha !== 'string' || sha.length !== 64) refuse('Invalid managed hash');
  }
  return value;
}

export function conflicts(home, old) {
  return Object.entries(old?.files ?? {}).filter(([name, sha]) => {
    const p = safe(home, name);
    return !isFile(p) || digest(readFileSync(p)) !== sha;
  }).map(([name]) => name);
}

/** Managed files for `settings`, in rc.1 order: .gitignore, config.json, optional pins, kit inventory. */
export function payload(settings, root = ROOT) {
  /** @type {Map<string, Buffer>} */
  const result = new Map([['.gitignore', Buffer.from('*\n')], ['config.json', encoded(config(settings))]]);
  const selection = settings.dependencies ?? 'none';
  const packages = {};
  for (const [kind, pins] of Object.entries(PINS)) if ([kind, 'both'].includes(selection)) Object.assign(packages, pins);
  if (Object.keys(packages).length) result.set('dependencies/package.json', encoded({ name: 'aee-optional-runtime', private: true, dependencies: packages }));
  for (const name of readJson(join(root, 'distribution/files.json'))) {
    const source = safe(root, name);
    if (!isFile(source)) refuse('Missing package file: ' + name);
    result.set('kit/' + name, readFileSync(source));
  }
  return result;
}

export const manifest = (files, version) => ({ schemaVersion: 1, version, files: Object.fromEntries([...files].map(([n, d]) => [n, digest(d)])) });

/** Identical checks for dry-run and mutation, including metadata destinations. */
export function preflight(home, old, files) {
  const managed = old?.files ?? {};
  for (const name of files.keys()) {
    const p = safe(home, name);
    if (exists(p) && !(name in managed)) refuse('Unmanaged destination conflict: ' + name);
    if (exists(p) && !isFile(p)) refuse('Non-file destination: ' + name);
    for (let parent = dirname(p); parent !== dirname(home) && dirname(parent) !== parent; parent = dirname(parent)) {
      if (exists(parent) && !isDir(parent)) refuse('Non-directory parent');
    }
  }
  safe(home, 'history');
  safe(home, 'previous');
  if (exists(join(home, 'history')) && !isDir(join(home, 'history'))) refuse('Non-directory history');
  if (exists(join(home, 'previous')) && !isFile(join(home, 'previous'))) refuse('Non-file rollback pointer');
}

function privateDirectory(path) {
  if (!exists(path)) {
    privateDirectory(dirname(path));
    mkdirSync(path, { mode: 0o700 });
  }
}
function writePrivate(path, data) {
  privateDirectory(dirname(path));
  if (!exists(path)) closeSync(openSync(path, 'wx', 0o600));
  writeFileSync(path, data);
}

/** Snapshot then write; the rollback pointer is updated only after completion. */
export function apply(home, old, files, version) {
  preflight(home, old, files);
  mkdirSync(dirname(home), { recursive: true }); // parents with default mode, as rc.1
  if (!exists(home)) mkdirSync(home, { mode: 0o700 });
  const history = join(home, 'history');
  privateDirectory(history);
  const backup = mkdtempSync(join(history, 'snapshot-'));
  const previous = old ?? manifest(new Map(), 'absent');
  writePrivate(join(backup, 'manifest.json'), encoded(previous));
  for (const name of Object.keys(previous.files)) writePrivate(join(backup, ...name.split('/')), readFileSync(safe(home, name)));
  for (const name of Object.keys(old?.files ?? {})) if (!files.has(name)) unlinkSync(safe(home, name));
  for (const [name, data] of files) writePrivate(safe(home, name), data);
  writePrivate(join(home, 'manifest.json'), encoded(manifest(files, version)));
  writePrivate(join(home, 'previous'), Buffer.from(basename(backup) + '\n'));
}

const sameManifest = (a, b) => !!a && !!b && a.schemaVersion === b.schemaVersion && a.version === b.version
  && Object.keys(a.files).length === Object.keys(b.files).length && Object.entries(b.files).every(([n, h]) => a.files[n] === h);

function parse(argv) {
  /** @type {Record<string, any>} */
  const args = { command: null };
  for (let i = 0; i < argv.length; i++) {
    let token = argv[i];
    let value;
    if (token.startsWith('--') && token.includes('=')) [token, value] = [token.slice(0, token.indexOf('=')), token.slice(token.indexOf('=') + 1)];
    if (token in VALUE_OPTIONS) {
      if (value === undefined) { value = argv[++i]; if (value === undefined) throw new Usage(`argument ${token}: expected one argument`); }
      const choices = VALUE_OPTIONS[token];
      if (choices && !choices.includes(value)) throw new Usage(`argument ${token}: invalid choice: '${value}'`);
      args[token.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
    } else if (FLAG_OPTIONS.includes(token) && value === undefined) {
      args[token.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = true;
    } else if (!token.startsWith('-') && args.command === null) {
      if (!COMMANDS.includes(token)) throw new Usage(`argument command: invalid choice: '${token}'`);
      args.command = token;
    } else throw new Usage(`unrecognized arguments: ${argv[i]}`);
  }
  if (!args.command) throw new Usage('the following arguments are required: command');
  return args;
}

/** Reads one line from `fd` synchronously (interactive selection); EOF refuses. */
function readLine(fd) {
  const bytes = [];
  const one = Buffer.alloc(1);
  for (;;) {
    let n = 0;
    try { n = readSync(fd, one, 0, 1, null); } catch (error) { if (/** @type {any} */ (error).code === 'EAGAIN') continue; throw error; }
    if (n === 0) { if (!bytes.length) refuse('EOF when reading a line'); break; }
    if (one[0] === 10) break;
    bytes.push(one[0]);
  }
  return Buffer.from(bytes).toString('utf8').replace(/\r$/, '');
}

/**
 * Runs one lifecycle command. Never throws; returns the process-style outcome.
 * `guard()` runs right before the write transaction (the facade entry defers signals from there on).
 * @param {string[]} argv @param {{ cwd?: string, root?: string, stdinFd?: number, guard?: () => void }} [options]
 * @returns {{ code: number, stdout: string, stderr: string }}
 */
export function runLifecycle(argv, { cwd = process.cwd(), root = ROOT, stdinFd = 0, guard = () => {} } = {}) {
  let stdout = '';
  const print = text => { stdout += text + '\n'; };
  try {
    const args = parse(argv);
    if (Boolean(args.globalHarness) !== Boolean(args.globalRoot) || (args.globalHarness && args.project)) refuse('Global lifecycle requires --global-harness and --global-root, without --project');
    if ((args.migrateFrom || args.dependencies || args.config || args.interactive) && !['install', 'update'].includes(args.command)) refuse('Selection options require install or update');
    if (args.migrateFrom && (args.config || args.interactive)) refuse('Migration cannot be combined with --config or --interactive');
    const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
    const target = resolve(cwd, args.globalHarness ? args.globalRoot : (args.project ?? '.'));
    if (isLink(target)) refuse('Symlinked installation root refused');
    const home = join(resolveLoose(target), '.aee');
    const old = state(home);
    if (args.globalHarness && old && old.version !== 'absent' && readConfigJson(safe(home, 'config.json')).harness !== args.globalHarness) refuse('Global harness mismatch; use the matching root and scope');
    if (['status', 'validate', 'config'].includes(args.command)) {
      if (!old) refuse('AEE is not installed');
      if (old.version === 'absent') { print('AEE uninstalled; private rollback history retained'); return { code: 0, stdout, stderr: '' }; }
      config(readConfigJson(safe(home, 'config.json')));
      const changed = conflicts(home, old);
      if (args.command !== 'config') print(pyDumps({ version: old.version, changed, nativeActivation: 'manual; not diagnosed', historyRetained: true }));
      if (changed.length) refuse('Managed files changed; preserve edits, restore from reviewed source, or use another project');
      if (args.command === 'config') print(pyDumps(readConfigJson(safe(home, 'config.json')), { indent: 2 }));
      return { code: 0, stdout, stderr: '' };
    }
    const changed = conflicts(home, old);
    if (changed.length) refuse('Conflict; no changes made: ' + changed.join(', ') + '. Preserve edits externally, restore reviewed managed bytes, or use a separate project.');
    let files;
    let outVersion = version;
    if (['install', 'update'].includes(args.command)) {
      if (args.command === 'update' && (!old || old.version === 'absent')) refuse('Update requires installation');
      let settings = args.config ? readConfigJson(resolve(cwd, args.config))
        : (old && old.version !== 'absent' ? readConfigJson(join(home, 'config.json')) : { ...DEFAULT });
      if (args.migrateFrom) {
        const source = resolve(cwd, args.migrateFrom);
        const prior = state(source);
        if (!prior || prior.version === 'absent' || conflicts(source, prior).length) refuse('Migration requires an intact installed AEE source');
        settings = config(readConfigJson(safe(source, 'config.json')));
      }
      if (args.dependencies) settings.dependencies = args.dependencies;
      if (args.interactive) {
        for (const key of ['mode', 'harness', 'methodology']) {
          process.stdout.write(`${key} [${settings[key]}]: `);
          settings[key] = readLine(stdinFd).trim() || settings[key];
        }
        for (const key of ['telemetry', 'rtk', 'contextMode']) {
          process.stdout.write(`${key} request resources only (true/false) [${String(settings[key])}]: `);
          const answer = readLine(stdinFd).trim();
          if (answer) {
            if (!['true', 'false'].includes(answer)) refuse('Expected true or false');
            settings[key] = answer === 'true';
          }
        }
      }
      if (args.globalHarness) settings.harness = args.globalHarness;
      files = payload(settings, root);
    } else if (args.command === 'uninstall') {
      if (!old) refuse('AEE is not installed');
      files = new Map([['.gitignore', Buffer.from('*\n')]]);
      outVersion = 'absent';
    } else {
      if (!old) refuse('No installation history');
      const name = readFileSync(safe(home, 'previous'), 'utf8').trim();
      if (!name.startsWith('snapshot-') || basename(name) !== name) refuse('Invalid rollback pointer');
      const backup = safe(home, 'history/' + name);
      const prior = state(backup);
      if (prior === null) refuse('Missing rollback snapshot');
      if (conflicts(backup, prior).length) refuse('Corrupt rollback snapshot');
      if (args.globalHarness && prior.version !== 'absent' && readConfigJson(safe(backup, 'config.json')).harness !== args.globalHarness) refuse('Rollback harness mismatch');
      files = new Map(Object.keys(prior.files).map(n => [n, readFileSync(safe(backup, n))]));
      if (!files.has('.gitignore')) files.set('.gitignore', Buffer.from('*\n'));
      outVersion = prior.version;
    }
    // INT-09E.5/6.1: whatever the entry point (canonical service, rc.1 lifecycle entry or legacy facade), never
    // remove the capture script an active Claude status line of this global Claude Code root runs (only such a
    // root's kit is ever registered); when that cannot be determined safely, refuse conservatively.
    const capture = join(home, 'kit', 'scripts', 'quota-snapshot.mjs');
    if (args.globalHarness === 'claude-code' && old?.files?.['kit/scripts/quota-snapshot.mjs'] && !files.has('kit/scripts/quota-snapshot.mjs')) {
      const dependency = captureDependency(dirname(home));
      if (dependency.scripts.includes(realOrResolved(capture))) {
        refuse(`statusline-active: the Claude status line runs ${capture}; disable it first (aee quota statusline disable --harness claude-code --root ${dirname(home)} --yes); nothing changed`);
      }
      if (dependency.uncertain) {
        refuse(`statusline-unknown: cannot determine whether the Claude status line uses ${capture} (${dependency.uncertain}); make settings.json a regular file without an AEE statusLine, or disable the status line, then retry; nothing changed`);
      }
    }
    preflight(home, old, files);
    const desired = manifest(files, outVersion);
    const before = old?.files ?? {};
    print(pyDumps({ command: args.command, dryRun: Boolean(args.dryRun), version: outVersion, scope: args.globalHarness ?? 'project',
      nativeActivation: false, write: Object.entries(desired.files).filter(([n, h]) => h !== before[n]).map(([n]) => n),
      remove: Object.keys(before).filter(n => !files.has(n)).sort() }, { indent: 2 }));
    if (!sameManifest(old, desired) && !args.dryRun) { guard(); apply(home, old, files, outVersion); }
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    if (error instanceof Usage) return { code: 2, stdout, stderr: `${USAGE}\naee: error: ${error.message}\n` };
    return { code: 1, stdout, stderr: `ERROR: ${/** @type {any} */ (error)?.message ?? error}\n` };
  }
}

/**
 * In-process replacement for the former `python3 scripts/aee.py` child: resolves `{ stdout, stderr }`
 * or rejects with an error carrying `stderr`/`code`, exactly as `runChild` did.
 *
 * Interruption contract (INT-09E.3.2): the operation is synchronous, local and network-free, so it needs no
 * timeout or child tracking. Interruption points are (1) before start: an aborted `signal` rejects with
 * `aborted` and nothing is written (callers report `interrupted`); (2) after completion: a SIGINT/SIGTERM
 * received meanwhile is delivered once the transaction (snapshot, writes, manifest, rollback pointer) has
 * completed, so no write is ever cut in the middle. The former child could be killed mid-write; recovery from
 * such historical partial states stays the lifecycle's own fail-closed status and rollback.
 * @param {string[]} args @param {{ signal?: AbortSignal }} [exec]
 */
export async function lifecycleChild(args, exec = {}) {
  if (exec.signal?.aborted) { const error = /** @type {any} */ (new Error('aborted')); error.aborted = true; throw error; }
  const result = runLifecycle(args, { stdinFd: -1 });
  if (result.code === 0) return { stdout: result.stdout, stderr: result.stderr };
  const error = /** @type {any} */ (new Error(result.stderr.trim()));
  Object.assign(error, { code: result.code, stdout: result.stdout, stderr: result.stderr });
  throw error;
}
