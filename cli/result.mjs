// @ts-check
// Service result shape, typed CLI errors, exit-code mapping and the aee.cli/v1 envelope.
// Presentation-neutral: no stream access and no process termination.

export const ENVELOPE_SCHEMA = 'aee.cli/v1';

/** Exit codes (CLI contract §4.3) for canonical command forms. */
export const EXIT = Object.freeze({
  success: 0, failed: 1, usage: 2, refused: 3, conflict: 4, unavailable: 5, sigint: 130, sigterm: 143,
});

/** Stable symbolic error codes (contract §4.2). */
export const ERROR_CODES = Object.freeze(['usage', 'refused', 'conflict', 'unavailable', 'failed', 'interrupted']);

const BY_CODE = { usage: EXIT.usage, refused: EXIT.refused, conflict: EXIT.conflict, unavailable: EXIT.unavailable, failed: EXIT.failed };

/**
 * Typed, actionable error. Services may throw it or return `fail(...)`.
 * Registration semantics (D0 reservation): a refusal (policy, missing consent, higher-precedence
 * managed setting) is `refused` → 3; a name/matcher collision or drift is `conflict` → 4.
 * Interruption: details.reason `signal` with details.signal SIGINT|SIGTERM → 130|143;
 * details.reason `deadline` (workflow run total deadline) → 3, never success, never retried.
 */
export class CliError extends Error {
  /**
   * @param {'usage'|'refused'|'conflict'|'unavailable'|'failed'|'interrupted'} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   * @param {{command: string, reason: string}[]} [next]
   */
  constructor(code, message, details = {}, next = []) {
    super(message);
    this.name = 'CliError';
    this.code = ERROR_CODES.includes(code) ? code : 'failed';
    this.details = details;
    this.next = next;
  }
}

/** @param {{code: string, details?: any}} error */
export function exitCodeFor(error) {
  if (!error) return EXIT.success;
  if (error.code === 'interrupted') {
    const d = error.details ?? {};
    if (d.reason === 'deadline') return EXIT.refused;
    if (d.reason === 'signal' && d.signal === 'SIGINT') return EXIT.sigint;
    if (d.reason === 'signal' && d.signal === 'SIGTERM') return EXIT.sigterm;
    return EXIT.failed; // an unqualified interruption is never reported as success or a signal
  }
  return BY_CODE[error.code] ?? EXIT.failed;
}

/**
 * Successful service result. `data` must carry `kind` and integer `version`.
 * @param {{kind: string, version: number} & Record<string, unknown>} data
 * @param {{warnings?: string[], next?: {command: string, reason: string}[]}} [extra]
 */
export function ok(data, extra = {}) {
  return { ok: true, data, warnings: extra.warnings ?? [], next: extra.next ?? [], error: null };
}

/**
 * Failed service result. `data` (optional, with kind/version) carries a diagnostic report whose
 * outcome is a failure, e.g. `doctor` with failed checks; it is additive to the aee.cli/v1 envelope.
 */
export function fail(code, message, details = {}, next = [], warnings = [], data = null) {
  return { ok: false, data, warnings, next, error: { code: ERROR_CODES.includes(code) ? code : 'failed', message, details } };
}

/** Explicit unknown value: never represent an unmeasured quantity as zero. */
export function unknown(reason) {
  return { status: 'unknown', reason };
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const nextValid = n => Array.isArray(n) && n.every(x => isObject(x) && typeof x.command === 'string' && typeof x.reason === 'string');
const dataValid = d => isObject(d) && typeof d.kind === 'string' && Number.isInteger(d.version);

/** Validate a handler's return value; a contract violation is an operational failure. */
export function normalizeResult(result) {
  if (!isObject(result) || typeof result.ok !== 'boolean') return fail('failed', 'handler returned an invalid result');
  const warnings = Array.isArray(result.warnings) && result.warnings.every(w => typeof w === 'string') ? result.warnings : null;
  if (!warnings || !nextValid(result.next ?? [])) return fail('failed', 'handler returned invalid warnings or next actions');
  if (result.ok) {
    if (!dataValid(result.data) || result.error) return fail('failed', 'handler returned data without kind/version');
    return { ok: true, data: result.data, warnings, next: result.next ?? [], error: null };
  }
  const e = result.error;
  if (!isObject(e) || !ERROR_CODES.includes(e.code) || typeof e.message !== 'string') return fail('failed', 'handler returned an invalid error');
  if (result.data != null && !dataValid(result.data)) return fail('failed', 'handler returned failure data without kind/version');
  return { ok: false, data: result.data ?? null, warnings, next: result.next ?? [], error: { code: e.code, message: e.message, details: isObject(e.details) ? e.details : {} } };
}

// ---------------------------------------------------------------------------------------------
// Redaction (defense in depth; services must still never return secrets).
// Guarantees: every string written by the CLI entry and runCli (stdout result, JSON envelope including nested
// error details, warnings, next, stderr diagnostics, verbose/debug output) passes through redaction; every
// string or number leaf under a secret-bearing key is masked whatever its nesting, except explicit status
// fields. Limitations: pattern-based, not universal secret detection (see cli/README.md).

// Secret-bearing key terms. A key is split on case, `_`, `-`, `.`; any adjacent pair or the last word matches.
const SECRET_WORDS = new Set(['token', 'secret', 'password', 'passwd', 'passphrase', 'pwd', 'credential', 'credentials',
  'cookie', 'cookies', 'authorization', 'auth', 'bearer', 'signature', 'dsn', 'pem']);
const SECRET_PAIRS = new Set(['apikey', 'apikeys', 'privatekey', 'privatekeys', 'secretkey', 'accesskey', 'signingkey', 'encryptionkey', 'sshkey',
  'clientsecret', 'sessionkey', 'sessionid', 'connectionstring', 'authheader', 'authorizationheader', 'accesstokens', 'refreshtokens', 'idtokens',
  'authtokens', 'sessiontokens', 'bearertokens', 'apitokens']);
// Singular `token` limits (`maxToken`) are measurements; other qualifiers (`cachedToken`, `usageToken`) are not.
// Plural counts (`inputTokens`, `cachedTokens`) and `tokenCount` never match a secret term.
const TOKEN_LIMIT = new Set(['max', 'min', 'limit']);
// Short credential suffixes count only in separator-delimited compounds (`DB_PASS`, `GITHUB_PAT`), never alone
// (`pass` is a diagnostic counter) or in camelCase counters (`testsPass`).
const COMPOUND_ONLY = new Set(['pass', 'pat']);
// Non-secret `<word>Key` names.
const PLAIN_KEY = new Set(['sort', 'primary', 'foreign', 'cache', 'partition', 'map', 'lookup', 'hash', 'group', 'idempotency', 'dedupe', 'registry', 'object', 'row', 'public']);
// Status fields that stay visible under a secret-bearing ancestor.
const STATUS_FIELDS = new Set(['status', 'state', 'present', 'configured', 'available', 'reason', 'source', 'kind', 'version', 'scope', 'updatedat', 'expiresat']);

function keyWords(key) {
  return String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** True when a key name labels a secret-bearing value. */
export function sensitiveKey(key) {
  const w = keyWords(key);
  if (!w.length) return false;
  for (let i = 0; i + 1 < w.length; i++) if (SECRET_PAIRS.has(w[i] + w[i + 1])) return true;
  const last = w[w.length - 1];
  if (last === 'token' && w.length > 1 && TOKEN_LIMIT.has(w[w.length - 2])) return false;
  if (SECRET_WORDS.has(last)) return true;
  if (COMPOUND_ONLY.has(last)) return w.length > 1 && /[_-]/.test(String(key));
  if ((last === 'key' || last === 'keys') && w.length > 1 && !PLAIN_KEY.has(w[w.length - 2])) return true;
  return false;
}

const KEY_NAME = String.raw`(?:[A-Za-z0-9_.-]*?(?:token|secret|password|passwd|passphrase|pwd|credentials?|cookie|api[-_]?key|private[-_]?key|secret[-_]?key|access[-_]?key|client[-_]?secret|signature|dsn)|[A-Za-z0-9.]*[_-](?:pass|pat|key))`;
const VALUE = String.raw`(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:(?:Bearer|Basic|Token)\s+)?[^\s,;"'}]+)`;
const ALREADY = String.raw`(?!(?:(?:Bearer|Basic|Token|Digest)\s+)?\[redacted\](?:[\s,;"'}\]&]|$))`;
// Same semantics as redactAuthorization in scripts/quota-snapshot.mjs (kept local: CLI modules import no scripts).
function authorizationValue(m, label, quote, scheme, rest) {
  if (scheme && /^digest$/i.test(scheme)) return `${label}${quote}${scheme} [redacted]`;
  if (scheme && !quote && (rest[0] === '"' || rest[0] === "'")) { const i = rest.indexOf(rest[0], 1); return `${label}${scheme} ${rest[0]}[redacted]${i === -1 ? '' : rest.slice(i)}`; }
  let value, tail;
  if (quote) { const i = rest.indexOf(quote); value = i === -1 ? rest : rest.slice(0, i); tail = i === -1 ? '' : rest.slice(i); }
  else { value = /^[^\s"',;}]*/.exec(rest)[0]; tail = rest.slice(value.length); }
  if (!value || value.includes('[redacted]') || (!scheme && !quote && !(/[0-9._~+/=-]/.test(value) || value.length >= 20))) return m;
  return `${label}${quote}${scheme ? `${scheme} ` : ''}[redacted]${tail}`;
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

const TEXT_RULES = [
  // PEM private key blocks.
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted private key]'],
  // INT-09Z-B1: authorization header values in any case (scheme kept; Digest parameters to end of line; quoted value
  // to its closing quote; an unquoted schemeless value only when credential-shaped, so prose stays).
  [/(\b(?:proxy-)?authorization["']?\s*[:=]\s*)(["']?)(?:(bearer|basic|digest|token|negotiate)\s+)?(?!\[redacted\])([^\n]*)/gi, authorizationValue],
  [/\bDigest\s+(?=[\w-]+=)(?!\[redacted\])[^\n]*/g, 'Digest [redacted]'],
  // HTTP authorization schemes. `Token` is also an ordinary English word ("Token counters"), so its value
  // must look like a credential: at least one digit or token symbol, or 20+ characters (INT-09D5).
  // Bearer, Basic and Digest values keep the unconditional rule.
  [/\b(Bearer|Basic|Digest)\s+(?!\[redacted\])[A-Za-z0-9._~+/=-]{6,}/g, '$1 [redacted]'],
  // After an authorization label, any Token value is a credential, whatever its shape (correction B1).
  [/(\bauthorization["']?\s*[:=]\s*["']?Token\s+)(?!\[redacted\])[A-Za-z0-9._~+/=-]{6,}/gi, '$1[redacted]'],
  [/\b(Token)\s+(?!\[redacted\])(?=[A-Za-z0-9._~+/=-]*[0-9._~+/=-]|[A-Za-z0-9._~+/=-]{20,})[A-Za-z0-9._~+/=-]{6,}/g, '$1 [redacted]'],
  // URL userinfo passwords and secret query parameters.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, '$1:[redacted]@'],
  [/([?&](?:key|api[-_]?key|token|access[-_]?token|sig|signature|password|secret)=)[^&#\s]+/gi, '$1[redacted]'],
  // Labelled assignments: key=value, key: value, "key": "value" (separator required; prose untouched).
  // `authorization` labels are covered by the scheme rule above (prose like "authorization: required" stays).
  [new RegExp(String.raw`(["']?\b${KEY_NAME}["']?\s*[:=]\s*)${ALREADY}${VALUE}`, 'gi'), '$1[redacted]'],
  // Command-line flags: --token VALUE, --api-key VALUE, --password VALUE.
  [new RegExp(String.raw`((?:^|\s)--${KEY_NAME}\s+)${ALREADY}(?!-)${VALUE}`, 'gi'), '$1[redacted]'],
  // INT-09Z-B1 (Z-06): attached short password flags of MySQL-family clients (`mysql -pSECRET`, quoted or not).
  // From the client name to the end of its line (linear on long lines, whatever the argument length).
  [/[\s\S]*/, maskMysqlCommands],
  // Well-known credential shapes.
  [/\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g, '[redacted]'],
  // JSON Web Tokens.
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[redacted]'],
];

/** Mask credential-like content in free text (errors, diagnostics, stack traces, rendered output). */
export function redactText(text) {
  let out = String(text);
  for (const [re, replacement] of TEXT_RULES) out = out.replace(re, replacement);
  return out;
}

// Under a secret-bearing ancestor: every string/number leaf is masked except explicit status fields.
function maskSecret(value, depth) {
  if (depth > 32) return '[truncated]';
  if (value === null || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(v => maskSecret(v, depth + 1));
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [redactText(k),
      STATUS_FIELDS.has(k.toLowerCase()) && !isObject(v) && !Array.isArray(v) ? redact(v, depth + 1) : maskSecret(v, depth + 1)]));
  }
  return '[redacted]';
}

/** Recursively redact a structured value: secret-bearing subtrees are masked, every other string is text-redacted. */
export function redact(value, depth = 0) {
  if (depth > 32) return '[truncated]';
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [redactText(k), sensitiveKey(k) ? maskSecret(v, depth + 1) : redact(v, depth + 1)]));
  }
  return value;
}

/**
 * Build the aee.cli/v1 envelope for a normalized result.
 * @param {string|null} command dotted command id, or null when unresolved
 */
export function envelope(command, result) {
  const exitCode = result.ok ? EXIT.success : exitCodeFor(result.error);
  const out = redact({
    schema: ENVELOPE_SCHEMA, command, ok: result.ok, exitCode,
    data: result.data ?? null,
    warnings: result.warnings ?? [], next: result.next ?? [],
    error: result.ok ? null : result.error,
  });
  // This schema's authorization is a fixed business enum, never an HTTP credential. Restore only
  // its two literal values at the successful plan root; generic/text redaction stays strict.
  // 'preauthorized-adaptive' is restored only for a delegable shape (window ceilings only, no
  // hardCeiling); apply still recomputes the plan and refuses any digest difference (INT-09Z).
  const plan = result.data;
  const fields = ['kind', 'version', 'precondition', 'at', 'changes', 'reason', 'authorization', 'overrides', 'before', 'after', 'admission'];
  const delegable = p => isObject(p.changes) && Object.keys(p.changes).length === 1 && isObject(p.changes.windows) &&
    Object.values(p.changes.windows).every(w => isObject(w) && !Object.hasOwn(w, 'hardCeiling'));
  const authorization = isObject(plan) && (plan.authorization === 'owner' || (plan.authorization === 'preauthorized-adaptive' && delegable(plan))) ? plan.authorization : null;
  if (command === 'governance.plan' && result.ok === true && isObject(plan) &&
      Object.keys(plan).length === fields.length && Object.keys(plan).every(k => fields.includes(k)) &&
      plan.kind === 'aee.governance.plan' && plan.version === 1 && authorization !== null && plan.admission === false &&
      typeof plan.precondition === 'string' && /^[a-f0-9]{64}$/.test(plan.precondition) &&
      typeof plan.at === 'string' && Number.isFinite(Date.parse(plan.at)) && typeof plan.reason === 'string' &&
      isObject(plan.changes) && isObject(plan.before) && isObject(plan.after) && Array.isArray(plan.overrides)) out.data.authorization = authorization;
  return out;
}
