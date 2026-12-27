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

/** Failed service result. */
export function fail(code, message, details = {}, next = [], warnings = []) {
  return { ok: false, data: null, warnings, next, error: { code: ERROR_CODES.includes(code) ? code : 'failed', message, details } };
}

/** Explicit unknown value: never represent an unmeasured quantity as zero. */
export function unknown(reason) {
  return { status: 'unknown', reason };
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const nextValid = n => Array.isArray(n) && n.every(x => isObject(x) && typeof x.command === 'string' && typeof x.reason === 'string');

/** Validate a handler's return value; a contract violation is an operational failure. */
export function normalizeResult(result) {
  if (!isObject(result) || typeof result.ok !== 'boolean') return fail('failed', 'handler returned an invalid result');
  const warnings = Array.isArray(result.warnings) && result.warnings.every(w => typeof w === 'string') ? result.warnings : null;
  if (!warnings || !nextValid(result.next ?? [])) return fail('failed', 'handler returned invalid warnings or next actions');
  if (result.ok) {
    const d = result.data;
    if (!isObject(d) || typeof d.kind !== 'string' || !Number.isInteger(d.version) || result.error) return fail('failed', 'handler returned data without kind/version');
    return { ok: true, data: d, warnings, next: result.next ?? [], error: null };
  }
  const e = result.error;
  if (!isObject(e) || !ERROR_CODES.includes(e.code) || typeof e.message !== 'string') return fail('failed', 'handler returned an invalid error');
  return { ok: false, data: null, warnings, next: result.next ?? [], error: { code: e.code, message: e.message, details: isObject(e.details) ? e.details : {} } };
}

// Exact credential-like key names only (e.g. `token`, `apiKey`, `accessToken`); measurement keys such as
// `inputTokens`/`maxTokens` and status objects such as `authorization: {status}` are never masked.
const SENSITIVE = /^(token|(access|refresh|id|auth|bearer|session)[-_]?token|secret|client[-_]?secret|password|passwd|credentials?|api[-_]?key|private[-_]?key|cookie|set[-_]?cookie)$/i;
const SECRET_TEXT = /\b(token|secret|password|passwd|api[-_]?key|authorization)(\s*[=:]\s*|\s+)(bearer\s+)?[^\s'",;]+/gi;

/** Mask credential-like assignments in free text (stack traces, diagnostics). */
export function redactText(text) {
  return String(text).replace(SECRET_TEXT, (_, key, sep) => `${key}${sep}[redacted]`);
}

/** Defense in depth: services must not return secrets; credential-like string values are masked anyway. */
export function redact(value, depth = 0) {
  if (depth > 32) return '[truncated]';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) && typeof v === 'string' ? '[redacted]' : redact(v, depth + 1)]));
  }
  return value;
}

/**
 * Build the aee.cli/v1 envelope for a normalized result.
 * @param {string|null} command dotted command id, or null when unresolved
 */
export function envelope(command, result) {
  const exitCode = result.ok ? EXIT.success : exitCodeFor(result.error);
  return redact({
    schema: ENVELOPE_SCHEMA, command, ok: result.ok, exitCode,
    data: result.ok ? result.data : null,
    warnings: result.warnings ?? [], next: result.next ?? [],
    error: result.ok ? null : result.error,
  });
}
