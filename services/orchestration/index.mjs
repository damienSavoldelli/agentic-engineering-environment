// @ts-check
// INT-09C.6C CLI adapters for the agent, workflow and mission domains. Each handler
// calls one existing INT-09C service (core/services/agent|workflow|mission|harness) and
// maps its result to `ok`/`fail`. Gates stay with the dispatcher; consent is derived only
// from `context.gate.satisfiedBy`. Trusted in-process inputs (adapters, activity, sdkRoot,
// ownerAuthorized) are never set here. Snapshot acquisition children are registered with
// `context.track(child)` only, never in process-group mode. INT-09C.6D3 wires `workflow
// run` and `mission freeze` on the INT-09D2.1 execution contract (signal, earliest
// deadline, handler-reported evidence through `context.reportExecution`); `mission hook`
// stays the native argv entry point (see cli-contract §9).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fail, ok } from '../../cli/result.mjs';
import { listAgents, showAgent, validateAgents, ROLES } from '../../core/services/agent.mjs';
import { applyHarnessChange, listHarnesses, planHarnessChange } from '../../core/services/harness.mjs';
import { missionAdmit, missionBegin, missionClose, missionFreeze, missionGate, missionRenew, missionStatus } from '../../core/services/mission.mjs';
import { planDelegation, prepareWorkflow, releaseQuarantine, inspectQuarantine, rebindQuarantine, runWorkflow, sanitize, showWorkflow, validateWorkflow } from '../../core/services/workflow.mjs';
import { boundedTimeout } from '../../core/services/child.mjs';
import { inspectGeneration, exportProjectGeneration, publishProjectReceipt, maintainProjectGeneration } from '../../core/services/generation.mjs';
import { registrationOptions } from '../adoption/index.mjs';
import { checkBudget, validateBudget } from '../../core/services/budget.mjs';
import { renderTelemetryReport, telemetryReport, telemetryStatus, telemetryDeclare } from '../../core/services/telemetry.mjs';

const renderJson = data => `${JSON.stringify(data, null, 2)}\n`;
const USAGE = new Set(['delegation-invalid', 'context-invalid', 'input-path-invalid', 'input-json', 'harness-invalid', 'role-unknown', 'plan-path-invalid', 'plan-json', 'plan-invalid', 'unknown-entry', 'ids-required', 'phase-invalid', 'path-invalid', 'cwd-invalid']);
const CONFLICT = new Set(['input-unsafe', 'global-sidecar', 'plan-unsafe', 'collision', 'drifted', 'duplicate', 'invalid', 'stale-plan', 'decisions-invalid', 'mission-invalid', 'mission-unsafe', 'policy-invalid']);
const UNAVAILABLE = new Set(['input-unreadable', 'plan-missing', 'plan-unreadable', 'not-installed', 'missing', 'mission-failed']);

/** Service fields first, then `kind`/`version`. @param {string} kind @param {any} result */
function envelopeData(kind, result) {
  const { version, ...rest } = result ?? {};
  return { ...rest, ...(version !== undefined ? { serviceVersion: version } : {}), kind, version: 1 };
}

/** @param {string} kind @param {any} result @param {string[]} okStatuses */
function respond(kind, result, okStatuses) {
  const data = envelopeData(kind, result);
  if (okStatuses.includes(result.status)) return ok(data);
  const first = (result.errors ?? [])[0] ?? { code: result.status, message: `status ${result.status}` };
  const code = USAGE.has(first.code) ? 'usage' : CONFLICT.has(first.code) ? 'conflict' : UNAVAILABLE.has(first.code) ? 'unavailable'
    : result.status === 'failed' ? 'failed' : 'refused';
  return fail(code, first.message ?? String(first.code), { code: first.code }, [], [], data);
}

const gateSatisfied = context => context.gate?.satisfiedBy === 'yes' || context.gate?.satisfiedBy === 'prompt';
const oneHarness = request => (Array.isArray(request.options.harness) ? (request.options.harness.length === 1 ? request.options.harness[0] : null) : request.options.harness ?? null);
/** Role from `validator` or `aee-validator`. @param {string} value */
const roleOf = value => (typeof value === 'string' ? value.replace(/^aee-/, '') : value);
const profileId = value => `claude-code:agent-profile:aee-${roleOf(value)}`;
/** Mission directory: explicit `--dir`, resolved against -C. @param {any} request @param {any} context */
const missionDir = (request, context) => (request.options.dir ? path.resolve(context.cwd, request.options.dir) : null);
/** Tracked child execution for snapshot acquisition, bounded by the CLI deadline. @param {any} context */
const exec = (context, fallbackMs = 30000) => ({ signal: context.signal, onSpawn: child => context.track(child), timeoutMs: boundedTimeout(context.deadline, fallbackMs) });
/** Handler-reported evidence (INT-09D2.1): validated and merged by the dispatcher's transitionEvidence. @param {any} context @param {any} evidence */
const report = (context, evidence) => { if (typeof context.reportExecution === 'function') context.reportExecution(evidence); };

/** Workflow run outcome → CLI class; only a verified completion succeeds. @param {any} result */
function runResult(result) {
  const data = envelopeData('aee.workflow.run', result);
  if (result.status === 'completed') return ok(data);
  if (result.errors?.length) return respond('aee.workflow.run', result, []);
  const map = { refused: ['refused', 'run-refused', 'Run refused by session or budget admission'], blocked: ['refused', 'run-blocked', 'Run blocked: missions or gates did not complete'],
    'completed-unverified': ['failed', 'closure-not-closed', 'Missions completed but the closure did not close'], interrupted: ['failed', 'run-interrupted', 'Run stopped before completion'],
    failed: ['failed', 'run-failed', 'Run failed'] };
  const [code, reason, message] = map[result.status] ?? ['failed', 'run-unknown', `Unrecognized run status ${result.status}`];
  return fail(code, message, { code: reason }, [], [], data);
}

/**
 * `freezeRoot` is a trusted in-process injection for fixtures only; the CLI never sets it and
 * the native helper's default candidate root (the kit checkout, as with the legacy form) applies.
 * @param {{ freezeRoot?: string }} [deps]
 * @returns {Record<string, { run: Function, render?: Function }>}
 */
export function createOrchestrationHandlers({ freezeRoot, telemetryEnv = {} } = {}) {
  /** @type {Record<string, { run: Function, render?: Function }>} */
  const table = {
    'workflow.maintain': { run: async (request, context) => respond('aee.workflow.maintain', await maintainProjectGeneration({ cwd: context.cwd,
      ownerAttested: request.options['owner-attested'] === true, writersStopped: request.options['writers-stopped'] === true,
      dryRun: context.dryRun === true, planSha256: request.options['plan-sha256'] }), ['maintained', 'would-maintain']), render: renderJson },
    'workflow.quarantine.inspect': { run: async (request, context) => respond('aee.workflow.quarantine.inspect', await inspectQuarantine({ cwd: context.cwd, identityKey: request.options['identity-key'] }), ['inspected']), render: renderJson },
    'workflow.quarantine.rebind': { run: async (request, context) => respond('aee.workflow.quarantine.rebind', await rebindQuarantine({ cwd: context.cwd, identityKey: request.options['identity-key'],
      ownerAttested: request.options['owner-attested'] === true, reason: request.options.why, inspectionHash: request.options['inspection-hash'], dryRun: context.dryRun === true }), ['rebound', 'inspected']), render: renderJson },
    'workflow.generations': { run: async (request, context) => respond('aee.workflow.generations', await inspectGeneration({ cwd: context.cwd }), ['published', 'empty']), render: renderJson },
    'workflow.export': { run: async (request, context) => respond('aee.workflow.export', await exportProjectGeneration({ cwd: context.cwd,
      generation: request.options.generation, outputFile: request.options.output, dryRun: context.dryRun === true }), ['exported', 'would-export']), render: renderJson },
    'workflow.publish': { run: async (request, context) => respond('aee.workflow.publish', await publishProjectReceipt({ cwd: context.cwd,
      receiptDir: request.options.receipt, authorizationFile: request.options['publication-authorization'], ownerAttested: request.options['owner-attested'] === true, dryRun: context.dryRun === true }), ['published', 'would-publish']), render: renderJson },
    'agent.list': { run: () => respond('aee.agent.list', listAgents(), ['ok']), render: renderJson },
    'agent.show': { run: request => respond('aee.agent.show', showAgent({ role: roleOf(request.arguments.profile) }), ['ok']), render: renderJson },
    'agent.validate': { run: () => respond('aee.agent.validate', validateAgents(), ['ok']), render: renderJson },
    'agent.profile.list': {
      run: (request, context) => {
        if ((request.options.scope && request.options.scope !== 'project') || context.root) return fail('refused', 'Only the project scope is supported for agent profiles', { code: 'scope-unsupported' });
        const harness = oneHarness(request);
        const listed = listHarnesses({ directory: context.cwd });
        return ok(envelopeData('aee.agent.profile.list', { status: listed.status, harnesses: listed.harnesses.filter(h => !harness || h.harness === harness)
          .map(h => ({ harness: h.harness, supported: h.supported, limitations: h.limitations, profiles: h.entries.filter(e => e.kind === 'agent-profile') })), diagnostics: listed.diagnostics }));
      },
      render: renderJson,
    },
    'agent.profile.show': {
      run: (request, context) => {
        if ((request.options.scope && request.options.scope !== 'project') || context.root) return fail('refused', 'Only the project scope is supported for agent profiles', { code: 'scope-unsupported' });
        const id = profileId(request.arguments.profile);
        const entry = listHarnesses({ directory: context.cwd }).harnesses.flatMap(h => h.entries).find(e => e.id === id);
        return entry ? ok(envelopeData('aee.agent.profile.show', { entry })) : fail('usage', `Unknown profile; supported: ${ROLES.join(', ')}`);
      },
      render: renderJson,
    },
    'workflow.validate': { run: (request, context) => respond('aee.workflow.validate', validateWorkflow({ planFile: path.resolve(context.cwd, request.arguments.plan) }), ['valid']), render: renderJson },
    // INT-09G.6: read-only delegation planning; a stopped (refused-admission) decision exits 3 with its data.
    'workflow.release': {
      run: async (request, context) => {
        const r = await releaseQuarantine({ cwd: context.cwd, ownerAttested: request.options['owner-attested'] === true, reason: request.options.why, dryRun: context.dryRun });
        if (r.status === 'refused' || r.status === 'invalid') return fail(r.status === 'invalid' ? 'usage' : 'refused', r.errors[0].message, { code: r.errors[0].code });
        return respond('aee.workflow.release', r, ['released', 'unchanged', 'quarantined']);
      },
      render: renderJson,
    },
    'workflow.plan': {
      run: async (request, context) => {
        const harness = oneHarness(request);
        if (Array.isArray(request.options.harness) && harness === null) return fail('usage', 'workflow plan accepts one --harness');
        const result = await planDelegation({ specFile: path.resolve(context.cwd, request.arguments.spec), cwd: context.cwd,
          verificationPlanFile: request.options['verification-plan'], missionDir: request.options.dir, phase: request.options.phase ?? 'execution',
          ...(harness ? { harness } : {}) });
        return result.status === 'refused' ? fail('refused', result.decision.reasons[0], { code: 'admission-refused' }, [], [], envelopeData('aee.workflow.plan', result))
          : respond('aee.workflow.plan', result, ['planned']);
      },
      render: data => [`mode: ${data.decision.mode}  budget: ${data.decision.budget} (${data.budgetSource})  missions: ${data.decision.missions.length}  direct: ${data.decision.direct.length}  operations: ${data.decision.operations.length}`,
        ...data.decision.reasons.map(r => `reason: ${r}`), ...data.decision.fallback.map(r => `fallback: ${r}`),
        ...data.decision.gates.map(g => `gate: ${g.role} (${g.status ?? 'independent, fresh context, frozen candidate'})`),
        `runner: ${data.runner.projectable ? `projectable (${data.runner.adapter})` : `not projectable: ${data.runner.reason}`}`, `execution: ${data.execution}`, ''].join('\n'),
    },
    'workflow.show': {
      run: async (request, context) => respond('aee.workflow.show', await showWorkflow({ planFile: path.resolve(context.cwd, request.arguments.plan), cwd: context.cwd }), ['valid']),
      render: renderJson,
    },
    // Programmatic engine only (explicit); Effect stays programmatic-API-only and experimental.
    'workflow.run': {
      run: async (request, context) => {
        const input = { planFile: path.resolve(context.cwd, request.arguments.plan), cwd: context.cwd, engine: 'programmatic',
          requireGates: request.options['require-gates'] === true, ...(request.options.budget ? { budgetFile: path.resolve(context.cwd, request.options.budget) } : {}),
          ...(request.options['journal-dir'] ? { journalDir: path.resolve(context.cwd, request.options['journal-dir']) } : {}),
          ...(request.options['authorize-codex-sandbox'] !== undefined ? { codexSandbox: request.options['authorize-codex-sandbox'] } : {}) };
        if (request.options['publication-authorization']) input.publicationAuthorization = path.resolve(context.cwd, request.options['publication-authorization']);  // INT-09Z-B2
        if (context.dryRun) return respond('aee.workflow.run', { ...(await prepareWorkflow(input)), dryRun: true }, ['ready']);  // input carries journalDir and codexSandbox
        // Runner-managed native sessions are outside the dispatcher's observation: their
        // descendants stay unobserved and an interrupted run requires reconciliation.
        report(context, { descendants: { state: 'unobserved', boundary: 'programmatic runner native sessions',
          reason: 'The runner stops its harness process groups itself and observes only each leader exit' },
        reconcile: { required: true, command: 'aee session status', reason: 'Reconcile the runner journal before any rerun' } });
        const result = await runWorkflow({ ...input, recoverAbandoned: request.options['recover-abandoned'] === true, signal: context.signal,
          onSpawn: child => context.track(child) });
        return runResult(result);
      },
      render: renderJson,
    },
    'mission.freeze': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir) return fail('usage', 'mission freeze requires --dir');
        if (context.dryRun) return respond('aee.mission.freeze', { ...(await missionStatus({ dir, directory: context.cwd })), dryRun: true }, ['ok']);
        report(context, { descendants: { state: 'unobserved', boundary: 'mission freeze checks and snapshot acquisition',
          reason: 'Only direct children are tracked; their descendants are not observed' },
        reconcile: { required: true, command: `aee mission status --dir ${dir}`, reason: 'Check whether a candidate record or validation admission was written' } });
        // INT-09E E-18: `--check` selects the host-project path on the -C project root (default: the
        // current directory); without it the AEE kit root is used as before (fail-closed in a user kit).
        const host = request.options.check !== undefined ? { root: path.resolve(context.cwd), hostCheck: request.options.check } : {};
        const r = await missionFreeze({ dir, ...(request.options.candidate ? { candidate: request.options.candidate } : {}), ...(request.options.base ? { base: request.options.base } : {}),
          ...(freezeRoot && !host.root ? { root: freezeRoot } : {}), ...host, admitValidation: request.options['no-admit'] !== true, exec: exec(context, 600000) });
        if (r.status === 'refused' && r.ready === false) return fail('refused', 'Candidate not frozen: structural or circular-evidence checks failed (recorded)', { code: 'freeze-failed' }, [], [], envelopeData('aee.mission.freeze', r));
        if (r.status === 'frozen-admission-refused') return fail('refused', 'Candidate frozen; validation admission refused (recorded and mandatory)', { code: 'admission-refused', reasons: r.admission?.reasons ?? [] }, [], [], envelopeData('aee.mission.freeze', r));
        return respond('aee.mission.freeze', r, ['frozen']);
      },
      render: renderJson,
    },
    'mission.status': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir) return fail('usage', 'mission status requires --dir');
        return respond('aee.mission.status', await missionStatus({ dir, directory: context.cwd }), ['ok']);
      },
      render: renderJson,
    },
    'mission.begin': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir || !request.options.budget) return fail('usage', 'mission begin requires --dir and --budget');
        const budgetFile = path.resolve(context.cwd, request.options.budget);
        const gates = request.options.gates ? String(request.options.gates).split(',') : undefined;
        const telemetry = request.options.telemetry ? { status: request.options.telemetry, reason: request.options['telemetry-reason'] ?? '' } : undefined;
        if (context.dryRun) {
          return respond('aee.mission.begin', { ...validateBudget({ file: budgetFile }), dryRun: true }, ['valid']);
        }
        return respond('aee.mission.begin', await missionBegin({ dir, budgetFile, task: request.options.task ?? null, gates, telemetry, exec: exec(context) }), ['begun']);
      },
      render: renderJson,
    },
    'mission.admit': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir || !request.options.phase) return fail('usage', 'mission admit requires --dir and --phase');
        if (context.dryRun) {
          const r = checkBudget({ phase: request.options.phase, missionDir: dir, directory: context.cwd });
          return respond('aee.mission.admit', { ...r, dryRun: true, recorded: false }, ['admissible', 'refused']);
        }
        const r = await missionAdmit({ dir, phase: request.options.phase, directory: context.cwd, exec: exec(context) });
        // A recorded refusal is mandatory for this phase (exit 3); the decision is in data.
        if (r.status === 'refused' && r.recorded) return fail('refused', `Admission refused for ${request.options.phase}; recorded and mandatory`, { code: 'admission-refused', reasons: r.decision.reasons }, [], [], envelopeData('aee.mission.admit', r));
        return respond('aee.mission.admit', r, ['admitted']);
      },
      render: renderJson,
    },
    'telemetry.status': {
      run: async (request, context) => {
        const o = request.options, abs = v => v ? path.resolve(context.cwd, v) : undefined;
        const r = await telemetryStatus({ rollout: abs(o.rollout), worktree: abs(o.worktree), store: abs(o.store), env: telemetryEnv });
        return ok(envelopeData('aee.telemetry.status', r));
      },
      render: renderJson,
    },
    'telemetry.declare': {
      run: async (request, context) => {
        const o = request.options;
        if (!o.rollout || !o.worktree || !o.store || !o.task) return fail('usage', 'telemetry declare requires --rollout, --worktree, --store and --task');
        const r = await telemetryDeclare({ rollout: path.resolve(context.cwd, o.rollout), worktree: path.resolve(context.cwd, o.worktree), store: path.resolve(context.cwd, o.store), task: o.task, env: telemetryEnv, dryRun: context.dryRun });
        const data = envelopeData('aee.telemetry.declare', r);
        return ['declared', 'planned'].includes(r.status) ? ok(data) : fail('unavailable', 'Native telemetry declaration unavailable; inspect data.reason', { code: r.reason }, [], [], data);
      },
      render: renderJson,
    },
    'telemetry.report': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir) return fail('usage', 'telemetry report requires --dir (mission state directory)');
        const o = request.options, abs = v => (v ? path.resolve(context.cwd, v) : undefined);
        try {
          const r = await telemetryReport({ dir, ledgerDir: abs(o['ledger-dir']), nativeBindings: abs(o['native-bindings']), until: o.until, from: o.from });
          return ok(envelopeData(r.kind, r.data));
        } catch (error) {
          return fail('unavailable', `telemetry report unavailable: ${sanitize(error)}`, { code: 'mission-failed' });
        }
      },
      render: data => renderTelemetryReport(data),
    },
    'mission.renew': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir) return fail('usage', 'mission renew requires --dir');
        if (context.dryRun) return respond('aee.mission.renew', { status: 'planned', dryRun: true, recorded: false, admission: false }, ['planned']);
        const r = await missionRenew({ dir, exec: exec(context) });
        // A refusal records nothing new and never grants admission (exit 3).
        if (r.status === 'refused') return fail('refused', 'Renewal refused; no admission granted', { code: 'renewal-refused', reasons: r.errors.map(e => e.message) }, [], [], envelopeData('aee.mission.renew', r));
        return respond('aee.mission.renew', r, ['renewed', 'unchanged']);
      },
      render: renderJson,
    },
    'mission.gate': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        const { role, verdict, candidate } = request.options;
        if (!dir || !role || !verdict || !candidate) return fail('usage', 'mission gate requires --dir, --role, --verdict and --candidate');
        if (context.dryRun) return ok(envelopeData('aee.mission.gate', { status: 'dry-run', dryRun: true, role, verdict, candidate }));
        return respond('aee.mission.gate', await missionGate({ dir, role, verdict, candidate }), ['recorded']);
      },
      render: renderJson,
    },
    'mission.close': {
      run: async (request, context) => {
        const dir = missionDir(request, context);
        if (!dir || !request.options.candidate) return fail('usage', 'mission close requires --dir and --candidate');
        let measurement = null;
        if (request.options.measurement) {
          try { measurement = JSON.parse(readFileSync(path.resolve(context.cwd, request.options.measurement), 'utf8')); } catch { return fail('usage', 'Measurement file is unreadable or not JSON'); }
        }
        if (context.dryRun) return respond('aee.mission.close', { ...(await missionStatus({ dir, directory: context.cwd })), dryRun: true }, ['ok']);
        const r = await missionClose({ dir, candidate: request.options.candidate, measurement, admitClosure: request.options.admit === true,
          noQuota: request.options['no-quota'] === true, exec: exec(context) });
        if (r.status === 'blocked') return fail('refused', 'Mission not closed', { code: 'not-closed', reasons: r.closure.reasons }, [], [], envelopeData('aee.mission.close', r));
        return respond('aee.mission.close', r, ['closed']);
      },
      render: renderJson,
    },
    // `authorization` gate: the dispatcher refuses before this runs (no v1.0 CLI input
    // satisfies it). Kept as a fail-closed backstop; the service is never called.
    'mission.override': {
      run: () => fail('refused', 'Budget overrides are an owner authorization; use orchestration/native/mission.mjs override', { code: 'authorization-required' }),
    },
  };
  for (const operation of ['register', 'remove']) {
    table[`agent.profile.${operation}`] = {
      run: (request, context) => {
        if ((request.options.scope && request.options.scope !== 'project') || context.root) return fail('refused', 'Only the project scope is supported for agent profiles', { code: 'scope-unsupported' });
        const id = profileId(request.arguments.profile);
        const input = { directory: context.cwd, harness: oneHarness(request) ?? '', scope: request.options.scope ?? 'project', operation, ids: [id], ...registrationOptions(request, context, id, operation) };
        const plan = planHarnessChange(/** @type {any} */ (input));
        if (context.dryRun || plan.status !== 'ready') return respond(`aee.agent.profile.${operation}`, { ...plan, dryRun: context.dryRun }, ['ready', 'unchanged']);
        const consent = gateSatisfied(context) ? { harness: input.harness, scope: input.scope } : undefined;
        return respond(`aee.agent.profile.${operation}`, applyHarnessChange(/** @type {any} */ ({ ...input, expected: plan.precondition, consent })), ['applied', 'unchanged']);
      },
      render: renderJson,
    };
  }
  return table;
}
