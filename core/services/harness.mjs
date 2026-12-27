// @ts-check
// INT-09C.2 harness registration services (cli-contract §6.1). Only documented native
// contracts are supported: Claude Code project-scope agent profiles
// (`.claude/agents/aee-<role>.md`) and the mission-admission hook in the untracked
// `.claude/settings.local.json` (integrations/harnesses/claude-code/README.md: never
// global settings). Codex registration is not documented and is refused as unsupported.
// Installation, registration, ownership and activation are reported separately;
// activation is never inferred from configuration files.
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectInstallation, sha256 } from './installation.mjs';
import {
  HOOK_COMMANDS, HOOK_ID, HOOK_MATCHER_VALUE, LEDGER, hookCandidates, hookFingerprint, inspectRegistrations,
  readLedger, readSettings,
} from './project.mjs';
import { fileState, runTransaction } from './transaction.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROLES = ['explorer', 'executor', 'validator', 'reviewer'];
const PROFILE_ID = role => `claude-code:agent-profile:aee-${role}`;
const SETTINGS = '.claude/settings.local.json';
const HOOK_SCRIPT = 'orchestration/native/mission.mjs';
export const REGISTRATION_IDS = Object.freeze([...ROLES.map(PROFILE_ID), HOOK_ID]);

export const HARNESS_CAPABILITIES = Object.freeze({
  'claude-code': {
    supported: true, scopes: ['project'],
    registrations: ['agent-profile', 'hook'],
    limitations: [
      'Global scope is not supported: the documented contract places profiles and the hook in the project only',
      'Activation is not observed: Claude Code reads configuration at the next session; verify with native evidence',
      'The documented hook command requires orchestration/native/mission.mjs at the project root',
    ],
  },
  codex: {
    supported: false, scopes: [], registrations: [],
    limitations: [
      'Codex profile placement is not documented in this distribution (profiles/*.toml are templates)',
      'No Codex hook registration contract is documented',
    ],
  },
});

/** @param {unknown} value */
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });

/**
 * Native policy settings that prevent the hook from running. Managed settings are
 * read only from an explicitly supplied absolute path.
 * @param {string} directory @param {string|undefined} managedSettings
 */
function hookBlockers(directory, managedSettings) {
  const blockers = [];
  const limitations = [];
  for (const name of ['.claude/settings.local.json', '.claude/settings.json']) {
    let settings;
    try { settings = readSettings(directory, name); } catch { settings = { status: 'invalid', value: null }; }
    if (settings.status === 'valid' && /** @type {any} */ (settings.value).disableAllHooks === true) blockers.push(diag('hooks-disabled', `${name} disables all hooks`));
  }
  if (managedSettings === undefined) limitations.push(diag('managed-not-inspected', 'Managed policy settings were not supplied; their effect is unknown'));
  else if (typeof managedSettings !== 'string' || !isAbsolute(managedSettings)) blockers.push(diag('managed-invalid', 'Managed settings path must be absolute'));
  else {
    try {
      const stat = lstatSync(managedSettings, { throwIfNoEntry: false });
      if (stat && (stat.isSymbolicLink() || !stat.isFile())) blockers.push(diag('managed-invalid', 'Managed settings path is not a regular file'));
      else if (stat) {
        const value = JSON.parse(readFileSync(managedSettings, 'utf8'));
        if (value?.disableAllHooks === true) blockers.push(diag('hooks-disabled', 'Managed policy disables all hooks'));
        if (value?.allowManagedHooksOnly === true) blockers.push(diag('managed-hooks-only', 'Managed policy allows managed hooks only'));
      }
    } catch { blockers.push(diag('managed-invalid', 'Managed settings are unreadable')); }
  }
  return { blockers, limitations };
}

/**
 * Read-only harness view: capabilities, then per entry the registration (present in
 * native configuration), ownership (ledger) and activation (`unknown` unless evidenced).
 * @param {{ directory: string, managedSettings?: string }} input
 */
export function listHarnesses({ directory, managedSettings }) {
  const report = inspectRegistrations({ directory });
  const policy = report.status === 'invalid' && !report.entries.length ? { blockers: [], limitations: [] } : hookBlockers(resolve(directory), managedSettings);
  return {
    status: report.status,
    installation: report.installation ?? null,
    harnesses: Object.entries(HARNESS_CAPABILITIES).map(([harness, capabilities]) => ({
      harness, ...capabilities,
      entries: harness !== 'claude-code' ? [] : report.entries.map(entry => ({
        ...entry,
        registered: ['aee-unrecorded', 'collision', 'owned', 'drifted', 'duplicate'].includes(entry.status),
        owned: entry.recorded !== null,
        activation: 'unknown',
        blockers: entry.kind === 'hook' ? policy.blockers : [],
      })),
    })),
    foreign: report.foreign, diagnostics: [...report.diagnostics, ...policy.limitations],
  };
}

/**
 * Builds the plan and the private change set (bytes never leave this module).
 * @param {{ directory: string, harness: string, scope: string, operation: 'register'|'remove', ids: string[],
 *   adopt?: boolean, replace?: Record<string, string>, managedSettings?: string }} input
 *   replace: id -> observed fingerprint of the unowned entry to replace (--replace-existing).
 */
function buildPlan({ directory, harness, scope, operation, ids, adopt = false, replace = {}, managedSettings }) {
  const fail = (/** @type {any[]} */ errors) => ({ plan: { status: 'refused', actions: [], changes: [], precondition: null, errors }, internal: [] });
  if (!Object.hasOwn(HARNESS_CAPABILITIES, harness)) return fail([diag('harness-unsupported', 'Unknown harness')]);
  const capabilities = HARNESS_CAPABILITIES[/** @type {'codex'} */ (harness)];
  if (!capabilities.supported) return fail(capabilities.limitations.map(m => diag('harness-unsupported', m)));
  if (!capabilities.scopes.includes(scope)) return fail([diag('scope-unsupported', 'Unsupported scope for this harness: ' + String(scope))]);
  if (operation !== 'register' && operation !== 'remove') return fail([diag('operation-unsupported', 'Operation must be register or remove')]);
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return fail([diag('ids-required', 'Name each registration once')]);
  const unknown = ids.filter(id => !REGISTRATION_IDS.includes(id));
  if (unknown.length) return fail([diag('unknown-entry', 'Unsupported registration: ' + unknown.join(', '))]);
  if (!object(replace) || Object.keys(replace).some(id => !ids.includes(id))) return fail([diag('replace-invalid', 'Replacement must name requested entries')]);
  if (operation === 'remove' && (adopt || Object.keys(replace).length)) return fail([diag('option-invalid', 'adopt and replace apply to register only')]);

  const report = inspectRegistrations({ directory });
  if (report.status !== 'ok') return fail(report.diagnostics.length ? report.diagnostics : [diag('invalid', 'Registration state invalid')]);
  const base = resolve(directory);
  if (lstatSync(join(base, '.aee', 'global-scope.json'), { throwIfNoEntry: false })) return fail([diag('global-sidecar', 'This is a global harness sidecar; project registrations are not written into it')]);
  const installation = inspectInstallation(join(base, '.aee'));
  if (installation.status !== 'installed') return fail([diag('not-installed', 'Registration requires an installed project sidecar')]);
  if (installation.drifted.length) return fail([diag('managed-drift', 'Managed files changed: ' + installation.drifted.join(', '))]);

  const ledger = readLedger(join(base, '.aee'));
  const entries = { ...ledger.entries };
  /** @type {Map<string, Buffer|null>} */
  const profileWrites = new Map();
  let settings = null;
  let settingsChanged = false;
  const actions = [];
  const errors = [];
  const limitations = [];
  const hookRequested = ids.includes(HOOK_ID);
  if (hookRequested) {
    let local;
    try { local = readSettings(base, SETTINGS); } catch (error) { return fail([diag('unsafe-path', /** @type {Error} */ (error).message)]); }
    if (local.status === 'invalid') errors.push(diag('settings-invalid', 'settings.local.json is invalid; not repaired'));
    settings = local.status === 'valid' ? structuredClone(local.value) : {};
    if (settings.hooks !== undefined && (!object(settings.hooks) || (settings.hooks.PreToolUse !== undefined && !Array.isArray(settings.hooks.PreToolUse)))) {
      errors.push(diag('settings-unsupported', 'Unsupported hooks structure in settings.local.json; not modified'));
    }
  }
  const desiredHook = { type: 'command', command: HOOK_COMMANDS[0] };
  const addHook = () => {
    settings.hooks ??= {};
    settings.hooks.PreToolUse ??= [];
    settings.hooks.PreToolUse.push({ matcher: HOOK_MATCHER_VALUE, hooks: [{ ...desiredHook }] });
    settingsChanged = true;
  };
  const removeHookAt = (/** @type {number} */ group, /** @type {number} */ index) => {
    const groups = settings.hooks.PreToolUse;
    groups[group].hooks.splice(index, 1);
    if (!groups[group].hooks.length) groups.splice(group, 1);
    settingsChanged = true;
  };
  const candidate = () => hookCandidates(settings).found[0];

  for (const id of [...ids].sort()) {
    const entry = /** @type {import('./project.mjs').RegistrationEntry} */ (report.entries.find(e => e.id === id));
    const isHook = id === HOOK_ID;
    const kit = isHook ? null : readFileSync(join(ROOT, `integrations/harnesses/claude-code/profiles/${id.split('aee-')[1]}.md`));
    const record = () => { entries[id] = { path: entry.path, fingerprint: isHook ? hookFingerprint(HOOK_MATCHER_VALUE, desiredHook) : sha256(/** @type {Buffer} */ (kit)) }; };
    const create = () => {
      if (isHook) {
        const policy = hookBlockers(base, managedSettings);
        if (policy.blockers.length) { errors.push(...policy.blockers); return; }
        limitations.push(...policy.limitations);
        let script = false;
        try { script = !!lstatSync(join(base, HOOK_SCRIPT), { throwIfNoEntry: false })?.isFile(); } catch { script = false; }
        if (!script) {
          errors.push(diag('hook-target-missing', 'The documented hook command needs orchestration/native/mission.mjs at the project root; no other form is documented'));
          return;
        }
        addHook();
      } else profileWrites.set(entry.path, kit);
      record();
    };
    if (operation === 'register') {
      switch (entry.status) {
        case 'absent': case 'missing': create(); actions.push({ id, action: 'create' }); break;
        case 'owned': actions.push({ id, action: 'unchanged' }); break;
        case 'aee-unrecorded':
          if (!adopt) { errors.push(diag('adopt-required', `Compatible manual registration ${id}; register with adopt to record ownership`)); break; }
          entries[id] = { path: entry.path, fingerprint: /** @type {string} */ (entry.fingerprint) };
          actions.push({ id, action: 'adopt' });
          break;
        case 'collision':
          if (replace[id] === undefined) { errors.push(diag('collision', `Unowned entry ${id}; not replaced without explicit replacement`)); break; }
          if (replace[id] !== entry.fingerprint) { errors.push(diag('stale-plan', `Unowned entry ${id} changed since inspection`)); break; }
          if (isHook) { const found = candidate(); removeHookAt(found.group, found.index); }
          create();
          actions.push({ id, action: 'replace' });
          break;
        default: errors.push(diag(entry.status, `Cannot register ${id} in state ${entry.status}`));
      }
    } else {
      switch (entry.status) {
        case 'owned':
          if (isHook) { const found = candidate(); removeHookAt(found.group, found.index); } else profileWrites.set(entry.path, null);
          delete entries[id];
          actions.push({ id, action: 'remove' });
          break;
        case 'missing': delete entries[id]; actions.push({ id, action: 'forget' }); break;
        case 'absent': actions.push({ id, action: 'unchanged' }); break;
        case 'aee-unrecorded': case 'collision': errors.push(diag('not-owned', `${id} is not owned by AEE; not removed`)); break;
        default: errors.push(diag(entry.status, `Cannot remove ${id} in state ${entry.status}`));
      }
    }
  }
  if (errors.length) return fail(errors);

  /** @type {import('./transaction.mjs').Change[]} */
  const changes = [];
  const current = (/** @type {string} */ rel) => {
    const state = fileState(base, rel);
    if (!state.ok) throw new Error(state.message);
    return /** @type {string} */ (state.sha);
  };
  try {
    for (const [rel, next] of [...profileWrites].sort(([a], [b]) => (a < b ? -1 : 1))) changes.push({ path: rel, expected: current(rel), next, mode: 0o644 });
    if (settingsChanged) changes.push({ path: SETTINGS, expected: current(SETTINGS), next: Buffer.from(JSON.stringify(settings, null, 2) + '\n'), mode: 0o600 });
    const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1)));
    const ledgerBytes = Buffer.from(JSON.stringify({ schemaVersion: 1, entries: sorted }, null, 2) + '\n');
    const ledgerPath = '.aee/' + LEDGER;
    if (current(ledgerPath) !== sha256(ledgerBytes) && (ledger.status === 'valid' || Object.keys(sorted).length)) {
      changes.push({ path: ledgerPath, expected: current(ledgerPath), next: ledgerBytes, mode: 0o600 });
    }
  } catch (error) {
    return fail([diag('unsafe-path', /** @type {Error} */ (error).message)]);
  }
  const precondition = sha256(JSON.stringify(changes.map(c => [c.path, c.expected, c.next ? sha256(c.next) : 'absent'])));
  return { plan: {
    status: changes.length ? 'ready' : 'unchanged', gate: 'consent', harness, scope, operation, actions,
    changes: changes.map(c => ({ path: c.path, action: c.next === null ? 'delete' : c.expected === 'absent' ? 'create' : 'update' })),
    // Exact native change without exposing existing file content (§6.1 dry-run).
    native: actions.filter(a => ['create', 'replace', 'remove'].includes(a.action)).map(a => a.id === HOOK_ID
      ? { id: a.id, action: a.action, file: SETTINGS, event: 'PreToolUse', matcher: HOOK_MATCHER_VALUE, hook: desiredHook }
      : { id: a.id, action: a.action, file: `.claude/agents/${a.id.split(':').pop()}.md`,
        ...(a.action === 'remove' ? {} : { source: `integrations/harnesses/claude-code/profiles/${a.id.split('aee-')[1]}.md`,
          sha256: sha256(readFileSync(join(ROOT, `integrations/harnesses/claude-code/profiles/${a.id.split('aee-')[1]}.md`))) }) }),
    limitations, precondition, errors: [],
  }, internal: changes };
}

/**
 * Plans register/remove for explicit harness, scope and entry ids; read-only and
 * all-or-nothing. The plan lists paths and actions only, never file contents.
 * @param {Parameters<typeof buildPlan>[0]} input
 */
export const planHarnessChange = input => buildPlan(input).plan;

/**
 * Applies a planned registration change. `consent` must name the same explicit
 * harness and scope (cli-contract §3.2 consent gate); it never satisfies a refusal,
 * a replacement without explicit `replace`, or business authorization.
 * @param {Parameters<typeof buildPlan>[0] & { expected: string, consent?: { harness: string, scope: string }, faultAfter?: number }} input
 */
export function applyHarnessChange(input) {
  const { plan, internal } = buildPlan(input);
  const visible = plan;
  if (plan.status === 'unchanged') return { ...visible, status: 'unchanged' };
  if (plan.status !== 'ready') return visible;
  if (input.expected !== plan.precondition) return { ...visible, status: 'refused', errors: [diag('stale-plan', 'Native or ledger state changed since the plan; re-plan')] };
  if (!object(input.consent) || input.consent?.harness !== input.harness || input.consent?.scope !== input.scope) {
    return { ...visible, status: 'refused', errors: [diag('consent-required', 'Native registration requires consent naming the explicit harness and scope')] };
  }
  const result = runTransaction({ base: resolve(input.directory), operation: `harness-${input.operation}`, changes: /** @type {any} */ (internal), faultAfter: input.faultAfter });
  if (result.status !== 'committed') return { ...visible, ...result };
  return { ...visible, status: 'applied', transaction: result.transaction, activation: 'unknown',
    next: 'Start a new harness session and verify activation with native evidence' };
}
