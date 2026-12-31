#!/usr/bin/env node
// Prints one budget-gate quota snapshot on stdout for the runner's owner-selected `snapshotCommand`.
// Supported native interfaces only; failure exits non-zero so admission refuses. No identity is printed.
import { spawn } from 'node:child_process';
import { lstat, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromCodexRateLimits, fromClaudeStatusline, manualSnapshot, claudeObservation, claudeActivity, advanceActivity, preferManualSelection, storedClaudeSnapshot, claudeFreshness } from '../core/quota-snapshot.mjs';

const TIMEOUT_MS = 20000;
const USAGE = 'usage: quota-snapshot.mjs codex [--codex-bin ABSOLUTE_PATH] | claude --store STORE.json [--max-age-seconds N] | claude-statusline --file STATUSLINE.json | manual --file SNAPSHOT.json | prefer-manual --file SNAPSHOT.json -- <codex|claude ...> | claude-capture --store ABSOLUTE_STORE.json';
const WRITTEN = ['new', 'changed', 'reset'];
const LOCK_STALE_MS = 10000;
let active;
// The runner's timeout or interruption terminates this process: never leave the app-server behind.

// Bounded, redacted stderr diagnostics (INT-09D4.3, INT-09Z-B1): stderr is kept as a bounded tail of whole lines
// (STDERR_TAIL characters; a cut drops the partial first line, so a label is never separated from its secret);
// everything kept is redacted first (home paths, emails, authorization credentials, attached MySQL passwords,
// labelled secrets, bearer/API tokens, long opaque identifiers) and only then cut to one DIAGNOSTIC_MAX line.
// The cause is classified from evidence, never assumed: a state-database message is reported as such,
// anything else keeps its own class. Diagnostics never change the outcome: failure still exits non-zero.
const STDERR_TAIL = 16384, DIAGNOSTIC_MAX = 240;
/** Last `max` characters on a line boundary (Z-10): a cut never keeps a partial first line. */
export function boundedTail(text, max = STDERR_TAIL) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  const tail = s.slice(-max), nl = tail.indexOf('\n');
  return nl === -1 ? '' : tail.slice(nl + 1);
}
/** Streaming whole-line tail (Z-10): once a cut falls inside a line, the rest of that line is discarded across
 * chunks until its newline, so a later chunk is never mistaken for a whole line; a cut is marked `[truncated]`. */
export function stderrCollector(max = STDERR_TAIL) {
  let text = '', discarding = false, truncated = false;
  return {
    push(chunk) {
      let s = String(chunk);
      if (discarding) { const nl = s.indexOf('\n'); if (nl === -1) return; s = s.slice(nl + 1); discarding = false; }
      text += s;
      if (text.length > max) {
        truncated = true;
        const tail = text.slice(-max), nl = tail.indexOf('\n');
        if (nl === -1) { text = ''; discarding = true; } else text = tail.slice(nl + 1);
      }
    },
    get text() { return truncated ? `[truncated]\n${text}` : text; },
  };
}
const credentialShaped = v => /[0-9._~+/=-]/.test(v) || v.length >= 20;
// Authorization header values (Z-06), any case: the scheme name stays, the credential never; Digest parameters are
// masked to the end of the line; a quoted value is masked to its closing quote; an unquoted value without scheme is
// masked only when credential-shaped (prose such as "authorization: required" stays).
const AUTH_LINE = /(\b(?:proxy-)?authorization["']?\s*[:=]\s*)(["']?)(?:(bearer|basic|digest|token|negotiate)\s+)?(?!\[redacted\])([^\n]*)/gi;
export function redactAuthorization(text) {
  return String(text).replace(AUTH_LINE, (m, label, quote, scheme, rest) => {
    if (scheme && /^digest$/i.test(scheme)) return `${label}${quote}${scheme} [redacted]`;
    if (scheme && !quote && (rest[0] === '"' || rest[0] === "'")) { const i = rest.indexOf(rest[0], 1); return `${label}${scheme} ${rest[0]}[redacted]${i === -1 ? '' : rest.slice(i)}`; }
    let value, tail;
    if (quote) { const i = rest.indexOf(quote); value = i === -1 ? rest : rest.slice(0, i); tail = i === -1 ? '' : rest.slice(i); }
    else { value = /^[^\s"',;}]*/.exec(rest)[0]; tail = rest.slice(value.length); }
    if (!value || value.includes('[redacted]') || (!scheme && !quote && !credentialShaped(value))) return m;
    return `${label}${quote}${scheme ? `${scheme} ` : ''}[redacted]${tail}`;
  });
}
// Tokenize each MySQL command using the same quote/escape rules for its boundary and
// its attached -p argument. A second regex parser would disagree on escaped quotes/separators.
function maskMysqlCommands(text) {
  const clients = /\b(?:mysql|mysqldump|mysqladmin|mysqlimport|mariadb|mariadb-dump)\b/g;
  let out = '', at = 0, match;
  while ((match = clients.exec(text))) {
    out += text.slice(at, clients.lastIndex);
    let end = clients.lastIndex;
    while (end < text.length && !';|&\n'.includes(text[end])) {
      if (/\s/.test(text[end])) { out += text[end++]; continue; }
      const start = end; let quote = null, word = '';
      for (; end < text.length; end++) {
        const ch = text[end];
        if (ch === '\\' && quote !== "'") {
          if (end + 1 < text.length) word += text[++end];
          continue;
        }
        if (quote) { if (ch === quote) quote = null; else word += ch; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (/\s/.test(ch) || ';|&'.includes(ch)) break;
        else word += ch;
      }
      out += word.startsWith('-p') && word.length > 2 ? '-p[redacted]' : text.slice(start, end);
    }
    at = end; clients.lastIndex = end;
  }
  return out + text.slice(at);
}

export function redactDiagnostic(text, home = process.env.HOME) {
  const cut = String(text ?? '').length > STDERR_TAIL;
  let out = boundedTail(text);
  if (cut && !out) return '[truncated]';
  if (home && home.length > 1) out = out.split(home).join('~');
  out = redactAuthorization(out.replace(/\/(Users|home)\/[^/\s]+/g, '/$1/~').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]'))
    .replace(/\bDigest\s+(?=[\w-]+=)(?!\[redacted\])[^\n]*/gi, 'Digest [redacted]')
    .replace(/\b(basic|negotiate)\s+(?!\[redacted\])(?=[A-Za-z0-9._~+/=-]*[0-9._~+/=-]|[A-Za-z0-9._~+/=-]{20,})[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [redacted]')
    // Attached passwords of MySQL-family clients only (other tools' -p flags stay), quoted values included.
    // (From the client name to the end of its line: linear, whatever the length of the arguments.)
    .replace(/[\s\S]*/, maskMysqlCommands)
    .replace(/((?:^|\s)--(?:password|passwd|token|secret|api[-_]?key|access[-_]?token)(?:\s+|=))(?!\[redacted\])(?!-)("[^"\n]*"|'[^'\n]*'|\S+)/gi, '$1[redacted]')
    .replace(/\b((?:set-)?cookie)(\s*[:=]\s*)(?!\[redacted\])[^\n]+/gi, '$1$2[redacted]')
    // Labelled secrets need an assignment separator (prose such as "password reset required" stays).
    // (Environment-style names such as PGPASSWORD or MYSQL_PWD included.)
    .replace(/\b([A-Za-z0-9_]*?(?:token|api[_-]?key|secret|password|passwd|pwd))\b(\s*[:=]\s*)(?!\[redacted\])("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, '$1$2[redacted]')
    .replace(/\b(bearer)(\s+)(?!\[redacted\])\S+/gi, '$1$2[redacted]')
    .replace(/\b(token|api[_-]?key|secret)(\s+)(?!\[redacted\])(?=\S*[0-9._~+/=-]|\S{20,})\S+/gi, '$1$2[redacted]')
    .replace(/\b(sk|rt|ey)[A-Za-z0-9_-]{16,}/g, '[redacted]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ').trim();
  return out.length > DIAGNOSTIC_MAX ? `…${out.slice(-DIAGNOSTIC_MAX)}` : out;
}
export function classifyCodexFailure(stderr) {
  if (/sqlite|state (db|database)|database (is locked|disk image)|unable to open database/i.test(stderr)) return 'state-database';
  if (/operation not permitted|permission denied|sandbox|EACCES|EPERM/i.test(stderr)) return 'permission';
  if (/not logged in|login required|unauthori[sz]ed|authenticat/i.test(stderr)) return 'authentication';
  if (/network|connect|dns|timed? ?out|ENOTFOUND|ECONNREFUSED/i.test(stderr)) return 'network';
  return stderr ? 'other' : 'no-diagnostic';
}
const CODEX_NEXT = {
  'state-database': 'the app-server could not use its local state database: request native approval for the same acquisition command when authorized by the owner and supported by the harness; stop if refused; sandbox permissions are not widened. Otherwise use the owner-authorized manual-recovery path',
  permission: 'a sandbox or file permission refused the app-server: request native approval for the same acquisition command when authorized by the owner and supported by the harness; stop if refused; sandbox permissions are not widened. Otherwise use the owner-authorized manual-recovery path',
  authentication: 'sign in with the Codex CLI in an ordinary terminal, then retry',
  network: 'the app-server could not reach the provider: retry when connectivity is restored',
  other: 'inspect the diagnostic before retrying; use native approval only when authorized by the owner and supported by the harness, or owner-authorized manual-recovery; stop if refused',
  'no-diagnostic': 'no cause established: inspect the native command before retrying; use native approval only when authorized by the owner and supported by the harness, or owner-authorized manual-recovery; stop if refused',
};
export function codexFailure(reason, stderr) {
  const diagnostic = redactDiagnostic(stderr);
  const cause = classifyCodexFailure(diagnostic);
  return new Error(`acquisition failed: codex app-server ${reason} (cause: ${cause}${diagnostic ? `; stderr: ${diagnostic}` : ''}). Next: ${CODEX_NEXT[cause]}`);
}

// Codex app-server JSON-RPC over stdio: initialize, then the documented `account/rateLimits/read`.
function readCodex(bin) {
  return new Promise((resolve, reject) => {
    const child = active = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '', done = false;
    const stderr = stderrCollector();
    child.stderr.on('data', chunk => stderr.push(chunk));
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      child.stderr.destroy();   // an orphaned descendant holding a pipe must not keep acquisition alive
      child.stdout.destroy();
      buffer = '';
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 1000).unref();
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(codexFailure('did not answer in time', stderr.text)), TIMEOUT_MS);
    const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on('error', error => finish(codexFailure(`unavailable (${error.code ?? 'spawn error'})`, stderr.text)));
    // INT-09Z-B1 (Z-10): the final stderr chunk may arrive after 'exit'; wait for 'close' (streams drained), bounded
    // by a short grace so an orphaned descendant holding stderr open does not turn an exit into a timeout.
    child.on('exit', code => {
      const report = () => finish(codexFailure(`exited (${code}) before answering`, stderr.text));
      const grace = setTimeout(report, 500);
      child.once('close', () => { clearTimeout(grace); report(); });
    });
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      if (done) return;
      buffer += chunk;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        let message;
        try { message = JSON.parse(line); } catch { return finish(codexFailure('emitted invalid JSON', stderr.text)); }
        if ('method' in message) continue; // server notifications and requests are not our responses
        if (message.id === 1) {
          if (message.error) return finish(codexFailure('initialization refused', stderr.text));
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (message.id === 2) {
          if (message.error) return finish(new Error(`native evidence unavailable: codex rate limits not provided (${redactDiagnostic(message.error.message ?? 'error')})`));
          finish(null, { result: message.result, capturedAt: Date.now() });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'aee-quota-snapshot', version: '1' } } });
  });
}

// Private store access: a regular, owner-only file, never followed through a symbolic link.
async function readPrivate(file, label) {
  let info;
  try { info = await lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!info.isFile()) throw new Error(`${label} must be a regular file`);
  if (info.mode & 0o077) throw new Error(`${label} must be private (mode 0600)`);
  return JSON.parse(await readFile(file, 'utf8'));
}
async function readStore(file) {
  const value = await readPrivate(file, 'claude quota store');
  return value === null ? null : storedClaudeSnapshot(value);
}
// Private provenance record beside the store; an unreadable one only loses refresh evidence.
const activityFile = file => `${file}.activity`;
async function readActivity(file) {
  try { return await readPrivate(activityFile(file), 'claude quota activity') ?? {}; } catch { return {}; }
}

async function writePrivate(file, value) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(`${JSON.stringify(value)}\n`); await handle.sync(); } finally { await handle.close(); }
  await rename(temp, file).catch(async error => { await unlink(temp).catch(() => {}); throw error; });
}

async function lock(file) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await open(`${file}.lock`, 'wx', 0o600); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const { mtimeMs } = await stat(`${file}.lock`).catch(() => ({ mtimeMs: 0 }));
      if (Date.now() - mtimeMs < LOCK_STALE_MS) return null; // another session is writing: skip this render
      await unlink(`${file}.lock`).catch(() => {});
    }
  }
  return null;
}

// Status line command: convert stdin, store only the normalized snapshot atomically when it carries
// new information, and print a short display line. Display failures never block the Claude session.
async function capture(file, input) {
  let observed, parsed;
  try { parsed = JSON.parse(input); observed = fromClaudeStatusline(parsed, Date.now()); } catch { return 'quota: unavailable'; }
  const held = await lock(file);
  if (held) {
    try {
      const record = await readActivity(file);
      const { responded, sessions } = advanceActivity(record, claudeActivity(parsed));
      const kind = claudeObservation(await readStore(file), observed, { responded });
      const written = WRITTEN.includes(kind);
      if (written) await writePrivate(file, observed);
      // Provenance: when the reading last changed (the only re-dating) versus when a provider response was
      // last seen with an unchanged reading (diagnostic only, never freshness).
      // Receipt of any observation (schema 3, INT-09D4.1): diagnostic only, never measurement freshness.
      // Throttled to one write per minute while the classification is unchanged.
      const previousReceipt = Date.parse(record.observedAt ?? '');
      const observedAt = written || kind !== record.lastObservation || !(observed.capturedAt && Date.parse(observed.capturedAt) - previousReceipt < 60000)
        ? observed.capturedAt : record.observedAt;
      const next = { schemaVersion: 3, sessions,
        changedAt: written ? observed.capturedAt : record.changedAt ?? null,
        responseAt: kind === 'response-unchanged' ? observed.capturedAt : record.responseAt ?? null,
        observedAt,
        lastObservation: kind };
      if (JSON.stringify(next) !== JSON.stringify(record)) await writePrivate(activityFile(file), next);
    } finally { await held.close(); await unlink(`${file}.lock`).catch(() => {}); }
  }
  const label = { fiveHour: '5h', weekly: '7d' };
  return `quota ${Object.entries(observed.windows).map(([n, w]) => `${label[n]} ${w.usedPercent}%`).join(' · ')}`;
}

const stdin = async () => { let data = ''; for await (const chunk of process.stdin) data += chunk; return data; };

async function main(args) {
  const [mode, flag, value, ...rest] = args;
  if (mode === 'codex' && (flag === undefined || (flag === '--codex-bin' && value && path.isAbsolute(value) && !rest.length))) {
    const { result, capturedAt } = await readCodex(value ?? 'codex');
    return fromCodexRateLimits(result, capturedAt);
  }
  // A saved status line document is as fresh as its last write, never the conversion time.
  if (mode === 'claude-statusline' && flag === '--file' && value && !rest.length) {
    const { mtimeMs } = await stat(value);
    return fromClaudeStatusline(JSON.parse(await readFile(value, 'utf8')), Math.floor(mtimeMs));
  }
  if (mode === 'claude-capture' && flag === '--store' && value && path.isAbsolute(value) && !rest.length) {
    try { return await capture(value, await stdin()); } catch { return 'quota: store error'; }
  }
  // Stored captures keep their own capture time: reading never refreshes a stale measurement.
  if (mode === 'claude' && flag === '--store' && value && (!rest.length || (rest.length === 2 && rest[0] === '--max-age-seconds' && /^[1-9][0-9]*$/.test(rest[1])))) {
    const snapshot = await readStore(value);
    if (!snapshot) throw new Error('unreliable quota measurement: no claude capture stored yet (subscriber response with AEE status line required)');
    const age = Date.now() - Date.parse(snapshot.capturedAt);
    if (age < 0) throw new Error('unreliable quota measurement: claude capture time is in the future');
    if (rest.length && age > Number(rest[1]) * 1000) {
      const f = claudeFreshness({ snapshot, activity: await readActivity(value), now: Date.now(), maxAgeMs: Number(rest[1]) * 1000 });
      throw new Error(`unreliable quota measurement: claude capture is stale (freshness ${f.state}; ${Math.round(age / 1000)}s old, value established at ${f.measuredAt}` +
        `${f.receivedAt ? `; last observation received ${f.receivedAt} (${f.lastObservation})` : ''}; Claude exposes no provider measurement time, so an unchanged reading is never proven fresh). Next: ${f.next}`);
    }
    return snapshot;
  }
  if (mode === 'manual' && flag === '--file' && value && !rest.length) return manualSnapshot(JSON.parse(await readFile(value, 'utf8')));
  // Owner manual observation beside a native acquisition, fixed once in the snapshot command: the owner
  // may write the file at any time; an absent file means native only, an invalid one fails closed.
  if (mode === 'prefer-manual' && flag === '--file' && value && rest[0] === '--' && ['codex', 'claude'].includes(rest[1])) {
    let text;
    try { text = await readFile(value, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // INT-09Z-A3 (Z-12): one tagged stderr line carries the selection reason; stdout stays the snapshot alone.
    if (text === undefined) { const native = await main(rest.slice(1)); process.stderr.write('aee-quota-selection: manual-absent\n'); return native; }
    const manual = manualSnapshot(JSON.parse(text));
    let native;
    try { native = await main(rest.slice(1)); } catch (error) { process.stderr.write(`native acquisition failed (${error.message.split('\n')[0]}); using the owner manual observation\n`); }
    const selection = preferManualSelection({ native, manual, now: Date.now() });
    process.stderr.write(`aee-quota-selection: ${selection.reason}\n`);
    return selection.snapshot;
  }
  throw new Error(USAGE);
}

// Entry point: compare real paths (Node resolves the main module's symlinks; argv[1] is as typed), so a
// symlinked or aliased invocation still runs and keeps its exit semantics.
const invokedAsScript = (() => { try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (invokedAsScript) try {
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { active?.kill('SIGKILL'); process.exit(1); });
  const result = await main(process.argv.slice(2));
  process.stdout.write(`${typeof result === 'string' ? result : JSON.stringify(result)}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
