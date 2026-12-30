#!/usr/bin/env node
// Native mission lifecycle helper for direct Codex / Claude Code sessions (no runner).
// Reuses the budget gate, quota snapshot commands and closure budget summary. Deterministic:
// no model call, no dispatch, no network access except the owner-selected snapshot command.
// It records and decides; only a registered native hook (Claude Code PreToolUse) can block.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appendFile, link, lstat, mkdir, open, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { workspaceGuard, trustedEnv, writableRoots, resolveTrustedGit } from '../../integrations/harnesses/trusted-exec.js';
import { verifiedHostEntry } from '../../core/verified-host-check.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONTINUITY_VERSIONS, QUANTUM_WINDOWS, governed, nextActions, accountingSnapshot, defaultBudgetPolicy, governanceAt, admitDispatch, assertPolicyContinuation, normalizeSnapshot, PHASES, quotaMovement, splitSnapshot, validateBudgetPolicy } from '../../core/budget-gate.mjs';
import { accountingMission, accountingObservation, recordedAccountObservations, segmentClosingHints, segmentedTotals, windowCompliance, conservativeAccounting, checkHistory, continuityContract, digest, POLICY_ADOPTIONS, evaluateAccountingAdmission, planRenewal, RENEWAL_VERSIONS, requiresDecisionHistory, retainedAccounting, renewalConflicts, renewalEvent, resolveAccounting, segmentedContract } from './renewal.mjs';
import { budgetSummary } from '../../core/mission-closure.mjs';
import { SELECTION_REASONS } from '../../core/quota-snapshot.mjs';
import { contentFingerprint, hookFingerprint, UNBOUND, verifyBinding } from '../../core/evidence-provenance.mjs';
import { classifyRole, GATE_PROFILES, hookState, nextAction, preflight } from './doctor.mjs';

export { GATE_PROFILES };

const VERSION = 1;
const ROLES = ['validator', 'reviewer'];
const VERDICTS = ['pass', 'fail', 'blocked'];
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const hash = value => createHash('sha256').update(value).digest('hex');
const files = dir => ({ mission: path.join(dir, 'mission.json'), decisions: path.join(dir, 'decisions.jsonl'),
  gates: path.join(dir, 'gates.jsonl'), candidates: path.join(dir, 'candidates.jsonl'), closure: path.join(dir, 'closure.json'), renewals: path.join(dir, 'renewals.jsonl'), observations: path.join(dir, 'observations.jsonl'), strategies: path.join(dir, 'strategies.jsonl'), events: path.join(dir, 'events.jsonl') });
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
import { accountKey, missionKey, newEnrolment, ownerRelease, readRegistry, registerAdmission, registerEnrolment, registerObservation, registerRelease, registryDirectory, resolveAccount, DEFAULT_LOCK_WAIT_MS } from './account-registry.mjs';
const run = promisify(execFile);

// Exclusive native transition lock. Never wait, steal or expire it: an interrupted
// operation leaves a visible blocker for owner inspection, not automatic repair.
async function transition(dir, operation) {
  await privateDir(dir, false);
  const file = path.join(dir, 'transition.lock');
  const handle = await open(file, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error('native transition busy or interrupted; preserve transition.lock and inspect with the owner');
    throw error;
  });
  try { return await operation(); } finally { await handle.close(); await unlink(file); }
}
export const admit = (dir, ...args) => transition(dir, () => admitLocked(dir, ...args));
export const override = (dir, ...args) => transition(dir, () => overrideLocked(dir, ...args));
export const freeze = (dir, ...args) => transition(dir, () => freezeLocked(dir, ...args));
export const recordGate = (dir, ...args) => transition(dir, () => recordGateLocked(dir, ...args));
export const close = (dir, ...args) => transition(dir, () => closeLocked(dir, ...args));


// Reliability extensions use the same mission directory, lock, budget evaluator and candidate binding.
const TERMINAL = new Set(['closed', 'completed-analysis', 'abandoned']);
async function assertActive(dir) {
  await privateRecord(files(dir).closure);
  const closure = await readFile(files(dir).closure, 'utf8').then(JSON.parse, e => { if (e.code === 'ENOENT') return null; throw e; });
  if (TERMINAL.has(closure?.status)) throw new Error('mission already terminal');
}

// Explicit instrumentation only; counts describe recorded events, never complete human supervision.
export async function lifecycleEvents(dir, mission) {
  await privateRecord(files(dir).events, mission?.reliabilityVersion === 1);
  return validateLifecycleEvents(await lines(files(dir).events));
}
export function validateLifecycleEvents(rows) {
  let previous = null;
  for (const [i, row] of rows.entries()) {
    const { hash: fingerprint, ...body } = row;
    if (row.type !== 'lifecycle-event' || row.version !== 1 || row.sequence !== i + 1 || row.previous !== previous ||
        fingerprint !== digest(body) || !['advance', 'abandon', 'analysis', 'recovery', 'intervention', 'governance', 'continuity-policy', 'renewal-policy'].includes(row.kind) ||
        (row.kind === 'renewal-policy' && (row.data?.version !== 2 || row.data?.previousVersion !== 1 || row.data?.historyCounts?.renewals !== 0)) ||
        (['continuity-policy', 'renewal-policy'].includes(row.kind) && (!(row.kind === 'continuity-policy' ? [2, 3] : [2]).includes(row.data?.version) || row.data?.authorizedBy !== 'owner' || typeof row.data?.reason !== 'string' || !row.data.reason.trim() || row.data.reason.length > 500 || !/^[a-f0-9]{64}$/.test(row.data.historicalEvidence ?? '') || !row.data.historyCounts || ['decisions', 'observations', 'renewals'].some(k => !Number.isSafeInteger(row.data.historyCounts[k]) || row.data.historyCounts[k] < 0))) ||
        !Number.isFinite(Date.parse(row.at)) || (row.actor !== null && !['owner', 'agent'].includes(row.actor)) ||
        !row.data || typeof row.data !== 'object' || Array.isArray(row.data) ||
        (row.data.preparationMs !== undefined && (!Number.isSafeInteger(row.data.preparationMs) || row.data.preparationMs < 0)) ||
        (row.kind === 'governance' && (!['plan','before','after'].every(k => /^[a-f0-9]{64}$/.test(row.data[k] ?? '')) || !['owner','preauthorized-adaptive'].includes(row.data.authority) || typeof row.data.reason !== 'string' || !row.data.reason.trim() || row.data.reason.length > 500 || row.data.admission !== false || row.data.status !== 'authorized-intent')) ||
        (row.kind === 'intervention' && !['native-approval-request', 'manual-terminal-intervention', 'recovery'].includes(row.data.kind))) throw new Error('invalid lifecycle event chain');
    previous = fingerprint;
  }
  return rows;
}
async function event(dir, kind, data, actor = null) {
  const rows = await lifecycleEvents(dir);
  const body = { type: 'lifecycle-event', version: 1, sequence: rows.length + 1, previous: rows.at(-1)?.hash ?? null,
    at: new Date().toISOString(), kind, actor, data };
  const record = { ...body, hash: digest(body) };
  await append(files(dir).events, record);
  return record;
}
export const recordIntervention = (dir, { kind, actor, preparationMs } = {}) => transition(dir, async () => {
  await readMission(dir);
  if (!['native-approval-request', 'manual-terminal-intervention', 'recovery'].includes(kind) || !['owner', 'agent'].includes(actor) ||
      (preparationMs !== undefined && (!Number.isSafeInteger(preparationMs) || preparationMs < 0))) throw new Error('invalid intervention measurement');
  return event(dir, 'intervention', { kind, ...(preparationMs !== undefined ? { preparationMs, preparationBasis: 'declared' } : {}) }, actor);
});

async function evidenceReferences(refs) {
  if (!Array.isArray(refs) || !refs.length) throw new Error('nonempty evidence references required');
  for (const ref of refs) {
    if (!path.isAbsolute(ref.path ?? '') || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new Error('invalid evidence reference');
    const info = await lstat(ref.path);
    if (!info.isFile() || hash(await readFile(ref.path)) !== ref.sha256) throw new Error('evidence changed or unavailable');
  }
}
export const completeAnalysis = (dir, { evidence, now } = {}) => transition(dir, async () => {
  const mission = await readMission(dir);
  await assertActive(dir);
  if (mission.mode !== 'analysis' || mission.gates.length) throw new Error('analysis completion requires an analysis-only mission');
  await evidenceReferences(evidence);
  const decisions = await lines(files(dir).decisions);
  if (!decisions.some(r => r.decision.admit && r.decision.phase === 'execution')) throw new Error('analysis execution admission missing');
  const decision = await admitLocked(dir, 'closure', { now });
  if (!decision.admit) return { status: 'blocked', decision };
  await evidenceReferences(evidence);
  await event(dir, 'analysis', { evidence: evidence.map(({ path, sha256 }) => ({ path, sha256 })) });
  const body = { version: 1, task: mission.task, status: 'completed-analysis', qualified: false,
    evidence: evidence.map(({ path, sha256 }) => ({ path, sha256 })), closedAt: new Date(now ?? Date.now()).toISOString(),
    limitations: ['Analysis completion is not implementation qualification; no implementation gates were attested.'] };
  const closure = { ...body, fingerprint: digest(body) };
  await writeAtomic(files(dir).closure, JSON.stringify(closure, null, 2) + '\n');
  await releaseOnTerminal(dir, mission, closure.status);
  return closure;
});
export const abandon = (dir, { reason, authorizedBy } = {}) => transition(dir, async () => {
  const mission = await readMission(dir);
  await assertActive(dir);
  if (authorizedBy !== 'owner' || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('owner authorization and bounded abandonment reason required');
  const history = await recoveryEvidence(dir);
  const record = await event(dir, 'abandon', { reason, authorizedBy, evidenceFingerprint: digest(history) }, 'owner');
  const body = { version: 1, task: mission.task, status: 'abandoned', qualified: false, reason,
    evidenceFingerprint: digest(history), event: record.hash, closedAt: record.at,
    limitations: ['Administrative termination only; historical refusals and unresolved qualification obligations remain.'] };
  const closure = { ...body, fingerprint: digest(body) };
  await writeAtomic(files(dir).closure, JSON.stringify(closure, null, 2) + '\n');
  await releaseOnTerminal(dir, mission, closure.status);
  return closure;
});

async function recoveryEvidence(dir) {
  await privateDir(dir, false);
  const result = {};
  for (const name of ['mission', 'decisions', 'candidates', 'gates', 'closure', 'renewals', 'observations', 'strategies', 'events']) {
    await privateRecord(files(dir)[name], name === 'mission');
    result[name] = await readFile(files(dir)[name], 'utf8').then(text => {
      if (name === 'mission' || name === 'closure') return JSON.parse(text);
      if (text && !text.endsWith('\n')) throw new Error('truncated recovery evidence');
      return text.split('\n').filter(Boolean).map(JSON.parse);
    }, e => { if (e.code === 'ENOENT') return null; throw e; });
  }
  return result;
}

// New owner budget episode. The source remains untouched, and its complete accounting is sealed.
export const recover = (dir, { into, budget, candidate, criteriaHash, reason, authorizedBy } = {}) => transition(dir, async () => {
  const mission = await readMission(dir);
  if (!path.isAbsolute(into ?? '') || path.resolve(into) === path.resolve(dir) || authorizedBy !== 'owner' ||
      typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('explicit new directory, owner authorization and recovery reason required');
  validateBudgetFile(budget);
  if (budget.baseline !== undefined) throw new Error('recovery baseline must be freshly acquired through the selected strategy');
  if (JSON.stringify(budget.snapshotCommand) !== JSON.stringify(await effectiveSnapshotCommand(dir, mission))) throw new Error('recovery acquisition strategy must be preserved');
  const source = await recoveryEvidence(dir);
  const last = source.decisions?.at(-1)?.decision;
  if (TERMINAL.has(source.closure?.status) || !(source.closure?.status === 'blocked' || last?.admit === false)) throw new Error('recovery requires a blocked mission');
  await readRenewals(dir, mission, source.decisions ?? []);
  if (!mission.criteriaHash || criteriaHash !== mission.criteriaHash) throw new Error('criteria continuity unavailable or changed; gate reuse refused');
  const checks = await candidateChecks(dir, candidate);
  if (checks.status !== 'pass' || !['verified', 'commit'].includes(checks.binding?.status)) throw new Error('candidate evidence changed or unavailable; gate reuse refused');
  const candidateRows = source.candidates.filter(c => c.candidate === candidate);
  const frozen = candidateRows.at(-1);
  const actualHooks = await hookFingerprint(path.resolve(dir, frozen.root ?? '.'));
  if (digest(actualHooks) !== digest(frozen.provenance?.hooks)) throw new Error('hook evidence changed; gate reuse refused');
  const gates = mission.gates.map(role => source.gates?.filter(g => g.role === role && g.candidate === candidate && g.freeze === checks.freezes).at(-1));
  if (gates.some(g => g?.verdict !== 'pass')) throw new Error('applicable independent gates missing');
  const record = await begin(into, budget, { task: mission.task, gates: mission.gates, criteriaHash, telemetry: mission.prerequisites.telemetry });
  record.recovery = { source: path.resolve(dir), fingerprint: digest(source), candidate, reason, authorizedBy,
    accounting: 'New authorized episode baseline; all prior consumption/refusals remain in the sealed source, never subtracted or claimed saved.' };
  await writeAtomic(files(into).mission, JSON.stringify(record, null, 2) + '\n');
  for (const c of candidateRows) await append(files(into).candidates, { ...c, root: path.relative(into, path.resolve(dir, c.root ?? '.')) });
  for (const g of gates) await append(files(into).gates, g);
  // Recheck after acquisition/import: an intervening source or candidate change fails closed.
  if (digest(await recoveryEvidence(dir)) !== record.recovery.fingerprint) throw new Error('recovery source changed during acquisition');
  const imported = await candidateChecks(into, candidate);
  if (!['verified', 'commit'].includes(imported.binding?.status)) throw new Error('candidate changed during recovery');
  await event(into, 'recovery', { sourceFingerprint: record.recovery.fingerprint, authorizedBy, reason, candidate }, 'owner');
  return { status: 'prepared', admission: false, candidate, sourceFingerprint: record.recovery.fingerprint,
    next: 'Fresh episode admission required; historical accounting remains in the immutable source reference.' };
});

// Deterministic assistance only: no dispatch, permissions, policy override or automatic recovery.
export async function advance(dir, { phase, budget, beginOptions, candidate, base, actor, preparationMs } = {}) {
  if (!PHASES.includes(phase) || (actor !== undefined && !['owner', 'agent'].includes(actor)) ||
      (preparationMs !== undefined && (!Number.isSafeInteger(preparationMs) || preparationMs < 0))) throw new Error('invalid transition assistance request');
  const started = performance.now();
  if (phase === 'execution' && !(await lstat(files(dir).mission).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; }))) {
    if (!budget) throw new Error('begin budget required');
    await begin(dir, budget, beginOptions);
  }
  let result;
  try {
    if (phase === 'validation') result = await freeze(dir, { candidate, base });
    else if (phase === 'closure') {
      const m = await readMission(dir), checks = await candidateChecks(dir, candidate);
      const gates = await lines(files(dir).gates);
      if (checks.status !== 'pass' || !['verified', 'commit'].includes(checks.binding?.status) || m.gates.some(role =>
          gates.filter(g => g.role === role && g.candidate === candidate && g.freeze === checks.freezes).at(-1)?.verdict !== 'pass')) {
        throw new Error('closure prerequisites missing; no quota acquisition or optional work started');
      }
      result = await close(dir, { candidate, admitClosure: true });
    } else result = await admit(dir, phase);
    return result;
  } finally {
    await transition(dir, async () => {
      await readMission(dir);
      await event(dir, 'advance', { phase, outcome: result?.status ?? (result?.admit === false || result?.admission?.admit === false || result?.ready === false ? 'refused' : result ? 'recorded' : 'error'),
        processDurationMs: Math.round(performance.now() - started),
        ...(preparationMs !== undefined ? { preparationMs, preparationBasis: 'declared' } : {}) }, actor ?? null);
    });
  }
}

// INT-09Z-Q.4 account registry: frozen account of the mission, with the current owner lock wait when configured.
const missionAccount = async mission => {
  if (mission.accountRegistryVersion === undefined) return null;
  const a = mission.account;
  if (mission.accountRegistryVersion !== 1 || !a || typeof a.alias !== 'string' || !/^[a-f0-9]{64}$/.test(a.key ?? '') || a.key !== accountKey(a.provider, a.alias)) throw new Error('mission account identity invalid');
  return { provider: a.provider, alias: a.alias, key: a.key, lockWaitMs: (await resolveAccount(a.provider).catch(() => null))?.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS };
};
// A peer is proved terminal only by its own sealed terminal closure, for the mission identity it was enrolled with.
async function provedTerminal(pointer, key) {
  const peer = await readAccountingMission(pointer);
  if (missionKey(peer) !== key) return null;
  const closure = JSON.parse(await readFile(path.join(pointer, 'closure.json'), 'utf8'));
  if (!TERMINAL.has(closure.status)) return null;
  const { fingerprint, ...withTime } = closure, { closedAt, next, ...body } = withTime;
  return fingerprint === digest(withTime) || fingerprint === hash(canonical(body)) ? closure.status : null;
}
async function releaseOnTerminal(dir, raw, status) {
  const mission = await readAccountingMission(dir).catch(() => raw);
  const account = await missionAccount(mission).catch(() => null);
  if (!account || !TERMINAL.has(status)) return;
  await registerRelease({ account, mission, reason: status, at: Date.now() }).catch(() => null);   // unreleased: proved lazily
}
// Owner-release inspection: a readable mission of this identity is `active` unless proved terminal.
export async function inspectPeer(pointer, key) {
  let peer;
  try { peer = await readAccountingMission(pointer); } catch { return 'unreadable'; }
  try { if (missionKey(peer) !== key) return 'unreadable'; } catch { return 'unreadable'; }
  try { return (await provedTerminal(pointer, key)) ? 'terminal' : 'active'; } catch { return 'active'; }
}
export const releaseAccountMission = options => ownerRelease({ ...options, inspect: inspectPeer });

// Owner continuity adoptions, in recorded order (validated lifecycle chain).
const continuityAdoptions = async (dir, mission) => (await lifecycleEvents(dir, mission)).filter(r => POLICY_ADOPTIONS.includes(r.kind));
// Mission record for accounting: an explicit owner renewal-policy adoption makes contract v2 effective
// prospectively; mission.json is never rewritten.
const readAccountingMission = async dir => { const mission = await readMission(dir); return accountingMission(mission, await continuityAdoptions(dir, mission)); };
async function continuityHistory(dir) {
  const history = {};
  for (const [name, file] of [['decisions', files(dir).decisions], ['observations', files(dir).observations], ['renewals', files(dir).renewals]]) {
    await privateRecord(file);
    history[name] = await lines(file);
  }
  return history;
}
// Contract of the next record written at `at`, through the common resolver (adoption history verified). It
// applies replay's position/date rule before any write: a transition dated before an adoption is refused
// instead of appending a record that every later read would refuse.
export async function activeContinuityVersion(dir, mission, at = Date.now()) {
  const adoptions = await continuityAdoptions(dir, mission);
  if (!adoptions.length) return mission.continuityVersion ?? 1;
  return continuityContract(mission, adoptions, await continuityHistory(dir)).writable(at);
}
export const adoptContinuity = (dir, { version, reason, authorizedBy } = {}) => transition(dir, async () => {
  const mission = await readAccountingMission(dir);
  await assertActive(dir);
  // INT-09Z-Q.7: contract 3 may be adopted from 1 or 2 (never downgraded); same never-admitted, prospective rules.
  if (![2, 3].includes(version) || authorizedBy !== 'owner' || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('explicit owner continuity adoption required');
  // A downgrade is refused first, with its own reason (INT-09Z-A5).
  const active = await activeContinuityVersion(dir, mission);
  if (active > version) throw new Error(`continuity adoption refused: contract ${active} is active; contracts are never downgraded`);
  const decisions = await lines(files(dir).decisions);
  checkHistory(mission, decisions, Date.now());
  // Explicit (not only through checkHistory, which permits admissions under renewal contract v2).
  if (decisions.some(row => row.decision?.admit === true)) throw new Error('continuity adoption refused: a historical admission succeeded');
  for (const file of [files(dir).closure, files(dir).candidates, files(dir).gates]) if (await privateRecord(file)) throw new Error('continuity adoption requires a never-admitted, unfrozen mission');
  const prior = await readRenewals(dir, mission, decisions);
  const conservative = conservativeAccounting(mission, decisions, prior.events, prior.readings, version);
  if (conservative.conflicts.length) throw new Error(conservative.conflicts.join('; '));
  if (active === version) return { status: 'unchanged', admission: false };
  // The adoption must follow every record it seals (same resolver rule as replay).
  continuityContract(mission, await continuityAdoptions(dir, mission), await continuityHistory(dir)).adoptable(Date.now());
  const record = await event(dir, 'continuity-policy', { version, authorizedBy, reason, previousVersion: active,
    historicalEvidence: digest({ decisions, observations: prior.readings, renewals: prior.events }),
    historyCounts: { decisions: decisions.length, observations: prior.readings.length, renewals: prior.events.length },
    conservativeHigh: conservative.state.fiveHour?.high ?? null,
    // Every quantum window of the adopted contract (INT-09Z-A5): fiveHour, and weekly under contract 3.
    conservativeHighs: Object.fromEntries(QUANTUM_WINDOWS[version].map(name => [name, conservative.state[name]?.high ?? null])) }, 'owner');
  return { status: 'adopted', version, admission: false, event: record.hash, next: 'Fresh native admission required; prior verdicts and raw observations are unchanged.' };
});

// INT-09Z-Q.3 explicit, prospective, auditable owner adoption of renewal contract v2 by a v1 mission. Allowed
// only before any renewal event (no earlier accounting is reinterpreted: one segment equals the v1 per-anchor
// accounting) and after every sealed record (common resolver rule); versioned in the lifecycle chain.
// It records evidence only: no admission, no reset.
export const adoptRenewal = (dir, { version, reason, authorizedBy } = {}) => transition(dir, async () => {
  const mission = await readMission(dir);
  await assertActive(dir);
  if (version !== 2 || authorizedBy !== 'owner' || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('explicit owner renewal contract adoption required');
  const adoptions = await continuityAdoptions(dir, mission);
  if (accountingMission(mission, adoptions).renewalVersion === 2) return { status: 'unchanged', admission: false };
  if (await privateRecord(files(dir).closure)) throw new Error('renewal contract adoption requires an open mission');
  const decisions = await lines(files(dir).decisions);
  const prior = await readRenewals(dir, mission, decisions);
  if (prior.events.length) throw new Error('renewal contract adoption requires a mission without renewal events');
  const history = { decisions, observations: prior.readings, renewals: prior.events };
  continuityContract(mission, adoptions, history).adoptable(Date.now());
  // INT-09Z-Q.6 C5: with an active registry, the account is frozen in the adoption event and the mission enrols
  // (without any reservation, C1); mission.json is never rewritten.
  const resolved = await resolveAccount(normalizeSnapshot(mission.baseline).provider);
  const account = resolved ? { provider: resolved.provider, alias: resolved.alias, key: resolved.key, enrolment: newEnrolment() } : null;
  const record = await event(dir, 'renewal-policy', { version, authorizedBy, reason, previousVersion: 1,
    historicalEvidence: digest(history), historyCounts: { decisions: decisions.length, observations: prior.readings.length, renewals: 0 }, ...(account ? { account } : {}) }, 'owner');
  // Enrolment failure (e.g. busy account lock) leaves enrolment to the first admission; the adoption stands.
  const enrolment = account ? await registerEnrolment({ account: { ...account, lockWaitMs: resolved.lockWaitMs }, mission: await readAccountingMission(dir), missionDir: path.resolve(dir), at: Date.now() })
    .then(r => r.status, error => `pending (${error.message})`) : null;
  return { status: 'adopted', version, admission: false, event: record.hash, ...(enrolment ? { enrolment } : {}), next: 'Prospective: later renewals are reconciled under contract v2; fresh native admission required.' };
});

// Preserve same-process parallel hook classification: claim and admission are
// serialized together. A conflicting external transition still refuses immediately.
const hookQueue = new Map();
// INT-09Z-Q.10: explicit hook-to-mission association. The hook directory holds either a mission (legacy layout) or a
// private pointer designating one admitted mission; the hook then applies exactly that mission's budget.
const POINTER = 'pointer.json';
const isTerminal = async dir => readFile(files(dir).closure, 'utf8').then(text => TERMINAL.has(JSON.parse(text).status), () => false);
export async function resolveHookDir(dir) {
  if (await lstat(files(dir).mission).then(() => true, error => (error.code === 'ENOENT' ? false : Promise.reject(error)))) return { dir, via: 'legacy' };
  const file = path.join(dir, POINTER);
  let info;
  try { info = await lstat(file); } catch (error) { if (error.code === 'ENOENT') return { dir, via: 'none' }; throw error; }
  if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) || info.size > 4096) throw new Error('unsafe hook pointer');
  let pointer;
  try { pointer = JSON.parse(await readFile(file, 'utf8')); } catch { throw new Error('invalid hook pointer'); }
  if (pointer?.version !== 1 || typeof pointer.mission !== 'string' || !path.isAbsolute(pointer.mission)) throw new Error('invalid hook pointer');
  if (!(await lstat(files(pointer.mission).mission).then(() => true, () => false))) throw new Error('hook pointer designates a missing mission');
  return { dir: pointer.mission, via: 'pointer' };
}
// INT-09Z-Q.10c: designations are transactional on the private history (append-only journal pattern): an intent
// precedes the detachment event and the pointer switch, a commit or abort follows. An interrupted designation is
// reconciled at the next select from the effective pointer, so no switch is declared that did not happen.
const HISTORY = 'pointer-history.jsonl';
// A full journal is preserved for owner archival; never silently truncate evidence.
const DESIGNATION_LIMIT = 4 * 1024 * 1024;
async function designationText(hookDir) {
  let handle;
  try { handle = await open(path.join(hookDir, HISTORY), constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > DESIGNATION_LIMIT) throw new Error('hook designation history limit exceeded or unsafe; preserve it for owner archival');
    const buffer = Buffer.alloc(DESIGNATION_LIMIT + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > DESIGNATION_LIMIT) throw new Error('hook designation history limit exceeded; preserve it for owner archival');
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally { await handle.close(); }
}
async function readDesignations(hookDir) {
  const text = await designationText(hookDir);
  if (text && !text.endsWith('\n')) throw new Error('hook designation history truncated; preserve pointer-history.jsonl and inspect it with the owner');
  return text.split('\n').filter(Boolean).map((line, i) => {
    try {
      const row = JSON.parse(line);
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('invalid row');
      return row; // Historical untyped designation rows remain evidence, never pending intents.
    } catch { throw new Error(`hook designation history malformed at line ${i + 1}; preserve it and inspect it with the owner`); }
  });
}
async function appendDesignation(hookDir, record) {
  const line = `${JSON.stringify(record)}\n`;
  const text = await designationText(hookDir);
  if (text && !text.endsWith('\n')) throw new Error('hook designation history truncated; preserve pointer-history.jsonl and inspect it with the owner');
  if (Buffer.byteLength(text) + Buffer.byteLength(line) > DESIGNATION_LIMIT) throw new Error('hook designation history limit exceeded; preserve it for owner archival');
  await appendFile(path.join(hookDir, HISTORY), line, { mode: 0o600 });
}
async function pointedMission(hookDir) {
  try { const r = await resolveHookDir(hookDir); return r.via === 'pointer' ? await realpath(r.dir).catch(() => r.dir) : null; } catch { return null; }
}
async function voidDetachment(intent) {
  const rows = await lifecycleEvents(intent.previous).catch(() => []);
  const recorded = rows.some(e => e.data?.kind === 'hook-detach' && e.data.intent === intent.id);
  const voided = rows.some(e => e.data?.kind === 'hook-detach-void' && e.data.intent === intent.id);
  if (recorded && !voided) await transition(intent.previous, () => event(intent.previous, 'recovery', { kind: 'hook-detach-void', intent: intent.id, reason: 'designation aborted: the hook pointer was not switched' }, null));
}
export async function reconcileDesignations(hookDir, { now = Date.now() } = {}) {
  const rows = await readDesignations(hookDir);
  const settled = new Set(rows.filter(r => r.type === 'commit' || r.type === 'abort').map(r => r.id));
  const open = rows.filter(r => r.type === 'intent' && !settled.has(r.id));
  const pointed = await pointedMission(hookDir), at = new Date(now).toISOString(), out = [];
  for (const [i, intent] of open.entries()) {
    // Only the latest open intent can explain the current pointer; earlier ones were superseded.
    if (i === open.length - 1 && pointed === intent.mission) { await appendDesignation(hookDir, { type: 'commit', id: intent.id, at, reconciled: true }); out.push({ id: intent.id, outcome: 'commit' }); continue; }
    if (intent.detach && intent.previous) await voidDetachment(intent);
    await appendDesignation(hookDir, { type: 'abort', id: intent.id, at, reconciled: true });
    out.push({ id: intent.id, outcome: 'abort' });
  }
  return out;
}
// Only ESRCH proves absence. EPERM and all other failures leave ownership unknown/live.
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } };
const sameInode = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
async function selectLock(hookDir) {
  const lockFile = path.join(hookDir, 'select.lock');
  // Publish initialized ownership atomically: a crash before link leaves only a
  // private staging file, never an ambiguous empty select.lock.
  const temporary = path.join(hookDir, `.select.${process.pid}.${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16)}.tmp`);
  const lock = await open(temporary, 'wx', 0o600);
  const info = await lock.stat();
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }));
    await link(temporary, lockFile);
  } catch (error) {
    await lock.close();
    throw new Error(error.code === 'EEXIST' ? 'select refused: select.lock is held or was left by an interrupted select; inspect it, then recover it with select --recover-lock --reason TEXT --authorized-by owner' : error.message);
  } finally { await unlink(temporary).catch(() => {}); }
  return { release: async () => {
    await lock.close();
    if (sameInode(info, await lstat(lockFile).catch(() => null))) await unlink(lockFile).catch(() => {});
  } };
}
/** Local dead holders only. Unknown/foreign ownership needs external operator evidence, never theft. */
export async function recoverSelectLock(hookDir, { reason, authorizedBy, now = Date.now(), faults = {} } = {}) {
  hookDir = path.resolve(hookDir);
  if (authorizedBy !== 'owner' || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('lock recovery refused: explicit owner authorization (--authorized-by owner) and a reason are required');
  const lockFile = path.join(hookDir, 'select.lock');
  const handle = await open(lockFile, constants.O_RDONLY | constants.O_NOFOLLOW).catch(error => {
    throw new Error(error.code === 'ENOENT' ? 'lock recovery refused: no select.lock' : 'lock recovery refused: unsafe or unreadable select.lock');
  });
  let info, holder;
  try {
    info = await handle.stat();
    if (!info.isFile() || info.size > 4096) throw new Error('lock recovery refused: unsafe select.lock');
    try { holder = JSON.parse(await handle.readFile('utf8')); } catch { holder = null; }
  } finally { await handle.close(); }
  if (!holder || holder.host !== os.hostname() || !Number.isSafeInteger(holder.pid) || holder.pid <= 0) throw new Error('lock recovery refused: unknown or foreign ownership; preserve select.lock and obtain operator evidence');
  if (pidAlive(holder.pid)) throw new Error(`lock recovery refused: select.lock is held by a live process (${holder.pid}) on this host`);
  // link() preserves the exact inode without overwriting an earlier recovery archive.
  // Node has no atomic compare-and-unlink: a hostile same-user writer can still race
  // the final identity check and unlink. This is not a same-privilege isolation boundary.
  const preserved = `select.lock.recovered-${new Date(now).toISOString().replace(/[:.]/g, '-')}-${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16)}`;
  await link(lockFile, path.join(hookDir, preserved));
  if (!sameInode(info, await lstat(path.join(hookDir, preserved)))) throw new Error('lock recovery refused: lock changed; preserved evidence requires owner inspection');
  await appendDesignation(hookDir, { type: 'lock-recovery', phase: 'prepared', at: new Date(now).toISOString(), preserved, holder, reason: reason.trim(), authorizedBy: 'owner' });
  if (faults.beforeUnlink) await faults.beforeUnlink();
  if (!sameInode(info, await lstat(lockFile).catch(() => null))) throw new Error('lock recovery refused: lock changed; preserved evidence requires owner inspection');
  await unlink(lockFile);
  return { status: 'recovered', preserved, holder };
}
export async function selectHookMission(hookDir, { mission, reason, authorizedBy, faults = {} } = {}) {
  hookDir = path.resolve(hookDir);
  if (typeof mission !== 'string' || !mission) throw new Error('select requires --mission DIR');
  if (await lstat(files(hookDir).mission).then(() => true, () => false)) throw new Error('select refused: the hook directory holds a mission (legacy layout); close it and move it first');
  // Missions are compared by real path, so an alias (symbolic link) can never stand for another mission.
  const target = await realpath(path.resolve(mission)).catch(() => { throw new Error('select refused: the designated mission does not exist'); });
  await readMission(target);
  if (await isTerminal(target)) throw new Error('select refused: the designated mission is terminal');
  await mkdir(hookDir, { recursive: true, mode: 0o700 });
  const lock = await selectLock(hookDir);
  try {
    const reconciled = await reconcileDesignations(hookDir);
    let current = null, unreadable = false;
    try { const r = await resolveHookDir(hookDir); if (r.via === 'pointer') current = await realpath(r.dir).catch(() => r.dir); } catch { unreadable = true; }
    const owner = authorizedBy === 'owner' && typeof reason === 'string' && reason.trim() && reason.length <= 500;
    if (unreadable && !owner) throw new Error('select refused: the current hook pointer is unreadable; explicit owner authorization and a reason are required to replace it');
    const detach = Boolean(current && current !== target && !(await isTerminal(current)));
    // A still-active mission is detached only by the owner, on the record: it stays active and keeps its refusals.
    if (detach && !owner) throw new Error('select refused: the currently designated mission is still active; explicit owner authorization (--authorized-by owner) and a reason are required to detach it (it stays active)');
    const at = new Date().toISOString(), id = createHash('sha256').update(`${at}\0${process.pid}\0${Math.random()}`).digest('hex').slice(0, 32);
    const intent = { type: 'intent', id, at, mission: target, previous: current, detach, replacedUnreadable: unreadable, ...(owner ? { authorizedBy: 'owner', reason: reason.trim() } : {}) };
    await appendDesignation(hookDir, intent);
    const temporary = path.join(hookDir, `.pointer.${process.pid}.${Date.now()}.tmp`);
    try {
      await writeFile(temporary, `${JSON.stringify({ version: 1, mission: target, at })}\n`, { mode: 0o600, flag: 'wx' });
      if (detach) await transition(current, () => event(current, 'recovery', { kind: 'hook-detach', reason: reason.trim(), authorizedBy: 'owner', to: hash(target), intent: id }, 'owner'));
      if (faults.beforeSwitch) await faults.beforeSwitch();
      await rename(temporary, path.join(hookDir, POINTER));
    } catch (error) {
      await unlink(temporary).catch(() => {});
      // The switch did not happen: void a recorded detachment and settle the intent as aborted.
      if (detach) await voidDetachment(intent).catch(() => {});
      await appendDesignation(hookDir, { type: 'abort', id, at: new Date().toISOString() }).catch(() => {});
      throw error;
    }
    const result = { status: 'selected', mission: target, ...(detach ? { detached: current } : {}), ...(unreadable ? { replacedUnreadable: true } : {}), ...(reconciled.length ? { reconciled } : {}), admission: false };
    try {
      if (faults.beforeCommit) await faults.beforeCommit();
      await appendDesignation(hookDir, { type: 'commit', id, at: new Date().toISOString() });
    } catch (error) {
      // The switch is effective: never masked. Its commit record is reconciled at the next select.
      return { ...result, historyPending: true, warning: `pointer switched; history commit pending (${error.message}); reconciled at the next select` };
    }
    return result;
  } finally { await lock.release(); }
}
export async function hook(hookDir, input, options) {
  let resolved;
  try { resolved = await resolveHookDir(path.resolve(hookDir)); }
  catch (error) { return { code: 2, message: `AEE budget admission unavailable (${error.message}); delegation refused (fail closed).` }; }
  if (resolved.via === 'none') return { code: 0, message: '' };
  const dir = resolved.dir;
  const key = path.resolve(dir);
  const pending = (hookQueue.get(key) ?? Promise.resolve()).then(async () => {
    try {
      // A mission designated by a pointer that disappears before the check fails closed (only an empty legacy
      // directory passes through).
      try { await lstat(files(dir).mission); } catch (error) {
        if (error.code === 'ENOENT') return resolved.via === 'pointer' ? { code: 2, message: 'AEE budget admission unavailable (designated mission disappeared); delegation refused (fail closed).' } : { code: 0, message: '' };
        throw error;
      }
      return await transition(dir, () => hookLocked(dir, input, options));
    } catch (error) { return { code: 2, message: `AEE budget admission unavailable (${error.message}); delegation refused (fail closed).` }; }
  });
  hookQueue.set(key, pending);
  try { return await pending; } finally { if (hookQueue.get(key) === pending) hookQueue.delete(key); }
}

async function privateRecord(file, required = false) {
  const info = await lstat(file).catch(error => { if (error.code === 'ENOENT' && !required) return null; throw error; });
  if (info && (!info.isFile() || (info.mode & 0o077))) throw new Error(`unsafe native record: ${path.basename(file)}`);
  return info;
}

async function readRenewals(dir, mission, decisions) {
  const f = files(dir);
  if (mission.renewalVersion !== undefined && !RENEWAL_VERSIONS.includes(mission.renewalVersion)) throw new Error('unsupported native renewal schema');
  const ledger = await privateRecord(f.renewals, RENEWAL_VERSIONS.includes(mission.renewalVersion));
  if (requiresDecisionHistory(mission, Boolean(ledger))) await privateRecord(f.decisions, true);
  const events = await lines(f.renewals);
  if (mission.observationVersion !== undefined && mission.observationVersion !== 1) throw new Error('unsupported observation schema');
  await privateRecord(f.observations, mission.observationVersion === 1);
  const readings = await lines(f.observations);
  // Every reader replays under the effective contract (an owner renewal-policy adoption makes v2 effective),
  // so no caller can replay an accepted write under a different rule than its writer (INT-09Z-Q.3).
  const adoptions = await continuityAdoptions(dir, mission);
  return resolveAccounting(accountingMission(mission, adoptions), decisions, events, readings, { adoptions });
}

// Every mission-bound acquisition uses the same append/replay path under the
// existing transition lock. Raw readings are retained even when continuity refuses.
async function retainObservation(dir, mission, decisions, prior, snapshot, now, transitionName) {
  let current;
  try { current = accountingSnapshot(snapshot, mission.baseline, mission.policy, now); } catch { return; }
  const continuityVersion = await activeContinuityVersion(dir, mission, now);
  const conservative = conservativeAccounting(mission, decisions, prior.events, prior.readings, continuityVersion);
  const result = accountingObservation(conservative.state, current, [], undefined, continuityVersion, now);
  const accepted = Object.keys(current.windows).filter(n => !result.conflicts.some(r => r.startsWith(`${n}:`)));
  const body = { type: 'quota-observation', version: 1, continuityVersion, sequence: prior.readings.length + 1, previous: prior.readings.at(-1)?.hash ?? null,
    mission: digest({ baseline: mission.baseline, startedAt: mission.startedAt }),
    decisions: { count: decisions.length, hash: digest(decisions) }, renewals: { count: prior.events.length, hash: digest(prior.events) },
    transition: transitionName, at: new Date(now).toISOString(), snapshot, accepted };
  await append(files(dir).observations, { ...body, hash: digest(body) });
}

// Reconciliation eligibility shared by explicit `renew` and the automatic reconciliation of admissions.
async function reconciliationEligibility(dir, mission, decisions, now) {
  const f = files(dir);
  const history = checkHistory(mission, decisions, now);
  // v2 (INT-09Z-Q.2): reconciliation records evidence during an active mission (admissions, candidates,
  // gates and lifecycle events are preserved, never invalidated); only a closure (terminal, even incomplete)
  // or unknown evidence refuses. v1: even an incomplete closure/freeze or a failed gate is evidence of activity.
  const v2 = segmentedContract(mission);
  for (const file of v2 ? [f.closure] : [f.closure, f.candidates, f.gates]) {
    if (await privateRecord(file)) throw new Error('renewal refused: closed, frozen or ambiguous mission evidence');
  }
  const instrumentation = await lifecycleEvents(dir, mission);
  if (v2) for (const file of [f.candidates, f.gates]) await privateRecord(file);
  // A quarantined strategy journal is tolerated only when a recorded owner recovery event names it (INT-09Z-A4).
  const quarantined = new Set(instrumentation.filter(e => e.kind === 'recovery' && e.data?.kind === 'strategy-journal-quarantine').map(e => e.data.quarantined));
  const { overrides = [], ...policyBase } = mission.policy;
  const policyHistory = new Set([digest(policyBase), digest({ ...policyBase, overrides: [] }), ...overrides.map((_, i) => digest({ ...policyBase, overrides: overrides.slice(0, i + 1) }))]);
  for (const row of instrumentation) {
    const refusedEntry = row.kind === 'advance' && row.data.phase === 'execution' && row.data.outcome === 'refused' &&
      decisions.some(d => d.decision.phase === 'execution' && d.decision.admit === false);
    const approval = row.kind === 'intervention' && row.data.kind === 'native-approval-request';
    const adoption = row.kind === 'continuity-policy' && [2, 3].includes(row.data.version) && row.data.authorizedBy === 'owner';
    const governance = row.kind === 'governance' && policyHistory.has(row.data.before);
    // v2 tolerates lifecycle activity, never an unbound governance intent (journal integrity).
    if ((!v2 && !refusedEntry && !approval && !adoption && !governance) || (v2 && row.kind === 'governance' && !governance)) throw new Error('renewal refused: active or ambiguous lifecycle instrumentation');
  }
  const known = ['mission.json', 'decisions.jsonl', 'renewals.jsonl', 'observations.jsonl', 'strategies.jsonl', 'events.jsonl', 'transition.lock', ...(v2 ? ['candidates.jsonl', 'gates.jsonl'] : [])];
  if ((await readdir(dir)).some(name => !known.includes(name) && !(QUARANTINE_NAME.test(name) && quarantined.has(name)) && !(v2 && /^validation-claim-(validator|reviewer)-[a-f0-9]{32}(-f[0-9]+)?$/.test(name)))) {
    throw new Error('renewal refused: active or unknown mission evidence');
  }
  return history;
}
// Plans from the already retained observation and appends the event when a reset is established.
async function recordReconciliation(dir, mission, decisions, prior, snapshot, now) {
  const continuityVersion = segmentedContract(mission) ? await activeContinuityVersion(dir, mission, now) : undefined;
  const plan = planRenewal(mission, decisions, prior.windowBaselines, snapshot, now, prior.events.map(e => e.snapshot), prior.events, prior.readings, continuityVersion);
  if (!plan.renewed.length) return { status: 'unchanged', renewed: [] };
  const event = renewalEvent(mission, decisions, prior.events, snapshot, plan.renewed, now, plan.segments, continuityVersion);
  await append(files(dir).renewals, event);
  return { status: 'renewed', renewed: plan.renewed, sequence: event.sequence, hash: event.hash };
}

/** Supported renewal: an append-only event, never an edit to the mission baseline. */
export const renew = (dir, options = {}) => transition(dir, async () => {
  const f = files(dir);
  await privateRecord(f.mission, true);
  await privateRecord(f.decisions, true);
  const mission = await readAccountingMission(dir);
  validateBudgetFile(mission);
  const decisions = await lines(f.decisions);
  await reconciliationEligibility(dir, mission, decisions, options.now ?? Date.now());
  let prior = await readRenewals(dir, mission, decisions);
  let snapshot = options.snapshot;
  if (snapshot === undefined) {
    const acquired = await acquire(await effectiveSnapshotCommand(dir, mission));
    if (!acquired.snapshot) throw new Error(`renewal refused: acquisition unavailable (${acquired.error})`);
    snapshot = acquired.snapshot;
  }
  const now = options.now ?? Date.now();
  await retainObservation(dir, mission, decisions, prior, snapshot, now, 'renew');
  const retained = (await lines(files(dir).observations)).at(-1);
  prior = await readRenewals(dir, mission, decisions);
  // INT-09Z-A2 (Q.6 residuals): the account observation is recorded whether reconciliation succeeds or refuses after
  // retention (an admission records it in both cases too), and a recording error is reported, never swallowed.
  let result, refusal;
  try { result = await recordReconciliation(dir, mission, decisions, prior, snapshot, now); } catch (error) { refusal = error; }
  // INT-09Z-Q.4/Q.6: an explicit renew observation is also an account observation, recorded after reconciliation
  // with the same windows as an admission: the retained reading's accepted windows plus the renewed ones.
  const account = await missionAccount(mission);
  let accountObservation;
  if (account) {
    // Same rule as an admission: the retained reading's accepted windows only when it is this capture.
    const own = retained && digest(retained.snapshot) === digest(snapshot) ? retained.accepted : [];
    accountObservation = await registerObservation({ account, mission, missionDir: path.resolve(dir), snapshot, at: now,
      accepted: [...new Set([...own, ...(result?.renewed ?? [])])] })
      .then(r => ({ status: r?.status ?? 'unknown', ...(r?.sequence !== undefined ? { sequence: r.sequence } : {}) }),
        error => ({ status: 'unavailable', reason: String(error?.message ?? error).slice(0, 300) }));
  }
  if (refusal) {
    if (accountObservation && accountObservation.status !== 'recorded') refusal.message += `; account observation ${accountObservation.status}${accountObservation.reason ? `: ${accountObservation.reason}` : ''}`;
    throw refusal;
  }
  return { ...result, admission: false, ...(accountObservation ? { accountObservation } : {}) };
});

// Acquisition strategy (INT-09D4.3). The begun `snapshotCommand` stays unchanged in mission.json; an
// owner-authorized change is appended to private `strategies.jsonl` with provenance and hash linkage.
// Only the delivered snapshot script can be re-targeted, and only between its native mode and its
// `prefer-manual --file ABS -- <native>` wrapper for the same provider: no arbitrary command, no policy,
// source, ceiling, reserve or deadline change (a manual reading is still admitted only when the policy
// already accepts `manual`).
const STRATEGIES = ['native', 'prefer-manual'];
function nativeArgs(command) {
  const [exe, script, ...args] = command;
  if (path.basename(script ?? '') !== 'quota-snapshot.mjs') throw new Error('strategy refused: only the delivered quota-snapshot.mjs command can change strategy');
  const native = args[0] === 'prefer-manual' ? args.slice(args.indexOf('--') + 1) : args;
  if (!['codex', 'claude'].includes(native[0])) throw new Error('strategy refused: unsupported native acquisition');
  return { exe, script, native, strategy: args[0] === 'prefer-manual' ? 'prefer-manual' : 'native', manualFile: args[0] === 'prefer-manual' ? args[2] : null };
}
// Effective acquisition strategy descriptor (INT-09D4.4), recorded with each new decision. Only
// identifiers are kept (no command, path or argument). `custom` names a begun command that is not
// the delivered snapshot script; decisions recorded before D4.4 carry none and stay unknown.
export async function strategyDescriptor(dir, mission) {
  const command = await effectiveSnapshotCommand(dir, mission);
  const head = (await lines(files(dir).strategies)).at(-1) ?? null;
  let strategy = 'custom';
  try { strategy = nativeArgs(command).strategy; } catch { /* custom begun command */ }
  return { strategy, origin: head ? 'strategy-journal' : 'begun', sequence: head?.sequence ?? null, hash: head?.hash ?? null };
}
// INT-09Z-B4 (Z-08): every record is validated semantically, not only by its recomputable hash chain: exact shape,
// owner authorization, `from` equal to the previous effective strategy, and a command derivable from the previous
// effective command (same executable, same delivered script, same native arguments; native or prefer-manual form
// only). A record with a recomputed hash but an arbitrary command is refused before anything is executed.
const STRATEGY_KEYS = ['at', 'authorizedBy', 'command', 'from', 'hash', 'original', 'previous', 'reason', 'sequence', 'to', 'type', 'version'];
function strategyCommand(parts, to, manualFile) {
  return to === 'native' ? [parts.exe, parts.script, ...parts.native] : [parts.exe, parts.script, 'prefer-manual', '--file', manualFile, '--', ...parts.native];
}
export async function effectiveSnapshotCommand(dir, mission) {
  await privateRecord(files(dir).strategies);
  const events = await lines(files(dir).strategies);
  let previous = null, current = mission.snapshotCommand;
  for (const [index, event] of events.entries()) {
    const invalid = () => new Error(`invalid acquisition strategy record ${index + 1}; preserve strategies.jsonl and inspect manually`);
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw invalid();
    const { hash: recorded, ...body } = event;
    if (event.type !== 'acquisition-strategy' || event.sequence !== index + 1 || event.previous !== previous || hash(canonical(body)) !== recorded ||
        event.original !== hash(canonical(mission.snapshotCommand))) throw invalid();
    if (Object.keys(event).sort().join() !== STRATEGY_KEYS.join() || event.version !== 1 || event.authorizedBy !== 'owner' ||
        typeof event.reason !== 'string' || !event.reason.trim() || event.reason.length > 500 || typeof event.at !== 'string' ||
        !Number.isFinite(Date.parse(event.at)) || new Date(Date.parse(event.at)).toISOString() !== event.at || !STRATEGIES.includes(event.to) ||
        !Array.isArray(event.command) || !event.command.every(a => typeof a === 'string')) throw invalid();
    let parts;
    try { parts = nativeArgs(current); } catch { throw invalid(); }
    const manualFile = event.to === 'prefer-manual' ? event.command[4] : null;
    if (event.from !== parts.strategy || (event.to === 'prefer-manual' && !(typeof manualFile === 'string' && path.isAbsolute(manualFile))) ||
        JSON.stringify(event.command) !== JSON.stringify(strategyCommand(parts, event.to, manualFile))) throw invalid();
    previous = recorded;
    current = event.command;
  }
  return current;
}
async function changeStrategyLocked(dir, options) {
  const { to, manualFile = null, reason, authorizedBy, now = Date.now() } = options ?? {};
  if (!STRATEGIES.includes(to)) throw new Error(`strategy refused: --to must be one of ${STRATEGIES.join(', ')}`);
  if (typeof reason !== 'string' || !reason.trim() || authorizedBy !== 'owner') throw new Error('strategy refused: explicit owner authorization (--authorized-by owner) and a reason are required');
  if (to === 'prefer-manual' ? !(typeof manualFile === 'string' && path.isAbsolute(manualFile)) : manualFile !== null) throw new Error('strategy refused: prefer-manual requires one absolute --manual-file; native takes none');
  const mission = await readMission(dir);
  if (await privateRecord(files(dir).closure)) throw new Error('strategy refused: mission already closed');
  const current = await effectiveSnapshotCommand(dir, mission);
  const parts = nativeArgs(current);
  const command = strategyCommand(parts, to, manualFile);
  if (JSON.stringify(command) === JSON.stringify(current)) return { status: 'unchanged', strategy: to, admission: false };
  const events = await lines(files(dir).strategies);
  const accepted = mission.policy.overrides?.filter(o => o.snapshotSources).at(-1)?.snapshotSources ?? mission.policy.snapshotSources;
  const body = { type: 'acquisition-strategy', version: 1, sequence: events.length + 1, previous: events.at(-1)?.hash ?? null,
    at: new Date(now).toISOString(), authorizedBy, reason: reason.trim().slice(0, 500), from: parts.strategy, to,
    original: hash(canonical(mission.snapshotCommand)), command };
  const event = { ...body, hash: hash(canonical(body)) };
  await append(files(dir).strategies, event);
  return { status: 'changed', from: parts.strategy, to, sequence: event.sequence, hash: event.hash, admission: false,
    ...(to === 'prefer-manual' && accepted && !accepted.includes('manual') ? { note: 'policy does not accept manual: manual observations will be refused; no source permission was added' } : {}) };
}
export const changeStrategy = (dir, options) => transition(dir, () => changeStrategyLocked(dir, options));

// INT-09Z-A3 (Z-11): explicit owner recovery from an invalid acquisition strategy journal. Only an invalid regular
// private journal is quarantined: renamed beside the mission (never deleted or rewritten), hashed, and recorded by a
// hash-chained lifecycle recovery event; acquisition then uses the begun command. The default stays fail-closed.
export const QUARANTINE_NAME = /^strategies\.invalid-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.jsonl$/;
async function recoverStrategyJournalLocked(dir, { reason, authorizedBy, now = Date.now() } = {}) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500 || authorizedBy !== 'owner') {
    throw new Error('strategy recovery refused: explicit owner authorization (--authorized-by owner) and a reason are required; nothing changed');
  }
  const mission = await readMission(dir);
  if (await privateRecord(files(dir).closure)) throw new Error('strategy recovery refused: mission already closed; nothing changed');
  const info = await lstat(files(dir).strategies).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) throw new Error('strategy recovery refused: no acquisition strategy journal; nothing changed');
  if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077)) throw new Error('strategy recovery refused: the strategy journal is not a private regular file; inspect it manually; nothing changed');
  let cause = null;
  try { await effectiveSnapshotCommand(dir, mission); } catch (error) { cause = String(error.message).slice(0, 300); }
  if (!cause) throw new Error('strategy recovery refused: the acquisition strategy journal is valid; nothing changed');
  const bytes = await readFile(files(dir).strategies);
  const name = `strategies.invalid-${new Date(now).toISOString().replace(/[:.]/g, '-')}.jsonl`;
  const target = path.join(dir, name);
  if (await lstat(target).then(() => true, () => false)) throw new Error('strategy recovery refused: quarantine name already used; retry; nothing changed');
  await rename(files(dir).strategies, target);
  try {
    const record = await event(dir, 'recovery', { kind: 'strategy-journal-quarantine', quarantined: name, sha256: hash(bytes), bytes: bytes.length,
      cause, reason: reason.trim(), authorizedBy: 'owner' }, 'owner');
    return { status: 'recovered', quarantined: name, sha256: hash(bytes), effective: 'begun', sequence: record.sequence, admission: false };
  } catch (error) { await rename(target, files(dir).strategies).catch(() => {}); throw error; }
}
export const recoverStrategyJournal = (dir, options) => transition(dir, () => recoverStrategyJournalLocked(dir, options));

// INT-09Z-A1 (Z-31): one audited owner recovery operation replacing the two-step policy override + strategy change.
// Under one transition lock it (1) appends a dated owner source exception accepting `manual` when the policy does
// not already accept it, and (2) records the prefer-manual strategy, after validating the strategy journal and
// the delivered snapshot command first (a refusal changes nothing). Guarantees are unchanged: a manual reading
// stays manual (never measured, never native), native observations are preferred when fresher, invalid or
// forged manual files are refused by acquisition. Re-running it is idempotent.
export const manualRecovery = (dir, { manualFile, reason, authorizedBy, now = Date.now() } = {}) => transition(dir, async () => {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500 || authorizedBy !== 'owner' || !(typeof manualFile === 'string' && path.isAbsolute(manualFile))) {
    throw new Error('manual recovery refused: explicit owner authorization, a reason and one absolute --manual-file are required');
  }
  const mission = await readMission(dir);
  if (await privateRecord(files(dir).closure)) throw new Error('manual recovery refused: mission already closed');
  // Validate everything the strategy step needs before any write (atomic refusal): a valid strategy journal and
  // the delivered snapshot command; a refusal leaves the policy and the strategy unchanged.
  try { nativeArgs(await effectiveSnapshotCommand(dir, mission)); }
  catch (error) { throw new Error(`manual recovery refused: ${String(error.message).replace(/^strategy refused: /, '')}; nothing changed`); }
  const accepted = mission.policy.overrides?.filter(o => o.snapshotSources && Date.parse(o.at) <= now).at(-1)?.snapshotSources ?? mission.policy.snapshotSources;
  let source = 'unchanged';
  if (accepted && !accepted.includes('manual')) {
    const policy = { ...mission.policy, overrides: [...(mission.policy.overrides ?? []), { at: new Date(now).toISOString(), snapshotSources: [...accepted, 'manual'], reason: `manual recovery: ${reason.trim()}`.slice(0, 500) }] };
    await overrideLocked(dir, policy);
    source = 'manual-accepted';
  }
  const strategy = await changeStrategyLocked(dir, { to: 'prefer-manual', manualFile, reason, authorizedBy, now });
  return { status: source === 'unchanged' && strategy.status === 'unchanged' ? 'unchanged' : 'recovered', source, strategy, admission: false,
    next: 'Write the owner manual observation file (Claude /usage or Codex display), then admit as usual; the reading stays manual.' };
});

// Private state: a real 0700 directory (never a symbolic link) holding 0600 files.
async function privateDir(dir, create) {
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory()) throw new Error('native mission directory must be a real directory');
  if (info.mode & 0o077) throw new Error('native mission directory must be private (mode 0700)');
}

async function writeAtomic(file, text) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
  await rename(temp, file).catch(async error => { await unlink(temp).catch(() => {}); throw error; });
}

// Validates existing records first: appending after a truncated line would corrupt the next record.
const append = async (file, record) => { await lines(file); await appendFile(file, `${JSON.stringify(record)}\n`, { mode: 0o600 }); };
// Read-side validation: a truncated, malformed or mis-shaped record fails closed with its file and
// line; valid records are preserved and nothing is repaired or skipped.
const SHAPES = {
  'decisions.jsonl': r => (r.continuityVersion === undefined || CONTINUITY_VERSIONS.includes(r.continuityVersion)) && r.decision && typeof r.decision === 'object' && typeof r.decision.admit === 'boolean',
  'gates.jsonl': r => r.type === 'gate' && ROLES.includes(r.role) && VERDICTS.includes(r.verdict) && typeof r.candidate === 'string',
  'candidates.jsonl': r => r.type === 'candidate' && typeof r.candidate === 'string' && typeof r.structural?.status === 'string' && Array.isArray(r.circular),
};
async function lines(file) {
  let text;
  try { text = await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const name = path.basename(file), valid = SHAPES[name] ?? (() => true);
  const fail = (line, what) => { throw new Error(`${what} record in ${name} line ${line}; preserve the file and inspect manually`); };
  if (text && !text.endsWith('\n')) fail(text.split('\n').length, 'truncated');
  return text.split('\n').map((line, index) => [line, index + 1]).filter(([line]) => line).map(([line, number]) => {
    let row;
    try { row = JSON.parse(line); } catch { fail(number, 'malformed'); }
    if (!row || typeof row !== 'object' || !valid(row)) fail(number, 'invalid');
    return row;
  });
}

// Same budget file as the runner: { policy, snapshotCommand: [absolute executable, ...args], baseline? }.
export function validateBudgetFile(budget) {
  const { policy = defaultBudgetPolicy(), snapshotCommand } = budget ?? {};
  validateBudgetPolicy(policy);
  if (!Array.isArray(snapshotCommand) || !snapshotCommand.length || !snapshotCommand.every(a => typeof a === 'string') || !path.isAbsolute(snapshotCommand[0])) {
    throw new Error('budget snapshotCommand must be an argument array with an absolute executable');
  }
  return { ...budget, policy };
}

// Acquisition failure is not an error for admission: the gate refuses a missing snapshot.
// `category` distinguishes acquisition failure, unavailable native evidence, stale and invalid
// evidence (INT-09D4.3); it is diagnostic only and never changes the refusal.
export function acquisitionCategory(message) {
  if (/\bstale\b/.test(message)) return 'stale';
  if (/^native evidence unavailable|no claude capture stored|rate_limits unavailable|reported no (quota|subscription) window/.test(message)) return 'native-unavailable';
  if (/^unreliable quota measurement|^invalid |invalid quota snapshot|JSON/.test(message)) return 'invalid';
  return 'acquisition-failed';
}
// INT-09Z-A3 (Z-12): the prefer-manual selection reason, read from the tagged stderr line (closed set only).
export function selectionReason(stderr) {
  // The last exact tagged line, split on LF only (a carriage return inside a diagnostic cannot forge a line).
  const tagged = String(stderr ?? '').split('\n').filter(line => /^aee-quota-selection: [a-z-]+$/.test(line));
  const reason = tagged.at(-1)?.slice('aee-quota-selection: '.length);
  return SELECTION_REASONS.includes(reason) ? reason : null;
}
export async function acquire(command, { timeout = 30000 } = {}) {
  let stdout, stderr;
  try {
    ({ stdout, stderr } = await promisify(execFile)(command[0], command.slice(1), { timeout, maxBuffer: 1 << 20 }));
  } catch (error) {
    // The snapshot command's own bounded, redacted stderr diagnostic is preferred over the exec wrapper text.
    const detail = String(error.stderr || error.message || error).trim().split('\n').filter(Boolean).at(-1) ?? 'acquisition failed';
    const message = error.killed ? `acquisition failed: snapshot command timed out after ${timeout}ms` : detail;
    return { snapshot: undefined, error: message.slice(0, 600), category: acquisitionCategory(message) };
  }
  try {
    const snapshot = JSON.parse(stdout);
    splitSnapshot(snapshot);
    const selection = selectionReason(stderr);
    return { snapshot, error: null, category: null, ...(selection ? { selection } : {}) };
  } catch (error) {
    return { snapshot: undefined, error: `invalid evidence: ${String(error.message ?? error).split('\n')[0].slice(0, 300)}`, category: 'invalid' };
  }
}

export async function readMission(dir) {
  await privateDir(dir, false);
  await privateRecord(files(dir).mission, true);
  const mission = JSON.parse(await readFile(files(dir).mission, 'utf8'));
  if (mission.continuityVersion !== undefined && !CONTINUITY_VERSIONS.includes(mission.continuityVersion)) throw new Error('unsupported continuity contract');
  if (mission.mode !== undefined && !['implementation', 'analysis'].includes(mission.mode)) throw new Error('invalid mission mode');
  await lifecycleEvents(dir, mission);
  if (mission.recovery) {
    const source = await recoveryEvidence(mission.recovery.source);
    if (digest(source) !== mission.recovery.fingerprint) throw new Error('recovery source evidence changed; gate reuse refused');
    const frozen = source.candidates?.filter(c => c.candidate === mission.recovery.candidate).at(-1);
    if (!frozen || source.mission.criteriaHash !== mission.criteriaHash) throw new Error('recovery criteria continuity changed');
    const root = path.resolve(mission.recovery.source, frozen.root ?? '.');
    const binding = await verifyBinding(frozen.provenance?.binding, root, frozen.exclude ?? [],
      { candidate: mission.recovery.candidate, baseline: frozen.provenance?.baseline });
    if (!['verified', 'commit'].includes(binding.status) || digest(await hookFingerprint(root)) !== digest(frozen.provenance?.hooks)) {
      throw new Error('recovery candidate or hook evidence changed; gate reuse refused');
    }
  }
  return mission;
}

// Entry gate: validates the budget, acquires the baseline and records prerequisites. Refuses to restart.
export async function begin(dir, budget, { task = null, gates, mode = 'implementation', criteriaHash = null, continuityVersion = 1, renewalVersion = 2, telemetry = { status: 'unknown', reason: 'not supplied' }, now = Date.now() } = {}) {
  budget = validateBudgetFile(budget);
  if (!CONTINUITY_VERSIONS.includes(continuityVersion)) throw new Error('unsupported continuity contract');
  // The renewal contract is explicit and immutable per mission record (INT-09Z-Q.2); new missions default to
  // v2 (INT-09Z-Q.3). Existing v1 missions keep v1 unless the owner records a prospective renewal-policy adoption.
  if (!RENEWAL_VERSIONS.includes(renewalVersion)) throw new Error('unsupported renewal contract');
  if (!['implementation', 'analysis'].includes(mode)) throw new Error('invalid mission mode');
  if (criteriaHash !== null && !/^[a-f0-9]{64}$/.test(criteriaHash)) throw new Error('invalid criteria hash');
  gates ??= mode === 'analysis' ? [] : ROLES;
  if ((mode === 'implementation' && !gates.length) || (mode === 'analysis' && gates.length) || gates.some(g => !ROLES.includes(g)) || new Set(gates).size !== gates.length) throw new Error(`gates must be distinct values of ${ROLES.join(', ')}`);
  if (!['declared', 'unavailable', 'not-authorized', 'unknown'].includes(telemetry.status)) throw new Error('invalid telemetry status');
  await privateDir(dir, true);
  const f = files(dir);
  if (await lstat(f.mission).then(() => true, () => false)) throw new Error('native mission already begun in this directory; use a new directory');
  let baseline = budget.baseline;
  const prerequisites = { budget: 'ready', snapshot: 'ready', telemetry };
  if (baseline === undefined) {
    const { snapshot, error } = await acquire(budget.snapshotCommand);
    if (!snapshot) throw new Error(`blocked: baseline quota snapshot unavailable (${error}); fix acquisition or supply an owner baseline`);
    baseline = snapshot;
  }
  normalizeSnapshot(baseline);
  const record = { version: VERSION, mode, criteriaHash, continuityVersion, reliabilityVersion: 1, startedAt: new Date(now).toISOString(), task, gates, policy: budget.policy,
    snapshotCommand: budget.snapshotCommand, baseline, prerequisites,
    // Missions begun with this version accept a candidate only with passing freeze evidence.
    requireFreeze: true, renewalVersion, observationVersion: 1 };
  // INT-09Z-Q.4: v2 missions enrol in the local account registry only when the owner activated it; frozen here.
  const account = renewalVersion === 2 ? await resolveAccount(normalizeSnapshot(baseline).provider) : null;
  if (account) Object.assign(record, { accountRegistryVersion: 1, account: { provider: account.provider, alias: account.alias, key: account.key, enrolment: newEnrolment() } });
  for (const file of [f.decisions, f.renewals, f.observations, f.events]) { const handle = await open(file, 'wx', 0o600); await handle.close(); }
  await writeAtomic(f.mission, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

// Owner overrides may only be appended (same rule as the runner journal).
async function overrideLocked(dir, policy, { expectedPolicy, activeOnly = false } = {}) {
  const mission = await readMission(dir);
  if (expectedPolicy !== undefined && expectedPolicy !== digest(mission.policy)) throw new Error('allocation policy changed before locked mutation');
  if (activeOnly === true) await assertActive(dir);
  validateBudgetPolicy(policy);
  assertPolicyContinuation(mission.policy, policy);
  await writeAtomic(files(dir).mission, `${JSON.stringify({ ...mission, policy }, null, 2)}\n`);
  return policy;
}

// Owner control is a policy mutation, never an admission or an accounting reset.
// It remains available for blocked/expired missions; successful terminal missions stay sealed.
export const applyGovernanceOverride = (dir, { plan, ownerAuthorized = false, now = Date.now() } = {}) => transition(dir, async () => {
  const mission = await readMission(dir);
  await assertActive(dir);
  if (!Number.isFinite(now) || !plan || plan.precondition !== digest(mission.policy) || !Number.isFinite(Date.parse(plan.at)) || Date.parse(plan.at) > now) throw new Error('stale governance plan');
  // Fixed trusted module, not a caller-supplied verifier or executable policy.
  const { planGovernanceChange } = await import('../../core/services/governance.mjs');
  const expected = planGovernanceChange({ policy: mission.policy, changes: plan.changes, reason: plan.reason, now: Date.parse(plan.at) });
  if (digest(expected) !== digest(plan)) throw new Error('governance plan changed');
  if (ownerAuthorized !== true && expected.authorization !== 'preauthorized-adaptive') throw new Error('explicit owner authorization required');
  const overrides = expected.overrides.map(o => ({ ...o, at: new Date(now).toISOString() }));
  const policy = { ...mission.policy, overrides: [...(mission.policy.overrides ?? []), ...overrides] };
  // Write-ahead authorization: an audit failure cannot leave a changed policy.
  // An intent never claims application or admission; the atomic policy fingerprint proves application.
  const audit = await event(dir, 'governance', { plan: digest(plan), before: plan.precondition, after: digest(policy),
    authority: expected.authorization === 'preauthorized-adaptive' && !ownerAuthorized ? 'preauthorized-adaptive' : 'owner', reason: plan.reason, admission: false, status: 'authorized-intent' }, ownerAuthorized ? 'owner' : 'agent');
  await overrideLocked(dir, policy, { expectedPolicy: plan.precondition, activeOnly: true });
  return { status: 'adjusted', policyFingerprint: digest(policy), event: audit.hash, admission: false,
    next: 'Fresh admission remains mandatory; no source, freshness, accounting, security or qualification refusal is waived.' };
});

// One admission decision at a native boundary; every decision is recorded, including refusals.
function callerDescriptor(d) {
  const keys = d && typeof d === 'object' && !Array.isArray(d) ? Object.keys(d).sort().join() : '';
  const valid = (keys === 'hash,origin,sequence,strategy' || keys === 'hash,origin,selection,sequence,strategy')
    && ['native', 'prefer-manual', 'custom'].includes(d.strategy) && ['begun', 'strategy-journal'].includes(d.origin)
    && (d.origin === 'begun' ? d.sequence === null && d.hash === null : Number.isSafeInteger(d.sequence) && d.sequence > 0 && /^[a-f0-9]{64}$/.test(d.hash ?? ''))
    && (d.selection === undefined || (d.strategy === 'prefer-manual' && SELECTION_REASONS.includes(d.selection)));
  return valid ? { strategy: d.strategy, origin: d.origin, sequence: d.sequence, hash: d.hash, ...(d.selection !== undefined ? { selection: d.selection } : {}) } : null;
}
// INT-09Z-Z33a (metric 2): cumulative native API time of the Claude sessions in the status-line activity record kept
// beside the delivered store (read-only; only the total and the session count are kept: account-level, all sessions).
export async function nativeApiObservation(command) {
  try {
    const [, script, ...args] = command ?? [];
    if (path.basename(script ?? '') !== 'quota-snapshot.mjs') return null;
    const i = args.indexOf('claude');
    if (i === -1 || args[i + 1] !== '--store' || !path.isAbsolute(args[i + 2] ?? '')) return null;
    // Private regular file only, opened without following links or blocking (a FIFO or device never stalls the
    // admission lock), checked on the descriptor itself, bounded size.
    const handle = await open(`${args[i + 2]}.activity`, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let text;
    try {
      const info = await handle.stat();
      if (!info.isFile() || (info.mode & 0o077) || info.size > 65536) return null;
      text = await handle.readFile('utf8');
    } finally { await handle.close(); }
    const record = JSON.parse(text);
    const values = Object.values(record?.sessions ?? {}).filter(v => Number.isSafeInteger(v) && v >= 0);
    if (!values.length) return null;
    return { totalMs: values.reduce((a, b) => a + b, 0), sessions: values.length, source: 'claude-status-line-activity' };
  } catch { return null; }
}
async function admitLocked(dir, phase, { now, snapshot, via = 'command', observation, acquisitionStrategy, capture } = {}) {
  if (!PHASES.includes(phase)) throw new Error(`phase must be one of ${PHASES.join(', ')}`);
  const mission = await readAccountingMission(dir);
  await assertActive(dir);
  const prior = await lines(files(dir).decisions);
  let current = snapshot, acquisitionError = null, category = null;
  // Strategy provenance: resolved under this lock. A caller that acquired the snapshot itself passes the
  // descriptor it used; a later journal head marks it `superseded`. Without one it is `unknown`, never guessed.
  const effective = await strategyDescriptor(dir, mission);
  let acquisition;
  if (current === undefined) {
    let selection;
    ({ snapshot: current, error: acquisitionError, category, selection } = await acquire(await effectiveSnapshotCommand(dir, mission)));
    acquisition = { ...effective, acquiredBy: 'native-helper', ...(category ? { category } : {}), ...(selection && effective.strategy === 'prefer-manual' ? { selection } : {}) };
  } else if (acquisitionStrategy) {
    // INT-09Z-B4 (Z-09): only a whitelisted, validated descriptor is persisted; anything else is never recorded.
    const described = callerDescriptor(acquisitionStrategy);
    acquisition = described ? { ...described, acquiredBy: 'caller', ...(described.hash !== effective.hash ? { superseded: true } : {}) }
      : { strategy: 'unknown', acquiredBy: 'caller', reason: 'invalid caller strategy descriptor (not persisted)' };
  } else acquisition = { strategy: 'unknown', acquiredBy: 'caller', reason: 'snapshot supplied without strategy provenance' };
  if (capture) capture.snapshot = current ?? false;
  const at = now ?? Date.now();
  let renewal = await readRenewals(dir, mission, prior);
  const continuityVersion = await activeContinuityVersion(dir, mission, at);
  // INT-09Z-Q.3 (renewal contract v2): the admission's single acquisition is retained once, reconciled
  // (a legitimate reset is recorded as evidence, independently of the decision and kept when it refuses),
  // then decided on the reconciled state. Same order and rules as explicit `renew`; reconciliation never
  // authorizes, and refused evidence only leaves the decision to refuse.
  let reconciliation = null;
  if (segmentedContract(mission) && current) {
    await retainObservation(dir, mission, prior, renewal, current, at, 'admit');
    renewal = await readRenewals(dir, mission, prior);
    try {
      const history = await reconciliationEligibility(dir, mission, prior, at);
      reconciliation = await recordReconciliation(dir, mission, prior, renewal, current, at);
      // Audit: v2 reconciles despite decision clocks recorded out of order (INT-09Z-Q.5), never rewriting them.
      if (history.outOfOrder) reconciliation.historyOrder = { status: 'out-of-order', decisions: history.outOfOrder };
    } catch (error) {
      // Eligibility, evidence and decision-clock order refusals (callers may legitimately pass explicit
      // clocks) become `reconciliation: refused`; mission identity, window evidence and chain integrity abort.
      const message = String(error?.message);
      if (!message.startsWith('renewal refused: ') || /corrupt admission history|invalid or ambiguous mission identity|invalid recorded window evidence|invalid renewal chain|inconsistent (observation|retained|segmented)/.test(message)) throw error;
      reconciliation = { status: 'refused', renewed: [], reason: error.message.slice('renewal refused: '.length) };
    }
    if (reconciliation.status === 'renewed') renewal = await readRenewals(dir, mission, prior);
  }
  const account = await missionAccount(mission);
  // Read-only account observations (no lock): they can only verify more segments under the Q.5 rule; any
  // registry problem leaves none (conservative). The locked registry step below decides constraints.
  let accountObservations = {};
  if (account) try { const registry = await readRegistry(registryDirectory(account));
    accountObservations = Object.fromEntries(Object.entries(registry.windows).map(([name, ids]) => [name, Object.entries(ids).map(([resetsAt, o]) => ({ resetsAt, capturedAt: o.capturedAt }))])); } catch { accountObservations = {}; }
  const decision = evaluateAccountingAdmission(mission, prior, renewal, current, phase, at, continuityVersion, { accountObservations });
  if (acquisitionError) decision.reasons.push(`acquisition: ${acquisitionError}`);
  if (!reconciliation) await retainObservation(dir, mission, prior, renewal, current, at, 'admit');
  // INT-09Z-Q.4 (order: mission observation/renewal -> registry record + checkpoint -> mission decision). The
  // registry only adds refusals; an unavailable registry refuses (fail closed).
  let registry = null;
  if (account) {
    try {
      const lastReference = prior.filter(r => r.registry).at(-1)?.registry ?? null;
      const retained = (await lines(files(dir).observations)).at(-1);
      // Accepted windows of the retained reading, plus the windows this admission's reconciliation renewed (the
      // renewal established their new identity from the same capture).
      const accepted = retained && current && digest(retained.snapshot) === digest(current) ? [...new Set([...retained.accepted, ...(reconciliation?.renewed ?? [])])] : [];
      registry = await registerAdmission({ account, mission, missionDir: path.resolve(dir), decision, snapshot: current, accepted, phase, at, lastReference, provedTerminal });
      if (registry.reasons.length) { decision.admit = false; decision.reasons.push(...registry.reasons); }
    } catch (error) { decision.admit = false; decision.reasons.push(`account registry unavailable: ${error.message}`); }
    if (!decision.admit) decision.next = nextActions(decision.reasons, { segmented: segmentedContract(mission) });
  }
  // `via` is self-reported; hook rows also keep the native input fields verified at closure.
  const nativeApi = await nativeApiObservation(await effectiveSnapshotCommand(dir, mission).catch(() => null));
  await append(files(dir).decisions, { type: 'budget', id: 'native', via, decision, acquisition, continuityVersion, ...(nativeApi ? { nativeApi } : {}),
    ...(renewal.events.length ? { renewal: { sequence: renewal.events.length, hash: renewal.events.at(-1).hash } } : {}),
    ...(reconciliation ? { reconciliation } : {}), ...(registry ? { registry: { ...registry.reference, ...(registry.recovered ? { recovered: registry.recovered } : {}) } } : {}),
    ...(Object.values(accountObservations).some(list => list.length) ? { accountObservations } : {}),
    ...(observation ? { observation } : {}) });
  return reconciliation ? { ...decision, reconciliation } : decision;
}

// INT-09E E-18: validation of a host-project root and its declared structural check, before any Git
// child, check execution or record. The check is a JavaScript file run by the current Node without a
// shell; it runs with the caller's effective permissions (no sandbox is implied).
const HOST_CHECK = /\.(mjs|cjs|js)$/;
async function hostPreflight(root, declared) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('freeze refused: the project root must be an absolute directory; nothing recorded');
  const real = await realpath(root).catch(() => null);
  if (!real || !(await lstat(real)).isDirectory()) throw new Error('freeze refused: the project root is not an existing directory; nothing recorded');
  const kit = await realpath(ROOT);
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  if (inside(real, kit) || inside(kit, real)) throw new Error('freeze refused: the project root must be distinct from the AEE program root; nothing recorded');
  if (typeof declared !== 'string' || !declared.trim() || path.isAbsolute(declared) || declared.includes('\\') || declared.includes('\0')) throw new Error('freeze refused: --check must be a project-relative path; nothing recorded');
  const parts = declared.split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) throw new Error('freeze refused: --check must not contain empty, "." or ".." segments; nothing recorded');
  if (!HOST_CHECK.test(declared)) throw new Error('freeze refused: --check must name a JavaScript file (.mjs, .cjs or .js) run by Node; nothing recorded');
  // Every component, parents and leaf, is inspected without following symbolic links.
  let current = real;
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    const entry = await lstat(current).catch(() => null);
    if (!entry) throw new Error('freeze refused: the declared check does not exist; nothing recorded');
    if (entry.isSymbolicLink()) throw new Error('freeze refused: the declared check path contains a symbolic link (never followed); nothing recorded');
    if (i < parts.length - 1 ? !entry.isDirectory() : !entry.isFile()) throw new Error('freeze refused: the declared check is not a regular file; nothing recorded');
  }
  // INT-09E E-19-R3: a quarantined host workspace (or a changed trust set) is never frozen by AEE.
  await workspaceGuard(real);
  return { root: real, check: parts.join('/'), checkFile: current, sha256: hash(await readFile(current)) };
}

// One mission, one host identity, in both directions: a host freeze needs every earlier record to be
// the same project root and declared check; a freeze without a host check is refused once the mission
// is bound to a host project (it would freeze another tree into that mission).
async function assertHostIdentity(dir, host) {
  for (const row of await lines(files(dir).candidates)) {
    if (!host) {
      if (row.provenance?.hostCheck) throw new Error('freeze refused: this mission is bound to a host project; freeze it with -C PROJECT --check FILE; nothing recorded');
      continue;
    }
    const rowRoot = await realpath(path.resolve(dir, row.root ?? '.')).catch(() => path.resolve(dir, row.root ?? '.'));
    if (rowRoot !== host.root || row.provenance?.hostCheck?.path !== host.check) {
      throw new Error('freeze refused: this mission is bound to another project root or structural check; nothing recorded');
    }
  }
}

// Candidate boundary before independent checks: applicable structural checks (the existing
// check-applicable selector), a circular-evidence check, then the validation admission.
// A candidate must not reference this mission's own state (gates, closure): those records only
// exist after the candidate is judged, so such a candidate would depend on its own closure.
async function freezeLocked(dir, { candidate, base = 'main', root = ROOT, admitValidation = true, now, snapshot, observation, acquisitionStrategy, exec, acquireValidation,
  hostCheck, check = ['python3', path.join(root, 'scripts/check-applicable.py'), base] } = {}) {
  const mission = await readMission(dir);
  if (mission.mode === 'analysis') throw new Error('analysis missions do not freeze implementation candidates');
  await assertActive(dir);
  // INT-09E E-18: host-project path, selected only by an explicit structural check declared by the
  // owner. The root and the check are validated before any Git child, check or record.
  let host = null;
  if (hostCheck !== undefined) {
    host = await hostPreflight(root, hostCheck);
    root = host.root;
    check = [process.execPath, host.checkFile];
  }
  await assertHostIdentity(dir, host);
  // A kit without the repository checks (user distribution profile) cannot freeze: refuse explicitly
  // before any Git child, check or candidate record (INT-09E D/E convergence; kept by the E/G convergence
  // after the G lifecycle guards, which only read mission state).
  // The check script is executed, so it must be a regular file: a symbolic link is refused (the
  // distribution inventory also refuses links), never followed (INT-09E.3).
  const defaultCheck = path.join(root, 'scripts/check-applicable.py');
  if (check[1] === defaultCheck) {
    const entry = await lstat(defaultCheck).catch(() => null);
    if (!entry) throw new Error('freeze unavailable: this AEE kit does not ship the repository checks (user distribution profile); freeze from an AEE source checkout; nothing recorded');
    if (!entry.isFile()) throw new Error('freeze unavailable: scripts/check-applicable.py is not a regular file (symbolic links are refused, never followed); nothing recorded');
  }
  // Optional direct-child tracking (INT-09C.6D3): each child is handed to the caller's supervisor
  // (`onSpawn`), bounded by its timeout and cancellable by its signal. Never process-group tracking.
  const spawn = (file, args, options) => {
    const { input, ...settings } = options;
    const pending = run(file, args, { ...settings, ...(exec?.signal ? { signal: exec.signal } : {}), ...(exec?.timeoutMs ? { timeout: exec.timeoutMs } : {}) });
    if (exec?.onSpawn && pending.child) exec.onSpawn(pending.child);
    if (input !== undefined && pending.child?.stdin) { pending.child.stdin.on('error', () => {}); pending.child.stdin.end(input); }
    return pending;
  };
  // Locally configured fsmonitor commands never run during freeze (INT-09D3-R1 rule); paths are unquoted.
  const gitFlags = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false'];
  let gitBin = 'git', gitEnv;
  if (host) {
    const roots = await writableRoots(root);
    gitEnv = await trustedEnv(roots);
    Object.assign(gitEnv, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' });
    gitBin = await resolveTrustedGit({ roots, env: gitEnv });
    let names = '';
    try { names = (await spawn(gitBin, [...gitFlags, 'config', '--includes', '--null', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|smudge|process)$'], { cwd: root, env: gitEnv, maxBuffer: 1 << 20 })).stdout; }
    catch (error) { if (error.code !== 1) throw error; }
    for (const key of names.split('\0').filter(Boolean)) {
      gitFlags.push('-c', `${key}=`, '-c', `${key.slice(0, key.lastIndexOf('.'))}.required=false`);
    }
  }
  const git = async (...args) => (await spawn(gitBin, [...gitFlags, ...args], { cwd: root, ...(gitEnv ? { env: gitEnv } : {}), maxBuffer: 1 << 24 })).stdout;
  if (host) {
    // The host root must be exactly the Git top level: a subdirectory root is ambiguous.
    const top = await git('rev-parse', '--show-toplevel').then(out => realpath(out.trim()), () => null).catch(() => null);
    if (top !== root) throw new Error('freeze refused: the project root must be the top level of its Git worktree; nothing recorded');
  }
  const head = (await git('rev-parse', 'HEAD').catch(() => {
    throw new Error('freeze requires a Git worktree with a commit at the candidate root (structural selection and content binding use Git)');
  })).trim();
  const clean = !(await git('status', '--porcelain')).trim();
  if (candidate === undefined) {
    if (!clean) throw new Error('freeze without --candidate requires a clean worktree (candidate = HEAD)');
    candidate = head;
  }
  if (typeof candidate !== 'string' || !candidate.trim()) throw new Error('freeze requires a candidate identifier');
  // A commit candidate is checked only as the clean HEAD, so the checks see exactly that tree.
  const commit = await git('rev-parse', '--verify', '--quiet', `${candidate}^{commit}`).then(out => out.trim(), () => null);
  if (commit && (commit !== head || !clean)) throw new Error('a commit candidate must be the clean HEAD of the worktree');
  // Content binding of a non-commit candidate spawns untracked Git children: not offered in tracked mode.
  if (exec && !commit) throw new Error('tracked freeze supports a commit candidate (the clean HEAD) only; use the native helper for worktree-content candidates');
  if (host) {
    // The candidate must be a commit and the declared check must be the committed content of that candidate.
    if (!commit) throw new Error('freeze refused: a host-project candidate must be the clean HEAD commit; nothing recorded');
    if (!(await git('rev-parse', '--verify', '--quiet', `${base}^{commit}`).then(() => true, () => false))) {
      throw new Error(`freeze refused: base reference "${base}" not found in the project; pass --base REF; nothing recorded`);
    }
    if (!(await git('merge-base', base, 'HEAD').then(out => Boolean(out.trim()), () => false))) {
      throw new Error(`freeze refused: base reference "${base}" shares no history with the candidate; pass --base REF; nothing recorded`);
    }
    const tracked = (await git('ls-tree', '-z', commit, '--', host.check)).split('\0')[0];
    const [meta = '', listed] = tracked.split('\t');
    const [mode, type, blob] = meta.split(' ');
    if (listed !== host.check) throw new Error('freeze refused: the declared check is not committed in the candidate; nothing recorded');
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) throw new Error('freeze refused: the declared check is not a regular file committed in the candidate; nothing recorded');
    // The executed bytes must be the committed bytes: compared without Git filters or attributes
    // (ident, eol, clean drivers), so a converted working copy is never taken for the candidate.
    if ((await git('hash-object', '--no-filters', '--', host.check)).trim() !== blob) throw new Error('freeze refused: the declared check differs from the committed candidate bytes; nothing recorded');
    host.blob = blob;
    {
      host.source = (await spawn(gitBin, [...gitFlags, 'cat-file', 'blob', blob], { cwd: root, env: gitEnv, encoding: 'buffer', maxBuffer: 1 << 22 })).stdout;
      if (hash(host.source) !== host.sha256) throw new Error('freeze refused: committed check bytes differ from the verified source; nothing recorded');
    }
  }
  const markers = [...new Set([path.relative(root, dir), dir].filter(m => m && !m.startsWith('..')))];
  const exclude = markers.filter(m => !path.isAbsolute(m));
  // A non-commit candidate is fingerprinted before and after the checks: content edited while the
  // checks ran was not checked, so the freeze fails instead of binding unchecked content.
  const before = commit ? await verifyBinding({ kind: 'commit', commit }, root, exclude) : await contentFingerprint(root, { exclude });
  let result;
  const checksStarted = Date.now();   // INT-09Z-Z33a (metric 3): wall-clock duration of the mandatory checks
  // A host check runs without inherited Node preload options (NODE_OPTIONS/NODE_PATH could inject unbound code).
  const checkEnv = host ? Object.fromEntries(Object.entries(process.env).filter(([key]) => !['NODE_OPTIONS', 'NODE_PATH'].includes(key))) : undefined;
  const verified = host?.source ? verifiedHostEntry(host.checkFile, host.source) : null;
  try { result = { code: 0, out: (await spawn(check[0], verified?.args ?? check.slice(1), { cwd: root, maxBuffer: 1 << 22,
    ...(verified ? { input: verified.input } : {}), ...(checkEnv ? { env: checkEnv } : {}) })).stdout }; }
  catch (error) {
    result = { code: typeof error.code === 'number' ? error.code : 1, out: `${error.stdout ?? ''}${error.stderr ?? error.message}`,
      timedOut: error.killed === true && error.signal === 'SIGTERM' && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' };
  }
  // An interrupted or timed-out check is not a check failure of the candidate: nothing is recorded.
  const checksMs = Date.now() - checksStarted;
  if (exec?.signal?.aborted) throw new Error('freeze interrupted before any candidate record');
  if (exec && result.timedOut) throw new Error('freeze checks did not finish within the deadline; nothing recorded');
  const after = commit ? await verifyBinding({ kind: 'commit', commit }, root, exclude) : await contentFingerprint(root, { exclude });
  // A commit candidate must still be the clean HEAD once the checks finish: output produced while the
  // worktree moved or was modified is not evidence for that commit.
  const moved = (commit
    ? before.status !== 'commit' || after.status !== 'commit' || (await git('rev-parse', 'HEAD')).trim() !== commit || Boolean((await git('status', '--porcelain')).trim())
    : before.sha256 !== after.sha256)
    || Boolean(host && hash(await readFile(host.checkFile).catch(() => Buffer.alloc(0))) !== host.sha256);
  // Persistent evidence keeps only status, exit code, a reason code and the output hash; the raw
  // output tail is returned to the caller for diagnosis and never written to mission state.
  const summary = moved ? 'candidate content changed during freeze checks' : result.out.trim().split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300);
  const structural = { status: result.code === 0 && !moved ? 'pass' : 'fail', exitCode: result.code,
    reason: moved ? 'content-changed-during-checks' : result.code === 0 ? null : 'check-failed', outputSha256: hash(result.out) };
  const mergeBase = (await git('merge-base', base, 'HEAD')).trim();
  const changed = new Set((await git('diff', '--name-only', '--no-renames', '--diff-filter=d', mergeBase)).split('\n').filter(Boolean));
  for (const name of (await git('ls-files', '--others', '--exclude-standard')).split('\n').filter(Boolean)) changed.add(name);
  const circular = [];
  for (const name of [...changed].sort()) {
    const text = await readFile(path.join(root, name), 'utf8').catch(() => '');
    if (markers.some(m => text.includes(m))) circular.push(name);
  }
  // Provenance captured now, never reconstructed later: a non-commit candidate is bound to its
  // content (re-verified before a pass verdict and at closure); hooks and flags are hashes/values only.
  const binding = commit ? { kind: 'commit', commit } : { kind: 'worktree-content', ...before };
  const provenance = { baseline: { ref: base, mergeBase }, binding, hooks: await hookFingerprint(root),
    flags: { admitValidation, check: host ? 'host-declared' : check.length === 3 && check[1] === path.join(root, 'scripts/check-applicable.py') ? 'check-applicable' : 'custom' },
    ...(host ? { hostCheck: { path: host.check, sha256: host.sha256, blob: host.blob, runtime: 'node',
      sourceExecution: verified ? 'committed-memory' : 'path-checked', gitFilters: 'root-drivers-disabled' } } : {}),
    evidence: { structuralOutputSha256: structural.outputSha256 },
    scope: 'tracked and untracked non-ignored files at freeze; ignored files and the mission state excluded' };
  // The root is stored relative to the private mission directory, not as an absolute path.
  const record = { type: 'candidate', candidate, head, clean, base, structural, circular, root: path.relative(dir, root) || '.', exclude, provenance,
    checksMs, at: new Date(now ?? Date.now()).toISOString() };
  await append(files(dir).candidates, record);
  const ready = structural.status === 'pass' && !circular.length;
  // Tracked mode: the validation snapshot is acquired by the caller only now, after a ready
  // candidate record, as in the legacy order (never before preconditions or checks).
  if (ready && admitValidation && snapshot === undefined && acquireValidation) ({ snapshot, observation, acquisitionStrategy } = await acquireValidation());
  const admission = ready && admitValidation ? await admitLocked(dir, 'validation', { now, snapshot, ...(observation ? { observation } : {}), ...(acquisitionStrategy ? { acquisitionStrategy } : {}) }) : null;
  return { ...record, structural: { ...structural, summary }, ready, admission };
}

// Every freeze observation is kept: one failed freeze fails the candidate permanently.
async function candidateChecks(dir, candidate) {
  const rows = (await lines(files(dir).candidates)).filter(c => c.candidate === candidate);
  if (!rows.length) return { status: 'not-recorded' };
  // A host-bound mission only accepts candidates frozen with that host identity (defence in depth).
  const all = await lines(files(dir).candidates);
  const bound = all.find(c => c.provenance?.hostCheck);
  const foreign = bound && rows.some(c => c.root !== bound.root || c.provenance?.hostCheck?.path !== bound.provenance.hostCheck.path);
  const failed = rows.filter(c => c.structural.status !== 'pass' || c.circular.length || foreign);
  const last = rows.at(-1);
  // Freezes recorded before binding capture stay `not-captured`; provenance is never backfilled.
  const binding = await verifyBinding(last.provenance?.binding, path.resolve(dir, last.root ?? '.'), last.exclude ?? [],
    { candidate, baseline: last.provenance?.baseline });
  return { status: failed.length ? 'fail' : 'pass', freezes: rows.length, failed: failed.length,
    structural: last.structural.status, circular: [...new Set(rows.flatMap(c => c.circular))].sort(), binding };
}

async function recordGateLocked(dir, { role, verdict, candidate, now = Date.now() }) {
  const mission = await readMission(dir);
  if (mission.mode === 'analysis') throw new Error('analysis missions do not accept implementation gates');
  if (!ROLES.includes(role) || !VERDICTS.includes(verdict) || typeof candidate !== 'string' || !candidate.trim()) {
    throw new Error(`gate requires role (${ROLES.join('|')}), verdict (${VERDICTS.join('|')}) and a candidate identifier`);
  }
  const checks = await candidateChecks(dir, candidate);
  if (verdict === 'pass' && (checks.status === 'fail' || (mission.requireFreeze && checks.status !== 'pass'))) {
    throw new Error(`candidate freeze evidence is ${checks.status}; a pass verdict cannot be recorded for it`);
  }
  if (verdict === 'pass' && Object.hasOwn(UNBOUND, checks.binding?.status ?? '')) {
    throw new Error(`candidate ${UNBOUND[checks.binding.status]} since freeze; freeze again and renew the independent checks`);
  }
  // Stamped with the freeze it judged: a later refreeze of the same label invalidates the verdict.
  const record = { type: 'gate', role, verdict, candidate, freeze: checks.freezes ?? 0, at: new Date(now).toISOString() };
  await append(files(dir).gates, record);
  return record;
}

// A hook row is a verified live observation only when its native PreToolUse input names an
// Agent/Task tool_use that the session transcript (under the Claude config directory) recorded
// shortly before the decision, in the transcript of the session named by the input. Manual
// invocations without such evidence stay unverified; when several hook rows name the same tool_use,
// none can be told apart from a replay, so all are ambiguous. Self-reported `via` is never sufficient.
export async function hookObservations(decisions, { env = process.env, windowMs = 120000 } = {}) {
  const counts = { verified: 0, unverified: 0, ambiguous: 0 };
  const transcripts = new Map(), uses = new Map();
  for (const d of decisions) if (d.via === 'hook' && d.observation?.toolUseId) uses.set(d.observation.toolUseId, (uses.get(d.observation.toolUseId) ?? 0) + 1);
  const base = await realpath(path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects')).catch(() => null);
  for (const row of decisions.filter(d => d.via === 'hook')) {
    const o = row.observation ?? {};
    let ok = o.event === 'PreToolUse' && ['Agent', 'Task'].includes(o.tool) && typeof o.toolUseId === 'string' && o.toolUseId
      && typeof o.transcript === 'string' && path.isAbsolute(o.transcript) && base !== null
      && typeof o.session === 'string' && o.session && path.basename(o.transcript) === `${o.session}.jsonl`;
    if (o.toolUseId && uses.get(o.toolUseId) > 1) { counts.ambiguous++; continue; }
    if (ok) {
      if (!transcripts.has(o.transcript)) transcripts.set(o.transcript, await (async () => {
        const real = await realpath(o.transcript);
        if (!real.startsWith(base + path.sep) || !(await lstat(real)).isFile()) return new Map();
        const uses = new Map();
        for (const line of (await readFile(real, 'utf8')).split('\n')) {
          let entry; try { entry = JSON.parse(line); } catch { continue; }
          for (const part of Array.isArray(entry?.message?.content) ? entry.message.content : []) {
            if (part?.type === 'tool_use' && typeof part.id === 'string') uses.set(part.id, { name: part.name, at: Date.parse(entry.timestamp) });
          }
        }
        return uses;
      })().catch(() => new Map()));
      const use = transcripts.get(o.transcript).get(o.toolUseId);
      const decided = Date.parse(row.decision.at);
      ok = Boolean(use) && use.name === o.tool && Number.isFinite(use.at) && decided >= use.at - 5000 && decided - use.at <= windowMs;
    }
    if (ok) counts.verified++; else counts.unverified++;
  }
  return counts;
}

// Quota movement is the core quotaMovement (INT-08A): a delta is `measured` only between native
// snapshots; a manual end stays `observed` with a null delta. Account-level, never mission attribution.

// Deterministic native closure: gates on the frozen candidate, recorded budget decisions,
// optional quota movement and an optional telemetry-measure result (status/gaps/fingerprint only).
async function closeLocked(dir, { candidate, snapshot, measurement = null, admitClosure = false, env, now, acquisitionStrategy } = {}) {
  const explicitNow = now, observationClock = () => explicitNow ?? Date.now();
  now = observationClock();
  const mission = await readAccountingMission(dir);
  if (mission.mode === 'analysis') throw new Error('use complete-analysis for analysis missions');
  const terminal = await readFile(files(dir).closure, 'utf8').then(JSON.parse, e => { if (e.code === 'ENOENT') return null; throw e; });
  if (['abandoned', 'completed-analysis'].includes(terminal?.status)) throw new Error('unqualified terminal outcome cannot become implementation qualification');
  if (typeof candidate !== 'string' || !candidate.trim()) throw new Error('close requires the frozen candidate identifier');
  if (admitClosure) {
    const capture = {};
    await admitLocked(dir, 'closure', { now: explicitNow, snapshot: snapshot ?? undefined, capture,
      ...(acquisitionStrategy ? { acquisitionStrategy } : {}) });
    // Reuse the actual admission observation. No second acquisition consumes closure capacity.
    if (snapshot !== null) snapshot = capture.snapshot;
    now = observationClock();
  }
  const decisions = await lines(files(dir).decisions);
  const gateRows = await lines(files(dir).gates);
  const reasons = new Set();
  const checks = await candidateChecks(dir, candidate);
  // Verdicts count only for the latest freeze; unstamped (earlier) verdicts only without a captured binding.
  const current = g => g.freeze === undefined ? ['not-captured', undefined].includes(checks.binding?.status) : g.freeze === (checks.freezes ?? 0);
  const superseded = gateRows.filter(g => g.candidate === candidate && !current(g)).map(g => g.role);
  if (superseded.length) reasons.add(`verdicts before the latest freeze ignored: ${[...new Set(superseded)].sort().join(', ')}`);
  const verdicts = mission.gates.map(role => {
    const last = gateRows.filter(g => g.role === role && g.candidate === candidate && current(g)).at(-1);
    const verdict = last?.verdict ?? 'missing';
    if (verdict !== 'pass') reasons.add(`${role}: ${verdict}`);
    return { role, verdict };
  });
  const stale = gateRows.filter(g => g.candidate !== candidate).map(g => g.role);
  if (stale.length) reasons.add(`verdicts on other candidates ignored: ${[...new Set(stale)].sort().join(', ')}`);
  const budget = budgetSummary(decisions, ['native']);
  const lastDecision = decisions.at(-1)?.decision ?? null;
  if (!decisions.length) reasons.add('no budget admission recorded');
  if (lastDecision && !lastDecision.admit) reasons.add(`last admission refused (${lastDecision.phase}): ${lastDecision.reasons.join('; ')}`);
  const accepted = checks.status === 'pass' || (!mission.requireFreeze && checks.status === 'not-recorded');
  if (checks.status === 'fail') reasons.add('candidate failed its freeze checks');
  else if (!accepted) reasons.add('candidate not frozen');
  const unbound = Object.hasOwn(UNBOUND, checks.binding?.status ?? '');
  if (unbound) reasons.add(`candidate ${UNBOUND[checks.binding.status]} since freeze`);
  const hooks = await hookObservations(decisions, { env });
  // Role metadata of hook launches is advisory: counted by classification, never treated as identity.
  const roles = {};
  for (const d of decisions) if (d.via === 'hook' && d.observation?.role) roles[d.observation.role.classification] = (roles[d.observation.role.classification] ?? 0) + 1;
  let quota = { status: 'not-requested' }, compliance = null, quality = null;
  if (snapshot !== null) {
    let current = snapshot;
    if (current === undefined) current = (await acquire(await effectiveSnapshotCommand(dir, mission))).snapshot;
    // undefined: native acquisition failed; false: the canonical caller already
    // attempted acquisition. Neither is an observation to validate or retain.
    if (current === undefined || current === false) quota = { status: 'unavailable' };
    else try {
      let renewal = await readRenewals(dir, mission, decisions);
      await retainObservation(dir, mission, decisions, renewal, current, observationClock(), 'close');
      renewal = await readRenewals(dir, mission, decisions);
      const continuityVersion = await activeContinuityVersion(dir, mission, observationClock());
      const conflicts = renewalConflicts(renewal.events, current, mission, decisions, renewal.readings, continuityVersion, observationClock());
      const segmented = segmentedContract(mission);
      const retained = conservativeAccounting(mission, decisions, renewal.events, renewal.readings, continuityVersion, { segmented });
      quota = quotaMovement(mission.baseline, current, { ...renewal, continuityVersion, retainedWindows: retained.state, segmented });
      if (segmented) {
        // INT-09Z-Q.5: budget compliance and measurement quality are separate axes; neither changes the
        // technical result or the lifecycle status.
        const totals = segmentedTotals(retained.state);
        const allDecisions = await lines(files(dir).decisions);
        compliance = windowCompliance({ mission, decisions: allDecisions, events: renewal.events, readings: renewal.readings,
          consumed: Object.fromEntries(Object.entries(totals).map(([name, w]) => [name, w.consumed])), now: observationClock(), accountObservations: recordedAccountObservations(allDecisions) });
        quality = { source: quota.status, scope: 'account-level', missionAttribution: 'not-inferred',
          windows: Object.fromEntries(Object.entries(totals).map(([name, w]) => [name, { bound: w.measurement.bound, unobserved: w.measurement.unobserved,
            unacceptedObservations: compliance[name].unacceptedObservations }])) };
      }
      // A reported reset is unknown cross-window consumption, not a lower
      // effective total or an anchor advance. Preserve that legacy evidence.
      const unresolved = conflicts.filter(reason => quota.windows?.[reason.split(':')[0]]?.status !== 'reset');
      if (unresolved.length) quota = { status: 'invalid', reasons: unresolved };
    } catch { quota = { status: 'invalid' }; }
  }
  const measured = measurement ? { schema: measurement.interface ?? null, status: measurement.status ?? null, gaps: measurement.gaps ?? [],
    inputFingerprint: measurement.inputFingerprint ?? null } : { status: 'not-supplied' };
  const status = verdicts.some(v => v.verdict === 'blocked') || (lastDecision && !lastDecision.admit) ? 'blocked'
    : verdicts.every(v => v.verdict === 'pass') && decisions.length && accepted && !unbound ? 'closed' : 'incomplete';
  const renewal = await readRenewals(dir, mission, decisions);
  const body = { ...(renewal.events.length ? { renewal: { count: renewal.events.length, lastHash: renewal.events.at(-1).hash, windows: Object.keys(renewal.windowBaselines) } } : {}), version: VERSION, task: mission.task, status, reasons: [...reasons].sort(), candidate, gates: verdicts, candidateChecks: checks,
    // Recorded decisions are not proof of enforcement: only transcript-verified hook observations count.
    budget: { ...budget, enforced: false, enforcement: hooks.verified ? 'hook-subagent-launch-only' : 'advisory', hookObservations: hooks, ...(Object.keys(roles).length ? { roleClassification: roles } : {}), correctionsUsed: decisions.filter(d => d.decision.phase === 'correction' && d.decision.admit).length },
    quota, ...(!compliance && segmentedContract(mission) ? { budgetCompliance: { status: 'unavailable', reason: `quota ${quota.status}` }, measurementQuality: { source: quota.status } } : {}),
    ...(compliance ? { budgetCompliance: Object.fromEntries(Object.entries(compliance).map(([name, c]) => [name, { version: c.version, state: c.state, mode: c.mode, limit: c.limit, consumed: c.consumed,
      closedSegments: c.closedSegments, ...(c.coveredBy ? { coveredBy: c.coveredBy } : {}), ...(c.reason ? { reason: c.reason } : {}) }])),
      measurementQuality: quality } : {}),
    measurement: measured, prerequisites: mission.prerequisites,
    limitations: ['Native admission is enforced only where a registered native hook calls it; otherwise it is advisory.',
      'Quota movement is account-level and includes concurrent sessions; it is not mission attribution.',
      'Gate verdicts are recorded by the coordinating session; independence relies on native fresh contexts.'] };
  const closure = { ...body, fingerprint: hash(canonical(body)), closedAt: new Date(observationClock()).toISOString() };
  closure.next = nextAction({ decisions, candidates: await lines(files(dir).candidates), gates: gateRows, declared: mission.gates, closure, remainingMs: Date.parse(mission.policy.deadline) - now });
  await writeAtomic(files(dir).closure, `${JSON.stringify(closure, null, 2)}\n`);
  await releaseOnTerminal(dir, mission, closure.status);
  return closure;
}

// Read-only evidence view for reporting (INT-09D4.4): the same validated readers as status, no lock,
// no acquisition, no write, no repair. Malformed or unsafe records fail closed.
// INT-09Z-A3 (Z-11): a lock-free report may meet an append in flight (a last line without its newline). It re-reads
// a bounded number of times; a truncation that persists, or any other defect, fails closed with the same diagnostic.
async function settledRead(read, { attempts = 5, delayMs = 20 } = {}) {
  for (let i = 1; ; i++) {
    try { return await read(); }
    catch (error) {
      if (i >= attempts || !/^truncated record in \S+ line \d+; preserve/.test(String(error?.message))) throw error;
      await new Promise(resolve => setTimeout(resolve, delayMs * i));
    }
  }
}
export const missionEvidence = dir => settledRead(() => missionEvidenceOnce(dir));
async function missionEvidenceOnce(dir) {
  const mission = await readMission(dir);
  const f = files(dir);
  for (const file of [f.decisions, f.gates, f.candidates, f.strategies, f.renewals, f.closure]) await privateRecord(file);
  const decisions = await lines(f.decisions);
  // The strategy journal is reported only after the same hash-chain validation acquisition uses.
  await effectiveSnapshotCommand(dir, mission);
  return { mission, events: await lifecycleEvents(dir, mission), decisions, gates: await lines(f.gates), candidates: await lines(f.candidates), strategies: await lines(f.strategies),
    renewals: (await lines(f.renewals)).length, closure: await readFile(f.closure, 'utf8').then(JSON.parse, () => null),
    quarantinedStrategies: strategyQuarantines(await lifecycleEvents(dir, mission)) };
}
const strategyQuarantines = events => events.filter(e => e.kind === 'recovery' && e.data?.kind === 'strategy-journal-quarantine')
  .map(e => ({ file: e.data.quarantined, sha256: e.data.sha256, at: e.at, reason: e.data.reason }));

export const status = (dir, options) => settledRead(() => statusOnce(dir, options));
async function statusOnce(dir, { now = Date.now() } = {}) {
  const mission = await readAccountingMission(dir);
  const decisions = await lines(files(dir).decisions);
  const renewal = await readRenewals(dir, mission, decisions);
  // Read-only (INT-09Z-Q.3): the effective contracts and, under v2, the retained cumulative accounting. No
  // acquisition, reconciliation or authorization happens here.
  const segmented = segmentedContract(mission);
  const contracts = { renewal: mission.renewalVersion ?? 1, continuity: (await continuityAdoptions(dir, mission)).filter(a => a.kind === 'continuity-policy').at(-1)?.data.version ?? mission.continuityVersion ?? 1 };
  const retainedState = segmented ? retainedAccounting(mission, decisions, renewal.events, renewal.readings, { segmented }) : null;
  const accounting = segmented ? segmentedTotals(retainedState) : null;
  // INT-09Z-Q.5 read-only preview at the last retained observation, and closing-observation hints.
  const compliance = segmented ? windowCompliance({ mission, decisions, events: renewal.events, readings: renewal.readings,
    consumed: Object.fromEntries(Object.entries(accounting).map(([name, w]) => [name, w.consumed])), now, accountObservations: recordedAccountObservations(decisions) }) : null;
  const gateRows = await lines(files(dir).gates);
  const candidates = await lines(files(dir).candidates);
  const closure = await readFile(files(dir).closure, 'utf8').then(JSON.parse, () => null);
  const governance = governanceAt(mission.policy, now);
  const remainingMs = governance.deadline === null ? null : Date.parse(governance.deadline) - now;
  return { ...(renewal.events.length ? { renewal: { count: renewal.events.length, lastHash: renewal.events.at(-1).hash, windows: Object.keys(renewal.windowBaselines) } } : {}), task: mission.task, startedAt: mission.startedAt, deadline: governance.deadline,
    ...(governed(governance.schemaVersion) ? { governance, elapsedMs: Math.max(0, now - Date.parse(mission.startedAt)), timeTargets: Object.fromEntries(Object.entries(governance.timeTargetsMs).map(([phase, targetMs]) => [phase, { targetMs, elapsedMs: phase === 'mission' ? Math.max(0, now - Date.parse(mission.startedAt)) : null, basis: phase === 'mission' ? 'mission wall clock' : 'phase elapsed measurement unavailable' }])) } : {}),
    remainingMs, admissions: decisions.length, contracts, ...(accounting ? { accounting, compliance: Object.fromEntries(Object.entries(compliance).map(([name, c]) => [name, c.state])),
      segmentClosing: segmentClosingHints(compliance, retainedState) } : {}),
    lastDecision: decisions.at(-1)?.decision ?? null, gates: gateRows.slice(-4), prerequisites: mission.prerequisites,
    closure: closure?.status ?? null, next: nextAction({ decisions, candidates, gates: gateRows, declared: mission.gates, closure, remainingMs: remainingMs ?? Infinity }),
    ...(await lifecycleEvents(dir, mission).then(strategyQuarantines).then(q => (q.length ? { quarantinedStrategies: q } : {}))) };
}

// Synchronous name-only view kept for callers: validation only for an exact gate profile name whose
// role the mission declared. The hook itself uses classifyRole (doctor.mjs), which additionally
// requires project registration, a frozen candidate and one launch per role and candidate.
export function hookPhase(input, gates) {
  const type = input?.tool_input?.subagent_type;
  const role = typeof type === 'string' && Object.hasOwn(GATE_PROFILES, type) ? GATE_PROFILES[type] : null;
  return role && gates.includes(role) ? 'validation' : 'execution';
}

// Exclusive per-role, per-candidate, per-freeze validation claim in the private state directory. true when
// taken now. A refreeze invalidates earlier verdicts (INT-08D), so the renewed check may claim again.
async function claimValidation(dir, role, candidate, freeze) {
  const file = path.join(dir, `validation-claim-${role}-${hash(candidate).slice(0, 32)}${freeze > 1 ? `-f${freeze}` : ''}`);
  let handle;
  try { handle = await open(file, 'wx', 0o600); } catch (error) { if (error.code === 'EEXIST') return false; throw error; }
  try { await handle.writeFile(`${JSON.stringify({ role, candidate })}\n`); } finally { await handle.close(); }
  return true;
}

// Latest candidate whose every freeze passed and whose recorded binding (content, reference and
// baseline, INT-08D) still holds; null otherwise (no validation privilege before freeze or after drift).
async function frozenCandidate(dir) {
  const last = (await lines(files(dir).candidates)).at(-1);
  if (!last) return null;
  const checks = await candidateChecks(dir, last.candidate);
  if (checks.status !== 'pass' || Object.hasOwn(UNBOUND, checks.binding?.status ?? '')) return null;
  return { candidate: last.candidate, freeze: checks.freezes };
}

// Claude Code PreToolUse adapter for subagent launches. Exit 2 blocks the tool call natively.
// No active mission (none begun, or closed) in the directory: pass through outside AEE missions.
// projectDir (CLAUDE_PROJECT_DIR) locates registered profiles; without it no launch is classified validation.
async function hookLocked(dir, input, { now, projectDir = process.env.CLAUDE_PROJECT_DIR } = {}) {
  // Only a missing mission passes through; any other inspection error fails closed.
  try { await lstat(files(dir).mission); } catch (error) {
    if (error.code === 'ENOENT') return { code: 0, message: '' };
    return { code: 2, message: `AEE budget admission unavailable (${error.code ?? error.message}); delegation refused (fail closed).` };
  }
  try {
    await privateDir(dir, false);
    const mission = await readMission(dir);
    const closed = await readFile(files(dir).closure, 'utf8').then(text => TERMINAL.has(JSON.parse(text).status), () => false);
    if (closed) return { code: 0, message: '' };
    const frozen = await frozenCandidate(dir);
    // Earlier validation launches count against the current freeze; unstamped (older) rows always count.
    const used = (await lines(files(dir).decisions)).filter(d => d.via === 'hook' && d.observation?.role?.phase === 'validation'
      && (d.observation.role.freeze === undefined || d.observation.role.freeze === frozen?.freeze)).map(d => d.observation.role);
    const role = await classifyRole(input, { gates: mission.gates, projectDir: projectDir ?? null, frozen: frozen?.candidate ?? null, used });
    if (role.phase === 'validation') role.freeze = frozen.freeze;
    // Atomic once-per-role claim: exclusive creation (the existing 'wx' primitive) lets exactly one of
    // several parallel launches take validation; the others fall back to execution. Other errors fail closed.
    if (role.phase === 'validation' && !(await claimValidation(dir, role.role, role.candidate, role.freeze))) {
      role.classification = 'repeat-gate'; role.phase = 'execution';
    }
    const phase = role.phase;
    const observation = { event: input?.hook_event_name ?? null, tool: input?.tool_name ?? null,
      toolUseId: input?.tool_use_id ?? null, transcript: input?.transcript_path ?? null, session: input?.session_id ?? null, role };
    const decision = await admitLocked(dir, phase, { now, via: 'hook', observation });
    return decision.admit ? { code: 0, message: '' }
      : { code: 2, message: `AEE budget admission refused ${phase}: ${decision.reasons.join('; ')} (declared role ${role.classification}, advisory). Stop new delegation; report to the owner.` };
  } catch (error) {
    return { code: 2, message: `AEE budget admission unavailable (${error.message}); delegation refused (fail closed). Next: mission.mjs doctor --dir ${dir}.` };
  }
}

// Read-only lifecycle diagnosis: mission state (when DIR holds one), hook configuration versus the
// observed running session, and instruction/worktree scope. Never changes configuration or trust.
export async function doctor(dir, { projectDir, session = null, env = process.env, now = Date.now() } = {}) {
  const mission = dir ? await status(dir, { now }).catch(error => (error.code === 'ENOENT' ? { state: 'none' } : { state: 'unreadable', error: error.message })) : { state: 'not-supplied' };
  // Unreadable recorded observations are passed as unknown (null), never as an empty history.
  const decisions = mission.state === 'unreadable' ? null
    : dir && mission.task !== undefined ? await lines(files(dir).decisions).catch(() => null) : [];
  const hooks = await hookState({ projectDir, decisions, session, env });
  const scope = await preflight(projectDir);
  const next = mission.state === 'unreadable'
    ? `Mission state unreadable (${mission.error}): the hook refuses launches; the owner repairs or moves the directory (a truncated decisions.jsonl line must be removed).`
    : hooks.issues.length || hooks.current.restartRequired || hooks.current.effective === 'stale-active' ? hooks.next
      : scope.issues.length ? scope.next : mission.next ?? hooks.next;
  return { mission, hooks, instructions: scope, codex: { hook: 'unsupported (admission advisory)' }, next };
}

const USAGE = `usage: mission.mjs <command> --dir DIR [options]
  advance  --phase execution|correction|validation|closure [--budget B.json --task NAME] [--candidate ID --base REF] [--actor owner|agent] [--preparation-ms N]
  adopt-continuity --version 2|3 --reason TEXT --authorized-by owner  (never-admitted only; prospective, no admission)
  adopt-renewal --version 2 --reason TEXT --authorized-by owner     (v1 mission without renewal events; prospective, no admission)
  select   --mission DIR [--reason TEXT --authorized-by owner]  (--dir is the hook directory: designate the mission the hook governs; detaching an active one needs the owner)
  select   --recover-lock --reason TEXT --authorized-by owner  (preserve an interrupted select.lock; refused while its process is live on this host)
  strategy-recover --reason TEXT --authorized-by owner  (quarantine an invalid strategies.jsonl, preserved and hashed; acquisition returns to the begun command)
  manual-recovery --manual-file ABS --reason TEXT --authorized-by owner  (one audited step: accept manual if needed + prefer-manual)
  account-release --provider P --mission KEY --reason TEXT --authorized-by owner [--missing-pointer]  (no --dir; anomaly only: vanished/unreadable mission)
  intervention --kind native-approval-request|manual-terminal-intervention|recovery --actor owner|agent [--preparation-ms N]
  complete-analysis --evidence FILE.json  (array of absolute path + sha256 references; closure admission required)
  abandon  --reason TEXT --authorized-by owner  (unqualified terminal outcome)
  recover  --into NEW_DIR --budget B.json --candidate ID --criteria-hash SHA256 --reason TEXT --authorized-by owner
  renew    (never-admitted missions only; fresh acquisition, no execution admission)
  strategy --to native|prefer-manual [--manual-file ABS] --reason TEXT --authorized-by owner   (appended; no policy change)
  begin    --budget BUDGET.json [--mode implementation|analysis --criteria-hash SHA256] [--task NAME] [--gates validator,reviewer] [--telemetry declared|unavailable|not-authorized|unknown --telemetry-reason TEXT]
  admit    --phase execution|correction|validation|closure     (exit 0 admitted, 3 refused)
  freeze   [--candidate ID (default: HEAD of a clean worktree)] [--base main] [--no-admit]
           structural + circular-evidence checks, then validation admission (exit 0 ready and admitted, 3 otherwise)
  gate     --role validator|reviewer --verdict pass|fail|blocked --candidate ID
  override --policy POLICY.json                                 (appended owner overrides only)
  status
  close    --candidate ID [--measurement MEASUREMENT.json] [--no-quota] [--admit]   (--admit records the closure admission first; exit 0 closed, 3 otherwise)
  hook     (Claude Code PreToolUse stdin; exit 2 blocks the subagent launch)
  doctor   [--project DIR (default: Git root of the current directory)] [--session SESSION_ID]   (read-only; --dir optional)`;

function options(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!key.startsWith('--')) throw new Error(`unexpected argument ${key}`);
    if (['--no-quota', '--no-admit', '--admit', '--missing-pointer', '--recover-lock'].includes(key)) { out[key.slice(2)] = true; continue; }
    if (i + 1 >= args.length) throw new Error(`${key} requires a value`);
    out[key.slice(2)] = args[++i];
  }
  return out;
}

async function main([command, ...rest]) {
  let o;
  try { o = options(rest); } catch (error) { if (command === 'hook') { process.stderr.write(`${error.message}; delegation refused (fail closed).\n`); return 2; } throw error; }
  if (command === 'doctor') {
    const projectDir = o.project ? path.resolve(o.project) : await run('git', ['rev-parse', '--show-toplevel']).then(r => r.stdout.trim(), () => process.cwd());
    const d = await doctor(o.dir ? path.resolve(o.dir) : null, { projectDir, session: o.session ?? null });
    process.stdout.write(`${JSON.stringify(d, null, 2)}\n`);
    return 0;
  }
  if (command === 'account-release') { process.stdout.write(`${JSON.stringify(await releaseAccountMission({ provider: o.provider, missionKey: o.mission, reason: o.reason, authorizedBy: o['authorized-by'], missingPointer: o['missing-pointer'] === true }), null, 2)}\n`); return 0; }
  if (!o.dir) { if (command === 'hook') { process.stderr.write('AEE hook requires --dir; delegation refused (fail closed).\n'); return 2; } throw new Error(USAGE); }
  const dir = path.resolve(o.dir);
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  const print = value => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  if (command === 'begin') {
    print(await begin(dir, await json(o.budget), { task: o.task ?? null, gates: o.gates === undefined ? undefined : o.gates.split(','),
      mode: o.mode ?? 'implementation', criteriaHash: o['criteria-hash'] ?? null, continuityVersion: o['continuity-version'] === undefined ? 1 : Number(o['continuity-version']),
      telemetry: { status: o.telemetry ?? 'unknown', reason: o['telemetry-reason'] ?? (o.telemetry ? '' : 'not supplied') } }));
    return 0;
  }
  if (command === 'advance') {
    const r = await advance(dir, { phase: o.phase, budget: o.budget ? await json(o.budget) : undefined,
      candidate: o.candidate, base: o.base ?? 'main', actor: o.actor,
      preparationMs: o['preparation-ms'] === undefined ? undefined : Number(o['preparation-ms']),
      beginOptions: { task: o.task ?? null, mode: o.mode ?? 'implementation', criteriaHash: o['criteria-hash'] ?? null } });
    print(r); return r.admit === false || r.admission?.admit === false || r.ready === false || (r.status && r.status !== 'closed') ? 3 : 0;
  }
  if (command === 'adopt-renewal') { print(await adoptRenewal(dir, { version: Number(o.version), reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
  if (command === 'adopt-continuity') { print(await adoptContinuity(dir, { version: Number(o.version), reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
  if (command === 'intervention') {
    print(await recordIntervention(dir, { kind: o.kind, actor: o.actor, preparationMs: o['preparation-ms'] === undefined ? undefined : Number(o['preparation-ms']) })); return 0;
  }
  if (command === 'complete-analysis') {
    const r = await completeAnalysis(dir, { evidence: await json(o.evidence) }); print(r); return r.status === 'completed-analysis' ? 0 : 3;
  }
  if (command === 'abandon') { print(await abandon(dir, { reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
  if (command === 'recover') {
    print(await recover(dir, { into: o.into, budget: await json(o.budget), candidate: o.candidate,
      criteriaHash: o['criteria-hash'], reason: o.reason, authorizedBy: o['authorized-by'] })); return 0;
  }
  if (command === 'renew') {
    if (Object.keys(o).some(key => key !== 'dir')) throw new Error('renew accepts only --dir DIR');
    try { print(await renew(dir)); return 0; }
    catch (error) { print({ status: 'refused', admission: false, reason: error.message }); return 3; }
  }
  if (command === 'manual-recovery') {
    try { print(await manualRecovery(dir, { manualFile: o['manual-file'], reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
    catch (error) { print({ status: 'refused', admission: false, reason: error.message }); return 3; }
  }
  if (command === 'strategy-recover') {
    try { print(await recoverStrategyJournal(dir, { reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
    catch (error) { print({ status: 'refused', admission: false, reason: error.message }); return 3; }
  }
  if (command === 'strategy') {
    try { print(await changeStrategy(dir, { to: o.to, manualFile: o['manual-file'] ?? null, reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
    catch (error) { print({ status: 'refused', admission: false, reason: error.message }); return 3; }
  }
  if (command === 'admit') { const d = await admit(dir, o.phase); print(d); return d.admit ? 0 : 3; }
  if (command === 'freeze') {
    // Checks and bindings use this helper's own worktree (ROOT); refuse to judge a different one silently.
    const here = await run('git', ['rev-parse', '--show-toplevel']).then(r => realpath(r.stdout.trim()), () => null);
    if (here !== await realpath(ROOT).catch(() => ROOT)) throw new Error(`freeze checks the worktree of this mission.mjs (${ROOT}); run it from that worktree, or use the candidate worktree's own mission.mjs`);
    const r = await freeze(dir, { candidate: o.candidate, base: o.base ?? 'main', admitValidation: !o['no-admit'] });
    print(r);
    return r.ready && (o['no-admit'] || r.admission?.admit) ? 0 : 3;
  }
  if (command === 'gate') { print(await recordGate(dir, { role: o.role, verdict: o.verdict, candidate: o.candidate })); return 0; }
  if (command === 'override') { print(await override(dir, await json(o.policy))); return 0; }
  if (command === 'status') { print(await status(dir)); return 0; }
  if (command === 'close') {
    const c = await close(dir, { candidate: o.candidate, snapshot: o['no-quota'] ? null : undefined, measurement: o.measurement ? await json(o.measurement) : null, admitClosure: Boolean(o.admit) });
    print(c);
    return c.status === 'closed' ? 0 : 3;
  }
  if (command === 'select') {
    try {
      if (o['recover-lock']) { print(await recoverSelectLock(dir, { reason: o.reason, authorizedBy: o['authorized-by'] })); return 0; }
      print(await selectHookMission(dir, { mission: o.mission, reason: o.reason, authorizedBy: o['authorized-by'] })); return 0;
    }
    catch (error) { print({ status: 'refused', admission: false, reason: error.message }); return 3; }
  }
  if (command === 'hook') {
    let data = '';
    for await (const chunk of process.stdin) data += chunk;
    let input;
    try { input = JSON.parse(data); } catch { input = {}; }
    const { code, message } = await hook(dir, input).catch(error => ({ code: 2, message: `AEE hook error (${error.message}); delegation refused (fail closed).` }));
    if (message) process.stderr.write(`${message}\n`);
    return code;
  }
  throw new Error(USAGE);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
