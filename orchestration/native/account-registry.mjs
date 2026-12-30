// INT-09Z-Q.4 local shared account registry (R4 §3.4). One append-only, hash-chained, versioned journal per
// provider account under quarantineRoot()/quotas/<accountKey>/, shared by every project, worktree and harness of
// the same account on this machine. It records enrolments, evaluated admissions with their observation and the
// mission's self-declared reservation claim, observations and releases. It never authorizes: only the native
// mission decision does, and registry constraints can only add refusals. No dependency, database or service.
//
// Files (all private, 0600): registry-<first sequence>.jsonl segments (rotation by sequence, never deleted
// automatically), head.json (atomic checkpoint: current segment, sequence, hash and derived state; rebuilt by
// replay when absent or stale), registry.lock (exclusive, never stolen or expired), pointers.json (private map
// mission key -> local mission directory, outside the hashed journal, used only for terminal proofs).
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { quarantineRoot } from '../../integrations/harnesses/trusted-exec.js';
import { accountingSnapshot, governanceAt, normalizeSnapshot, phaseCapacity } from '../../core/budget-gate.mjs';

// Version 2 (INT-09Z-Q.6): each record carries the digest of the state it produces, binding the checkpoint to the
// chain. Version-1 registries (pre-Q.6, never activated outside tests) are refused as unknown.
export const REGISTRY_VERSION = 2;
export const DEFAULT_LOCK_WAIT_MS = 2000;
export const LOCK_WAIT_BOUNDS = [500, 10000];
export const DEFAULT_ROTATE_EVERY = 10000;
const OBSERVED_IDENTITIES = 16;
const canonical = value => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ALIAS = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const fail = message => { throw new Error(`account registry: ${message}`); };

export const quotasRoot = (env = process.env) => {
  const root = quarantineRoot(env);
  if (!root) fail('AEE_STATE_DIR must be absolute');
  return path.join(root, 'quotas');
};

/**
 * Owner activation and account identity. The registry is active only when the owner declares the user-level
 * accounts file (`quotas/accounts.json`: `{ "version": 1, "accounts": { "<provider>": "<alias>" }, "lockWaitMs"?: n }`);
 * an undeclared provider uses the alias `default`. Returns null when inactive. The key hashes provider and alias.
 */
export async function resolveAccount(provider, { env = process.env } = {}) {
  const file = path.join(quotasRoot(env), 'accounts.json');
  const info = await lstat(file).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) return null;
  if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o022)) fail('unsafe accounts configuration');
  let config;
  try { config = JSON.parse(await readFile(file, 'utf8')); } catch { fail('invalid accounts configuration'); }
  const keys = Object.keys(config ?? {});
  if (config?.version !== 1 || keys.some(k => !['version', 'accounts', 'lockWaitMs'].includes(k)) ||
      (config.accounts !== undefined && (typeof config.accounts !== 'object' || Array.isArray(config.accounts) || Object.values(config.accounts).some(a => typeof a !== 'string' || !ALIAS.test(a)))) ||
      (config.lockWaitMs !== undefined && (!Number.isSafeInteger(config.lockWaitMs) || config.lockWaitMs < LOCK_WAIT_BOUNDS[0] || config.lockWaitMs > LOCK_WAIT_BOUNDS[1]))) fail('invalid accounts configuration');
  if (!['codex', 'claude'].includes(provider)) fail('unsupported provider');
  // INT-09Z-Q.8: activation is per provider. A provider absent from `accounts` is not active (no implicit
  // `default` alias): enabling Claude never enrols Codex missions, and conversely (O3 finding).
  const alias = config.accounts?.[provider];
  if (alias === undefined) return null;
  return { provider, alias, key: accountKey(provider, alias), lockWaitMs: config.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS };
}
export const accountKey = (provider, alias) => createHash('sha256').update(`aee-quota-account/1\0${provider}\0${alias}`).digest('hex');

// Only an observation the mission itself could account for enters the registry: credible (same provider, captured
// no later than the transition clock, fresh, accepted sources, unexpired windows) and limited to the windows the
// mission accepted. A refused or untrusted capture never becomes an account observation.
function credibleObservation(snapshot, mission, at, windows) {
  let sample;
  try { sample = accountingSnapshot(snapshot, mission.baseline, mission.policy, at); } catch { return null; }
  if (!sample.credible) return null;
  const kept = Object.fromEntries(Object.entries(sample.windows).filter(([name]) => windows.includes(name)));
  return Object.keys(kept).length ? { capturedAt: sample.capturedAt, windows: kept } : null;
}

/**
 * Hashed mission identity: a random enrolment identifier frozen in mission.json at begin, bound to the mission start
 * and baseline (two missions begun at the same instant with the same baseline stay distinct peers).
 */
export const newEnrolment = () => randomBytes(16).toString('hex');
export const missionKey = mission => {
  if (!/^[a-f0-9]{32}$/.test(mission?.account?.enrolment ?? '')) fail('mission account enrolment missing');
  return digest({ enrolment: mission.account.enrolment, baseline: mission.baseline, startedAt: mission.startedAt });
};
const accountDir = (key, env) => path.join(quotasRoot(env), key);
export const accountDirByKey = accountDir;
// INT-09Z-Q.9: each registry records its provider and alias (private, written once) so it stays identifiable and
// manageable after its provider leaves accounts.json; replay reads only registry-*.jsonl segments.
const META = 'account.json';
async function ensureAccountMeta(dir, account) {
  if (!account?.provider || !account?.alias) return;
  try { await writeFile(path.join(dir, META), `${JSON.stringify({ version: 1, provider: account.provider, alias: account.alias, key: account.key })}\n`, { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}
export async function readAccountMeta(dir) {
  try {
    const info = await lstat(path.join(dir, META));
    if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077)) return null;
    const meta = JSON.parse(await readFile(path.join(dir, META), 'utf8'));
    return meta?.version === 1 && ['claude', 'codex'].includes(meta.provider) && typeof meta.alias === 'string' ? meta : null;
  } catch { return null; }
}

async function writePrivateAtomic(file, text) {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, text, { mode: 0o600, flag: 'wx' });
  await rename(temporary, file);
}
async function privateFile(file) {
  const info = await lstat(file).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (info && (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077))) fail(`unsafe record ${path.basename(file)}`);
  return info;
}

/** Exclusive account lock taken after the mission lock (global order mission -> account); bounded wait, never stolen. */
export async function withAccountLock(dir, waitMs, operation) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'registry.lock'), deadline = Date.now() + waitMs;
  let handle;
  for (let delay = 10; ; delay = Math.min(delay * 2, 100)) {
    try { handle = await open(file, 'wx', 0o600); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) fail('busy or interrupted (bounded wait elapsed); preserve registry.lock and inspect with the owner');
      await sleep(Math.min(delay, Math.max(1, deadline - Date.now())));
    }
  }
  try { return await operation(); } finally { await handle.close(); await unlink(file); }
}

// The derived state bound to the chain (bookkeeping fields excluded: they depend on the record hash itself).
const stateCore = s => ({ lastCapturedAt: s.lastCapturedAt, windows: s.windows, missions: s.missions });
const emptyState = () => ({ registryVersion: REGISTRY_VERSION, sequence: 0, hash: null, segment: null, segmentLines: 0,
  lastCapturedAt: null, windows: {}, missions: {} });
const segmentName = first => `registry-${String(first).padStart(12, '0')}.jsonl`;

function applyLine(state, line) {
  const next = structuredClone(state);
  const m = next.missions[line.mission];
  if (line.kind === 'enrol') {
    if (m) fail('duplicate enrolment');
    // INT-09Z-Q.6 C1: enrolment reserves nothing; only a granted admission creates the claim.
    next.missions[line.mission] = { status: 'active', mode: line.data.mode, claim: null, userReserve: line.data.userReserve,
      lastPhase: null, lastSequence: line.sequence, enrolledAt: line.at };
  } else if (line.kind === 'admission') {
    if (!m || m.status !== 'active') fail('admission for an unknown or released mission');
    if (line.data.admit) Object.assign(m, { claim: line.data.claim, userReserve: line.data.userReserve, lastPhase: line.data.phase });
    m.lastSequence = line.sequence; m.lastAdmission = line.sequence;
  } else if (line.kind === 'release') {
    if (!m || m.status !== 'active') fail('release of an unknown or released mission');
    Object.assign(m, { status: 'released', release: line.data.reason, lastSequence: line.sequence });
  } else if (line.kind !== 'observation') fail('unknown record kind');
  const observation = line.data?.observation;
  if (observation) {
    if (!next.lastCapturedAt || Date.parse(observation.capturedAt) > Date.parse(next.lastCapturedAt)) next.lastCapturedAt = observation.capturedAt;
    for (const [name, w] of Object.entries(observation.windows)) {
      const identities = next.windows[name] ??= {};
      const known = identities[w.resetsAt];
      identities[w.resetsAt] = { used: Math.max(known?.used ?? 0, w.used),
        capturedAt: !known || Date.parse(observation.capturedAt) > Date.parse(known.capturedAt) ? observation.capturedAt : known.capturedAt };
      const ordered = Object.keys(identities).sort((a, b) => Date.parse(b) - Date.parse(a));
      for (const stale of ordered.slice(OBSERVED_IDENTITIES)) delete identities[stale];
    }
  }
  return next;
}

function validLine(line, sequence, previous) {
  const { hash, ...body } = line ?? {};
  return line?.type === 'aee-quota-account' && line.version === REGISTRY_VERSION && line.sequence === sequence && line.previous === previous &&
    /^[a-f0-9]{64}$/.test(line.stateDigest ?? '') &&
    /^[a-f0-9]{64}$/.test(line.mission ?? '') && ['enrol', 'admission', 'observation', 'release'].includes(line.kind) &&
    Number.isFinite(Date.parse(line.at)) && line.data && typeof line.data === 'object' && hash === digest(body);
}

/** Full deterministic replay of every segment (checkpoint rebuild); any gap, overlap or tampering refuses. */
export async function replayRegistry(dir) {
  const names = (await readdir(dir).catch(error => (error.code === 'ENOENT' ? [] : Promise.reject(error))))
    .filter(n => /^registry-\d{12}\.jsonl$/.test(n)).sort();
  let state = emptyState();
  for (const name of names) {
    await privateFile(path.join(dir, name));
    const text = await readFile(path.join(dir, name), 'utf8');
    if (text && !text.endsWith('\n')) fail(`truncated journal ${name}`);
    const lines = text.split('\n').filter(Boolean);
    if (!lines.length || Number(name.slice(9, 21)) !== state.sequence + 1) fail(`journal segment gap or overlap at ${name}`);
    for (const raw of lines) {
      let line;
      try { line = JSON.parse(raw); } catch { fail(`corrupt journal ${name}`); }
      if (line?.version !== REGISTRY_VERSION) fail('unknown registry version');
      if (!validLine(line, state.sequence + 1, state.hash)) fail(`corrupt or unchained journal ${name}`);
      state = { ...applyLine(state, line), sequence: line.sequence, hash: line.hash, segment: name, segmentLines: state.segment === name ? state.segmentLines + 1 : 1 };
      if (digest(stateCore(state)) !== line.stateDigest) fail(`journal state digest mismatch at sequence ${line.sequence}`);
    }
  }
  return state;
}

// Bounded tail read of the current segment (last 64 KiB): its last two complete records.
async function tailLines(file) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, 65536), buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const text = buffer.toString('utf8');
    if (size && !text.endsWith('\n')) fail(`truncated journal ${path.basename(file)}`);
    const lines = text.split('\n').filter(Boolean);
    // The first line of a partial buffer may be cut; only the last two complete lines are used.
    const parse = raw => { try { return JSON.parse(raw); } catch { return undefined; } };
    const last = parse(lines.at(-1));
    if (last === undefined) fail(`corrupt journal ${path.basename(file)}`);
    return { last, previous: lines.length > 1 && (size <= length || lines.length > 2) ? parse(lines.at(-2)) : null };
  } finally { await handle.close(); }
}
// INT-09Z-Q.6 C2 bounded validation: the checkpoint is trusted only if (1) its sequence and hash are those of the
// last record, (2) that record (and the one before it in the same segment) re-hash correctly and chain, and (3) the
// digest of the checkpoint state equals the state digest sealed in the last record. Otherwise: full replay.
function checkpointMatches(head, { last, previous }) {
  const rehash = line => { const { hash, ...body } = line; return hash === digest(body); };
  if (!last || last.version !== REGISTRY_VERSION || last.sequence !== head.sequence || last.hash !== head.hash || !rehash(last)) return false;
  // An unparseable previous record is never skipped: it forces the full replay, which refuses corruption.
  if (previous === undefined) return false;
  if (previous && (previous.version !== REGISTRY_VERSION || !rehash(previous) || previous.hash !== last.previous || previous.sequence !== last.sequence - 1)) return false;
  return digest(stateCore(head)) === last.stateDigest;
}

/** Current state: the checkpoint when it matches the journal tail (bounded reads), otherwise a full replay. */
export async function readRegistry(dir, counters) {
  const headFile = path.join(dir, 'head.json');
  if (await privateFile(headFile)) {
    let head = null;
    try { head = JSON.parse(await readFile(headFile, 'utf8')); } catch { head = null; }
    if (head && head.registryVersion !== REGISTRY_VERSION) fail('unknown registry version');
    if (head?.segment && /^registry-\d{12}\.jsonl$/.test(head.segment)) {
      const names = (await readdir(dir)).filter(n => /^registry-\d{12}\.jsonl$/.test(n)).sort();
      if (names.at(-1) === head.segment) {
        await privateFile(path.join(dir, head.segment));
        const tail = await tailLines(path.join(dir, head.segment));
        if (tail.last?.version !== REGISTRY_VERSION) fail('unknown registry version');
        if (checkpointMatches(head, tail)) { if (counters) counters.checkpoint += 1; return head; }
      }
    }
  }
  if (counters) counters.replay += 1;
  return replayRegistry(dir);
}

/** Appends one chained record, rotating to a new segment every `rotateEvery` lines, then rewrites the checkpoint. */
export async function appendRegistry(dir, state, { kind, mission, at, data }, { rotateEvery = DEFAULT_ROTATE_EVERY } = {}) {
  const draft = { type: 'aee-quota-account', version: REGISTRY_VERSION, sequence: state.sequence + 1, previous: state.hash, kind, mission, at, data };
  const body = { ...draft, stateDigest: digest(stateCore(applyLine(state, draft))) };
  const line = { ...body, hash: digest(body) };
  const segment = !state.segment || state.segmentLines >= rotateEvery ? segmentName(line.sequence) : state.segment;
  const file = path.join(dir, segment);
  await privateFile(file);
  const handle = await open(file, 'a', 0o600);
  try { await handle.appendFile(`${JSON.stringify(line)}\n`); } finally { await handle.close(); }
  const next = { ...applyLine(state, line), sequence: line.sequence, hash: line.hash, segment, segmentLines: segment === state.segment ? state.segmentLines + 1 : 1 };
  await writePrivateAtomic(path.join(dir, 'head.json'), JSON.stringify(next));
  return { line, state: next };
}

async function readPointers(dir) {
  const file = path.join(dir, 'pointers.json');
  if (!(await privateFile(file))) return {};
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { fail('invalid private pointers'); }
}
async function writePointer(dir, key, missionDir) {
  const pointers = await readPointers(dir);
  if (pointers[key] === missionDir) return;
  await writePrivateAtomic(path.join(dir, 'pointers.json'), JSON.stringify({ ...pointers, [key]: missionDir }));
}

// Reservation claim of a mission after admitting `phase` (none yet: prospective execution): protected later-phase
// reserves plus the remaining envelope by the mission's own mode (strict: soft threshold, adaptive: hard threshold,
// advisory: none). Policy quantities, never consumption. A threshold already excludes the protected reserves, so
// protected + envelope never double counts.
export function reservationClaim(policy, phase, consumed = {}, now = Date.now()) {
  const governance = governanceAt(policy, now), capacity = phaseCapacity(policy, phase ?? 'execution', now);
  const claim = {}, userReserve = {};
  for (const [name, w] of Object.entries(capacity.windows)) {
    const used = Number.isSafeInteger(consumed[name]) ? consumed[name] : 0;
    const threshold = governance.budgetMode === 'strict' ? w.threshold
      : governance.budgetMode === 'adaptive' && w.limit.hardCeiling !== undefined ? w.limit.hardCeiling - w.protectedPoints : null;
    claim[name] = { protected: w.protectedPoints, envelope: threshold === null ? 0 : Math.max(0, threshold - used) };
    userReserve[name] = governance.userReserve[name] ?? 0;
  }
  return { mode: governance.budgetMode, claim, userReserve };
}

// Enrolment (no claim, C1) and the private pointer used for terminal proofs.
async function enrol(dir, state, mission, self, missionDir, at, options) {
  const { mode, userReserve } = reservationClaim(mission.policy, null, {}, at);
  const result = await appendRegistry(dir, state, { kind: 'enrol', mission: self, at: new Date(at).toISOString(), data: { mode, userReserve } }, options);
  await writePointer(dir, self, missionDir);
  return result;
}
/** Explicit enrolment (v1 -> v2 owner adoption, C5): idempotent, reserves nothing. */
export async function registerEnrolment({ account, mission, missionDir, at, env = process.env, rotateEvery }) {
  const dir = accountDir(account.key, env), self = missionKey(mission);
  return withAccountLock(dir, account.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS, async () => {
    await ensureAccountMeta(dir, account);
    const state = await readRegistry(dir);
    if (state.missions[self]) return { status: 'already-enrolled' };
    const { state: next } = await enrol(dir, await replayRegistry(dir), mission, self, missionDir, at, { rotateEvery });
    return { status: 'enrolled', sequence: next.sequence };
  });
}

/** Account constraints on one admission: refusals only (stale capture, peers' reservations, owner reserve maximum). */
export function accountConstraints(state, self, snapshot, protectedPoints, userReserve) {
  const reasons = [], blocking = new Set(), current = normalizeSnapshot(snapshot);
  if (state.lastCapturedAt && Date.parse(current.capturedAt) < Date.parse(state.lastCapturedAt)) reasons.push('snapshot older than the latest account observation');
  // Owner reserve: maximum over every active mission; reservations: only peers holding a granted claim (C1).
  const active = Object.entries(state.missions).filter(([key, m]) => key !== self && m.status === 'active');
  const peers = active.filter(([, m]) => m.claim);
  for (const [name, w] of Object.entries(current.windows)) {
    const high = state.windows[name]?.[w.resetsAt]?.used ?? 0;
    const used = Math.max(w.used, high);
    const claims = peers.map(([key, m]) => [key, (m.claim?.[name]?.protected ?? 0) + (m.claim?.[name]?.envelope ?? 0)]);
    const reserved = claims.reduce((n, [, c]) => n + c, 0);
    const owner = Math.max(userReserve[name] ?? 0, ...active.map(([, m]) => m.userReserve?.[name] ?? 0));
    if (!(used < 100 - owner - (protectedPoints[name] ?? 0) - reserved)) {
      reasons.push(`${name}: account capacity reserved by peer missions (${used}% used, ${reserved} reserved by ${peers.length} peer(s), owner reserve ${owner})`);
      for (const [key, c] of claims) if (c > 0) blocking.add(key);
    }
  }
  return { reasons, blocking: [...blocking] };
}

/**
 * One admission under the account lock (taken by the caller inside the mission lock). Enrols the mission if needed,
 * releases peers proved terminal when they block, applies the constraints (refusals only), appends the admission
 * record with its observation and claim, and returns the registry reference for the mission decision.
 */
export async function registerAdmission({ account, mission, missionDir, decision, snapshot, accepted = [], phase, at, lastReference, env = process.env,
  rotateEvery, provedTerminal, counters }) {
  const dir = accountDir(account.key, env), self = missionKey(mission);
  return withAccountLock(dir, account.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS, async () => {
    await ensureAccountMeta(dir, account);
    let state = await readRegistry(dir, counters);
    const atIso = new Date(at).toISOString(), options = { rotateEvery };
    // A new enrolment (once per mission) re-verifies the whole journal: a resealed tail with a matching
    // checkpoint, invisible to bounded validation, is refused here.
    if (!state.missions[self]) { state = await replayRegistry(dir); ({ state } = await enrol(dir, state, mission, self, missionDir, at, options)); }
    if (state.missions[self].status !== 'active') fail('mission reservation already released');
    // An earlier registry admission without a matching mission decision (interruption) is recorded, never trusted.
    const previous = state.missions[self].lastAdmission ?? null;
    const recovered = previous !== null && previous !== (lastReference?.sequence ?? null) ? previous : null;
    // C3: the same acceptance as renew — the windows the retained reading accepted.
    const observation = credibleObservation(snapshot, mission, at, accepted);
    const own = reservationClaim(mission.policy, phase, {}, at);
    const protectedPoints = Object.fromEntries(Object.entries(own.claim).map(([name, c]) => [name, c.protected]));
    let constraints = { reasons: [], blocking: [] };
    // Constraints apply to every granted admission, whatever the recorded observation (which may be partial).
    if (decision.admit) {
      constraints = accountConstraints(state, self, snapshot, protectedPoints, own.userReserve);
      // Lazy terminal proofs, only for blocking peers: a verified terminal closure releases its reservation.
      const pointers = constraints.blocking.length ? await readPointers(dir) : {};
      let released = false;
      for (const key of constraints.blocking) {
        const proof = pointers[key] && provedTerminal ? await provedTerminal(pointers[key], key).catch(() => null) : null;
        if (proof) { ({ state } = await appendRegistry(dir, state, { kind: 'release', mission: key, at: atIso, data: { reason: 'proved-terminal', status: proof } }, options)); released = true; }
      }
      if (released) constraints = accountConstraints(state, self, snapshot, protectedPoints, own.userReserve);
    }
    const admit = decision.admit && !constraints.reasons.length;
    const consumed = Object.fromEntries(Object.entries(decision.windows ?? {}).map(([name, w]) => [name, w.consumed]));
    const claim = admit ? reservationClaim(mission.policy, phase, consumed, at) : null;
    const { line } = await appendRegistry(dir, state, { kind: 'admission', mission: self, at: atIso, data: {
      phase, admit, ...(claim ? { claim: claim.claim, userReserve: claim.userReserve } : {}), ...(observation ? { observation } : {}),
      ...(constraints.reasons.length ? { reasons: constraints.reasons } : {}), ...(recovered ? { recovered } : {}) } }, options);
    return { reasons: constraints.reasons, reference: { sequence: line.sequence, hash: line.hash }, ...(recovered ? { recovered } : {}),
      observations: Object.fromEntries(Object.entries(state.windows).map(([name, ids]) => [name, Object.entries(ids).map(([resetsAt, o]) => ({ resetsAt, capturedAt: o.capturedAt }))])) };
  });
}

/** Account observation (explicit renew): stale or invalid snapshots are not recorded; enrols the mission if needed. */
export async function registerObservation({ account, mission, missionDir, snapshot, accepted = [], at, env = process.env, rotateEvery }) {
  const dir = accountDir(account.key, env), self = missionKey(mission);
  const observation = credibleObservation(snapshot, mission, at, accepted);
  if (!observation) return { status: 'not-recorded' };
  return withAccountLock(dir, account.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS, async () => {
    await ensureAccountMeta(dir, account);
    let state = await readRegistry(dir);
    if (state.lastCapturedAt && Date.parse(observation.capturedAt) < Date.parse(state.lastCapturedAt)) return { status: 'stale' };
    const atIso = new Date(at).toISOString();
    if (!state.missions[self]) { state = await replayRegistry(dir); ({ state } = await enrol(dir, state, mission, self, missionDir, at, { rotateEvery })); }
    if (state.missions[self].status !== 'active') return { status: 'released' };
    const { line } = await appendRegistry(dir, state, { kind: 'observation', mission: self, at: atIso, data: { observation } }, { rotateEvery });
    return { status: 'recorded', sequence: line.sequence };
  });
}

/** Release on terminal closure or recorded abandon (best effort: an unreleased terminal mission is proved lazily). */
export async function registerRelease({ account, mission, reason, at, env = process.env, rotateEvery }) {
  const dir = accountDir(account.key, env), self = missionKey(mission);
  return withAccountLock(dir, account.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS, async () => {
    await ensureAccountMeta(dir, account);
    const state = await readRegistry(dir);
    if (state.missions[self]?.status !== 'active') return { status: 'not-active' };
    const { line } = await appendRegistry(dir, state, { kind: 'release', mission: self, at: new Date(at).toISOString(), data: { reason } }, { rotateEvery });
    return { status: 'released', sequence: line.sequence };
  });
}

/**
 * Motivated owner release for an anomaly (mission directory gone or unreadable). An active readable mission is
 * refused: it must be closed or abandoned natively. Recorded with its reason; nothing else changes.
 */
export async function ownerRelease({ provider, registryKey, missionKey: key, reason, authorizedBy, missingPointer = false, env = process.env, at = Date.now(), inspect }) {
  if (authorizedBy !== 'owner' || typeof reason !== 'string' || !reason.trim() || reason.length > 500 || !/^[a-f0-9]{64}$/.test(key ?? '')) fail('explicit owner release with a reason required');
  // INT-09Z-Q.9: an explicit registry key reaches a registry whatever the current configuration (for example the
  // registry of a provider removed from accounts.json that still holds active reservations).
  let dir, lockWaitMs;
  if (registryKey !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(registryKey)) fail('invalid registry key');
    dir = accountDir(registryKey, env);
    if (!(await lstat(dir).then(info => info.isDirectory() && !info.isSymbolicLink(), () => false))) fail('no account registry with this key');
    lockWaitMs = DEFAULT_LOCK_WAIT_MS;
  } else {
    const account = await resolveAccount(provider, { env });
    if (!account) fail('not active (no owner accounts configuration for this provider); use the registry key');
    dir = accountDir(account.key, env); lockWaitMs = account.lockWaitMs;
  }
  return withAccountLock(dir, lockWaitMs, async () => {
    const state = await readRegistry(dir);
    if (state.missions[key]?.status !== 'active') fail('no active reservation for this mission');
    const pointer = (await readPointers(dir))[key];
    if (!pointer && missingPointer !== true) fail('no private pointer for this mission: the owner must confirm explicitly (missing pointer) after checking it is not active');
    if (pointer && inspect && (await inspect(pointer, key)) === 'active') fail('the mission is active and readable: close or abandon it natively');
    const { line } = await appendRegistry(dir, state, { kind: 'release', mission: key, at: new Date(at).toISOString(), data: { reason: 'owner', note: reason.trim(), authorizedBy, ...(pointer ? {} : { missingPointer: true }) } });
    return { status: 'released', sequence: line.sequence };
  });
}

export const registryDirectory = (account, env = process.env) => accountDir(account.key, env);
