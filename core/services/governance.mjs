// Owner governance preparation and persistence. Admission stays in core/budget-gate.mjs;
// mutations stay under the native mission lock or existing configuration transaction.
import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { defaultBudgetPolicy, governanceAt, governed, phaseCapacity, validateBudgetPolicy } from '../budget-gate.mjs';
import { digest } from '../../orchestration/native/renewal.mjs';
import { readMission, applyGovernanceOverride } from '../../orchestration/native/mission.mjs';
import { fileState, runTransaction } from './transaction.mjs';

const MODES = { advisory: 0, adaptive: 1, strict: 2 };
// requireVerifiedCeiling is valid only for governance schema 3 (validation refuses it otherwise).
const KEYS = ['budgetMode', 'deadline', 'phaseDeadlines', 'timeTargetsMs', 'userReserve', 'allowAdaptiveAllocation', 'requireVerifiedCeiling', 'reserveCalibration', 'windows', 'snapshotSources', 'correctionMaxCycles'];
const PHASES = ['execution', 'correction', 'validation', 'closure'];
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);
const capacityView = (policy, phase, now) => {
  const c = phaseCapacity(policy, phase, now);
  return { ...c, windows: Object.fromEntries(Object.entries(c.windows).map(([name, w]) => [name, { ...w, limit: { ...w.limit, overrides: w.limit.overrides.length } }])) };
};

export function readGovernanceFile(file) {
  if (!isAbsolute(file ?? '')) throw new Error('explicit absolute governance file required');
  const state = fileState(dirname(file), basename(file));
  if (!state.ok || state.sha === 'absent') throw new Error('governance file unavailable or unsafe');
  if (lstatSync(file).size > 65536) throw new Error('governance file exceeds 64 KiB');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (!object(data)) throw new Error('governance JSON object required');
  return { data, fingerprint: state.sha };
}

function patchPolicy(policy, patch) {
  if (!object(patch) || Object.keys(patch).some(k => ![...KEYS, 'timeReserveMs'].includes(k))) throw new Error('unknown governance setting');
  const next = { ...clone(policy), ...clone(patch) };
  next.timeReserveMs = { ...policy.timeReserveMs, ...(patch.timeReserveMs ?? {}) };
  for (const key of ['phaseDeadlines', 'timeTargetsMs', 'userReserve']) next[key] = { ...(policy[key] ?? {}), ...(patch[key] ?? {}) };
  next.windows = clone(policy.windows);
  for (const [name, value] of Object.entries(patch.windows ?? {})) {
    if (!next.windows[name] || !object(value) || Object.keys(value).some(k => !['ceiling', 'reserve', 'hardCeiling'].includes(k))) throw new Error('invalid window setting');
    next.windows[name] = { ...next.windows[name], ...value, reserve: { ...next.windows[name].reserve, ...(value.reserve ?? {}) } };
  }
  validateBudgetPolicy(next);
  return next;
}

// More specific files may tighten, but cannot silently weaken selected higher-level protections.
function preserveConstraints(before, after) {
  if (MODES[after.budgetMode] < MODES[before.budgetMode]) throw new Error('configuration cannot relax inherited budget mode');
  if (before.deadline !== null && (after.deadline === null || Date.parse(after.deadline) > Date.parse(before.deadline))) throw new Error('configuration cannot relax inherited hard deadline');
  if (before.reserveCalibration?.mode === 'enforce') {
    for (const provider of ['codex', 'claude']) {
      const old = phaseCapacity(before, 'execution', 0, { provider }), next = phaseCapacity(after, 'execution', 0, { provider });
      for (const name of Object.keys(old.windows)) if (['correction', 'validation', 'closure'].some(phase => next.windows[name].limit.reserve[phase] < old.windows[name].limit.reserve[phase])) throw new Error('configuration cannot lower inherited calibrated reserve');
    }
  }
  if (before.allowAdaptiveAllocation !== true && after.allowAdaptiveAllocation === true) throw new Error('configuration cannot add inherited adaptive authority');
  for (const source of after.snapshotSources ?? []) if (!(before.snapshotSources ?? ['native']).includes(source)) throw new Error('configuration cannot broaden inherited observation sources');
  for (const [name, old] of Object.entries(before.windows)) {
    const next = after.windows[name];
    const hard = before.budgetMode === 'strict' ? Math.min(old.ceiling, old.hardCeiling ?? Infinity) : old.hardCeiling ?? null;
    const nextHard = after.budgetMode === 'strict' ? Math.min(next.ceiling, next.hardCeiling ?? Infinity) : next.hardCeiling ?? null;
    if (old.hardCeiling !== undefined && (next.hardCeiling === undefined || next.hardCeiling > old.hardCeiling)) throw new Error('configuration cannot increase inherited hard limit');
    if (hard !== null && (nextHard === null || nextHard > hard)) throw new Error('configuration cannot increase inherited hard limit');
    for (const phase of ['correction', 'validation', 'closure']) if (next.reserve[phase] < old.reserve[phase]) throw new Error('configuration cannot lower inherited reserve');
    if ((after.userReserve?.[name] ?? 0) < (before.userReserve?.[name] ?? 0)) throw new Error('configuration cannot lower user reserve');
  }
  for (const phase of ['correction', 'validation', 'closure']) if (after.timeReserveMs[phase] < before.timeReserveMs[phase]) throw new Error('configuration cannot lower inherited time reserve');
  for (const [phase, deadline] of Object.entries(before.phaseDeadlines ?? {})) if (deadline !== null &&
    (after.phaseDeadlines?.[phase] == null || Date.parse(after.phaseDeadlines[phase]) > Date.parse(deadline))) throw new Error('configuration cannot relax inherited phase deadline');
}

export function resolveGovernance({ userFile, projectFile, missionFile, mission = {} } = {}) {
  let policy = defaultBudgetPolicy();
  const provenance = [{ layer: 'default', fingerprint: digest(policy) }];
  for (const [layer, file] of [['user', userFile], ['project', projectFile], ['mission', missionFile]]) {
    if (!file) continue;
    const record = readGovernanceFile(file), next = patchPolicy(policy, record.data);
    if (layer !== 'user') preserveConstraints(policy, next);
    policy = next; provenance.push({ layer, fingerprint: record.fingerprint });
  }
  if (Object.keys(mission).length) {
    const next = patchPolicy(policy, mission); preserveConstraints(policy, next);
    policy = next; provenance.push({ layer: 'mission-arguments', fingerprint: digest(mission) });
  }
  return { status: 'resolved', policy, provenance, admission: false };
}

export function planGovernanceChange({ policy, changes, reason, now = Date.now() }) {
  validateBudgetPolicy(policy);
  if (!object(changes) || !Object.keys(changes).length || Object.keys(changes).some(k => !KEYS.includes(k)) || typeof reason !== 'string' || !reason.trim() || reason.length > 500 || !Number.isFinite(now)) throw new Error('invalid governance adjustment');
  const at = new Date(now).toISOString(), overrides = [];
  const effective = governanceAt(policy, now);
  const governance = { schemaVersion: policy.schemaVersion === 3 ? 3 : 2 };
  for (const key of KEYS.filter(k => !['windows', 'snapshotSources', 'correctionMaxCycles'].includes(k))) if (Object.hasOwn(changes, key)) governance[key] = ['phaseDeadlines', 'timeTargetsMs', 'userReserve'].includes(key) ? { ...effective[key], ...clone(changes[key]) } : clone(changes[key]);
  if (Object.keys(governance).length > 1 || !governed(policy.schemaVersion)) overrides.push({ at, governance, authorizedBy: 'owner', reason: reason.trim() });
  if (changes.snapshotSources) overrides.push({ at, snapshotSources: clone(changes.snapshotSources), reason: reason.trim() });
  // INT-09Z-A1 (Z-32): owner correction allowance adjustment (dated, reasoned; used corrections are never reset).
  if (Object.hasOwn(changes, 'correctionMaxCycles')) {
    if (!Number.isSafeInteger(changes.correctionMaxCycles) || changes.correctionMaxCycles < 0) throw new Error('invalid correction allowance');
    overrides.push({ at, correction: { maxCycles: changes.correctionMaxCycles }, reason: reason.trim(), authorizedBy: 'owner' });
  }
  const current = phaseCapacity(policy, 'closure', now);
  for (const [window, patch] of Object.entries(changes.windows ?? {})) {
    if (!object(patch) || Object.keys(patch).some(k => !['ceiling', 'reserve', 'hardCeiling'].includes(k)) || !current.windows[window]) throw new Error('invalid window adjustment');
    const old = current.windows[window].limit;
    const reserve = { ...old.reserve, ...(patch.reserve ?? {}) };
    for (const phase of ['correction', 'validation', 'closure']) if (reserve[phase] < policy.windows[window].reserve[phase]) throw new Error('mandatory reserve floor cannot be lowered');
    overrides.push({ at, window, ceiling: patch.ceiling ?? old.ceiling, reserve, reason: reason.trim(), ...(Object.hasOwn(patch, 'hardCeiling') ? { hardCeiling: patch.hardCeiling } : {}) });
  }
  if (!overrides.length) throw new Error('empty governance adjustment');
  const next = { ...policy, overrides: [...(policy.overrides ?? []), ...overrides] };
  validateBudgetPolicy(next);
  const g = governanceAt(policy, now);
  const delegated = g.budgetMode === 'adaptive' && g.allowAdaptiveAllocation && Object.keys(changes).every(k => k === 'windows') &&
    Object.entries(changes.windows ?? {}).every(([name, p]) => !Object.hasOwn(p, 'hardCeiling') && (p.ceiling ?? current.windows[name].limit.ceiling) <= current.windows[name].limit.hardCeiling);
  return { kind: 'aee.governance.plan', version: 1, precondition: digest(policy), at, changes: clone(changes), reason: reason.trim(),
    authorization: delegated ? 'preauthorized-adaptive' : 'owner', overrides,
    before: Object.fromEntries(PHASES.map(p => [p, capacityView(policy, p, now)])),
    after: Object.fromEntries(PHASES.map(p => [p, capacityView(next, p, now)])), admission: false };
}

export async function applyGovernanceChange({ dir, plan, ownerAuthorized = false, now = Date.now() }) {
  return applyGovernanceOverride(dir, { plan, ownerAuthorized, now });
}

export function saveGovernanceConfig({ base, file = 'governance.json', config, expected, ownerAuthorized = false }) {
  if (!ownerAuthorized) throw new Error('explicit owner authorization required');
  if (!isAbsolute(base ?? '') || typeof file !== 'string' || isAbsolute(file) || !file.endsWith('.json') || typeof expected !== 'string') throw new Error('explicit config root, JSON path and precondition required');
  patchPolicy(defaultBudgetPolicy(), config);
  return runTransaction({ base, operation: 'governance-config', changes: [{ path: file, expected, next: Buffer.from(JSON.stringify(config, null, 2) + '\n'), mode: 0o600 }], meta: { authority: 'owner', scope: 'governance configuration only' } });
}

export async function prepareGovernanceChange({ dir, changes, reason, now = Date.now() }) {
  const mission = await readMission(dir);
  return planGovernanceChange({ policy: mission.policy, changes, reason, now });
}
