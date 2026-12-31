// @ts-check
// INT-09C.6B CLI adapters for the daily-adoption domains (project, harness, config,
// rules, integration, quota, budget). They translate a dispatcher request into one
// C service call and its result into `ok`/`fail` (cli/result.mjs). Gates are enforced
// by the dispatcher before a handler runs: `confirmed`/`consent` are derived only from
// `context.gate.satisfiedBy`, never from user options. Trusted in-process service
// inputs (adapters, activity, sdkRoot, ownerAuthorized) are never set here. Children are
// tracked with `context.track(child)` only, never in process-group mode.
import { spawn } from 'node:child_process';
import { runStatusline } from '../../core/services/statusline.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, ok } from '../../cli/result.mjs';
import { boundedTimeout } from '../../core/services/child.mjs';
import { CONFIG_KEYS, inspectInstallation, validateConfig } from '../../core/services/installation.mjs';
import { discoverProject, inspectRegistrations, planConfigChange, planProjectRegistration, resolveConfiguration, HOOK_ID } from '../../core/services/project.mjs';
import { applyGlobalAdoption, applyGlobalHarness, applyProjectLifecycle, inspectGlobalHarness, planGlobalAdoption, planGlobalHarness, planGlobalUnadoption, planProjectLifecycle, readGlobalMarker, rollbackGlobalAdoption } from '../../core/services/sidecar.mjs';
// INT-09D2.2 shared resource contracts (D-owned): reused exactly, never duplicated.
import { authorizeResourcePlan, createRecoveryHandler, snapshotUnpinInput } from '../../cli/resource-contracts.mjs';
import { registerProject } from '../../core/services/project-apply.mjs';
import { HARNESS_CAPABILITIES, applyHarnessChange, listHarnesses, planHarnessChange } from '../../core/services/harness.mjs';
import { applyRuleRestore, auditRules, backupRules, diffRules, listRules, planRuleRestore, proposeRuleSection, showRule, validateRules } from '../../core/services/rules.mjs';
import { applyIntegrationChange, applyProjectRollback, listIntegrations, planIntegrationChange, planProjectRollback } from '../../core/services/integration.mjs';
import { applyPrune, applyRecovery, applyRollback, listSnapshots, planPrune, planRecovery, planRollback, setPin, setRetention } from '../../core/services/recovery.mjs';
import { applyConfigSet, applyKeyRollback, diffConfiguration, listConfigSnapshots, planConfigSet, planKeyRollback } from '../../core/services/configuration.mjs';
import { quotaStatus, readClaudeQuota, readCodexQuota, validateManualObservation } from '../../core/services/quota.mjs';
import { accountDisable, accountEnable, accountRelease, accountStatus, accountVerify } from '../../core/services/quota-account.mjs';
import { checkBudget, showBudget, validateBudget } from '../../core/services/budget.mjs';
import { isGlobalSidecar } from '../../core/services/scope.mjs';

const KIT_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STATUSLINE = path.join(KIT_ROOT, 'scripts/statusline.mjs');

/** Service error codes mapped to CLI error classes (contract §4.3). */
const CONFLICT = new Set(['lifecycle-conflict', 'harness-mismatch', 'project-sidecar', 'global-sidecar', 'scope-unverified', 'root-sidecar-invalid', 'marker-failed', 'journal-unsafe', 'not-committed', 'snapshot-incompatible', 'collision', 'drifted', 'drift', 'managed-drift', 'stale-plan', 'snapshot-modified', 'snapshot-invalid', 'version-skew',
  'duplicate', 'invalid', 'ledger-invalid', 'ledger-unknown-entry', 'config-drift', 'manifest-shape', 'manifest-json', 'manifest-entry', 'manifest-hash',
  'unmanaged', 'collision-unmanaged', 'symlink', 'unsafe-path', 'journal-invalid', 'config-json', 'config-keys', 'config-schema', 'settings-invalid']);
const UNAVAILABLE = new Set(['not-installed', 'lifecycle-refused', 'snapshot-missing', 'key-absent', 'directory-missing', 'no-history', 'missing', 'journal-missing', 'config-unavailable']);
const USAGE = new Set(['root-invalid', 'key-not-versioned', 'transaction-invalid', 'snapshot-id-invalid', 'unknown-entry', 'ids-required', 'entries-required', 'section-invalid', 'content-invalid', 'source-invalid', 'snapshot-invalid-id',
  'phase-invalid', 'path-invalid', 'retention-invalid', 'config-key', 'config-value', 'changes-empty', 'operation-unsupported', 'integration-unsupported',
  'replace-invalid', 'option-invalid', 'manual-invalid', 'manual-time', 'codex-bin-invalid', 'claude-dir-invalid', 'max-age-invalid', 'source-ambiguous', 'json-invalid']);

/**
 * Envelope data: service fields first, then `kind`/`version`; a service `version` (for
 * example the installed AEE version) is kept as `installedVersion`.
 * @param {string} kind @param {any} result
 */
function envelopeData(kind, result) {
  const { version, ...rest } = result ?? {};
  return { ...rest, ...(version !== undefined ? { installedVersion: version } : {}), kind, version: 1 };
}

/**
 * Maps a structured service result to a CLI result.
 * @param {string} kind @param {any} result @param {string[]} [okStatuses]
 */
function respond(kind, result, okStatuses = ['ok', 'valid', 'ready', 'unchanged', 'applied', 'registered', 'rolled-back', 'restored', 'created', 'updated', 'present', 'admissible', 'fresh', 'stale']) {
  const data = envelopeData(kind, result);
  if (okStatuses.includes(result.status)) return ok(data, result.warnings?.length ? { warnings: result.warnings.map(w => w.message ?? String(w)) } : {});
  const first = (result.errors ?? [])[0] ?? { code: result.status, message: `status ${result.status}` };
  const code = USAGE.has(first.code) ? 'usage' : CONFLICT.has(first.code) ? 'conflict' : UNAVAILABLE.has(first.code) ? 'unavailable'
    : result.status === 'failed' ? 'failed' : result.status === 'invalid' ? 'conflict' : 'refused';
  return fail(code, first.message ?? String(first.code), { code: first.code }, [], [], data);
}

/** Gate evidence from the dispatcher only. @param {any} context */
const gateSatisfied = context => context.gate?.satisfiedBy === 'yes' || context.gate?.satisfiedBy === 'prompt';
/** @param {any} context */
const exec = (context, fallbackMs) => ({ signal: context.signal, onSpawn: child => context.track(child), timeoutMs: boundedTimeout(context.deadline, fallbackMs) });
/** @param {string} cwd @param {string} file */
const resolveFile = (cwd, file) => path.resolve(cwd, file);
/** Single explicit harness from a repeatable option. @param {any} request */
const oneHarness = request => (Array.isArray(request.options.harness) ? (request.options.harness.length === 1 ? request.options.harness[0] : null) : request.options.harness ?? null);
const renderJson = data => `${JSON.stringify(data, null, 2)}\n`;

/** Unsupported option for this canonical form: exit 5 with the legacy form as next. @param {string} what @param {string} legacy */
const unsupported = (what, legacy) => fail('unavailable', `${what} is not supported by this canonical command in this version; nothing was executed`, {},
  [{ command: `aee ${legacy}`, reason: 'Existing legacy form (compatibility facade)' }]);

/**
 * INT-09C.6D1 registration options. `--adopt` records ownership of a compatible manual
 * entry (ledger only). `--replace-existing` names the unowned entry's fingerprint as
 * observed now; the transaction re-verifies it under its lock and backs up the replaced
 * bytes. Neither is implied by `--yes`.
 * @param {any} request @param {any} context @param {string} id @param {'register'|'remove'} operation
 */
export function registrationOptions(request, context, id, operation) {
  if (operation !== 'register') return {};
  const adopt = request.options.adopt === true;
  if (request.options['replace-existing'] !== true) return { adopt };
  const entry = inspectRegistrations({ directory: context.cwd }).entries.find(e => e.id === id);
  return { adopt, replace: entry?.status === 'collision' && entry.fingerprint ? { [id]: entry.fingerprint } : {} };
}

/** Hook entry names accepted on the command line. @param {string} entry */
const hookId = entry => (entry === 'mission-admission' || entry === HOOK_ID ? HOOK_ID : entry);

/** Parses a `config set` value: JSON literal when valid (true/false/numbers), else the raw string. @param {string} raw */
function parseValue(raw) {
  try { return JSON.parse(raw); } catch { return raw; }
}

/**
 * Runs one status line action: in process for non-interactive actions, or the interactive menu as a
 * tracked child with the terminal (Node status line service, INT-09E.3.2). Returns its JSON output or a failure.
 * @param {any} context @param {string[]} args @param {boolean} [inherit]
 */
function legacyQuota(context, args, inherit = false) {
  // INT-09E.3.2: status line configuration runs in Node (core/services/statusline.mjs); no python3.
  return new Promise(resolve => {
    if (context.signal.aborted) return resolve({ error: fail('interrupted', 'cancelled before start') });
    if (inherit) {
      // The interactive menu needs the terminal: same entry, tracked child, inherited stdio.
      const child = spawn(process.execPath, [STATUSLINE, ...args], { cwd: context.cwd, stdio: 'inherit', shell: false });
      context.track(child);
      child.on('error', () => resolve({ error: fail('unavailable', 'the status line menu could not start') }));
      child.on('exit', code => resolve(code === 0 ? { output: null } : { error: fail('failed', `status line menu exited ${code}`) }));
      return;
    }
    // Non-interactive actions are synchronous local reads/writes: in process, no child.
    const run = runStatusline(args, { cwd: context.cwd, stdinFd: -1 });
    if (run.code !== 0) {
      const line = run.stderr.trim().split('\n').pop()?.replace(/^ERROR: /, '') || 'status line service failed';
      // INT-09E.6.1 (E-14): a concurrent or owner change of the native settings is a conflict (exit 4, cli-contract
      // §4.3 "conflict or integrity failure"); consent, custom entries and symbolic links stay refusals (exit 3).
      const code = /changed during configuration|changed since AEE enabled it/i.test(line) ? 'conflict'
        : /consent|replace-existing|custom|symbolic|refused|conflict/i.test(line) ? 'refused' : 'failed';
      return resolve({ error: fail(code, line) });
    }
    try { resolve({ output: JSON.parse(run.stdout) }); } catch { resolve({ error: fail('failed', 'unexpected status line service output') }); }
  });
}

/**
 * @param {{ home: string, env: Record<string, string|undefined> }} deps explicit, allowlisted inputs
 */
export function createDailyHandlers({ home, env }) {
  const claudeDir = () => env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  /** Claude configuration root for status line commands: --root/--claude-dir, else the default. @param {any} context */
  const statuslineRoot = context => (context.root ? (context.root.real ?? context.root.path) : claudeDir());
  const statuslineArgs = (request, context, action) => [action, '--claude-dir', statuslineRoot(context),
    ...(request.options.node ? ['--node', request.options.node] : []),
    ...(request.options['replace-existing'] && ['preview', 'enable'].includes(action) ? ['--replace-existing'] : []),
    ...(request.options['max-age-seconds'] && action === 'status' ? ['--max-age-seconds', String(request.options['max-age-seconds'])] : [])];
  const claudeOnly = request => { const h = oneHarness(request); return h === null || h === 'claude-code' ? null : fail('refused', 'The quota status line exists for Claude Code only'); };
  /** Scope/root resolution shared by rules and hook commands. @param {any} request @param {any} context */
  const projectScope = (request, context) => {
    const scope = request.options.scope ?? 'project';
    if (scope === 'global' || context.root) return { error: fail('refused', 'Global scope is not supported for this command in this version (project and local only)', { code: 'scope-unsupported' }) };
    return { scope };
  };

  /** @type {Record<string, { run: Function, render?: Function, ownsDeadline?: boolean }>} */
  const table = {
    'project.status': { run: (_r, c) => ok(envelopeData('aee.project.status', discoverProject({ directory: c.cwd }))), render: renderJson },
    'project.validate': {
      run: (_r, c) => {
        const i = inspectInstallation(path.join(c.cwd, '.aee'));
        if (i.status === 'installed' && !i.drifted.length) return ok(envelopeData('aee.project.validate', i));
        const code = i.status === 'absent' ? 'not-installed' : i.drifted.length ? 'managed-drift' : (i.errors[0]?.code ?? 'invalid');
        return respond('aee.project.validate', { ...i, status: 'invalid', errors: [{ code, message: i.errors[0]?.message ?? (i.drifted.length ? 'Managed files changed: ' + i.drifted.join(', ') : 'No AEE installation') }] });
      },
      render: renderJson,
    },
    'project.init': {
      run: async (request, context) => {
        if (request.options.config || request.options['migrate-from']) return unsupported('--config/--migrate-from', 'install --project DIR --config FILE');
        const plan = planProjectRegistration({ directory: context.cwd, isGlobal: isGlobalSidecar });
        if (!context.dryRun && plan.status === 'registered') return respond('aee.project.init', { ...plan, status: 'unchanged' });
        if (context.dryRun || plan.status !== 'ready') return respond('aee.project.init', { ...plan, dryRun: context.dryRun }, ['ready', 'registered']);
        return respond('aee.project.init', await registerProject({ directory: context.cwd, expected: plan.precondition, confirmed: gateSatisfied(context), ...exec(context, 60000) }));
      },
      render: renderJson,
    },
    'project.rollback': {
      run: async (_r, context) => {
        const plan = await planProjectRollback({ directory: context.cwd, ...exec(context, 60000) });
        if (context.dryRun || plan.status !== 'ready') return respond('aee.project.rollback', { ...plan, dryRun: context.dryRun });
        return respond('aee.project.rollback', await applyProjectRollback({ directory: context.cwd, expected: plan.precondition, confirmed: gateSatisfied(context), ...exec(context, 60000) }));
      },
      render: renderJson,
    },
    // INT-09C.6D1: rc.1 project and global sidecar lifecycle.
    'project.update': {
      run: async (request, context) => {
        const configFile = request.options.config ? path.resolve(context.cwd, request.options.config) : undefined;
        const input = { directory: context.cwd, operation: /** @type {'update'} */ ('update'), configFile, exec: exec(context, 60000) };
        const plan = await planProjectLifecycle(input);
        if (context.dryRun || plan.status !== 'ready') return respond('aee.project.update', { ...plan, dryRun: context.dryRun });
        return respond('aee.project.update', await applyProjectLifecycle({ ...input, expected: plan.precondition, confirmed: gateSatisfied(context) }), ['updated']);
      },
      render: renderJson,
    },
    'project.remove': {
      run: async (_request, context) => {
        const input = { directory: context.cwd, operation: /** @type {'remove'} */ ('remove'), exec: exec(context, 60000) };
        const plan = await planProjectLifecycle(input);
        if (context.dryRun || plan.status !== 'ready') return respond('aee.project.remove', { ...plan, dryRun: context.dryRun });
        return respond('aee.project.remove', await applyProjectLifecycle({ ...input, expected: plan.precondition, confirmed: gateSatisfied(context) }), ['removed']);
      },
      render: renderJson,
    },
    'harness.list': { run: (_r, c) => ok({ kind: 'aee.harness.list', version: 1, capabilities: HARNESS_CAPABILITIES, ...listHarnesses({ directory: c.cwd }) }), render: renderJson },
    'harness.hook.list': {
      run: (request, context) => {
        const s = projectScope(request, context);
        if (s.error) return s.error;
        const listed = listHarnesses({ directory: context.cwd });
        const harness = oneHarness(request);
        return ok({ kind: 'aee.harness.hook.list', version: 1, scope: s.scope, harnesses: listed.harnesses.filter(h => !harness || h.harness === harness)
          .map(h => ({ harness: h.harness, supported: h.supported, limitations: h.limitations, hooks: h.entries.filter(e => e.kind === 'hook') })), diagnostics: listed.diagnostics });
      },
      render: renderJson,
    },
    'harness.hook.show': {
      run: (request, context) => {
        const s = projectScope(request, context);
        if (s.error) return s.error;
        const id = hookId(request.arguments.entry);
        const entry = listHarnesses({ directory: context.cwd }).harnesses.flatMap(h => h.entries).find(e => e.id === id && e.kind === 'hook');
        return entry ? ok({ kind: 'aee.harness.hook.show', version: 1, entry }) : fail('usage', `Unknown hook entry; supported: mission-admission`);
      },
      render: renderJson,
    },
  };

  for (const operation of ['register', 'remove']) {
    table[`harness.hook.${operation}`] = {
      run: (request, context) => {
        const s = projectScope(request, context);
        if (s.error) return s.error;
        const id = hookId(request.arguments.entry);
        const input = { directory: context.cwd, harness: oneHarness(request) ?? '', scope: s.scope, operation, ids: [id], ...registrationOptions(request, context, id, operation) };
        const plan = planHarnessChange(/** @type {any} */ (input));
        if (context.dryRun || plan.status !== 'ready') return respond(`aee.harness.hook.${operation}`, { ...plan, dryRun: context.dryRun });
        const consent = gateSatisfied(context) ? { harness: input.harness, scope: input.scope } : undefined;
        return respond(`aee.harness.hook.${operation}`, applyHarnessChange(/** @type {any} */ ({ ...input, expected: plan.precondition, consent })));
      },
      render: renderJson,
    };
  }

  Object.assign(table, {
    'rules.list': {
      run: (request, context) => {
        const harness = oneHarness(request);
        if (context.root && !harness) return fail('usage', '--root reads one harness root; pass exactly one --harness');
        const roots = context.root ? [{ harness, root: context.root.real ?? context.root.path }] : [];
        const listed = listRules({ directory: context.cwd, harnessRoots: /** @type {any} */ (roots) });
        const scope = request.options.scope;
        return respond('aee.rules.list', { ...listed, sources: listed.sources.filter(x => (!scope || scope === 'effective' || x.scope === scope) && (!harness || x.harness === harness)) });
      },
      render: renderJson,
    },
    'rules.show': { run: (request, context) => respond('aee.rules.show', showRule({ directory: context.cwd, id: request.arguments.source })), render: renderJson },
    'rules.validate': { run: (_r, c) => respond('aee.rules.validate', validateRules({ directory: c.cwd }), ['ok']), render: renderJson },
    'rules.audit': { run: (_r, c) => respond('aee.rules.audit', auditRules({ directory: c.cwd }), ['ok', 'fail']), render: renderJson },
    'rules.diff': {
      run: (request, context) => projectScope(request, context).error ?? respond('aee.rules.diff', diffRules({ directory: context.cwd, snapshot: request.arguments.snapshot }), ['ok']),
      render: renderJson,
    },
    'rules.propose': {
      run: (request, context) => {
        const s = projectScope(request, context);
        if (s.error) return s.error;
        if (request.options.output) return fail('usage', 'Proposals are written under .aee/rules/proposals; --output is not supported');
        if (!request.options.file) return fail('usage', 'rules propose requires --file FILE with the section content');
        let content;
        try { content = readFileSync(resolveFile(context.cwd, request.options.file), 'utf8'); } catch { return fail('usage', 'Content file is unreadable'); }
        return respond('aee.rules.propose', proposeRuleSection({ directory: context.cwd, id: request.arguments.source, section: request.arguments.section, content, dryRun: context.dryRun }), ['proposed', 'ready', 'unchanged']);
      },
      render: renderJson,
    },
    'rules.backup': {
      run: (request, context) => {
        const s = projectScope(request, context);
        if (s.error) return s.error;
        // A snapshot always covers the project and local sources together.
        if (s.scope !== 'project') return fail('usage', 'rules backup snapshots project and local sources together; use --scope project');
        if (context.dryRun) return ok({ kind: 'aee.rules.backup', version: 1, dryRun: true, sources: listRules({ directory: context.cwd }).sources.map(x => ({ id: x.id, path: x.path, status: x.status })) });
        return respond('aee.rules.backup', backupRules({ directory: context.cwd }));
      },
      render: renderJson,
    },
    'rules.restore': {
      run: (request, context) => {
        const s = projectScope(request, context);
        if (s.error) return s.error;
        const plan = planRuleRestore({ directory: context.cwd, snapshot: request.arguments.snapshot });
        if (context.dryRun || plan.status !== 'ready') return respond('aee.rules.restore', { ...plan, dryRun: context.dryRun });
        return respond('aee.rules.restore', applyRuleRestore({ directory: context.cwd, snapshot: request.arguments.snapshot, expected: plan.precondition, confirmed: gateSatisfied(context) }));
      },
      render: renderJson,
    },
    'config.show': {
      run: (_r, context) => {
        const resolved = resolveConfiguration({ directory: context.cwd });
        const snapshots = listSnapshots({ directory: context.cwd });
        return respond('aee.config.show', { ...resolved, retention: /** @type {any} */ (snapshots).retention ?? null }, ['ok', 'drifted']);
      },
      render: renderJson,
    },
    'config.get': {
      run: (request, context) => {
        const key = request.arguments.key;
        if (key === 'retention.keep') {
          const r = /** @type {any} */ (listSnapshots({ directory: context.cwd }));
          if (!r.retention) return respond('aee.config.get', { status: 'invalid', errors: r.errors?.length ? r.errors : [{ code: 'not-installed', message: 'No installed project' }] });
          return ok({ kind: 'aee.config.get', version: 1, key, value: r.retention.keep, source: r.retention.configured ? 'retention.json' : 'default' });
        }
        if (!CONFIG_KEYS.includes(key) || key === 'schemaVersion') return fail('usage', `Unknown configuration key: ${key}`);
        const resolved = resolveConfiguration({ directory: context.cwd });
        if (!resolved.effective) return respond('aee.config.get', resolved);
        return ok({ kind: 'aee.config.get', version: 1, key, ...resolved.effective[key] });
      },
      render: data => `${JSON.stringify(data.value)}\n`,
    },
    'config.validate': {
      run: (_r, context) => {
        const i = inspectInstallation(path.join(context.cwd, '.aee'));
        if (i.status !== 'installed') return respond('aee.config.validate', { status: 'invalid', errors: i.errors.length ? i.errors : [{ code: 'not-installed', message: 'No installed project' }] });
        const errors = [...validateConfig(i.config), ...(i.drifted.includes('config.json') ? [{ code: 'config-drift', message: 'config.json differs from its managed hash' }] : [])];
        return respond('aee.config.validate', { status: errors.length ? 'invalid' : 'valid', errors });
      },
      render: renderJson,
    },
    'config.set': {
      run: async (request, context) => {
        const { key, value } = request.arguments;
        if (key === 'retention.keep') {
          const keep = Number(value);
          if (!Number.isInteger(keep) || keep < 1 || keep > 100) return fail('usage', 'retention.keep must be an integer from 1 to 100');
          if (context.dryRun) {
            const r = /** @type {any} */ (listSnapshots({ directory: context.cwd }));
            return ok({ kind: 'aee.config.set', version: 1, dryRun: true, key, before: r.retention?.keep ?? null, after: keep });
          }
          return respond('aee.config.set', setRetention({ directory: context.cwd, keep, confirmed: gateSatisfied(context) }));
        }
        // INT-09C.6D2: applied through the shared rc.1 configuration writer (history kept).
        const changes = { [key]: parseValue(value) };
        const plan = planConfigSet({ directory: context.cwd, changes });
        if (context.dryRun || plan.status !== 'ready') return respond('aee.config.set', { ...plan, dryRun: context.dryRun });
        return respond('aee.config.set', await applyConfigSet({ directory: context.cwd, changes, expected: /** @type {string} */ (/** @type {any} */ (plan).precondition), confirmed: gateSatisfied(context), exec: exec(context, 60000) }));
      },
      render: renderJson,
    },
    'config.diff': { run: (_r, context) => respond('aee.config.diff', diffConfiguration({ directory: context.cwd }), ['ok', 'drifted']), render: renderJson },
    'config.rollback': {
      run: async (request, context) => {
        const { to, key, expected } = request.options;
        if (!to) return fail('usage', 'config rollback requires --to ID');
        if (key !== undefined) {
          // AEE configuration key rollback: never combined with native resource selection or an external root.
          if (request.options.harness !== undefined || request.options.scope !== undefined || request.options.root !== undefined) {
            return fail('usage', '--key selects AEE configuration and cannot be combined with --harness, --scope or --root', { code: 'key-native-combination' });
          }
          const plan = planKeyRollback({ directory: context.cwd, key, to });
          if (plan.status === 'ready' && expected !== undefined && expected !== /** @type {any} */ (plan).precondition) {
            return fail('conflict', 'Expected state does not match the current plan', { code: 'stale-plan' });
          }
          if (context.dryRun || plan.status !== 'ready') return respond('aee.config.rollback', { ...plan, dryRun: context.dryRun });
          return respond('aee.config.rollback', await applyKeyRollback({ directory: context.cwd, key, to, expected: /** @type {any} */ (plan).precondition, confirmed: gateSatisfied(context), exec: exec(context, 60000) }));
        }
        if (/^snapshot-/.test(to)) {
          return fail('refused', 'Whole lifecycle snapshots roll back only to the previous one', { code: 'use-project-rollback' }, [{ command: 'aee project rollback', reason: 'rc.1 whole-sidecar rollback to the previous snapshot' }]);
        }
        // The service refuses a global sidecar (global-scope.json) before building any plan.
        const plan = planRollback({ directory: context.cwd, transaction: to });
        if (plan.status !== 'ready') return respond('aee.config.rollback', { ...plan, dryRun: context.dryRun });
        // INT-09D2.2: every ready plan is authorized by the shared contract (expected state,
        // confirmation, exact native consent for claude-code project files). Never from the gate alone.
        const flags = await authorizeResourcePlan(request, context, plan);
        if (context.dryRun) return respond('aee.config.rollback', { ...plan, dryRun: true });
        return respond('aee.config.rollback', applyRollback({ directory: context.cwd, transaction: to, ...flags }), ['rolled-back']);
      },
      render: renderJson,
    },
    'config.snapshots.list': { run: (_r, context) => respond('aee.config.snapshots.list', listConfigSnapshots({ directory: context.cwd }), ['ok', 'invalid']), render: renderJson },
    'config.snapshots.pin': {
      run: (request, context) => {
        if (context.dryRun) {
          if (readGlobalMarker(path.join(context.cwd, '.aee')) !== null) return fail('conflict', 'This is a global harness sidecar; project snapshots are not changed in it', { code: 'global-sidecar' });
          const listed = /** @type {any} */ (listSnapshots({ directory: context.cwd }));
          const known = (listed.snapshots ?? []).some(t => t.id === request.arguments.id);
          if (!known) return fail('usage', 'Unknown transaction snapshot', { code: 'transaction-invalid' });
          return ok(envelopeData('aee.config.snapshots.pin', { status: 'dry-run', dryRun: true, transaction: request.arguments.id }));
        }
        return respond('aee.config.snapshots.pin', setPin({ directory: context.cwd, transaction: request.arguments.id, pinned: true, confirmed: gateSatisfied(context) }), ['pinned', 'unchanged']);
      },
      render: renderJson,
    },
    // INT-09D2.2: one exact protected AEE project snapshot. Unpin removes the pin only;
    // unreadable, incomplete, evidence and recovery snapshots stay protected.
    'config.snapshots.unpin': {
      run: (request, context) => {
        const input = snapshotUnpinInput(request, context);
        if (context.dryRun) {
          // Read-only: the existing listing validates and displays the exact resource; setPin is never called.
          if (readGlobalMarker(path.join(context.cwd, '.aee')) !== null) return fail('conflict', 'This is a global harness sidecar; project snapshots are not changed in it', { code: 'global-sidecar' });
          const listed = /** @type {any} */ (listSnapshots({ directory: context.cwd }));
          if (listed.status === 'refused') return respond('aee.config.snapshots.unpin', { ...listed, dryRun: true });
          const entry = (listed.snapshots ?? []).find(t => t.id === input.transaction);
          if (!entry) return fail('usage', 'Unknown transaction snapshot', { code: 'transaction-invalid' });
          const pinned = entry.reasons.includes('pinned');
          const remaining = entry.reasons.filter(r => r !== 'pinned');
          return ok(envelopeData('aee.config.snapshots.unpin', { status: pinned ? 'dry-run' : 'unchanged', dryRun: true, transaction: entry.id, pinned,
            protectedAfter: remaining.length > 0, reasonsAfter: remaining }));
        }
        return respond('aee.config.snapshots.unpin', setPin(/** @type {any} */ (input)), ['unpinned', 'unchanged']);
      },
      render: renderJson,
    },
    // INT-09D2.2 recovery adapter, statically bound to the existing C recovery service.
    'project.recover': createRecoveryHandler({ planRecovery, applyRecovery }),
    'config.snapshots.prune': {
      run: (_request, context) => {
        const plan = planPrune({ directory: context.cwd });
        if (context.dryRun || plan.status !== 'ready') return respond('aee.config.snapshots.prune', { ...plan, dryRun: context.dryRun });
        return respond('aee.config.snapshots.prune', applyPrune({ directory: context.cwd, expected: /** @type {string} */ (plan.precondition), confirmed: gateSatisfied(context) }), ['pruned']);
      },
      render: renderJson,
    },
    'integration.list': { run: (_r, c) => respond('aee.integration.list', listIntegrations({ directory: c.cwd }), ['ok', 'absent', 'uninstalled']), render: renderJson },
    'integration.status': { run: (_r, c) => respond('aee.integration.status', listIntegrations({ directory: c.cwd }), ['ok', 'absent', 'uninstalled']), render: renderJson },
  });

  for (const operation of ['prepare', 'enable', 'disable']) {
    table[`integration.${operation}`] = {
      run: async (request, context) => {
        const input = { directory: context.cwd, operation, name: request.arguments[operation === 'prepare' ? 'selection' : 'name'], experimental: request.options.experimental === true };
        const plan = planIntegrationChange(input);
        if (context.dryRun || plan.status !== 'ready') return respond(`aee.integration.${operation}`, { ...plan, dryRun: context.dryRun });
        return respond(`aee.integration.${operation}`, await applyIntegrationChange({ ...input, expected: plan.precondition, confirmed: gateSatisfied(context), ...exec(context, 60000) }));
      },
      render: renderJson,
    };
  }

  Object.assign(table, {
    'quota.status': { run: () => ok(envelopeData('aee.quota.status', quotaStatus({ claudeDir: claudeDir() }))), render: renderJson },
    // INT-09Z-Q.6 C4: local account registry (read-only status/verify; enable, disable and release behind the confirmation gate, --yes).
    'quota.account.status': { run: async () => respond('aee.quota.account.status', await accountStatus()), render: renderJson },
    'quota.account.verify': { run: async request => respond('aee.quota.account.verify', await accountVerify({ provider: request.options.provider, key: request.options['registry-key'] })), render: renderJson },
    'quota.account.enable': {
      run: async (request, context) => respond('aee.quota.account.enable', await accountEnable({ provider: request.options.provider, alias: request.options.alias ?? 'default',
        lockWaitMs: request.options['lock-wait-ms'], dryRun: context.dryRun || !gateSatisfied(context) })),
      render: renderJson,
    },
    'quota.account.disable': { run: async (request, context) => respond('aee.quota.account.disable', await accountDisable({ dryRun: context.dryRun || !gateSatisfied(context) })), render: renderJson },
    'quota.account.release': {
      run: async (request, context) => respond('aee.quota.account.release', await accountRelease({ provider: request.options.provider, key: request.options['registry-key'], mission: request.options.mission,
        reason: request.options.reason, missingPointer: request.options['missing-pointer'] === true, dryRun: context.dryRun || !gateSatisfied(context) })),
      render: renderJson,
    },
    'quota.read': {
      run: async (request, context) => {
        if (request.options['prefer-manual']) return unsupported('--prefer-manual', 'quota prefer-manual --file FILE -- codex|claude');
        const harness = oneHarness(request) ?? 'claude-code';
        let r;
        if (harness === 'codex') {
          const bin = request.options['codex-bin'];
          if (!bin) return fail('usage', 'quota read --harness codex requires an explicit absolute --codex-bin');
          r = await readCodexQuota({ codexBin: bin, timeoutMs: boundedTimeout(context.deadline, 30000), onSpawn: child => context.track(child) });
        } else {
          const store = request.options.store ? resolveFile(context.cwd, request.options.store) : undefined;
          r = readClaudeQuota({ ...(store ? { store } : { claudeDir: claudeDir() }), ...(request.options['max-age-seconds'] ? { maxAgeSeconds: request.options['max-age-seconds'] } : {}) });
        }
        // Observations that are missing or unavailable are not errors of the command input.
        if (['fresh', 'stale'].includes(r.status)) return ok(envelopeData('aee.quota.read', r));
        if (r.status === 'missing' || r.status === 'unavailable') return fail('unavailable', r.errors?.[0]?.message ?? 'No quota observation available', { code: r.status }, [], [], envelopeData('aee.quota.read', r));
        return respond('aee.quota.read', r);
      },
      render: renderJson,
    },
    'quota.record': {
      run: (request, context) => {
        if (!request.options.file) return fail('usage', 'quota record requires --file FILE');
        let value;
        try { value = JSON.parse(readFileSync(resolveFile(context.cwd, request.options.file), 'utf8')); } catch { return fail('usage', 'Manual observation file is unreadable or not JSON'); }
        return respond('aee.quota.record', validateManualObservation({ value }));
      },
      render: renderJson,
    },
    'budget.show': { run: (r, c) => (r.options.budget ? respond('aee.budget.show', showBudget({ file: resolveFile(c.cwd, r.options.budget) })) : fail('usage', 'budget show requires --budget FILE')), render: renderJson },
    'budget.validate': { run: (r, c) => (r.options.budget ? respond('aee.budget.validate', validateBudget({ file: resolveFile(c.cwd, r.options.budget) })) : fail('usage', 'budget validate requires --budget FILE')), render: renderJson },
    'budget.check': {
      run: (request, context) => {
        if (!request.options.budget || !request.options.phase) return fail('usage', 'budget check requires --budget FILE and --phase PHASE');
        const r = checkBudget({ phase: request.options.phase, budgetFile: resolveFile(context.cwd, request.options.budget), claudeDir: claudeDir(), directory: context.cwd });
        if (r.status === 'refused') return fail('refused', 'Dry admission check does not admit this phase', { code: 'budget-refused', reasons: r.decision.reasons }, [], [], envelopeData('aee.budget.check', r));
        return respond('aee.budget.check', r);
      },
      render: renderJson,
    },
  });

  for (const action of ['status', 'validate']) {
    table[`harness.${action}`] = {
      run: (request, context) => {
        if (!context.root) return fail('usage', `harness ${action} requires an explicit --root`);
        const r = inspectGlobalHarness({ harness: request.arguments.harness, root: context.root.real ?? context.root.path });
        if (action === 'status') return respond('aee.harness.status', r, ['installed', 'absent', 'uninstalled']);
        return respond('aee.harness.validate', r.status === 'installed' && !r.drifted.length ? r : { ...r, status: 'invalid',
          errors: r.errors.length ? r.errors : [{ code: r.drifted.length ? 'managed-drift' : 'not-installed', message: r.drifted.length ? 'Managed files changed: ' + r.drifted.join(', ') : 'No sidecar for this harness under the root' }] }, ['installed']);
      },
      render: renderJson,
    };
  }
  for (const operation of ['install', 'update', 'rollback', 'remove']) {
    table[`harness.${operation}`] = {
      run: async (request, context) => {
        if (!context.root) return fail('usage', `harness ${operation} requires an explicit --root`);
        const root = context.root.real ?? context.root.path;
        const input = { operation: /** @type {any} */ (operation), harness: request.arguments.harness, root,
          ...(request.options.config ? { configFile: path.resolve(context.cwd, request.options.config) } : {}),
          ...(request.options['migrate-from'] ? { migrateFrom: path.resolve(context.cwd, request.options['migrate-from']) } : {}), exec: exec(context, 60000) };
        const plan = await planGlobalHarness(input);
        if (context.dryRun || plan.status !== 'ready') return respond(`aee.harness.${operation}`, { ...plan, dryRun: context.dryRun });
        const consent = gateSatisfied(context) ? { harness: input.harness, root } : undefined;
        return respond(`aee.harness.${operation}`, await applyGlobalHarness({ ...input, expected: plan.precondition, consent }));
      },
      render: renderJson,
    };
  }
  // INT-09Z-FIN-P2b (Z-24): adoption of a legacy global sidecar (marker only) and its exact rollback; consent-gated.
  table['harness.adopt'] = {
    run: (request, context) => {
      if (!context.root) return fail('usage', 'harness adopt requires an explicit --root');
      const input = { harness: request.arguments.harness, root: context.root.real ?? context.root.path };
      const plan = planGlobalAdoption(input);
      if (context.dryRun || plan.status !== 'ready') return respond('aee.harness.adopt', { ...plan, dryRun: context.dryRun }, ['ready']);
      const consent = gateSatisfied(context) ? { harness: input.harness, root: plan.root } : undefined;
      return respond('aee.harness.adopt', applyGlobalAdoption({ ...input, expected: plan.precondition, consent }), ['applied']);
    },
    render: renderJson,
  };
  table['harness.unadopt'] = {
    run: (request, context) => {
      if (!context.root) return fail('usage', 'harness unadopt requires an explicit --root');
      const harness = request.arguments.harness; const root = context.root.real ?? context.root.path;
      const plan = planGlobalUnadoption({ harness, root });
      if (context.dryRun || plan.status !== 'ready') return respond('aee.harness.unadopt', { ...plan, dryRun: context.dryRun }, ['ready']);
      const consent = gateSatisfied(context) ? { harness, root } : undefined;
      return respond('aee.harness.unadopt', rollbackGlobalAdoption({ harness, root, consent }), ['rolled-back']);
    },
    render: renderJson,
  };
  for (const action of ['status', 'preview', 'enable', 'disable', 'decline']) {
    table[`quota.statusline.${action}`] = {
      run: async (request, context) => {
        const wrong = claudeOnly(request);
        if (wrong) return wrong;
        // Dry run never writes: enable → the legacy preview; disable/decline → status.
        const effective = context.dryRun ? (action === 'enable' ? 'preview' : action === 'preview' ? 'preview' : 'status') : action;
        const args = [...statuslineArgs(request, context, effective), ...(['enable', 'disable', 'decline'].includes(effective) && gateSatisfied(context) ? ['--yes'] : [])];
        const r = await legacyQuota(context, args);
        return r.error ?? ok({ kind: `aee.quota.statusline.${action}`, version: 1, dryRun: context.dryRun, result: r.output });
      },
      render: renderJson,
    };
  }
  table['quota.statusline.configure'] = {
    // Owner decision (option A): explicit target and --yes (consent gate, enforced by the
    // dispatcher) before the TTY-only status line menu (Node, scripts/statusline.mjs) opens.
    run: async (request, context) => {
      const wrong = claudeOnly(request);
      if (wrong) return wrong;
      // Dry run: the read-only status the menu would start from; nothing opens or writes.
      if (context.dryRun) {
        const r = await legacyQuota(context, statuslineArgs(request, context, 'status'));
        return r.error ?? ok({ kind: 'aee.quota.statusline.configure', version: 1, dryRun: true, result: r.output });
      }
      if (!context.output.interactive) return fail('refused', 'quota statusline configure requires an interactive terminal', { code: 'tty-required' });
      if (context.gate?.satisfiedBy !== 'yes') return fail('refused', 'quota statusline configure requires --yes with an explicit target', { code: 'consent-required' });
      const r = await legacyQuota(context, ['--interactive', '--claude-dir', statuslineRoot(context), ...(request.options.node ? ['--node', request.options.node] : []),
        ...(request.options['replace-existing'] ? ['--replace-existing'] : [])], true);
      return r.error ?? ok({ kind: 'aee.quota.statusline.configure', version: 1, completed: true });
    },
  };
  return table;
}
