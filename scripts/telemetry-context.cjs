// Local, opt-in enrichment of the native AIDD ledger. Never imports the global CLI.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { randomUUID } = require('node:crypto');
const DENIED = new Set(['EPERM', 'EACCES', 'EROFS']);
// AEE portability boundary: external AIDD helpers are selected explicitly, never bundled.
// This executes installed helper code; the owner must trust and authorize that directory.
const HELPER_FILES = ['telemetry-dir.cjs', 'git.cjs', 'consent.cjs'];
// Typed, actionable helper availability failure (CLI: `unavailable`, exit 4); nothing is discovered,
// installed or substituted.
class TelemetryHelpersError extends Error {
  constructor(reason, message) {
    super(message); this.code = 'TELEMETRY_HELPERS'; this.reason = reason;
  }
}
// Read-only location check shared by declaration and `preflight`; executes no helper code.
function helperDirectory(env = process.env) {
  const directory = env.AEE_AIDD_TELEMETRY_LIB;
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new TelemetryHelpersError('helper-directory-not-configured',
      'Declare requires an authorized absolute AEE_AIDD_TELEMETRY_LIB directory (owner-installed AIDD helpers)');
  }
  let root;
  try { root = fs.realpathSync(directory); } catch (error) {
    if (DENIED.has(error?.code)) throw new TelemetryPermissionError('helper directory', error);
    throw new TelemetryHelpersError('helper-directory-missing', 'AEE_AIDD_TELEMETRY_LIB does not exist; install/review the AIDD helpers or record telemetry unavailable');
  }
  if (!fs.statSync(root).isDirectory()) throw new TelemetryHelpersError('helper-directory-missing', 'AEE_AIDD_TELEMETRY_LIB is not a directory');
  const missing = HELPER_FILES.filter(name => {
    try { const file = path.join(root, name); fs.accessSync(file, fs.constants.R_OK); return !fs.statSync(file).isFile(); }
    catch (error) {
      if (DENIED.has(error?.code)) throw new TelemetryPermissionError(`helper file ${name}`, error);
      return true;
    }
  });
  if (missing.length) {
    throw new TelemetryHelpersError('helper-file-missing', `AIDD telemetry helper files missing: ${missing.join(', ')}`);
  }
  return root;
}
function nativeHelpers(env = process.env) {
  const root = helperDirectory(env);
  const { telemetryDir } = require(path.join(root, 'telemetry-dir.cjs'));
  const { git, headOf } = require(path.join(root, 'git.cjs'));
  const { decideConsent, parseConsentLog, identityFromStat } = require(path.join(root, 'consent.cjs'));
  const helpers = { telemetryDir, git, headOf, decideConsent, parseConsentLog, identityFromStat };
  if (Object.values(helpers).some(value => typeof value !== 'function')) {
    throw new TelemetryHelpersError('unsupported-helper-interface', 'Unsupported external AIDD telemetry helper interface');
  }
  return helpers;
}

// Reuse native consent rules without the hook's consent-closing side effect.
function hasConsent(context, env) {
  const { telemetryDir, git, decideConsent, parseConsentLog, identityFromStat } = nativeHelpers(env);
  if (env.AIDD_TELEMETRY === '0') return false;
  const file = path.join(telemetryDir({ env }), 'ledger', 'consents.jsonl');
  if (!fs.existsSync(file)) return false;
  const key = git(context.worktree, ['config', '--local', '--get', 'aidd.telemetry'], env);
  return decideConsent({ key: key.status === 0 ? key.stdout.trim() : null,
    log: parseConsentLog(fs.readFileSync(file, 'utf8')), realpath: context.common_dir,
    identity: identityFromStat(fs.statSync(context.common_dir, { bigint: true })) }).granted;
}

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing ${label}`);
  return value;
}

function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error('Invalid UTC timestamp');
  }
  return Date.parse(value);
}

// Reads the prefix present at open (a stable snapshot against concurrent appends). An unterminated
// final line may still be written by an active native writer: with a `tail` counter (ledger and
// rollout reads) it is yielded only when it parses, otherwise counted as `tail.incomplete` and
// reported explicitly; without `tail` (declarations, bindings) it is yielded and fails closed.
async function* lines(file, tail) {
  const size = fs.statSync(file).size;
  if (!size) return;
  const last = Buffer.alloc(1), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, last, 0, 1, size - 1); } finally { fs.closeSync(fd); }
  const stream = fs.createReadStream(file, { encoding: 'utf8', start: 0, end: size - 1 });
  const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let previous = null;
  try {
    for await (const line of reader) {
      if (previous !== null && previous.trim()) yield previous;
      previous = line;
    }
  } finally { reader.close(); stream.destroy(); }
  if (previous === null || !previous.trim()) return;
  if (tail && last[0] !== 0x0a) {
    try { JSON.parse(previous); } catch { tail.incomplete++; return; }
  }
  yield previous;
}

async function metadata(file) {
  for await (const line of lines(file)) {
    const row = JSON.parse(line);
    const meta = row.payload;
    if (row.type !== 'session_meta' || !meta || !meta.id || !path.basename(file).endsWith(`${meta.id}.jsonl`)) {
      throw new Error('Rollout identity does not match session_meta');
    }
    return meta;
  }
  throw new Error('Empty rollout');
}

function worktreeContext(cwd, env = process.env) {
  const { git, headOf } = nativeHelpers(env);
  const worktree = fs.realpathSync(cwd);
  const read = (args) => {
    const result = git(worktree, args, env);
    if (result.status !== 0) throw new Error('Cannot verify declared Git worktree');
    return result.stdout.trim();
  };
  const root = fs.realpathSync(read(['rev-parse', '--show-toplevel']));
  if (root !== worktree) throw new Error('Declare the worktree root');
  return {
    worktree, branch: headOf(worktree, env).branch,
    git_dir: fs.realpathSync(read(['rev-parse', '--absolute-git-dir'])),
    common_dir: fs.realpathSync(path.resolve(worktree, read(['rev-parse', '--git-common-dir']))),
    head: read(['rev-parse', 'HEAD']),
  };
}

// Sandboxed sessions (for example Codex workspace-write) may deny writes or mode changes outside
// their writable roots. Such denials become an explicit, typed `unavailable` outcome; nothing is
// retried, widened or partially written. Owner prerequisite: an in-workspace private --store.
class TelemetryPermissionError extends Error {
  constructor(operation, error) {
    super(`Telemetry declaration not permitted (${error.code} on ${operation}); record telemetry unavailable, ` +
      (operation.startsWith('helper') ? 'or have the owner make the reviewed helper installation readable'
        : 'or have the owner select a writable private --store inside the workspace'));
    this.code = 'TELEMETRY_PERMISSION'; this.cause = error.code; this.operation = operation;
  }
}
function permitted(operation, action) {
  try { return action(); } catch (error) {
    if (DENIED.has(error?.code)) throw new TelemetryPermissionError(operation, error);
    throw error;
  }
}

async function declare({ rollout, task, worktree, store, env = process.env, now = new Date() }) {
  const meta = await metadata(rollout);
  // Do not infer identity from cwd, the parent thread, or a caller-supplied label.
  if (!env.CODEX_THREAD_ID || env.CODEX_THREAD_ID !== meta.id) {
    throw new Error('CODEX_THREAD_ID must match the rollout session_meta.id');
  }
  const sessions = fs.realpathSync(path.join(env.CODEX_HOME || path.join(require('node:os').homedir(), '.codex'), 'sessions'));
  const realRollout = fs.realpathSync(rollout);
  if (!realRollout.startsWith(sessions + path.sep)) throw new Error('Rollout outside Codex sessions');
  const context = worktreeContext(worktree, env);
  if (!permitted('consent read', () => hasConsent(context, env))) throw new Error('Native AIDD consent required');
  const at = now.toISOString();
  if (instant(at) < instant(meta.timestamp)) throw new Error('Declaration predates session');
  const record = {
    version: 1, tool: 'codex', id: randomUUID(), at, thread_id: meta.id,
    observed: { cwd: meta.cwd ?? null, git_branch: meta.git?.branch ?? null, source: meta.source ?? null },
    declared: { task: requireText(task, 'task'), ...context },
  };
  permitted('store directory', () => fs.mkdirSync(path.dirname(store), { recursive: true, mode: 0o700 }));
  // Exclusive lock fails explicitly instead of racing another declaration writer.
  const lock = permitted('store lock', () => fs.openSync(`${store}.lock`, 'wx', 0o600));
  let failure = null;
  try { permitted('store append', () => fs.appendFileSync(store, JSON.stringify(record) + '\n', { mode: 0o600 })); }
  catch (error) { failure = error; }
  // Cleanup errors never mask the original failure; alone, they are reported explicitly.
  try { fs.closeSync(lock); permitted('store lock removal', () => fs.unlinkSync(`${store}.lock`)); }
  catch (error) { if (!failure) failure = error; }
  if (failure) throw failure;
  return record;
}

// Deterministic declaration preflight: bounded local metadata only. It loads no helper code,
// writes nothing and changes no permission. Access checks cannot observe sandbox policy, so a
// `ready` result is not a permission qualification; `declare` stays fail-closed at write time.
function nativeTelemetryDirectory(env) {
  // Documented AIDD precedence, used for diagnosis only; the helper's telemetryDir stays authoritative.
  if (env.AIDD_TELEMETRY_DIR) return { path: env.AIDD_TELEMETRY_DIR, source: 'AIDD_TELEMETRY_DIR' };
  if (env.AIDD_USER_CONFIG_DIR) return { path: path.join(env.AIDD_USER_CONFIG_DIR, 'telemetry'), source: 'AIDD_USER_CONFIG_DIR' };
  if (env.XDG_CONFIG_HOME) return { path: path.join(env.XDG_CONFIG_HOME, 'aidd', 'telemetry'), source: 'XDG_CONFIG_HOME' };
  return { path: path.join(env.HOME || require('node:os').homedir(), '.config', 'aidd', 'telemetry'), source: 'default' };
}
const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);
function existingAncestor(target) {
  let current = path.resolve(target);
  while (!fs.existsSync(current) && path.dirname(current) !== current) current = path.dirname(current);
  return current;
}
async function preflight({ rollout, worktree, store, env = process.env }) {
  const checks = [];
  const record = (check, status, reason) => checks.push({ check, status, reason });
  const attempt = (check, action) => {
    try { const reason = action(); record(check, reason?.status ?? 'ok', reason?.reason ?? null); }
    catch (error) { record(check, 'fail', error.reason ?? (DENIED.has(error?.code) || error?.code === 'TELEMETRY_PERMISSION' ? 'permission-denied' : error.message)); }
  };
  attempt('helpers', () => { helperDirectory(env); });
  attempt('thread-identity', () => { if (!env.CODEX_THREAD_ID) throw new Error('codex-thread-id-missing'); });
  if (rollout !== undefined) {
    try {
      const meta = await metadata(rollout);
      const sessions = fs.realpathSync(path.join(env.CODEX_HOME || path.join(require('node:os').homedir(), '.codex'), 'sessions'));
      if (!inside(fs.realpathSync(rollout), sessions)) record('rollout', 'fail', 'rollout-outside-codex-sessions');
      else if (env.CODEX_THREAD_ID && env.CODEX_THREAD_ID !== meta.id) record('rollout', 'fail', 'thread-identity-mismatch');
      else record('rollout', 'ok', null);
    } catch (error) { record('rollout', 'fail', DENIED.has(error?.code) ? 'permission-denied' : 'rollout-unreadable-or-invalid'); }
  } else record('rollout', 'not-checked', 'no --rollout supplied');
  const workspace = worktree !== undefined && fs.existsSync(worktree) ? fs.realpathSync(worktree) : null;
  attempt('store', () => {
    const ancestor = existingAncestor(path.dirname(path.resolve(store)));
    fs.accessSync(ancestor, fs.constants.W_OK);
    if (fs.existsSync(`${store}.lock`)) throw new Error('store-lock-present (inspect an abandoned lock manually)');
    if (workspace && !inside(fs.realpathSync(ancestor), workspace)) return { status: 'warn', reason: 'store-outside-workspace (sandboxed sessions may deny writes)' };
  });
  const telemetry = nativeTelemetryDirectory(env);
  attempt('native-consent-ledger', () => {
    if (env.AIDD_TELEMETRY === '0') throw new Error('native-telemetry-disabled (AIDD_TELEMETRY=0)');
    const consents = path.join(telemetry.path, 'ledger', 'consents.jsonl');
    if (!fs.existsSync(consents)) throw new Error('consent-ledger-missing (owner consent: aidd telemetry on)');
    fs.accessSync(consents, fs.constants.R_OK);
  });
  attempt('native-telemetry-writes', () => {
    if (!workspace) return { status: 'not-checked', reason: 'no --worktree supplied' };
    const real = fs.realpathSync(existingAncestor(telemetry.path));
    if (!inside(real, workspace)) {
      return { status: 'warn', reason: 'native-telemetry-dir-outside-workspace (native `aidd telemetry task` writes bindings there; a workspace-write sandbox needs an owner-configured writable root)' };
    }
  });
  const ready = !checks.some(check => check.status === 'fail');
  return { state: ready ? 'ready' : 'unavailable', reason: ready ? null : 'preflight-failed', checks,
    nativeTelemetryDirSource: telemetry.source,
    limitations: ['access checks do not observe sandbox policy; declare remains fail-closed (exit 4) on denial',
      'helper code is not loaded; its interface is validated only by declare'] };
}

async function readDeclarations(file) {
  if (!fs.existsSync(file)) return [];
  const records = [];
  for await (const line of lines(file)) {
    const row = JSON.parse(line);
    if (row.version !== 1 || row.tool !== 'codex' || !row.id || !row.thread_id || !row.declared?.task ||
        !row.declared.worktree || !row.declared.git_dir || !row.declared.common_dir || !row.observed) {
      throw new Error('Invalid context declaration; attribution refused');
    }
    instant(row.at);
    records.push(row);
  }
  return records;
}

function binding(declarations, thread, at) {
  const applicable = declarations.filter(row => row.thread_id === thread && instant(row.at) <= instant(at));
  if (!applicable.length) return { state: 'unknown', reason: 'no-explicit-thread-declaration' };
  const latest = Math.max(...applicable.map(row => instant(row.at)));
  const candidates = applicable.filter(row => instant(row.at) === latest);
  const distinct = new Set(candidates.map(row => JSON.stringify(row.declared)));
  if (distinct.size !== 1) return { state: 'ambiguous', reason: 'conflicting-declarations' };
  const row = candidates[0];
  return { state: 'declared', at: row.at, context: row.declared };
}

// Native AIDD Claude Code session bindings, read-only. `aidd telemetry task` writes
// them for the runtime CLAUDE_CODE_SESSION_ID; AEE never creates or repairs them.
const sessionFields = ['session_id', 'task', 'ticket', 'none', 'declared_at', 'by'];
const carryFields = ['session_id', 'from', 'at'];
const nullableText = value => value === null || (typeof value === 'string' && value.trim() !== '');
async function nativeSessions(directory) {
  requireText(directory, '--native-bindings');
  if (!fs.statSync(directory).isDirectory()) throw new Error('Native bindings path is not a directory');
  async function read(name, fields, valid) {
    const file = path.join(directory, name);
    if (!fs.existsSync(file)) return [];
    const rows = [];
    for await (const line of lines(file)) {
      const row = JSON.parse(line);
      if (!row || typeof row !== 'object' || Object.keys(row).sort().join() !== [...fields].sort().join() ||
          !valid(row)) throw new Error('Invalid native session binding; attribution refused');
      rows.push(row);
    }
    return rows;
  }
  const declarations = await read('sessions.jsonl', sessionFields, row => {
    instant(row.declared_at);
    return typeof row.session_id === 'string' && row.session_id !== '' && typeof row.none === 'boolean' &&
      nullableText(row.task) && nullableText(row.ticket) && typeof row.by === 'string' &&
      (row.none ? row.task === null && row.ticket === null : row.task !== null);
  });
  const carries = await read('carries.jsonl', carryFields, row => {
    instant(row.at);
    return [row.session_id, row.from].every(value => typeof value === 'string' && value !== '');
  });
  return { declarations, carries };
}

// Latest record at or before `at`; equal-time disagreement is ambiguous, not resolved.
function latestUpTo(rows, time, meaning, at) {
  const applicable = rows.filter(row => instant(time(row)) <= at);
  if (!applicable.length) return null;
  const latest = Math.max(...applicable.map(row => instant(time(row))));
  const candidates = applicable.filter(row => instant(time(row)) === latest);
  return new Set(candidates.map(row => JSON.stringify(meaning(row)))).size === 1 ? candidates[0] : { ambiguous: true };
}

function sessionBinding(native, session, at, visiting = new Set()) {
  const ambiguous = { state: 'ambiguous', reason: 'conflicting-native-session-bindings' };
  if (visiting.has(session)) return null;
  const declared = latestUpTo(native.declarations.filter(row => row.session_id === session), row => row.declared_at,
    row => [row.task, row.ticket, row.none], at);
  if (declared?.ambiguous) return ambiguous;
  if (declared) {
    const base = { source: 'session-declared', at: declared.declared_at };
    return declared.none ? { state: 'unattributed', reason: 'declared-none', ...base }
      : { state: 'declared', ...base, context: { task: declared.task, ticket: declared.ticket } };
  }
  const carry = latestUpTo(native.carries.filter(row => row.session_id === session), row => row.at, row => row.from, at);
  if (carry?.ambiguous) return ambiguous;
  if (!carry) return null;
  const inherited = sessionBinding(native, carry.from, instant(carry.at), new Set(visiting).add(session));
  if (!inherited || inherited.state === 'ambiguous') return inherited;
  return { ...inherited, source: 'session-carried', carried_from: carry.from };
}

// Claude Code subagent usage shares the parent session in native evidence; the ledger
// keeps the role but no individual subagent identity.
const claudeAgents = new Set(['main', 'subagent', 'advisor']);
function claudeRow(row, native) {
  const kind = claudeAgents.has(row.agent) ? row.agent : 'unknown';
  const agent = { kind, session_id: row.session_id ?? null,
    parent_session_id: kind === 'subagent' || kind === 'advisor' ? row.session_id ?? null : null,
    subagent_identity: kind === 'subagent' ? 'unavailable' : null };
  let attribution;
  if (typeof row.session_id !== 'string' || !row.session_id) {
    attribution = { state: 'unknown', reason: 'missing-native-session-identity' };
  } else {
    attribution = sessionBinding(native, row.session_id, instant(row.at)) ??
      { state: 'unknown', reason: 'no-native-session-declaration' };
  }
  return { ...row, observed: { ledger: { cwd: row.cwd, git_branch: row.git_branch, agent: row.agent }, agent },
    attribution };
}

// Per-field aggregates only: fields overlap by provider semantics (for example
// cache_write_1h is part of cache_write), so no cross-field total is computed.
function counterSummary(rows, fields) {
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  return {
    counters: Object.fromEntries(fields.map(field => [field, {
      valid: rows.filter(row => valid(row[field])).length,
      unavailable: rows.filter(row => row[field] == null).length,
      invalid: rows.filter(row => row[field] != null && !valid(row[field])).length,
    }])),
    measured: Object.fromEntries(fields.map(field => [field,
      rows.reduce((sum, row) => sum + (valid(row[field]) ? row[field] : 0), 0)])),
  };
}

// Duplicate records are compared by JSON meaning: object keys sorted recursively, array order kept.
function canonical(value) {
  return JSON.stringify(value, (key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item);
}

// `stats`: incomplete rollout tails and rollouts whose usage events use only an unsupported format
// (legacy `token_count` without `token_usage_record` response identities).
async function evidence(rollouts, from, until, stats = { incompleteTail: 0, unsupportedFormat: 0 }) {
  const found = new Map();
  const sources = await Promise.all(rollouts.map(async file => ({ file, meta: await metadata(file) })));
  const metas = new Map();
  for (const { meta } of sources) {
    if (metas.has(meta.id) && canonical(metas.get(meta.id)) !== canonical(meta)) {
      throw new Error('Conflicting rollout metadata');
    }
    metas.set(meta.id, meta);
  }
  function rootOf(meta, visited = new Set()) {
    if (visited.has(meta.id)) return null;
    visited.add(meta.id);
    const parent = meta.source?.subagent?.thread_spawn?.parent_thread_id;
    if (!parent) return meta.source?.subagent ? null : meta.id;
    return metas.has(parent) ? rootOf(metas.get(parent), visited) : null;
  }
  for (const { file, meta } of sources) {
    let cwd = meta.cwd ?? null, records = 0, legacy = 0;
    const tail = { incomplete: 0 };
    for await (const line of lines(file, tail)) {
      // Ignore message bodies, tools, prompts and other events without decoding them. Escaped
      // quotes inside bodies cannot match; the top-level type is checked after decoding, so the
      // filter does not depend on serialized key order.
      if (!/"type"\s*:\s*"(?:turn_context|token_usage_record)"/.test(line)) {
        if (/"type"\s*:\s*"token_count"/.test(line)) legacy++;
        continue;
      }
      const row = JSON.parse(line);
      if (row.type === 'turn_context') { cwd = row.payload?.cwd ?? meta.cwd ?? null; continue; }
      if (row.type !== 'token_usage_record') continue;
      records++;
      if (instant(row.timestamp) < from || instant(row.timestamp) >= until) continue;
      const p = row.payload;
      if (!p?.response_id) throw new Error('Usage record without response identity');
      const spawn = meta.source?.subagent?.thread_spawn;
      const root = rootOf(meta);
      const identityValid = p.thread_id === meta.id && typeof p.session_id === 'string' &&
        (root ? p.session_id === root : Boolean(meta.source?.subagent && !spawn));
      const value = {
        thread_id: meta.id, session_id: p.session_id, at: row.timestamp,
        agent: spawn ? { kind: 'child', parent_thread_id: spawn.parent_thread_id, path: spawn.agent_path ?? null }
          : meta.source?.subagent ? { kind: 'subagent', source: meta.source.subagent }
            : { kind: 'main' },
        cwd, git_branch: meta.git?.branch ?? null,
        identity_valid: Boolean(identityValid), parent_chain_known: !spawn || root !== null,
      };
      const previous = found.get(p.response_id);
      if (previous && canonical(previous) !== canonical(value)) found.set(p.response_id, { conflict: true });
      else if (!previous) found.set(p.response_id, value);
    }
    stats.incompleteTail += tail.incomplete;
    if (!records && legacy) stats.unsupportedFormat++;
  }
  return found;
}

// UTC daily partitions intersecting the half-open interval [start, end).
function partitionDates(start, end) {
  const dayLength = 24 * 60 * 60 * 1000, dates = [];
  for (let day = Math.floor(start / dayLength) * dayLength; day < end; day += dayLength) {
    dates.push(new Date(day).toISOString().slice(0, 10));
  }
  return dates;
}

async function* ledgerLines(ledger, ledgerDir, start, end, skipMissing = false, tail = undefined) {
  if (ledger !== undefined) { yield* lines(ledger, tail); return; }
  for (const date of partitionDates(start, end)) {
    try { yield* lines(path.join(ledgerDir, `${date}.jsonl`), tail); }
    catch (error) {
      if (error.code === 'ENOENT' && skipMissing) continue;
      if (error.code === 'ENOENT') throw new Error(`Missing required UTC ledger partition: ${date}`);
      throw error;
    }
  }
}

// `skipMissingPartitions` is a library-only option for callers that report missing
// partitions themselves (telemetry-measure.cjs); the CLI always fails closed.
async function report({ ledger, ledgerDir, rollouts, declarations, nativeBindings, from, until, coverage = false,
  skipMissingPartitions = false, onIncomplete, includeRows = false }) {
  if ((ledger !== undefined) === (ledgerDir !== undefined)) {
    throw new Error('Exactly one ledger input is required: --ledger or --ledger-dir');
  }
  requireText(ledger !== undefined ? ledger : ledgerDir, ledger !== undefined ? '--ledger' : '--ledger-dir');
  const start = instant(from), end = instant(until);
  if (start >= end) throw new Error('Empty or reversed interval');
  const sourceStats = { incompleteTail: 0, unsupportedFormat: 0 };
  const facts = await evidence(rollouts, start, end, sourceStats);
  const bindings = await readDeclarations(declarations);
  const native = nativeBindings === undefined ? null : await nativeSessions(nativeBindings);
  const seen = new Map(), ledgerTail = { incomplete: 0 };
  for await (const line of ledgerLines(ledger, ledgerDir, start, end, skipMissingPartitions, ledgerTail)) {
    const row = JSON.parse(line);
    if (instant(row.at) < start || instant(row.at) >= end) continue;
    const key = `${row.tool}\0${requireText(row.key, 'ledger key')}`;
    if (seen.has(key) && canonical(seen.get(key)) !== canonical(row)) {
      throw new Error('Conflicting ledger duplicates; counting refused');
    }
    seen.set(key, row);
  }
  const rows = [...seen.values()].map(row => {
    if (row.tool === 'claude-code' && native) return claudeRow(row, native);
    if (row.tool !== 'codex') return { ...row, attribution: { state: 'native', reason: 'non-codex-unchanged' } };
    const fact = facts.get(row.key);
    let attribution;
    if (!fact) attribution = { state: 'unknown', reason: 'missing-rollout-evidence' };
    else if (!fact.conflict && fact.parent_chain_known === false) {
      attribution = { state: 'unknown', reason: 'missing-parent-rollout-evidence' };
    } else if (fact.conflict || !fact.identity_valid || row.session_id !== fact.session_id || row.at !== fact.at) {
      attribution = { state: 'ambiguous', reason: 'conflicting-identity-or-usage-evidence' };
    } else attribution = binding(bindings, fact.thread_id, row.at);
    return { ...row, observed: { ledger: { cwd: row.cwd, git_branch: row.git_branch, agent: row.agent },
      rollout: fact ?? null }, attribution };
  });
  if (onIncomplete && (ledgerTail.incomplete || sourceStats.incompleteTail || sourceStats.unsupportedFormat)) {
    onIncomplete({ ledgerIncompleteTail: ledgerTail.incomplete, rolloutIncompleteTail: sourceStats.incompleteTail,
      unsupportedRolloutFormat: sourceStats.unsupportedFormat });
  }
  if (!coverage) return rows;
  // A read-only reconciliation of supplied evidence, never a collection receipt.
  const codex = rows.filter(row => row.tool === 'codex');
  const keys = new Set(codex.map(row => row.key));
  const attribution = { declared: 0, unknown: 0, ambiguous: 0 };
  for (const row of codex) attribution[row.attribution.state]++;
  const fields = ['input', 'cache_read', 'cache_write', 'output', 'reasoning'];
  const { counters, measured } = counterSummary(codex, fields);
  const claude = rows.filter(row => row.tool === 'claude-code');
  const claudeFields = ['input', 'cache_read', 'cache_write', 'cache_write_1h', 'output', 'reasoning'];
  const claudeAttribution = native ? { declared: 0, unattributed: 0, unknown: 0, ambiguous: 0 } : 'not-evaluated';
  if (native) for (const row of claude) claudeAttribution[row.attribution.state]++;
  const byAgent = Object.fromEntries(['main', 'subagent', 'advisor', 'unknown'].map(kind => {
    const subset = claude.filter(row => (claudeAgents.has(row.agent) ? row.agent : 'unknown') === kind);
    return [kind, { rows: subset.length, measured: counterSummary(subset, claudeFields).measured }];
  }));
  const summary = {
    version: 1, scope: 'supplied-codex-evidence-and-native-ledger-rows', from, until,
    sourceResponses: facts.size, ledgerResponses: codex.length,
    sourceWithoutLedger: [...facts.keys()].filter(key => !keys.has(key)).length,
    ledgerWithoutSource: codex.filter(row => !facts.has(row.key)).length,
    conflictingSourceResponses: [...facts.values()].filter(fact => fact.conflict).length,
    attribution, counters, measured, nonCodexRows: rows.length - codex.length,
    // Explicit, never silently dropped: rows of tools without a supported attribution path,
    // unterminated unparsable final lines (writer still active) and legacy rollout formats.
    unsupportedToolRows: rows.filter(row => row.tool !== 'codex' && row.tool !== 'claude-code').length,
    incomplete: { ledgerTailLines: ledgerTail.incomplete, rolloutTailLines: sourceStats.incompleteTail,
      unsupportedRolloutFormats: sourceStats.unsupportedFormat },
    claudeCode: { scope: 'supplied-native-ledger-rows', rows: claude.length,
      sessions: new Set(claude.map(row => row.session_id).filter(Boolean)).size, attribution: claudeAttribution,
      ...counterSummary(claude, claudeFields), byAgent },
    // Ledger token counters only; quota and pricing are different measures.
    subscriptionQuota: 'unavailable', estimatedApiCost: 'not-computed',
    // Completeness of the supplied set cannot prove discovery of all threads.
    collectionCompleteness: 'unqualified',
  };
  // One read for rows and coverage (library callers needing a consistent observation).
  return includeRows ? { rows, coverage: summary } : summary;
}

async function main(args) {
  const command = args.shift(), options = {}, rollouts = [];
  const allowed = new Set(['rollout', 'task', 'worktree', 'store', 'ledger', 'ledger-dir', 'native-bindings', 'from', 'until']);
  while (args.length) {
    const flag = args.shift();
    if (!flag.startsWith('--') || !allowed.has(flag.slice(2))) throw new Error(`Unknown option ${flag}`);
    const value = requireText(args.shift(), flag);
    if (value.startsWith('--')) throw new Error(`Missing ${flag}`);
    if (flag === '--rollout') rollouts.push(value);
    else if (options[flag.slice(2)] !== undefined) throw new Error(`Duplicate ${flag}`);
    else options[flag.slice(2)] = value;
  }
  const store = requireText(options.store, '--store (explicit private sidecar path)');
  if (command === 'preflight') {
    if (rollouts.length > 1) throw new Error('Preflight accepts at most one --rollout');
    const result = await preflight({ rollout: rollouts[0], worktree: options.worktree, store });
    console.log(JSON.stringify(result));
    if (result.state !== 'ready') process.exitCode = 4;
  } else if (command === 'declare') {
    if (rollouts.length !== 1) throw new Error('Declare requires exactly one --rollout');
    const result = await declare({ ...options, rollout: rollouts[0], store });
    console.log(JSON.stringify({ state: 'declared', thread_id: result.thread_id, at: result.at }));
  } else if (command === 'report' || command === 'coverage') {
    const result = await report({ ...options, ledgerDir: options['ledger-dir'],
      nativeBindings: options['native-bindings'], rollouts, declarations: store, coverage: command === 'coverage',
      // JSONL report rows stay unchanged; excluded input is reported on stderr, never dropped silently.
      onIncomplete: command === 'report' ? value => console.error(`incomplete input excluded: ${JSON.stringify(value)}`) : undefined });
    if (command === 'coverage') console.log(JSON.stringify(result));
    else for (const row of result) console.log(JSON.stringify(row));
  } else throw new Error('Expected preflight, declare, report or coverage');
}

module.exports = { TelemetryPermissionError, TelemetryHelpersError, helperDirectory, preflight, metadata, worktreeContext, declare, binding, sessionBinding, report, main,
  instant, lines, partitionDates, readDeclarations, nativeSessions, claudeAgents };
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  // Permission denial: machine-readable `unavailable` result (exit 4) usable as the mission's
  // `--telemetry unavailable --telemetry-reason` prerequisite instead of a generic failure.
  if (error?.code === 'TELEMETRY_PERMISSION') {
    console.log(JSON.stringify({ state: 'unavailable', reason: 'permission-denied', errno: error.cause, operation: error.operation }));
    console.error(error.message); process.exitCode = 4; return;
  }
  if (error?.code === 'TELEMETRY_HELPERS') {
    console.log(JSON.stringify({ state: 'unavailable', reason: 'helpers-unavailable', detail: error.reason }));
    console.error(error.message); process.exitCode = 4; return;
  }
  console.error(error.message); process.exitCode = 1;
});
