// @ts-check
// INT-09C.4 quota application services over the existing qualified mechanisms:
// core/quota-snapshot.mjs (conversion, store validation) and scripts/quota-snapshot.mjs
// (Codex app-server acquisition). Subscription quota windows are the only measurement
// here; context consumption, cumulative and cached tokens belong to the telemetry domain
// and are never derived from percentages. Reading the Claude store never contacts a
// provider and never re-dates a capture. Reading Codex starts the native app-server
// (provider contact) and is only performed on explicit request.
import { execFile } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSnapshot } from '../budget-gate.mjs';
import { manualSnapshot, storedClaudeSnapshot } from '../quota-snapshot.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_MAX_AGE_SECONDS = 300;

/** What this domain measures, and what it does not (no conversions between them). */
export const MEASURES = Object.freeze({
  subscriptionWindows: 'measured: percentage of each provider subscription window used (fiveHour, weekly); account-level, not attributed to a mission',
  contextConsumption: 'not measured here: native context reports belong to the telemetry domain (INT-09D)',
  cumulativeTokens: 'not measured here: telemetry ledgers (opt-in, consented) only',
  cachedTokens: 'not measured here',
  estimates: 'none: percentages are never converted to tokens, cost or remaining work',
});

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });

/** Store location written by the Claude status line capture (core/services/statusline.mjs paths). @param {string} claudeDir */
export const claudeStorePaths = claudeDir => {
  const priv = join(resolve(claudeDir), 'aee-quota');
  return { store: join(priv, 'claude.json'), activity: join(priv, 'claude.json.activity') };
};

/**
 * Reads a private (0600), regular, non-linked JSON file.
 * @param {string} path
 * @returns {{ state: 'missing' } | { state: 'unsafe', reason: string } | { state: 'invalid' } | { state: 'ok', value: any }}
 */
function readPrivateJson(path) {
  let stat;
  try { stat = lstatSync(path, { throwIfNoEntry: false }); } catch { return { state: 'unsafe', reason: 'path not accessible' }; }
  if (!stat) return { state: 'missing' };
  if (stat.isSymbolicLink() || !stat.isFile()) return { state: 'unsafe', reason: 'not a regular, non-linked file' };
  if (stat.mode & 0o077) return { state: 'unsafe', reason: 'not private (mode 0600 required)' };
  try { return { state: 'ok', value: JSON.parse(readFileSync(path, 'utf8')) }; } catch { return { state: 'invalid' }; }
}

/** @param {unknown} value */
const isoOrNull = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null);

/**
 * Status line capture provenance (change versus unchanged-response evidence). Session
 * correlation keys are never returned.
 * @param {string} path
 */
function provenance(path) {
  const read = readPrivateJson(path);
  const value = read.state === 'ok' && read.value && typeof read.value === 'object' ? read.value : {};
  const OBSERVATIONS = ['new', 'changed', 'reset', 'unchanged', 'response-unchanged', 'regressed', 'older', 'expired'];
  return { captureMechanism: 'AEE Claude Code status line (claude-capture)', changedAt: isoOrNull(value.changedAt),
    responseAt: isoOrNull(value.responseAt), lastObservation: OBSERVATIONS.includes(value.lastObservation) ? value.lastObservation : null,
    activityRecord: read.state === 'ok' ? 'available' : read.state };
}

/**
 * Reads the stored Claude subscription quota capture. Read-only, no provider contact.
 * Status: `fresh`, `stale`, `missing`, `invalid` (unparseable, wrong shape, future time) or
 * `unavailable` (unsafe store). A stale capture is reported, never re-dated.
 * `store` (an explicit absolute store file, legacy `--store`) may replace `claudeDir`.
 * @param {{ claudeDir?: string, store?: string, maxAgeSeconds?: number, now?: number }} input
 */
export function readClaudeQuota({ claudeDir, store, maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS, now = Date.now() }) {
  const base = { harness: 'claude-code', kind: 'subscription-quota', interface: 'Claude Code status line rate_limits', providerContact: false, measures: MEASURES };
  if (store !== undefined ? (typeof store !== 'string' || !isAbsolute(store)) : (typeof claudeDir !== 'string' || !isAbsolute(claudeDir))) {
    return { ...base, status: 'invalid', errors: [diag('claude-dir-invalid', 'An explicit absolute Claude configuration directory or store file is required')] };
  }
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds <= 0) return { ...base, status: 'invalid', errors: [diag('max-age-invalid', 'maxAgeSeconds must be a positive integer')] };
  const paths = store !== undefined ? { store, activity: `${store}.activity` } : claudeStorePaths(/** @type {string} */ (claudeDir));
  const read = readPrivateJson(paths.store);
  if (read.state === 'missing') {
    return { ...base, status: 'missing', availability: 'unavailable', errors: [],
      next: 'A capture appears after a subscriber response in an interactive Claude Code session with the AEE status line enabled' };
  }
  if (read.state === 'unsafe') return { ...base, status: 'unavailable', availability: 'unavailable', errors: [diag('store-unsafe', 'Quota store is ' + read.reason)] };
  let snapshot;
  try { snapshot = storedClaudeSnapshot(read.state === 'ok' ? read.value : null); } catch { return { ...base, status: 'invalid', availability: 'unavailable', errors: [diag('store-invalid', 'Quota store is not a valid native Claude snapshot')] }; }
  const taken = Date.parse(snapshot.capturedAt);
  const ageMs = now - taken;
  const ageSeconds = Math.floor(ageMs / 1000);
  if (ageMs < 0) return { ...base, status: 'invalid', availability: 'unavailable', errors: [diag('capture-future', 'Capture time is in the future; check the host clock')] };
  const windows = Object.fromEntries(Object.entries(snapshot.windows).map(([name, w]) => [name, {
    usedPercent: /** @type {any} */ (w).usedPercent, resetsAt: /** @type {any} */ (w).resetsAt,
    window: Date.parse(/** @type {any} */ (w).resetsAt) > now ? 'current' : 'reset-passed' }]));
  // Millisecond comparison, as scripts/quota-snapshot.mjs --max-age-seconds.
  const stale = ageMs > maxAgeSeconds * 1000;
  return { ...base, status: stale ? 'stale' : 'fresh', availability: 'available', source: snapshot.source, capturedAt: snapshot.capturedAt,
    ageSeconds, maxAgeSeconds, windows, provenance: provenance(paths.activity), errors: [],
    ...(stale ? { next: 'Only a changed reading is stored; a provider response alone does not prove an unchanged reading fresh. Use an owner manual observation accepted by the budget policy, or wait for a changed reading' } : {}) };
}

/**
 * Validates an owner manual observation (`quota record --file`): labelled `manual`,
 * capture time present and not in the future. Read-only.
 * @param {{ value: unknown, now?: number }} input
 */
export function validateManualObservation({ value, now = Date.now() }) {
  let manual;
  try { manual = manualSnapshot(value); } catch { return { status: 'invalid', errors: [diag('manual-invalid', 'Not a valid manual observation (provider, capturedAt, windows with integer percentages and resetsAt)')] }; }
  const taken = Date.parse(/** @type {any} */ (manual).capturedAt);
  if (!Number.isFinite(taken) || taken > now) return { status: 'invalid', errors: [diag('manual-time', 'capturedAt missing or in the future')] };
  const normalized = normalizeSnapshot(manual);
  // Same field as the other results: `usedPercent` (Codex display readings are remaining
  // percentages; the budget gate converts them to used points).
  const windows = Object.fromEntries(Object.entries(normalized.windows).map(([n, w]) => [n, { usedPercent: w.used, resetsAt: w.resetsAt }]));
  return { status: 'valid', kind: 'subscription-quota', source: 'manual', provider: normalized.provider, capturedAt: normalized.capturedAt,
    ageSeconds: Math.floor((now - taken) / 1000), windows,
    note: 'Owner display reading: accepted for admission only when the budget policy accepts manual sources', measures: MEASURES, errors: [] };
}

/**
 * Explicit Codex reading through the existing acquisition script (starts the native
 * Codex app-server: provider contact). Never part of status, doctor or budget checks.
 * `onSpawn` exposes the acquisition child for supervisor tracking (never group mode);
 * the app-server it starts is terminated by the acquisition script itself and is not
 * observed here (reported as `descendants: unobserved`).
 * @param {{ codexBin: string, node?: string, timeoutMs?: number, onSpawn?: (child: any) => void }} input
 * @returns {Promise<any>}
 */
export function readCodexQuota({ codexBin, node = process.execPath, timeoutMs = 30000, onSpawn }) {
  const base = { harness: 'codex', kind: 'subscription-quota', interface: 'Codex app-server account/rateLimits/read', providerContact: true, measures: MEASURES };
  if (typeof codexBin !== 'string' || !isAbsolute(codexBin)) return Promise.resolve({ ...base, providerContact: false, status: 'invalid', errors: [diag('codex-bin-invalid', 'An explicit absolute Codex executable is required')] });
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return Promise.resolve({ ...base, providerContact: false, status: 'invalid', errors: [diag('timeout-invalid', 'timeoutMs must be a positive integer')] });
  return new Promise(done => {
    const child = execFile(node, [join(ROOT, 'scripts/quota-snapshot.mjs'), 'codex', '--codex-bin', codexBin], { timeout: timeoutMs, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      if (error) {
        // Only the acquisition script's own diagnostics are relayed; never argv, paths or raw output.
        const line = String(stderr || '').split('\n')[0];
        const known = /^(unreliable quota measurement: |codex (app-server|rate limits))/.test(line) && !/[\\/]/.test(line);
        const reason = known ? line.replace(/^unreliable quota measurement: /, '').slice(0, 200)
          : /** @type {any} */ (error).killed ? 'codex acquisition timed out' : `codex acquisition failed (exit ${/** @type {any} */ (error).code ?? 'unknown'})`;
        return done({ ...base, status: 'unavailable', availability: 'unavailable', errors: [diag('codex-unavailable', reason)] });
      }
      try {
        const snapshot = JSON.parse(stdout);
        normalizeSnapshot(snapshot);
        done({ ...base, status: 'fresh', availability: 'available', source: snapshot.source, capturedAt: snapshot.capturedAt,
          limitReached: snapshot.limitReached === true, windows: snapshot.windows, descendants: 'unobserved (app-server stopped by the acquisition script)', errors: [] });
      } catch {
        done({ ...base, status: 'invalid', availability: 'unavailable', errors: [diag('codex-invalid', 'Codex acquisition returned an invalid snapshot')] });
      }
    });
    onSpawn?.(child);
  });
}

/**
 * Read-only cross-harness quota status. Claude: the stored capture (when an explicit
 * Claude directory is given). Codex: not observed, because reading requires provider contact.
 * @param {{ claudeDir?: string, maxAgeSeconds?: number, now?: number }} input
 */
export function quotaStatus({ claudeDir, maxAgeSeconds, now } = {}) {
  return {
    harnesses: [
      claudeDir === undefined
        ? { harness: 'claude-code', status: 'not-configured', availability: 'unavailable', providerContact: false, errors: [diag('claude-dir-required', 'Supply the Claude configuration directory explicitly')] }
        : readClaudeQuota({ claudeDir, maxAgeSeconds, now }),
      { harness: 'codex', status: 'not-observed', availability: 'unavailable', providerContact: false,
        reason: 'Codex keeps no stored capture; reading starts the native app-server (provider contact) and is only done by an explicit quota read', errors: [] },
    ],
    measures: MEASURES,
  };
}
