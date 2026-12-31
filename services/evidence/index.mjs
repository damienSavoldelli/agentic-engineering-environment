// @ts-check
// Evidence application service (INT-09D3): thin adapter over existing evidence records.
// - Curated provenance records: qualification/*-provenance.json ({mission, baseline, scope, targets[{path, previousSha256?, sha256}]})
//   and qualification/provenance.json components ({id, targets[{path, sha256}]}).
// - Native mission records: .aee/missions/<name>/ (mission.json, candidates.jsonl, gates.jsonl, closure.json).
// Read-only: bounded reads (O_NOFOLLOW, 1 MiB), fixed directories, no report bodies loaded, no tests/agents launched.
// Integrity, applicability and historical verdicts are reported separately; unknown stays explicit.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { canonical, verifyBinding } from '../../core/evidence-provenance.mjs';
import { readBounded } from '../diagnostics/inspect.mjs';
import { acceptanceDecision, planVerification, requiredObservations, validateManifest } from '../../core/verification-plan.mjs';

const run = promisify(execFile);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const RECORD_FILE = /^([a-z0-9][a-z0-9-]*)-provenance\.json$/;
const ID = /^(mission:[a-z0-9][a-z0-9._-]{0,63}|component:[A-Za-z0-9][A-Za-z0-9._/-]{0,63}|[a-z0-9][a-z0-9-]{0,63})$/;
const MAX_MISSIONS = 200;
const MAX_PATHS = 50;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const MANDATORY = Object.freeze([
  'Independent Validator and Reviewer on the frozen candidate (never satisfied by evidence reuse)',
  'Applicable structural checks for the change set (python3 scripts/check-applicable.py <base>)',
]);

async function json(file) {
  const r = await readBounded(file);
  if (r.state !== 'present') return { state: r.state, value: null };
  try { return { state: 'present', value: JSON.parse(r.text ?? '') }; } catch { return { state: 'invalid', value: null }; }
}
async function jsonl(file) {
  const r = await readBounded(file);
  if (r.state !== 'present') return { state: r.state, rows: [] };
  try { return { state: 'present', rows: (r.text ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l)) }; } catch { return { state: 'invalid', rows: [] }; }
}
const safeRelative = p => typeof p === 'string' && p.length > 0 && !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..');
const validTargets = t => Array.isArray(t) && t.every(x => isObject(x) && safeRelative(x.path) && /^[0-9a-f]{64}$/.test(x.sha256 ?? '') && (x.previousSha256 === undefined || /^[0-9a-f]{64}$/.test(x.previousSha256)));

/** Enumerate records (bounded: two fixed directories, one level). */
export async function listRecords(root) {
  const records = [];
  const qdir = path.join(root, 'qualification');
  const names = await readdir(qdir).catch(() => []);
  for (const name of names.sort()) {
    const m = RECORD_FILE.exec(name);
    if (!m) continue;
    const r = await json(path.join(qdir, name));
    const v = r.value;
    const valid = r.state === 'present' && isObject(v) && typeof v.mission === 'string' && validTargets(v.targets);
    records.push({ id: m[1], type: 'provenance', file: `qualification/${name}`, state: valid ? 'present' : r.state === 'present' ? 'malformed' : r.state,
      ...(valid ? { mission: v.mission, baseline: typeof v.baseline === 'string' ? v.baseline : null, scope: typeof v.scope === 'string' ? v.scope : null, targets: v.targets } : {}) });
  }
  const comp = await json(path.join(qdir, 'provenance.json'));
  if (comp.state === 'present' && Array.isArray(comp.value?.components)) {
    for (const c of comp.value.components) {
      if (!isObject(c) || typeof c.id !== 'string') continue;
      const valid = validTargets(c.targets);
      records.push({ id: `component:${c.id}`, type: 'component', file: 'qualification/provenance.json', state: valid ? 'present' : 'malformed',
        ...(valid ? { mission: c.id, baseline: typeof c.revision === 'string' ? c.revision : null, scope: typeof c.transformation === 'string' ? c.transformation : null, targets: c.targets } : {}) });
    }
  }
  const mdir = path.join(root, '.aee', 'missions');
  const missions = (await readdir(mdir, { withFileTypes: true }).catch(() => [])).filter(e => (e.isDirectory() || e.isSymbolicLink()) && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(e.name)).slice(0, MAX_MISSIONS);
  for (const e of missions.sort((a, b) => a.name.localeCompare(b.name))) {
    // Symbolic links are reported, never followed.
    records.push(e.isSymbolicLink() ? { id: `mission:${e.name}`, type: 'mission', file: `.aee/missions/${e.name}`, state: 'symlink' } : await missionRecord(root, e.name));
  }
  return records;
}

async function missionRecord(root, name) {
  const dir = path.join(root, '.aee', 'missions', name);
  const [mission, candidates, gates, closure] = await Promise.all([json(path.join(dir, 'mission.json')), jsonl(path.join(dir, 'candidates.jsonl')),
    jsonl(path.join(dir, 'gates.jsonl')), json(path.join(dir, 'closure.json'))]);
  const id = `mission:${name}`;
  if (mission.state !== 'present' || !isObject(mission.value)) return { id, type: 'mission', file: `.aee/missions/${name}`, state: mission.state === 'present' ? 'malformed' : mission.state };
  const c = closure.value;
  return {
    id, type: 'mission', file: `.aee/missions/${name}`, state: [candidates, gates, closure].some(x => x.state === 'invalid') ? 'malformed' : 'present',
    mission: typeof mission.value.task === 'string' ? mission.value.task : null,
    candidates: candidates.rows.filter(r => r.type === 'candidate').map((r, i) => ({ order: i + 1, candidate: r.candidate, ready: r.structural?.status === 'pass' && !(r.circular ?? []).length,
      binding: r.provenance?.binding ?? null, baseline: r.provenance?.baseline ?? null, exclude: Array.isArray(r.exclude) ? r.exclude : [] })),
    gates: gates.rows.filter(r => r.type === 'gate').map(r => ({ role: r.role, verdict: r.verdict, candidate: r.candidate, at: r.at ?? null })),
    closure: isObject(c) ? { status: c.status, candidate: c.candidate ?? null, fingerprint: c.fingerprint ?? null, reasons: c.reasons ?? [], correctionsUsed: c.budget?.correctionsUsed ?? null, raw: c } : null,
  };
}

/** Summary row (list): identity, origin, candidate/baseline and recorded verdict only. */
export function summarize(r) {
  if (r.state !== 'present' && r.state !== 'malformed') return { id: r.id, type: r.type, state: r.state };
  if (r.type === 'mission') {
    return { id: r.id, type: r.type, state: r.state, mission: r.mission ?? null, candidate: r.closure?.candidate ?? r.candidates?.at(-1)?.candidate ?? null,
      verdict: r.closure ? r.closure.status : 'not-closed', gates: r.gates?.filter(g => g.candidate === r.closure?.candidate).map(g => `${g.role}:${g.verdict}`) ?? [] };
  }
  return { id: r.id, type: r.type, state: r.state, mission: r.mission ?? null, baseline: r.baseline ?? null, targets: r.targets?.length ?? 0 };
}

/** Record lookup by validated id (no path is built from user input). */
export async function findRecord(root, id) {
  if (typeof id !== 'string' || !ID.test(id)) return { error: 'invalid-id' };
  const record = (await listRecords(root)).find(r => r.id === id);
  return record ? { record } : { error: 'not-found' };
}

/** Metadata view: never the report body; the curated report is referenced by path and size only. */
export async function show(root, record) {
  const base = { kind: 'aee.evidence.show', version: 1, ...summarize(record), file: record.file };
  if (record.type === 'mission') {
    return { ...base, candidates: record.candidates?.map(({ order, candidate, ready, binding }) => ({ order, candidate, ready, binding: binding?.kind ?? null,
      role: order === 1 ? 'original' : 'corrective' })) ?? [], gates: record.gates ?? [],
      closure: record.closure ? { status: record.closure.status, candidate: record.closure.candidate, fingerprint: record.closure.fingerprint, reasons: record.closure.reasons, correctionsUsed: record.closure.correctionsUsed } : null,
      relationships: { crossMission: 'not recorded (GOV-03 deferred)' } };
  }
  const report = record.type === 'provenance' ? `qualification/${record.id}.md` : null;
  const info = report ? await lstat(path.join(root, report)).catch(() => null) : null; // size only; body never read
  const state = !info ? 'absent' : info.isSymbolicLink() ? 'symlink' : info.isFile() ? 'present' : 'not-file';
  return { ...base, scope: record.scope ?? null, targets: (record.targets ?? []).map(t => t.path),
    report: report ? { path: report, state, bytes: state === 'present' ? info.size : null } : null };
}

// Raw-byte evidence hashes, bounded to 1 MiB. Parent links are not traversed; the
// opened leaf uses O_NOFOLLOW. Same-user concurrent parent replacement remains an OS trust limit.
async function targetState(root, t, cache) {
  if (cache.has(t.path)) return cache.get(t.path);
  let handle, state = 'unknown';
  try {
    if (!safeRelative(t.path)) throw new Error('invalid evidence path');
    const parts = t.path.split('/');
    if (parts.some(p => !p || p === '.' || p === '..')) throw new Error('non-canonical evidence path');
    const parents = [];
    for (let i = 1; i < parts.length; i++) {
      const parent = await lstat(path.join(root, ...parts.slice(0, i)));
      if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('unsafe evidence parent');
      parents.push({ path: path.join(root, ...parts.slice(0, i)), info: parent });
    }
    handle = await open(path.join(root, t.path), constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
    const info = await handle.stat(), max = 1024 * 1024;
    if (info.isFile() && info.size <= max) {
      const bytes = Buffer.alloc(max + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
      const after = await handle.stat(), leaf = await lstat(path.join(root, t.path));
      let stable = same(info, after) && same(info, leaf) && leaf.isFile() && !leaf.isSymbolicLink();
      for (const p of parents) {
        const current = await lstat(p.path);
        if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== p.info.dev || current.ino !== p.info.ino) stable = false;
      }
      if (stable && length === info.size && length <= max) state = sha256(bytes.subarray(0, length));
    }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) state = 'missing';
  } finally { await handle?.close().catch(() => {}); }
  cache.set(t.path, state);
  return state;
}

/**
 * Integrity and applicability of curated provenance records. Only the record's own targets matter:
 * unrelated changes never invalidate it; a later record whose `previousSha256` equals this target's hash
 * supersedes it (historical, not applicable, chain preserved).
 */
async function verifyCurated(root, record, all, cache) {
  const targets = [];
  for (const t of record.targets ?? []) {
    const current = await targetState(root, t, cache);
    const status = current === t.sha256 ? 'match' : current === 'missing' ? 'missing' : current === 'unknown' ? 'unknown' : 'changed';
    const successor = all.find(o => o !== record && (o.targets ?? []).some(x => x.path === t.path && x.previousSha256 === t.sha256));
    targets.push({ path: t.path, status, ...(status !== 'match' && successor ? { supersededBy: successor.id } : {}) });
  }
  const has = s => targets.some(t => t.status === s);
  const applicability = has('unknown') ? 'unknown' : has('missing') ? 'missing-target'
    : !has('changed') ? 'applicable' : targets.filter(t => t.status === 'changed').every(t => t.supersededBy) ? 'superseded' : 'invalidated';
  return { id: record.id, type: record.type, integrity: { record: 'present', targets: has('unknown') ? 'unknown' : 'checked' }, applicability, targets };
}

// core.fsmonitor=false: inspection never runs a configured fsmonitor command (INT-09D3-R1). This removes
// that execution path only; it is not a general guarantee for arbitrary hostile repositories.
const SAFE_GIT = ['-c', 'core.fsmonitor=false'];
async function gitRaw(root, args) {
  return (await run('git', [...SAFE_GIT, ...args], { cwd: root, timeout: 10000, maxBuffer: 1 << 22 })).stdout;
}
async function git(root, args) {
  return (await gitRaw(root, args)).trim();
}

/**
 * Working tree coverage when verifying HEAD: staged (index vs HEAD), unstaged (worktree vs index) and
 * untracked non-ignored files. Exit 1 of a --quiet diff means "differences"; any other failure makes the
 * whole state `unknown`, never `clean`.
 */
export async function workingTreeState(root) {
  const differs = args => git(root, args).then(() => false, error => (error.code === 1 ? true : Promise.reject(error)));
  try {
    const staged = await differs(['diff-index', '--quiet', '--cached', 'HEAD', '--']);
    const unstaged = await differs(['diff-files', '--quiet']);
    const untracked = (await git(root, ['ls-files', '--others', '--exclude-standard', '-z'])).length > 0;
    // Index flags can conceal worktree edits even when both diffs report clean.
    const concealed = (await gitRaw(root, ['ls-files', '-v', '-z'])).split('\0').some(r => /^([a-z]|S) /.test(r));
    if (concealed) return { state: 'unknown', staged, unstaged, untracked };
    return { state: staged || unstaged || untracked ? 'dirty' : 'clean', staged, unstaged, untracked };
  } catch {
    return { state: 'unknown', staged: null, unstaged: null, untracked: null };
  }
}

/**
 * Mission record: closure fingerprint (native canonical form), historical gate verdicts per candidate,
 * and applicability to the current candidate. A historical verdict applies only to its own candidate.
 */
async function verifyMission(root, record, current) {
  const out = { id: record.id, type: 'mission', mission: record.mission ?? null };
  if (!record.closure) return { ...out, integrity: { closure: 'absent' }, applicability: 'unknown', reason: 'mission not closed; no closed verdict to reuse' };
  const { fingerprint, closedAt, next, ...body } = record.closure.raw;
  // "established" = the closure is internally consistent with its fingerprint (no keyed signature: not authenticity).
  const integrity = { closure: typeof fingerprint === 'string' && sha256(canonical(body)) === fingerprint ? 'established' : 'mismatch' };
  const finalCandidate = record.closure.candidate;
  // Authoritative verdicts are the fingerprinted closure gates; journal rows are context and are cross-checked.
  const attested = Array.isArray(body.gates) ? body.gates.filter(g => isObject(g)).map(g => ({ role: g.role, verdict: g.verdict })) : [];
  const key = g => `${g.role}:${g.verdict}`;
  const attestedKeys = new Set(attested.map(key));
  const gates = (record.gates ?? []).map(g => ({ ...g, scope: g.candidate !== finalCandidate ? 'superseded-candidate' : attestedKeys.has(key(g)) ? 'final-candidate' : 'not-in-closure' }));
  const disagreement = gates.some(g => g.scope === 'not-in-closure');
  // The gated commit is the one captured at freeze (binding), never today's resolution of a symbolic name.
  const frozen = [...(record.candidates ?? [])].reverse().find(c => c.candidate === finalCandidate);
  const bound = frozen?.binding?.kind === 'commit' && /^[0-9a-f]{40,64}$/.test(frozen.binding.commit ?? '') ? frozen.binding.commit : null;
  let binding = { status: 'not-captured' };
  if (frozen?.binding) {
    // Historical discovery compares immutable evidence first; the delta below covers the current worktree.
    binding = await verifyBinding(frozen.binding, root, frozen.exclude, { candidate: bound ?? undefined, baseline: frozen.baseline, worktree: false }).catch(() => ({ status: 'unverifiable' }));
  }
  let recordedName = null;
  if (bound && finalCandidate !== bound) {
    const resolves = await git(root, ['rev-parse', '--verify', '--quiet', `${finalCandidate}^{commit}`]).catch(() => null);
    recordedName = { name: finalCandidate, resolvesTo: resolves, drift: resolves !== bound };
  }
  const base = { ...out, integrity: { ...integrity, binding: binding.status }, closure: { status: record.closure.status, candidate: finalCandidate, commit: bound },
    verdicts: attested, gates, ...(disagreement ? { gateRecordDisagreement: true } : {}), ...(recordedName ? { recordedName } : {}) };
  if (integrity.closure !== 'established') return { ...base, applicability: 'unknown', reason: 'closure fingerprint mismatch; recorded verdicts cannot be trusted' };
  if (record.closure.status !== 'closed') return { ...base, applicability: 'not-applicable', reason: `mission closed as ${record.closure.status}; its verdicts are historical only` };
  if (disagreement) return { ...base, applicability: 'unknown', reason: 'gate journal rows for the final candidate are not attested by the closure' };
  if (!bound || !['commit', 'baseline-changed'].includes(binding.status)) return { ...base, applicability: 'unknown', reason: 'no verifiable commit binding for the gated candidate' };
  let target;
  try {
    target = await git(root, ['rev-parse', '--verify', '--quiet', `${current ?? 'HEAD'}^{commit}`]);
  } catch { return { ...base, applicability: 'unknown', reason: 'current candidate identity cannot be resolved (no Git commit)' }; }
  // Commit evidence never covers uncommitted work: verifying HEAD inspects the working tree (explicit --candidate
  // names a commit only). Dirty or inconclusive → commit-only applicability, never the reusable category.
  const workingTree = current ? null : await workingTreeState(root);
  const extra = { candidate: target, ...(workingTree ? { workingTree } : {}) };
  if (target === bound) {
    if (binding.status === 'baseline-changed') return { ...base, ...extra, applicability: 'unknown', reason: 'gated commit matches but its recorded baseline changed' };
    if (workingTree && workingTree.state !== 'clean') {
      return { ...base, ...extra, applicability: 'applicable-commit-only',
        reason: workingTree.state === 'unknown' ? 'applies to the commit; working tree state could not be established' : 'applies to the commit; working tree changes are not covered' };
    }
    return { ...base, ...extra, applicability: 'applicable' };
  }
  let paths;
  try { paths = (await git(root, ['diff', '--name-only', bound, target])).split('\n').filter(Boolean); }
  catch { return { ...base, ...extra, applicability: 'unknown', reason: 'change set cannot be computed' }; }
  // Same tree under a different commit (e.g. squash merge): content evidence holds, identity differs.
  if (!paths.length) return { ...base, ...extra, applicability: 'content-identical', delta: { from: bound, to: target, files: 0, paths: [], truncated: false },
    reason: 'identical content under a different candidate identity; mandatory gates still apply to the new candidate' };
  return { ...base, ...extra, applicability: 'requalify',
    delta: { from: bound, to: target, files: paths.length, paths: paths.slice(0, MAX_PATHS), truncated: paths.length > MAX_PATHS },
    reason: 'verdicts apply only to their gated commit; review the delta and renew the mandatory gates on the new candidate' };
}

/** Verify one record, or all records with a selective requalification summary. */
export async function verify(root, { id = null, candidate = null } = {}) {
  const all = await listRecords(root);
  const cache = new Map(); // each target hashed at most once per operation
  const curated = all.filter(r => r.type !== 'mission');
  const one = async r => {
    if (r.state !== 'present') return { id: r.id, type: r.type, integrity: { record: r.state }, applicability: 'unknown', reason: `record ${r.state}` };
    return r.type === 'mission' ? verifyMission(root, r, candidate) : verifyCurated(root, r, curated, cache);
  };
  if (id !== null) {
    const r = all.find(x => x.id === id);
    if (!r) return { error: 'not-found' };
    return { kind: 'aee.evidence.verify', version: 1, records: [await one(r)], mandatory: MANDATORY };
  }
  const records = [];
  for (const r of all) records.push(await one(r));
  const group = a => records.filter(r => r.applicability === a).map(r => r.id);
  const affected = records.filter(r => r.applicability === 'invalidated').map(r => ({ id: r.id, paths: (r.targets ?? []).filter(t => t.status === 'changed' && !t.supersededBy).map(t => t.path) }));
  return {
    kind: 'aee.evidence.verify', version: 1, records,
    requalification: {
      reusable: group('applicable'), commitOnly: group('applicable-commit-only'), contentIdentical: group('content-identical'), superseded: group('superseded'), affected, missing: group('missing-target'),
      unresolved: group('unknown'), requalifyCandidate: group('requalify'), historicalOnly: group('not-applicable'),
    },
    mandatory: MANDATORY,
    note: 'Reuse never replaces mandatory gates; nothing was executed.',
  };
}

/** Provenance chain: per target path, the ordered chain of records; for missions, candidate → gates → closure. */
export async function provenance(root, record) {
  if (record.type === 'mission') {
    return { kind: 'aee.evidence.provenance', version: 1, id: record.id, type: 'mission',
      chain: (record.candidates ?? []).map(c => ({ order: c.order, role: c.order === 1 ? 'original' : 'corrective', candidate: c.candidate,
        gates: (record.gates ?? []).filter(g => g.candidate === c.candidate).map(g => ({ role: g.role, verdict: g.verdict })),
        closed: record.closure?.candidate === c.candidate ? record.closure.status : null })),
      relationships: { crossMission: 'not recorded (GOV-03 deferred)' } };
  }
  const all = (await listRecords(root)).filter(r => r.type !== 'mission' && r.state === 'present');
  const chains = (record.targets ?? []).map(t => {
    const links = all.flatMap(r => (r.targets ?? []).filter(x => x.path === t.path).map(x => ({ record: r.id, previousSha256: x.previousSha256 ?? null, sha256: x.sha256 })));
    const ordered = [];
    let cursor = links.find(l => l.previousSha256 === null || !links.some(o => o.sha256 === l.previousSha256));
    const seen = new Set();
    while (cursor && !seen.has(cursor.record + cursor.sha256)) {
      seen.add(cursor.record + cursor.sha256);
      ordered.push(cursor);
      cursor = links.find(l => l.previousSha256 === cursor.sha256 && !seen.has(l.record + l.sha256));
    }
    const unlinked = links.filter(l => !seen.has(l.record + l.sha256)).map(l => l.record);
    return { path: t.path, chain: ordered.map(l => ({ record: l.record, sha256: l.sha256, current: l.record === record.id && l.sha256 === t.sha256 })), unlinked };
  });
  return { kind: 'aee.evidence.provenance', version: 1, id: record.id, type: record.type, mission: record.mission, baseline: record.baseline, chains };
}

/**
 * Verification plan (INT-09G.3) over a mission-supplied manifest: resolves the declared input hashes
 * (bounded raw bytes as `verify`), change sets since each recorded commit (tracked changes plus
 * untracked non-ignored files; any Git failure → unknown) and the observable runtime environment, then
 * classifies deterministically. Read-only; nothing is executed or recorded. `gateView` omits the
 * acceptance section so independent gates never see peer verdicts or principal findings.
 */
export async function plan(root, manifest, { gateView = false, now = Date.now() } = {}) {
  validateManifest(manifest);
  const need = requiredObservations(manifest);
  const cache = new Map();
  const files = new Map();
  for (const p of need.paths) files.set(p, await targetState(root, { path: p }, cache));
  const changes = new Map();
  const split = text => text.split('\0').filter(Boolean);
  let current = null;
  for (const since of need.since) {
    try {
      // `since` is a validated full commit id (requiredObservations), never an option or revision expression.
      await git(root, ['rev-parse', '--verify', '--quiet', `${since}^{commit}`]);
      // NUL-separated and untrimmed: names are never quoted or altered. All paths are relative to root, like
      // inputs and watch scopes (`--relative` for diff; ls-files and ls-tree are cwd-relative already).
      current ??= {
        untracked: split(await gitRaw(root, ['ls-files', '--others', '--exclude-standard', '-z'])),
        tracked: split(await gitRaw(root, ['ls-files', '--cached', '-z'])),
        // `ls-files -v`: lowercase tag = assume-unchanged, `S` = skip-worktree; both can hide worktree changes.
        concealed: split(await gitRaw(root, ['ls-files', '-v', '-z'])).filter(r => /^([a-z]|S) /.test(r)).map(r => r.slice(2)),
      };
      // Keep both boundaries: a staged edit followed by a worktree restoration can cancel in
      // `diff since` alone. Neither boundary may silently justify reuse of a watched scope.
      const staged = split(await gitRaw(root, ['diff', '--cached', '--name-only', '--no-renames', '--relative', '-z', since, '--']));
      const unstaged = split(await gitRaw(root, ['diff', '--name-only', '--no-renames', '--relative', '-z', '--']));
      const changed = [...staged, ...unstaged];
      const then = split(await gitRaw(root, ['ls-tree', '-r', '--name-only', '-z', since]));
      changes.set(since, { changed: [...new Set([...changed, ...current.untracked])].sort(),
        present: [...new Set([...then, ...current.tracked, ...current.untracked])].sort(), concealed: [...current.concealed].sort() });
    } catch { changes.set(since, 'unknown'); }
  }
  const environment = { node: process.versions.node, platform: process.platform, arch: process.arch };
  const result = planVerification(manifest, { files, changes, environment, now }, { gateView });
  const acceptance = !gateView && isObject(manifest.acceptance)
    ? acceptanceDecision({ ...manifest.acceptance, criteria: manifest.criteria, candidate: manifest.candidate }) : null;
  return { ...result, environment, ...(acceptance ? { acceptance } : {}), gateView, mandatory: MANDATORY,
    note: 'Reuse never replaces mandatory gates or structural checks; unknown applicability requires verification; nothing was executed.' };
}
