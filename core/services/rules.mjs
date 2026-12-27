// @ts-check
// INT-09C.2 rules services (cli-contract §6). Rules are advisory instruction files
// owned by the user. AEE reports *configured* rules; *effective* rules stay `unknown`
// without harness evidence. AEE never writes a rule file except through an explicit,
// confirmed `restore` of a snapshot it took; managed-section edits are proposals
// written under `.aee/rules/proposals/` for owner review.
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { inspectInstallation, safePath, sha256 } from './installation.mjs';
import { acquireLock, fileState, removeOwnDirectory, runTransaction } from './transaction.mjs';

/** Native locations per harness (project and local scopes relative to the project). */
const PROJECT_SOURCES = Object.freeze([
  { id: 'codex:project:AGENTS.md', harness: 'codex', scope: 'project', path: 'AGENTS.md' },
  { id: 'claude-code:project:CLAUDE.md', harness: 'claude-code', scope: 'project', path: 'CLAUDE.md' },
  { id: 'claude-code:project:.claude/CLAUDE.md', harness: 'claude-code', scope: 'project', path: '.claude/CLAUDE.md' },
  { id: 'claude-code:local:CLAUDE.local.md', harness: 'claude-code', scope: 'local', path: 'CLAUDE.local.md' },
]);
/** Global sources relative to an explicitly supplied harness root. */
const GLOBAL_SOURCES = Object.freeze({ 'claude-code': 'CLAUDE.md', codex: 'AGENTS.md' });
export const SIZE_WARNING_BYTES = 40000;
const SECTION = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MARKER = /<!--\s*aee:(begin|end)\s+([^\s]+)\s*-->/g;
const SNAPSHOTS = 'rules/backups';
const PROPOSALS = 'rules/proposals';

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** @param {string} path */
function lstat(path) {
  try { return lstatSync(path); } catch (error) {
    // A missing or non-directory ancestor means the path does not exist.
    if (['ENOENT', 'ENOTDIR'].includes(/** @type {string} */ (/** @type {NodeJS.ErrnoException} */ (error).code))) return null;
    throw error;
  }
}

/**
 * Parses managed sections; reports unbalanced, nested and duplicate markers.
 * @param {string} text
 */
export function managedSections(text) {
  const sections = [];
  const errors = [];
  let open = null;
  for (const match of text.matchAll(MARKER)) {
    const [, kind, name] = match;
    const line = text.slice(0, match.index).split('\n').length;
    if (!SECTION.test(name)) { errors.push(diag('marker-invalid', `Invalid managed section name at line ${line}`)); continue; }
    if (kind === 'begin') {
      if (open) { errors.push(diag('marker-nested', `Nested managed section at line ${line}`)); continue; }
      if (sections.some(s => s.name === name)) errors.push(diag('marker-duplicate', `Duplicate managed section ${name}`));
      open = { name, begin: /** @type {number} */ (match.index), contentStart: /** @type {number} */ (match.index) + match[0].length, line };
    } else {
      if (!open || open.name !== name) { errors.push(diag('marker-unbalanced', `Unmatched end marker at line ${line}`)); continue; }
      sections.push({ ...open, contentEnd: /** @type {number} */ (match.index), end: /** @type {number} */ (match.index) + match[0].length });
      open = null;
    }
  }
  if (open) errors.push(diag('marker-unbalanced', `Unclosed managed section ${open.name}`));
  return { sections, errors };
}

/**
 * Claude-style `@path` imports outside code; resolution is lexical and stays within base.
 * @param {string} text @param {string} file absolute @param {string} base absolute
 */
function imports(text, file, base) {
  const found = [];
  let fenced = false;
  text.split('\n').forEach((raw, index) => {
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; return; }
    if (fenced) return;
    const line = raw.replace(/`[^`]*`/g, '');
    for (const match of line.matchAll(/(?:^|\s)@([~.\w/-][\w./-]*)/g)) {
      const ref = match[1];
      if (!ref.includes('/') && !ref.includes('.')) continue;
      let status;
      if (ref.startsWith('~') || isAbsolute(ref)) status = 'not-checked';
      else {
        const target = resolve(dirname(file), ref);
        const rel = relative(base, target);
        if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) status = 'outside-scope';
        else {
          try { status = lstatSync(target, { throwIfNoEntry: false }) ? 'ok' : 'missing'; } catch { status = 'missing'; }
        }
      }
      found.push({ ref, line: index + 1, status });
    }
  });
  return found;
}

/**
 * Validates the explicit project directory and optional harness roots.
 * @param {string} directory
 */
function projectBase(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) return null;
  const stat = lstat(directory);
  return stat && !stat.isSymbolicLink() && stat.isDirectory() ? resolve(directory) : null;
}

/**
 * Inspects one rule source without exposing its content.
 * @param {{ id: string, harness: string, scope: string, path: string }} source @param {string} base
 */
function inspectSource(source, base) {
  const result = { ...source, status: 'absent', size: null, sha: null, imports: [], sections: [], effective: 'unknown', errors: [] };
  let path;
  try { path = safePath(base, source.path); } catch (error) { return { ...result, status: 'invalid', errors: [diag('unsafe-path', /** @type {Error} */ (error).message)] }; }
  const stat = lstat(path);
  if (!stat) return result;
  if (!stat.isFile()) return { ...result, status: 'invalid', errors: [diag('not-file', 'Rule source is not a regular file')] };
  const bytes = readFileSync(path);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { ...result, status: 'invalid', size: bytes.length, sha: sha256(bytes), errors: [diag('encoding', 'Rule source is not valid UTF-8')] }; }
  const parsed = managedSections(text);
  return { ...result, status: 'present', size: bytes.length, sha: sha256(bytes),
    imports: source.harness === 'claude-code' ? imports(text, path, base) : [],
    sections: parsed.sections.map(s => s.name), errors: parsed.errors };
}

/**
 * Lists configured rules (project, local, and global for explicit roots). Read-only;
 * never returns rule content.
 * @param {{ directory: string, harnessRoots?: { harness: string, root: string }[] }} input
 */
export function listRules({ directory, harnessRoots = [] }) {
  const base = projectBase(directory);
  if (!base) return { status: 'invalid', sources: [], errors: [diag('directory-invalid', 'An explicit absolute, non-symlinked project directory is required')] };
  const sources = PROJECT_SOURCES.map(s => inspectSource(s, base));
  const errors = [];
  for (const { harness, root } of harnessRoots) {
    const name = GLOBAL_SOURCES[/** @type {'codex'} */ (harness)];
    const rootBase = name && typeof root === 'string' ? projectBase(root) : null;
    if (!rootBase) { errors.push(diag('root-invalid', 'Unsupported harness or invalid root')); continue; }
    sources.push({ ...inspectSource({ id: `${harness}:global:${name}`, harness, scope: 'global', path: name }, rootBase), root: rootBase });
  }
  return { status: errors.length ? 'invalid' : 'ok', sources, errors };
}

/**
 * Returns the content of one explicitly requested project/local rule source.
 * @param {{ directory: string, id: string }} input
 */
export function showRule({ directory, id }) {
  const base = projectBase(directory);
  const source = PROJECT_SOURCES.find(s => s.id === id);
  if (!base || !source) return { status: 'refused', errors: [diag('source-invalid', 'Unknown rule source or invalid directory')] };
  const info = inspectSource(source, base);
  if (info.status !== 'present') return { status: info.status, id, content: null, errors: info.errors };
  return { status: 'present', id, path: source.path, content: readFileSync(safePath(base, source.path), 'utf8'), errors: [] };
}

/**
 * Validates syntax (encoding, managed markers), imports and size.
 * @param {Parameters<typeof listRules>[0] & { sizeWarningBytes?: number }} input
 */
export function validateRules({ sizeWarningBytes = SIZE_WARNING_BYTES, ...input }) {
  const listed = listRules(input);
  const results = listed.sources.map(s => {
    const errors = [...s.errors, ...s.imports.filter(i => i.status === 'missing').map(i => diag('import-missing', `Broken import at line ${i.line}`))];
    const warnings = [...(s.size !== null && s.size > sizeWarningBytes ? [diag('oversized', `Larger than ${sizeWarningBytes} bytes`)] : []),
      ...s.imports.filter(i => i.status !== 'ok' && i.status !== 'missing').map(i => diag('import-' + i.status, `Import at line ${i.line} not checked (${i.status})`))];
    return { id: s.id, path: s.path, status: s.status === 'absent' ? 'absent' : errors.length ? 'fail' : warnings.length ? 'warn' : 'pass', errors, warnings };
  });
  return { status: listed.status === 'invalid' ? 'invalid' : results.some(r => r.status === 'fail') ? 'fail' : 'ok', results, errors: listed.errors };
}

/**
 * Audits duplicates (by line hash, never text), oversize and broken imports with
 * locations. Conflicting or obsolete instructions are not detected (no LLM inference).
 * @param {Parameters<typeof validateRules>[0]} input
 */
export function auditRules(input) {
  const validation = validateRules(input);
  const listed = listRules(input);
  const findings = validation.results.flatMap(r => [...r.errors, ...r.warnings].map(d => ({ ...d, locations: [{ id: r.id }] })));
  const lines = new Map();
  for (const s of listed.sources.filter(x => x.status === 'present')) {
    const base = /** @type {any} */ (s).root ?? projectBase(input.directory);
    readFileSync(safePath(base, s.path), 'utf8').split('\n').forEach((raw, index) => {
      const normalized = raw.trim().replace(/\s+/g, ' ').toLowerCase();
      if (normalized.length < 24 || /^<!--/.test(normalized)) return;
      const key = sha256(normalized);
      lines.set(key, [...(lines.get(key) || []), { id: s.id, line: index + 1 }]);
    });
  }
  for (const [hash, locations] of lines) if (locations.length > 1) findings.push({ code: 'duplicate', message: 'Duplicate instruction line', hash, locations });
  return { status: validation.status, findings, limitations: ['Conflicting and obsolete instructions are not detected'] };
}

/** @param {string} base */
function requireSidecar(base) {
  const installation = inspectInstallation(join(base, '.aee'));
  return installation.status === 'installed' ? null : { status: 'refused', errors: [diag('not-installed', 'Rules backup, restore and proposals require an installed project sidecar')] };
}

/** @param {string} home @param {string} rel */
function ensurePrivateDir(home, rel) {
  let current = home;
  for (const part of rel.split('/')) {
    current = join(current, part);
    const stat = lstat(current);
    if (!stat) mkdirSync(current, { mode: 0o700 });
    else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe directory: ' + rel);
  }
  return current;
}

/**
 * Snapshots project/local rule sources into `.aee/rules/backups/<id>/` (private).
 * @param {{ directory: string }} input
 */
export function backupRules({ directory }) {
  const base = projectBase(directory);
  if (!base) return { status: 'refused', errors: [diag('directory-invalid', 'Invalid project directory')] };
  const missing = requireSidecar(base);
  if (missing) return missing;
  const home = join(base, '.aee');
  const lock = acquireLock(home, 'rules-backup');
  if (!lock.ok) return lock.result;
  /** @type {string|null} */
  let snapshotId = null;
  try {
    const parent = ensurePrivateDir(home, SNAPSHOTS);
    snapshotId = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    const id = snapshotId;
    const dir = join(parent, id);
    mkdirSync(dir, { mode: 0o700 });
    const files = PROJECT_SOURCES.map((source, index) => {
      const state = fileState(base, source.path);
      if (!state.ok) throw new Error(state.message);
      const blob = state.sha === 'absent' ? null : `${index}.blob`;
      if (blob) writeFileSync(join(dir, blob), readFileSync(/** @type {string} */ (state.path)), { flag: 'wx', mode: 0o600 });
      return { id: source.id, path: source.path, sha: state.sha, blob };
    });
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, files }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return { status: 'created', snapshot: id, files: files.map(({ id: fid, path, sha }) => ({ id: fid, path, sha })), errors: [] };
  } catch (error) {
    // Remove the incomplete snapshot this call created (no orphan without manifest).
    let cleaned = true;
    if (snapshotId) { try { removeOwnDirectory(home, `${SNAPSHOTS}/${snapshotId}`); } catch { cleaned = false; } }
    return { status: 'failed', errors: [diag('backup-failed', 'Backup incomplete; no rule file changed' + (cleaned ? '' : '; partial snapshot kept'))] };
  } finally {
    lock.release();
  }
}

/**
 * Reads and verifies an AEE rules snapshot.
 * @param {string} base @param {string} snapshot
 */
function readSnapshot(base, snapshot) {
  if (typeof snapshot !== 'string' || !/^[a-z0-9]+-[0-9a-f]{8}$/.test(snapshot)) return { error: diag('snapshot-invalid', 'Invalid snapshot identifier') };
  try {
    const dir = safePath(join(base, '.aee'), `${SNAPSHOTS}/${snapshot}`);
    // Regular, non-linked files only; parse errors never echo file content.
    const manifestState = fileState(join(base, '.aee'), `${SNAPSHOTS}/${snapshot}/manifest.json`);
    if (!manifestState.ok || manifestState.sha === 'absent') throw new Error('Snapshot manifest missing or not a regular file');
    let manifest;
    try { manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); } catch { throw new Error('Snapshot manifest is not valid JSON'); }
    if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new Error('Invalid snapshot manifest');
    for (const file of manifest.files) {
      const source = PROJECT_SOURCES.find(s => s.id === file.id);
      if (!source || source.path !== file.path) throw new Error('Snapshot names an unsupported source');
      if (file.sha !== 'absent') {
        const blob = fileState(dir, String(file.blob));
        if (!blob.ok || blob.sha !== file.sha) throw new Error('Corrupt snapshot blob');
      }
    }
    return { dir, files: manifest.files };
  } catch (error) {
    const message = /** @type {Error} */ (error).message;
    const known = ['Invalid snapshot manifest', 'Snapshot names an unsupported source', 'Corrupt snapshot blob', 'Snapshot manifest missing or not a regular file', 'Snapshot manifest is not valid JSON'];
    return { error: diag('snapshot-invalid', known.includes(message) ? message : 'Snapshot unreadable') };
  }
}

/**
 * Compares current rule sources with a snapshot. Read-only.
 * @param {{ directory: string, snapshot: string }} input
 */
export function diffRules({ directory, snapshot }) {
  const base = projectBase(directory);
  if (!base) return { status: 'refused', files: [], errors: [diag('directory-invalid', 'Invalid project directory')] };
  const snap = readSnapshot(base, snapshot);
  if (snap.error) return { status: 'refused', files: [], errors: [snap.error] };
  const files = /** @type {any[]} */ (snap.files).map(f => {
    const state = fileState(base, f.path);
    const current = state.ok ? state.sha : 'invalid';
    const status = current === f.sha ? 'unchanged' : f.sha === 'absent' ? 'created' : current === 'absent' ? 'deleted' : 'changed';
    return { id: f.id, path: f.path, snapshot: f.sha, current, status };
  });
  return { status: 'ok', files, errors: [] };
}

/** @param {string} base @param {string} snapshot */
function buildRestore(base, snapshot) {
  const snap = readSnapshot(base, snapshot);
  if (snap.error) return { plan: { status: 'refused', actions: [], precondition: null, errors: [snap.error] }, internal: [] };
  const actions = [];
  /** @type {import('./transaction.mjs').Change[]} */
  const changes = [];
  const warnings = [];
  for (const file of /** @type {any[]} */ (snap.files)) {
    const state = fileState(base, file.path);
    if (!state.ok) return { plan: { status: 'refused', actions: [], precondition: null, errors: [diag(/** @type {string} */ (state.code), /** @type {string} */ (state.message))] }, internal: [] };
    const detail = { id: file.id, path: file.path, current: state.sha, snapshot: file.sha };
    if (state.sha === file.sha) { actions.push({ ...detail, action: 'unchanged' }); continue; }
    if (file.sha === 'absent') {
      // Never delete a rule file the user created after the snapshot.
      actions.push({ ...detail, action: 'kept' });
      warnings.push(diag('kept-new-file', `${file.path} did not exist in the snapshot and is kept`));
      continue;
    }
    changes.push({ path: file.path, expected: /** @type {string} */ (state.sha), next: readFileSync(join(/** @type {string} */ (snap.dir), file.blob)), mode: 0o644 });
    // Owner decision (INT-09C.3): a difference from the snapshot does not prevent restore;
    // the confirmed plan names it and the transaction backs up the current bytes first.
    actions.push({ ...detail, action: state.sha === 'absent' ? 'recreate' : 'overwrite' });
  }
  // Binds the confirmation to both current targets and the exact bytes to restore.
  const precondition = sha256(JSON.stringify(changes.map(c => [c.path, c.expected, sha256(/** @type {Buffer} */ (c.next))])));
  return { plan: { status: changes.length ? 'ready' : 'unchanged', gate: 'confirmation', actions, precondition, warnings, errors: [] }, internal: changes };
}

/**
 * Plans restoring a snapshot AEE took. Read-only.
 * @param {{ directory: string, snapshot: string }} input
 */
export function planRuleRestore({ directory, snapshot }) {
  const base = projectBase(directory);
  if (!base) return { status: 'refused', actions: [], precondition: null, errors: [diag('directory-invalid', 'Invalid project directory')] };
  return buildRestore(base, snapshot).plan;
}

/**
 * Restores a snapshot as one transaction (confirmation gate, project scope). Refuses
 * when any target changed since the plan (`stale-plan`).
 * @param {{ directory: string, snapshot: string, expected: string, confirmed?: boolean, faultAfter?: number }} input
 */
export function applyRuleRestore({ directory, snapshot, expected, confirmed = false, faultAfter }) {
  const base = projectBase(directory);
  if (!base) return { status: 'refused', errors: [diag('directory-invalid', 'Invalid project directory')] };
  const missing = requireSidecar(base);
  if (missing) return missing;
  const { plan, internal } = buildRestore(base, snapshot);
  if (plan.status !== 'ready') return plan;
  if (expected !== plan.precondition) return { ...plan, status: 'refused', errors: [diag('stale-plan', 'Rule files changed since the plan; re-plan')] };
  if (confirmed !== true) return { ...plan, status: 'refused', errors: [diag('confirmation-required', 'Restore requires confirmation')] };
  const result = runTransaction({ base, operation: 'rules-restore', changes: internal, faultAfter });
  return result.status === 'committed' ? { ...plan, status: 'restored', transaction: result.transaction } : { ...plan, ...result };
}

/**
 * Writes a reviewable proposal that inserts or replaces one AEE-managed section in a
 * project/local rule file. The rule file itself is never modified.
 * @param {{ directory: string, id: string, section: string, content: string }} input
 */
export function proposeRuleSection({ directory, id, section, content, dryRun = false }) {
  const base = projectBase(directory);
  const source = PROJECT_SOURCES.find(s => s.id === id);
  if (!base || !source) return { status: 'refused', errors: [diag('source-invalid', 'Unknown rule source or invalid directory')] };
  if (typeof section !== 'string' || !SECTION.test(section)) return { status: 'refused', errors: [diag('section-invalid', 'Section names use lowercase letters, digits and hyphens')] };
  if (typeof content !== 'string' || /<!--\s*aee:/.test(content)) return { status: 'refused', errors: [diag('content-invalid', 'Section content must be text without AEE markers')] };
  const missing = requireSidecar(base);
  if (missing) return missing;
  const info = inspectSource(source, base);
  if (info.status === 'invalid' || info.errors.length) return { status: 'refused', errors: info.errors.length ? info.errors : [diag('source-invalid', 'Rule source is invalid')] };
  const current = info.status === 'present' ? readFileSync(safePath(base, source.path), 'utf8') : '';
  const body = content.endsWith('\n') ? content : content + '\n';
  const block = `<!-- aee:begin ${section} -->\n${body}<!-- aee:end ${section} -->`;
  const existing = managedSections(current).sections.find(s => s.name === section);
  const proposed = existing
    ? current.slice(0, existing.begin) + block + current.slice(existing.end)
    : current + (current && !current.endsWith('\n') ? '\n' : '') + (current ? '\n' : '') + block + '\n';
  if (proposed === current) return { status: 'unchanged', errors: [] };
  if (dryRun) return { status: 'ready', dryRun: true, action: existing ? 'replace' : 'insert', target: source.path, baseSha: info.sha ?? 'absent', proposedSha: sha256(proposed), errors: [] };
  const home = join(base, '.aee');
  const lock = acquireLock(home, 'rules-propose');
  if (!lock.ok) return lock.result;
  try {
    const dir = ensurePrivateDir(home, PROPOSALS);
    const name = `${section}-${randomBytes(4).toString('hex')}.json`;
    writeFileSync(join(dir, name), JSON.stringify({ schemaVersion: 1, target: source.path, baseSha: info.sha ?? 'absent', section,
      action: existing ? 'replace' : 'insert', proposedSha: sha256(proposed), proposed }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return { status: 'proposed', proposal: `.aee/${PROPOSALS}/${name}`, action: existing ? 'replace' : 'insert', target: source.path, errors: [] };
  } catch (error) {
    return { status: 'failed', errors: [diag('proposal-failed', 'Proposal not written; rule file unchanged: ' + /** @type {Error} */ (error).message)] };
  } finally {
    lock.release();
  }
}

