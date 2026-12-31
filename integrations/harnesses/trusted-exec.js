// INT-09E E-19-R2: trust boundary between a sandboxed Codex mission and the processes AEE runs outside the
// sandbox during an owner-authorized run (codex calls, the budget snapshot command, claude). One common
// mechanism: (1) every executed or read path is trusted only if no location traversed while resolving it
// (each lexical prefix and each symbolic-link hop, recursively, and script interpreters) lies inside a root
// the sandbox can write; (2) unsandboxed children get a cleaned environment (PATH limited to trusted absolute
// directories, code-loading variables removed); (3) session declarations are read structurally, never from
// content the model may have read. No configuration, model, effort or login is changed.
import { lstat, open, readlink, realpath, access } from 'node:fs/promises';
import { constants, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

export const inside = (a, b) => a === b || a.startsWith(b + path.sep);

// Real path of the nearest existing ancestor plus the remaining segments.
export async function realPathOf(p) {
  let current = path.resolve(p); const rest = [];
  for (;;) {
    try { return path.join(await realpath(current), ...rest.reverse()); }
    catch { const parent = path.dirname(current); if (parent === current) return path.resolve(p); rest.push(path.basename(current)); current = parent; }
  }
}

export async function writableRoots(cwd) {
  return [...new Set([await realPathOf(cwd), await realPathOf('/tmp'), await realPathOf(os.tmpdir())])];
}

// Every absolute location traversed while resolving `p`: lexical prefixes and link hops (recursively).
async function locations(p, seen = new Set(), depth = 0) {
  if (depth > 40) throw new Error(`too many symbolic links resolving ${p}`);
  const out = [];
  const parts = path.resolve(p).split(path.sep).filter(Boolean);
  let current = path.sep;
  for (let i = 0; i < parts.length; i++) {
    const next = path.join(current, parts[i]);
    out.push(next);
    const info = await lstat(next).catch(() => null);
    if (!info) { out.push(path.join(next, ...parts.slice(i + 1))); return out; }
    if (info.isSymbolicLink()) {
      const target = await readlink(next);
      const hop = path.resolve(current, target);
      const key = `${next}\0${parts.slice(i + 1).join('/')}`;
      if (seen.has(key)) throw new Error(`symbolic link loop at ${next}`);
      seen.add(key);
      out.push(...await locations(path.join(hop, ...parts.slice(i + 1)), seen, depth + 1));
      return out;
    }
    current = next;
  }
  return out;
}

// A path is trusted when no traversed location is inside a sandbox-writable root (the link files and
// directories themselves included, so a writable link to a trusted target is not trusted).
export async function untrustedLocation(p, roots) {
  // Each traversed location, also canonicalized (case-insensitive file systems, `..` in link targets).
  for (const location of await locations(p)) {
    if (roots.some(root => inside(location, root))) return location;
    const real = await realPathOf(location);
    if (roots.some(root => inside(real, root))) return real;
  }
  return null;
}

// Workspace entries that unsandboxed Codex or Claude processes would load as project configuration.
export const PROJECT_CONFIG = ['.codex', '.claude', '.mcp.json'];
export async function projectConfigPresent(workspace) {
  const found = [];
  for (const name of PROJECT_CONFIG) if (await lstat(path.join(workspace, name)).then(() => true, () => false)) found.push(name);
  return found;
}

// Interpreter of a script (`#!`), resolved in the trusted environment and itself trusted (depth-limited).
async function interpreterOf(file) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(256);
    const { bytesRead } = await handle.read(buffer, 0, 256, 0);
    const head = buffer.subarray(0, bytesRead).toString('utf8');
    if (!head.startsWith('#!')) return null;
    return head.slice(2).split('\n')[0].trim().split(/\s+/);
  } finally { await handle.close(); }
}

export async function assertTrustedExecutable(file, { roots, env, depth = 0 }) {
  if (!path.isAbsolute(file)) throw new Error(`executable ${file} is not absolute`);
  const bad = await untrustedLocation(file, roots);
  if (bad) throw new Error(`executable ${file} traverses ${bad}, writable by the Codex sandbox`);
  const info = await lstat(await realPathOf(file));
  if (!info.isFile()) throw new Error(`executable ${file} is not a regular file`);
  // A hard link shares its content with another path that may be writable: never trusted.
  if (info.nlink > 1) throw new Error(`executable ${file} has ${info.nlink} hard links`);
  await access(file, constants.X_OK);
  if (depth > 3) throw new Error(`interpreter chain too deep for ${file}`);
  const shebang = await interpreterOf(file);
  if (!shebang) return file;
  const [interpreter, ...args] = shebang;
  // The interpreter itself (including `env`) is always a trusted executable.
  await assertTrustedExecutable(interpreter, { roots, env, depth: depth + 1 });
  if (path.basename(interpreter) === 'env') {
    const names = args.filter(arg => arg !== '-S');
    if (names.length !== 1 || names[0].startsWith('-') || names[0].includes('=')) throw new Error(`unsupported env shebang in ${file}`);
    await resolveTrusted(names[0], { roots, env, depth: depth + 1 });
  } else if (args.some(arg => arg.includes('/'))) throw new Error(`shebang of ${file} passes a path argument`);
  return file;
}

// Only named runtime inputs cross the privileged boundary. A deny-list cannot anticipate new
// interpreter loaders or relative config/key-log paths. PATH is rebuilt separately below.
const RUNTIME_ENV = new Set([
  'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'LC_ALL', 'LC_COLLATE', 'LC_CTYPE', 'LC_MESSAGES',
  'LC_MONETARY', 'LC_NUMERIC', 'LC_TIME', 'LC_PAPER', 'LC_NAME', 'LC_ADDRESS', 'LC_TELEPHONE',
  'LC_MEASUREMENT', 'LC_IDENTIFICATION', 'TZ', 'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
]);
const PATH_ENV = new Set([
  'HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
  'XDG_STATE_HOME', 'TMPDIR', 'TMP', 'TEMP', 'AEE_STATE_DIR', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]);

export async function trustedEnv(roots, source = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(source)) {
    if (!RUNTIME_ENV.has(key) && !PATH_ENV.has(key)) continue;
    if (typeof value !== 'string') continue;
    // SSL_CERT_DIR is a search list: every member must be absolute, including no empty entries.
    // Other named path inputs are single paths; a colon can be part of their directory name.
    const paths = PATH_ENV.has(key) ? (key === 'SSL_CERT_DIR' ? value.split(':') : [value])
      : value.split(':').filter(part => path.isAbsolute(part));
    if (PATH_ENV.has(key) && paths.some(part => !path.isAbsolute(part))) continue;
    // A value naming a sandbox-writable location (config dirs, rc files) is not passed on.
    let exposed = false;
    for (const part of paths) { try { if (await untrustedLocation(part, roots)) { exposed = true; break; } } catch { exposed = true; break; } }
    if (!exposed) env[key] = value;
  }
  const dirs = [];
  for (const dir of (source.PATH ?? '').split(':')) {
    if (!dir || !path.isAbsolute(dir) || dirs.includes(dir)) continue;
    try { if (await untrustedLocation(dir, roots)) continue; } catch { continue; }
    dirs.push(dir);
  }
  env.PATH = dirs.join(':');
  return env;
}

// One resolution through the cleaned PATH; the returned absolute path is the one executed.
export async function resolveTrusted(name, { roots, env, depth = 0 }) {
  if (name.includes('/')) return assertTrustedExecutable(name, { roots, env, depth });
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) {
    const file = path.join(dir, name);
    const info = await lstat(await realPathOf(file)).catch(() => null);
    if (!info?.isFile()) continue;
    try { await access(file, constants.X_OK); } catch { continue; }
    return assertTrustedExecutable(file, { roots, env, depth });
  }
  throw new Error(`no trusted executable ${name} on the cleaned PATH`);
}

// macOS ships /usr/bin/git as a multiply linked xcrun shim, which is never trusted. Only after the
// cleaned PATH yields no trusted Git, fall back to the fixed system developer-tool locations, which
// pass the same executable checks; the shim and xcrun are never run.
const DARWIN_DEVELOPER_GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git'];
export async function resolveTrustedGit({ roots, env, platform = process.platform, candidates = DARWIN_DEVELOPER_GIT }) {
  try { return await resolveTrusted('git', { roots, env }); }
  catch (error) {
    if (platform !== 'darwin') throw error;
    for (const file of candidates) { try { return await assertTrustedExecutable(file, { roots, env }); } catch { /* next fixed location */ } }
    throw error;
  }
}

// ---- Structural session declarations (rendered prompt input or real rollout) ----
const AGENT_TOOLS = /^(spawn_agent|send_message|wait_agent|list_agents|list_agent_models|followup_task|interrupt_agent|close_agent|resume_agent)$/;
const EXTERNAL = /## web\b|web__run|## image_gen\b|image_gen__|## browser|## computer/;

function toolDeclarations(tools, acc = { names: [], descriptions: [] }) {
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (typeof tool?.name === 'string') acc.names.push(tool.name);
    if (typeof tool?.description === 'string') acc.descriptions.push(tool.description);
    if (tool?.tools) toolDeclarations(tool.tools, acc);
  }
  return acc;
}

// items: declaration objects { kind: 'tools'|'developer'|'turn'|'world', value }.
export function declarationViolations(items, { writable, cwd, trace }) {
  const v = [];
  const developer = items.filter(i => i.kind === 'developer').flatMap(i => i.value);
  const texts = developer.map(c => typeof c?.text === 'string' ? c.text : '').filter(Boolean);
  const opens = texts.reduce((n, t) => n + (t.match(/<permissions instructions>/g) ?? []).length, 0);
  const blocks = [...new Set(texts.filter(t => t.trimStart().startsWith('<permissions instructions>')))];
  if (blocks.length !== 1 || opens !== texts.filter(t => t.trimStart().startsWith('<permissions instructions>')).length) v.push('permissions block not unique');
  const block = blocks.length === 1 ? blocks[0].trim() : '';
  if (block && (!block.endsWith('</permissions instructions>') || (block.match(/<\/permissions instructions>/g) ?? []).length !== 1)) v.push('permissions block malformed');
  if (!/`sandbox_mode` is `workspace-write`/.test(block)) v.push('sandbox mode');
  if (!/Network access is restricted\./.test(block)) v.push('network');
  if (!/Approval policy is currently never\./.test(block)) v.push('approval policy');
  const roots = (block.match(/writable roots are (.*?)\.?\n/) ?? [])[1];
  if (!roots) v.push('writable roots not stated');
  else for (const root of [...roots.matchAll(/`([^`]+)`/g)].map(m => m[1])) if (!writable.includes(root)) v.push(`extra writable root ${root}`);
  const toolTexts = texts.filter(t => t.trimStart().startsWith('<tools>'));
  if (toolTexts.some(t => /(?:^|\n)- mcp__[A-Za-z0-9_]+:/.test(t))) v.push('deferred MCP or connector tools');
  const declared = toolDeclarations(items.filter(i => i.kind === 'tools').flatMap(i => i.value));
  if (!declared.names.length) v.push('no tool declarations found');
  if (declared.names.some(n => n.startsWith('mcp__'))) v.push('MCP or connector tools');
  if (declared.names.some(n => AGENT_TOOLS.test(n))) v.push('agent tools');
  if (declared.descriptions.some(d => EXTERNAL.test(d)) || toolTexts.some(t => EXTERNAL.test(t))) v.push('web, image, browser or computer tools');
  if (trace) {
    const turns = items.filter(i => i.kind === 'turn').map(i => i.value);
    if (!turns.length) v.push('no turn context');
    for (const t of turns) {
      if (t.approval_policy !== 'never') v.push('approval policy in trace');
      if (t.sandbox_policy?.type !== 'workspace-write' || t.sandbox_policy?.network_access !== false) v.push('sandbox policy in trace');
      if (t.permission_profile?.network !== 'restricted') v.push('network in permission profile');
      for (const e of t.permission_profile?.file_system?.entries ?? []) {
        if (e.access !== 'write') continue;
        const ok = (e.path?.type === 'special' && ['slash_tmp', 'tmpdir'].includes(e.path.value?.kind)) || (e.path?.type === 'path' && e.path.path === cwd);
        if (!ok) v.push(`extra write entry ${JSON.stringify(e.path)}`);
      }
    }
    const worlds = items.filter(i => i.kind === 'world').map(i => i.value?.state?.permissions ?? i.value?.permissions).filter(Boolean);
    if (!worlds.length || worlds.some(p => !Array.isArray(p.approved_command_prefixes) || p.approved_command_prefixes.length)) v.push('exec-policy approved command prefixes not proven empty');
  }
  return [...new Set(v)];
}

// Declarations of `codex debug prompt-input` output (a JSON array of input items).
export function renderedDeclarations(text) {
  const items = JSON.parse(text);
  return items.flatMap(item => item.type === 'additional_tools' ? [{ kind: 'tools', value: item.tools }]
    : item.type === 'message' && item.role === 'developer' ? [{ kind: 'developer', value: item.content }] : []);
}

// Declarations of a real rollout (JSON lines): tool declarations, developer messages, turn contexts,
// world state; tool outputs and user messages (content the model may read) are ignored.
export function traceDeclarations(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let record; try { record = JSON.parse(line); } catch { continue; }
    const p = record.payload;
    if (record.type === 'response_item' && p?.type === 'additional_tools') out.push({ kind: 'tools', value: p.tools });
    else if (record.type === 'response_item' && p?.type === 'message' && p.role === 'developer') out.push({ kind: 'developer', value: p.content });
    else if (record.type === 'turn_context') out.push({ kind: 'turn', value: p });
    else if (record.type === 'world_state') out.push({ kind: 'world', value: p });
  }
  return out;
}

// ---- Workspace quarantine (E-19-R3): persistent, auditable, fail-closed, outside the workspace ----
// A pending record is written before every sandboxed exec and removed only after the run is verified and
// accepted; a rejected, interrupted or failed run leaves it in place. AEE refuses any later workflow run in
// that workspace until the owner releases it explicitly; AEE never deletes or restores owner files.
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export function quarantineRoot(env = process.env) {
  if (env.AEE_STATE_DIR !== undefined) return path.isAbsolute(env.AEE_STATE_DIR) ? path.resolve(env.AEE_STATE_DIR) : null;  // relative refused
  if (env.NODE_TEST_CONTEXT !== undefined || process.env.NODE_TEST_CONTEXT !== undefined || directTestRun()) {
    // A caller-supplied environment without AEE_STATE_DIR keeps the process's explicit state directory.
    const own = process.env.AEE_STATE_DIR;
    if (env !== process.env && own !== undefined) return path.isAbsolute(own) ? path.resolve(own) : null;
    return testStateRoot();
  }
  return path.join(os.homedir(), '.local', 'state', 'aee');
}

// INT-09Z-FIN-P1 (O3 incident): a process run by the Node test runner (`node --test` sets NODE_TEST_CONTEXT, which
// its children inherit) never resolves the user's default state directory, where an owner-activated account
// registry may live. Without an explicit AEE_STATE_DIR it gets one private directory (0700) under the repository's
// git-ignored `.aee/test-state/` - outside /tmp and the OS temporary directory, which the E-19 sandbox treats as
// writable - exported to process.env so the children it spawns share it. Fails closed (null: every caller refuses)
// when that directory cannot be created. Resolution outside the test runner (and direct test-file runs) is unchanged.
let testStateDir;
// INT-09Z-FIN-P1b: a test file of this repository run directly (`node tests/<name>.test.mjs`, no test runner) is
// covered too: the entry script resolves (real path) to a `*.test.{mjs,cjs,js}` file directly under `<repo>/tests`.
let directTest;
function directTestRun() {
  if (directTest === undefined) {
    try {
      // Native real paths return the file system's stored case (case-insensitive volumes: `TESTS/X.TEST.MJS`).
      const entry = process.argv[1] ? realpathSync.native(process.argv[1]) : '';
      const tests = path.join(realpathSync.native(fileURLToPath(new URL('../..', import.meta.url))), 'tests');
      directTest = path.dirname(entry) === tests && /\.test\.(?:mjs|cjs|js)$/i.test(entry);
    } catch { directTest = false; }
  }
  return directTest;
}
export function testStateRoot() {
  if (testStateDir === undefined) {
    try {
      const base = path.join(fileURLToPath(new URL('../..', import.meta.url)), '.aee', 'test-state');
      mkdirSync(base, { recursive: true, mode: 0o700 });
      testStateDir = realpathSync(mkdtempSync(path.join(base, 'run-')));
    } catch { testStateDir = null; }
  }
  if (testStateDir && process.env.AEE_STATE_DIR === undefined) process.env.AEE_STATE_DIR = testStateDir;  // never overrides an explicit value
  return testStateDir;
}
const keyOf = async workspace => createHash('sha256').update(await realPathOf(workspace)).digest('hex');
// State-owned aliases reserve old paths as well as identifying a relocated directory.
// Keys deliberately remain the legacy path hash: no generation or quarantine migration.
async function identityMap(stateDir) {
  const text = await readFile(path.join(stateDir, 'quarantine', 'identities.json'), 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (text === null) return { version: 1, entries: [] };
  const map = JSON.parse(text);
  if (map?.version !== 1 || !Array.isArray(map.entries) || map.entries.some(e => !/^[a-f0-9]{64}$/.test(e.key) || !Array.isArray(e.paths) || !e.paths.length || e.paths.some(p => !path.isAbsolute(p)) || typeof e.directory !== 'string')) throw new Error('workspace identity map invalid');
  if (new Set(map.entries.map(e => e.key)).size !== map.entries.length || new Set(map.entries.flatMap(e => e.paths)).size !== map.entries.flatMap(e => e.paths).length) throw new Error('workspace identity map ambiguous');
  return map;
}
async function directoryIdentity(workspace) {
  const info = await lstat(workspace, { bigint: true });
  if (!info.isDirectory()) throw new Error('workspace identity requires a directory');
  return `${info.dev}:${info.ino}:${info.birthtimeNs}`;
}
async function identityContext(stateDir, workspace, requestedKey) {
  const canonical = await realPathOf(workspace), directory = await directoryIdentity(canonical), map = await identityMap(stateDir);
  if (requestedKey !== undefined && !/^[a-f0-9]{64}$/.test(requestedKey)) throw new Error('workspace identity key invalid');
  const byPath = map.entries.find(e => e.paths.includes(canonical));
  const byDirectory = map.entries.filter(e => e.directory === directory);
  if (byDirectory.length > 1 || (byPath && byDirectory.length && byDirectory[0] !== byPath)) throw new Error('workspace identity ambiguous; owner inspection required');
  const pathKey = await keyOf(canonical);
  const selected = requestedKey ? map.entries.find(e => e.key === requestedKey) : byPath ?? byDirectory[0] ?? map.entries.find(e => e.key === pathKey);
  if (requestedKey && byPath && byPath.key !== requestedKey) throw new Error('workspace path already belongs to another identity');
  const key = requestedKey ?? selected?.key ?? pathKey;
  const stateRoot = createHash('sha256').update(await realPathOf(stateDir)).digest('hex');
  return { map, canonical, directory, key, selected, stateRoot, transition: !!selected && (selected.currentPath !== canonical || selected.directory !== directory || selected.stateRoot !== stateRoot) };
}
export async function workspaceIdentityKey(workspace, { stateDir = quarantineRoot() } = {}) {
  if (!stateDir || !path.isAbsolute(stateDir)) throw new Error('AEE_STATE_DIR must be absolute');
  return (await identityContext(stateDir, workspace)).key;
}
async function saveIdentity(stateDir, context) {
  const { map, canonical, directory, key } = context;
  let entry = map.entries.find(e => e.key === key);
  if (!entry) { entry = { key, paths: [], directory }; map.entries.push(entry); }
  if (!entry.paths.includes(canonical)) entry.paths.push(canonical);
  entry.directory = directory; entry.currentPath = canonical; entry.stateRoot = context.stateRoot;
  const file = path.join(stateDir, 'quarantine', 'identities.json'), temporary = `${file}.${process.pid}.tmp`;
  let created = false;
  try { await writeFile(temporary, JSON.stringify(map, null, 1), { mode: 0o600, flag: 'wx' }); created = true; await rename(temporary, file); }
  finally { if (created) await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
const recordPath = async (stateDir, workspace) => path.join(stateDir, 'quarantine', `${await workspaceIdentityKey(workspace, { stateDir })}.json`);
const bindingPath = async (stateDir, workspace) => path.join(stateDir, 'quarantine', `${await workspaceIdentityKey(workspace, { stateDir })}.binding.json`);

export async function quarantineStatus(stateDir, workspace) {
  const file = await recordPath(stateDir, workspace);
  const text = await readFile(file, 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (text === null) return null;
  try { return { file, ...JSON.parse(text) }; } catch { return { file, status: 'unreadable', workspace: await realPathOf(workspace) }; }
}

const auditHash = value => createHash('sha256').update(value).digest('hex');
async function auditChain(stateDir) {
  const file = path.join(stateDir, 'quarantine', 'audit.jsonl');
  const text = await readFile(file, 'utf8').catch(error => error.code === 'ENOENT' ? '' : Promise.reject(error));
  if (Buffer.byteLength(text) > 8 * 1024 * 1024 || (text && !text.endsWith('\n'))) throw new Error('quarantine audit truncated or capacity exceeded; preserve evidence');
  let previous = null, sequence = 0, legacy = '';
  for (const line of text.split('\n').slice(0, -1)) {
    if (!line) {
      if (sequence) throw new Error('quarantine audit blank row after chain start');
      legacy += '\n'; continue;
    }
    let row;
    try { row = JSON.parse(line); } catch { throw new Error('quarantine audit malformed; preserve evidence'); }
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('quarantine audit malformed; preserve evidence');
    if (row.auditVersion !== 2) {
      if (sequence) throw new Error('quarantine audit legacy row after chain start');
      legacy += line + '\n'; continue;
    }
    const { hash, ...body } = row;
    const expected = previous ?? auditHash(legacy);
    if (body.sequence !== sequence + 1 || body.previous !== expected || hash !== auditHash(JSON.stringify(body))) throw new Error('quarantine audit chain invalid; preserve evidence');
    sequence++; previous = hash;
  }
  return { sequence, head: previous ?? auditHash(legacy), legacyFingerprint: auditHash(legacy), legacyUnattested: Boolean(legacy) };
}
// One state-directory lock covers record reads, bindings, audit and final archive.
// A collision refuses before mutation; interrupted ownership is inspected manually.
async function quarantineMutation(stateDir, operation, faults = {}) {
  const dir = path.join(stateDir, 'quarantine');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lockFile = path.join(dir, 'audit.lock');
  const lock = await open(lockFile, 'wx', 0o600).catch(error => { throw new Error(`quarantine audit writer unavailable (${error.code}); preserve state and inspect interrupted writers`); });
  try {
    await auditChain(stateDir);
    if (faults.afterLock) await faults.afterLock();
    return await operation();
  } finally { await lock.close(); await unlink(lockFile); }
}
// Caller holds quarantineMutation; never acquire a nested audit lock.
async function audit(stateDir, entry) {
  const dir = path.join(stateDir, 'quarantine');
    const chain = await auditChain(stateDir);
    const body = { ...entry, at: new Date().toISOString(), auditVersion: 2, sequence: chain.sequence + 1, previous: chain.head,
      ...(chain.sequence === 0 ? { legacyFingerprint: chain.legacyFingerprint, legacyUnattested: chain.legacyUnattested } : {}) };
    const line = JSON.stringify({ ...body, hash: auditHash(JSON.stringify(body)) }) + '\n';
    const file = path.join(dir, 'audit.jsonl');
    const size = await lstat(file).then(info => info.size, error => error.code === 'ENOENT' ? 0 : Promise.reject(error));
    if (size + Buffer.byteLength(line) > 8 * 1024 * 1024) throw new Error('quarantine audit capacity exceeded; preserve evidence');
    await appendFile(file, line, { mode: 0o600 });
}


/** Read-only evidence; the digest binds an owner decision to this exact inspected state. */
export async function inspectQuarantine(stateDir, workspace, { identityKey } = {}) {
  const canonical = await realPathOf(workspace);
  const raw = async file => readFile(file, 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  const chain = await auditChain(stateDir);
  const identity = await identityContext(stateDir, canonical, identityKey);
  const file = path.join(stateDir, 'quarantine', `${identity.key}.json`);
  const binding = path.join(stateDir, 'quarantine', `${identity.key}.binding.json`);
  const evidence = { version: 2, workspaceKey: identity.key, workspacePath: auditHash(canonical), directory: identity.directory,
    stateRoot: auditHash(await realPathOf(stateDir)), identityMap: auditHash(JSON.stringify(identity.map)),
    quarantine: auditHash(await raw(file) ?? ''), binding: auditHash(await raw(binding) ?? ''), trustSet: await trustSet(canonical), auditHead: chain.head };
  const currentText = await raw(file);
  let current = null;
  if (currentText !== null) { try { current = { ...JSON.parse(currentText), file }; } catch { current = { file, status: 'unreadable' }; } }
  return { evidence, inspectionHash: auditHash(JSON.stringify(evidence)), chain, current, identityTransition: identity.transition };
}

/** Owner-attested prospective enrolment or relocation; retains all reserved old paths. */
export async function rebindQuarantine(stateDir, workspace, options = {}) {
  return quarantineMutation(stateDir, () => rebindQuarantineLocked(stateDir, workspace, options), options.faults);
}
async function rebindQuarantineLocked(stateDir, workspace, { owner = false, reason, inspectionHash, identityKey } = {}) {
  if (!owner || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('quarantine rebind requires owner attestation and a reason');
  const inspected = await inspectQuarantine(stateDir, workspace, { identityKey });
  if (!/^[a-f0-9]{64}$/.test(inspectionHash ?? '') || inspectionHash !== inspected.inspectionHash) throw new Error('quarantine rebind requires matching fresh inspection evidence');
  const identity = await identityContext(stateDir, workspace, identityKey);
  const identityFile = path.join(stateDir, 'quarantine', `${identity.key}.binding.json`);
  // A prospective rebind needs its own blocking record so a failed binding/map/audit
  // write cannot silently qualify a workspace that had no active record.
  const file = path.join(stateDir, 'quarantine', `${identity.key}.json`);
  let expectedQuarantine = inspected.evidence.quarantine;
  if (!inspected.current) {
    const pending = JSON.stringify({ status: 'rejected', reason: 'identity-rebind-in-progress', workspace: identity.canonical });
    await writeFile(file, pending, { flag: 'wx', mode: 0o600 });
    expectedQuarantine = auditHash(pending);
  }
  const binding = { kind: 'owner-rebind', trustSet: inspected.evidence.trustSet, workspaceKey: inspected.evidence.workspaceKey, inspectionHash, at: new Date().toISOString() };
  await writeFile(identityFile, JSON.stringify(binding, null, 1), { mode: 0o600 });
  await audit(stateDir, { event: 'rebound', phase: 'intent', workspace: await realPathOf(workspace), ownerAttested: true, reason: reason.trim(), inspectionHash, bindingHash: auditHash(JSON.stringify(binding)) });
  if (auditHash(await readFile(file, 'utf8').catch(error => error.code === 'ENOENT' ? '' : Promise.reject(error))) !== expectedQuarantine || await trustSet(workspace) !== inspected.evidence.trustSet || await directoryIdentity(await realPathOf(workspace)) !== inspected.evidence.directory) throw new Error('quarantine changed during rebind; blocking record preserved');
  await saveIdentity(stateDir, identity);
  await rename(file, `${file}.${Date.now()}.rebound`);
  return { status: 'rebound', inspectionHash, workspaceKey: inspected.evidence.workspaceKey };
}

// `pending` is exclusive (another run's record, live or stale, refuses); `rejected` always records.
export async function quarantineWrite(stateDir, workspace, data, { faults } = {}) {
  return quarantineMutation(stateDir, () => quarantineWriteLocked(stateDir, workspace, data), faults);
}
async function quarantineWriteLocked(stateDir, workspace, data) {
  const identity = await identityContext(stateDir, workspace);
  // Enrol only a first path. Relocation/replacement always requires owner rebind.
  if (!identity.selected) await saveIdentity(stateDir, identity);
  const file = await recordPath(stateDir, workspace);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const record = { workspace: await realPathOf(workspace), ...data, at: new Date().toISOString() };
  if (data.status === 'pending') {
    try { await writeFile(file, JSON.stringify(record, null, 1), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code === 'EEXIST') throw new Error('workspace quarantined or used by another sandboxed run; nothing launched'); throw error; }
  } else {
    const temporary = `${file}.${process.pid}.${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16)}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(record, null, 1), { mode: 0o600, flag: 'wx' });
      await rename(temporary, file);
    } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }
  await audit(stateDir, { event: data.status, workspace: record.workspace, mission: data.mission ?? null, run: data.run ?? null, reason: data.reason ?? null, undeclared: data.undeclared ?? [] });
}

export async function quarantineClear(stateDir, workspace, options) {
  return quarantineMutation(stateDir, () => quarantineClearLocked(stateDir, workspace, options), options?.faults);
}
async function quarantineClearLocked(stateDir, workspace, { event, mission, run, reason = null, owner = false, binding = null }) {
  const file = await recordPath(stateDir, workspace);
  const current = await quarantineStatus(stateDir, workspace);
  if (!current) return false;
  if (event === 'released' && !owner) throw new Error('quarantine release requires owner attestation');
  // Acceptance clears only this run's own pending record.
  if (event === 'accepted' && (current.status !== 'pending' || current.run !== run)) return false;
  if (event === 'published' && (!owner || current.run !== run)) return false;
  // Keep the blocking record until both the binding and audit writes have completed.
  // A failed binding/audit write must never expose an unguarded accepted workspace.
  if (['accepted', 'published'].includes(event) && binding) await writeFile(await bindingPath(stateDir, workspace), JSON.stringify({ workspace: current.workspace, ...binding, at: new Date().toISOString() }, null, 1), { mode: 0o600 });
  if (event === 'released') await rename(await bindingPath(stateDir, workspace), `${await bindingPath(stateDir, workspace)}.${Date.now()}.released`).catch(error => { if (error.code !== 'ENOENT') throw error; });
  // This audit entry precedes the release; the archived record proves the release completed.
  await audit(stateDir, { event, phase: 'intent', workspace: current.workspace ?? await realPathOf(workspace), mission: mission ?? current.mission ?? null, run: run ?? null, reason, ownerAttested: owner });
  await rename(file, `${file}.${Date.now()}.${event}`);
  return true;
}

// ---- Trust set of a workspace: everything an unsandboxed process may load as configuration ----
async function digestTree(root, acc, rel, depth = 0) {
  const info = await lstat(root).catch(() => null);
  if (!info) { acc.push(`${rel}:absent`); return; }
  if (info.isSymbolicLink()) { acc.push(`${rel}:link:${await readlink(root)}`); return; }
  if (info.isFile()) { acc.push(`${rel}:${createHash('sha256').update(await readFile(root)).digest('hex')}`); return; }
  if (!info.isDirectory()) { acc.push(`${rel}:special:${info.mode}`); return; }
  if (depth > 6) { acc.push(`${rel}:deep`); return; }
  const { readdir } = await import('node:fs/promises');
  for (const name of (await readdir(root)).sort()) await digestTree(path.join(root, name), acc, `${rel}/${name}`, depth + 1);
}
export async function trustSet(workspace) {
  const acc = [];
  for (const name of ['.codex', '.claude', '.mcp.json', '.agents']) await digestTree(path.join(workspace, name), acc, name);
  // Git: only execution-relevant metadata (config, hooks, attributes, indirections), not the object store.
  const git = path.join(workspace, '.git');
  const info = await lstat(git).catch(() => null);
  if (!info) acc.push('.git:absent');
  else if (!info.isDirectory()) await digestTree(git, acc, '.git');
  else for (const name of ['config', 'hooks', 'info', 'commondir', 'gitdir', 'config.worktree']) await digestTree(path.join(git, name), acc, `.git/${name}`);
  return createHash('sha256').update(acc.join('\n')).digest('hex');
}

// Git indirections (a `.git` file or `commondir`) whose target must itself be trusted.
export async function gitIndirections(workspace) {
  const out = [];
  const git = path.join(workspace, '.git');
  const info = await lstat(git).catch(() => null);
  if (info?.isFile()) {
    const target = ((await readFile(git, 'utf8')).match(/^gitdir:\s*(.+)$/m) ?? [])[1];
    if (target) {
      const dir = path.resolve(workspace, target.trim()); out.push(dir);
      const common = await readFile(path.join(dir, 'commondir'), 'utf8').catch(() => null);
      if (common) out.push(path.resolve(dir, common.trim()));
    }
  }
  return out;
}

// One guard for every AEE entry point that may start privileged processes in a workspace: an active
// quarantine refuses; a trust set changed since the last accepted sandboxed run is quarantined and refuses.
export async function workspaceGuard(workspace, { stateDir = quarantineRoot(), sandboxed = null, readOnly = false } = {}) {
  if (!stateDir) throw new Error('AEE_STATE_DIR must be absolute; nothing launched');
  await auditChain(stateDir);
  const current = await quarantineStatus(stateDir, workspace);
  if (current) throw Object.assign(new Error(`workspace quarantined (${current.status}, mission ${current.mission ?? 'unknown'}); inspect it, then release it with aee workflow release --owner-attested; nothing launched`), { code: 'workspace-quarantined' });
  const reasons = [];
  if ((await identityContext(stateDir, workspace)).transition) reasons.push('workspace identity changed; fresh owner inspection and rebind required');
  let binding = null;
  try {
    binding = JSON.parse(await readFile(await bindingPath(stateDir, workspace), 'utf8'));
    const isolated = binding?.kind === 'isolated-generation' && binding.projectKey === await workspaceIdentityKey(workspace, { stateDir })
      && /^[a-f0-9]{40,64}$/.test(binding.generation ?? '') && /^[a-f0-9]{64}$/.test(binding.receiptSha256 ?? '');
    if (!isolated && (!binding || typeof binding !== 'object' || Array.isArray(binding) || !/^[a-f0-9]{64}$/.test(binding.trustSet ?? ''))) {
      reasons.push('trust binding invalid');
    }
  } catch (error) { if (error.code !== 'ENOENT') reasons.push('trust binding unreadable'); }
  if (binding && /^[a-f0-9]{64}$/.test(binding.trustSet ?? '') && binding.trustSet !== await trustSet(workspace)) reasons.push('trust set changed since the last accepted sandboxed run');
  if (sandboxed) {
    const config = await projectConfigPresent(workspace);
    if (config.length) reasons.push(`project configuration present (${config.join(', ')})`);
    if (!sandboxed.gitAtGate && await lstat(path.join(workspace, '.git')).then(() => true, () => false)) reasons.push('Git metadata appeared after the gate');
  }
  if (reasons.length) {
    if (!readOnly) await quarantineWrite(stateDir, workspace, { status: 'rejected', mission: sandboxed?.mission ?? null, reason: 'trust-transition', violations: reasons });
    throw Object.assign(new Error(`workspace trust transition: ${reasons.join('; ')}; workspace ${readOnly ? 'would be quarantined' : 'quarantined'}; nothing launched`), { code: 'workspace-quarantined' });
  }
}
