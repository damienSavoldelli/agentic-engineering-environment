// @ts-check
// INT-09C.5 workflow services (cli-contract §2 `workflow run|validate|show`) over the
// existing runner: `validatePlan`/`orchestrate` (orchestration/programmatic), the
// integrated `runMission` lifecycle (session admission, runner, closure) and the
// experimental `runEffectWorkflow`. No scheduling, retry, resume or reuse logic is added:
// the runner decides reuse from its journal (mission keys and input drift re-checked at
// run time). The engine is always explicit; there is no fallback between engines.
// Session lifecycle, signals, deadlines and technical recovery belong to INT-09D2: this
// module only accepts an AbortSignal and reports what the runner and session observed.
import { createHash } from 'node:crypto';
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runEffectWorkflow } from '../../orchestration/effect/workflow.mjs';
import { validatePlan } from '../../orchestration/programmatic/src/orchestrator.js';
import { runMission } from '../../orchestration/programmatic/src/lifecycle.js';
import { inspectSession } from '../../orchestration/programmatic/src/session.js';
import { checkBudget, delegationAdmission, validateBudget } from './budget.mjs';
import { decideDelegation, measureDecision, toRunnerPlan } from '../delegation-plan.mjs';
import { bindRunnerContext, deriveDelegationTask } from '../delegation-inputs.mjs';
import { verifyContextHandoff } from './context.mjs';
import { runChild } from './child.mjs';
import { CODEX_SANDBOXES, nativeAdapter } from '../../integrations/harnesses/native-adapters.js';
import { assertTrustedExecutable, gitIndirections, projectConfigPresent, inspectQuarantine as inspectQuarantineState, rebindQuarantine as rebindQuarantineState, quarantineClear, quarantineRoot, quarantineStatus, realPathOf, resolveTrusted, resolveTrustedGit, trustedEnv, untrustedLocation, workspaceGuard, writableRoots } from '../../integrations/harnesses/trusted-exec.js';
import { isolationTopology } from '../../integrations/harnesses/isolated-workspace.js';
import { prepareArtifactView, projectGenerationKey } from '../../integrations/harnesses/generation-runtime.js';

export const ENGINES = Object.freeze(['programmatic', 'effect']);
const DEFAULT_JOURNAL = '.orchestration';

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** First line of an error with absolute paths removed. @param {unknown} error */
export const sanitize = error => String(/** @type {Error} */ (error)?.message ?? error).split('\n')[0]
  // Quoted paths (which may contain spaces) first, then unquoted ones after a separator.
  .replace(/(['"`])\/[^'"`]*\1/g, '$1<path>$1').replace(/(^|[\s(=:,])\/[^\s'")]+/g, '$1<path>').slice(0, 300);
const sha = value => createHash('sha256').update(value).digest('hex');

/** @param {unknown} file */
function readPlan(file) {
  if (typeof file !== 'string' || !isAbsolute(file)) return { error: diag('plan-path-invalid', 'An explicit absolute plan file is required') };
  let stat;
  try { stat = lstatSync(file, { throwIfNoEntry: false }); } catch { return { error: diag('plan-unreadable', 'Plan file is not accessible') }; }
  if (!stat) return { error: diag('plan-missing', 'Plan file not found') };
  if (stat.isSymbolicLink() || !stat.isFile()) return { error: diag('plan-unsafe', 'Plan file must be a regular, non-linked file') };
  try { return { plan: JSON.parse(readFileSync(file, 'utf8')) }; } catch { return { error: diag('plan-json', 'Plan file is not valid JSON') }; }
}

/** @param {unknown} cwd */
function workspace(cwd) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return null;
  try {
    const stat = lstatSync(cwd);
    return stat.isSymbolicLink() || !stat.isDirectory() ? null : realpathSync(cwd);
  } catch { return null; }
}

/** Dependency levels (topological layers) of a validated plan. @param {any} plan */
function levels(plan) {
  const placed = new Map();
  const result = [];
  while (placed.size < plan.missions.length) {
    const layer = plan.missions.filter(m => !placed.has(m.id) && m.dependsOn.every(d => placed.has(d))).map(m => m.id).sort();
    layer.forEach(id => placed.set(id, result.length));
    result.push(layer);
  }
  return result;
}

/**
 * Validates a plan with the runner's own validation (schema, dependencies, cycles,
 * output owners, execution backends) and describes its structure. Read-only.
 * @param {{ planFile: string }} input
 */
export function validateWorkflow({ planFile }) {
  const read = readPlan(planFile);
  if (read.error) return { status: 'invalid', errors: [read.error] };
  const plan = read.plan;
  try { validatePlan(plan); } catch (error) { return { status: 'invalid', errors: [diag('plan-invalid', sanitize(error))] }; }
  const paseo = plan.missions.filter(m => m.executionBackend === 'paseo').map(m => m.id);
  return {
    status: 'valid', kind: 'workflow-plan', concurrency: plan.concurrency, deadlineMs: plan.deadlineMs, timeoutMs: plan.timeoutMs,
    missions: plan.missions.map(m => ({ id: m.id, adapter: m.adapter, executionBackend: m.executionBackend ?? 'native', dependsOn: [...m.dependsOn],
      inputs: m.inputs.length, outputs: m.outputs.length })),
    levels: levels(plan),
    gates: plan.correction ? { deliver: plan.correction.deliver ?? null, checks: [...(plan.correction.checks ?? [])], maxCycles: plan.correction.maxCycles ?? null } : null,
    capabilities: { paseo: paseo.length ? { missions: paseo, status: 'fail-closed: no subscription verifier ships; execution is refused before sending work' } : null },
    errors: [],
  };
}

/** Runner journal rows for this plan and workspace (read-only, never repaired). @param {string} cwd @param {string} journalDir @param {any} plan */
function journalObservations(cwd, journalDir, plan) {
  const file = join(resolve(cwd, journalDir), 'journal.jsonl');
  let text;
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { journal: 'absent', missions: {} };
    if (stat.isSymbolicLink() || !stat.isFile()) return { journal: 'unsafe', missions: {} };
    text = readFileSync(file, 'utf8');
  } catch { return { journal: 'unreadable', missions: {} }; }
  if (text && !text.endsWith('\n')) return { journal: 'truncated', missions: {} };
  const planHash = sha(JSON.stringify({ plan, cwd }));
  let rows;
  try { rows = text.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(r => r.workspace === cwd && r.planHash === planHash); } catch { return { journal: 'invalid', missions: {} }; }
  const missions = {};
  for (const m of plan.missions) {
    const last = rows.filter(r => r.id === m.id && ['start', 'result', 'reuse', 'failure', 'result-rejected'].includes(r.type)).at(-1);
    missions[m.id] = !last ? 'none' : last.type === 'result' ? `journaled-result:${last.result?.status ?? 'unknown'}` : last.type === 'reuse' ? 'reused'
      : last.type === 'start' ? 'started-without-result' : last.type;
  }
  return { journal: rows.length ? 'present' : 'no-rows-for-plan', missions };
}

/** Engine owner recorded in the journal directory, read-only. @param {string} cwd @param {string} journalDir */
function engineOwner(cwd, journalDir) {
  const dir = resolve(cwd, journalDir);
  try {
    const engine = lstatSync(join(dir, 'engine.json'), { throwIfNoEntry: false });
    if (engine) return JSON.parse(readFileSync(join(dir, 'engine.json'), 'utf8')).engine ?? 'unknown';
    // Legacy journals without an owner record belong to the programmatic engine.
    return lstatSync(join(dir, 'journal.jsonl'), { throwIfNoEntry: false }) ? 'programmatic' : null;
  } catch { return 'unknown'; }
}

/**
 * Plan structure plus observed state: engine owner, session state and per-mission
 * journal observations. Observations are not verified completion: the runner re-checks
 * keys, inputs and evidence before any reuse. Read-only.
 * @param {{ planFile: string, cwd: string, journalDir?: string }} input
 */
export async function showWorkflow({ planFile, cwd, journalDir = DEFAULT_JOURNAL }) {
  const validation = validateWorkflow({ planFile });
  if (validation.status !== 'valid') return validation;
  const root = workspace(cwd);
  if (!root) return { status: 'invalid', errors: [diag('cwd-invalid', 'An explicit absolute, non-symlinked workspace is required')] };
  const plan = /** @type {any} */ (readPlan(planFile)).plan;
  let session;
  try { session = await inspectSession({ cwd: root, journalDir }); } catch (error) { session = { state: 'unknown', next: null, error: sanitize(error) }; }
  const observed = journalObservations(root, journalDir, plan);
  const refs = new Set(plan.missions.map(m => sha(JSON.stringify({ cwd: root, id: m.id }))));
  const planOutstanding = Array.isArray(session.outstanding) && session.outstanding.some(ref => refs.has(ref));
  return { ...validation, engine: engineOwner(root, journalDir), session: { state: session.state, next: session.next ?? null, planOutstanding, ...(session.reason ? { reason: session.reason } : {}) },
    observed, verification: 'Observations only; reuse and completion are verified by the runner (mission keys, input drift, evidence) at run time.' };
}

/**
 * Read-only readiness for an explicit engine: plan validity, engine ownership, session
 * admission preview, mandatory gates and a dry budget check. It records nothing and
 * contacts no provider; the run itself launches native sessions.
 * @param {{ planFile: string, cwd: string, engine: string, journalDir?: string, requireGates?: boolean,
 *   budgetFile?: string, claudeDir?: string, experimental?: boolean, now?: number }} input
 */
// INT-09E E-19 (R2): owner authorization of a declared Codex sandbox and the trust boundary for every
// process AEE later runs outside the sandbox (common mechanism in integrations/harnesses/trusted-exec.js):
// cleaned environment, one trusted resolution of codex/node/claude, trusted locations for the program,
// journal and runner temp, budget, CODEX_HOME and the snapshot command. Shared by run and dry run.
async function sandboxGate({ plan, root, journalDir, budgetFile, codexSandbox, publicationAuthorization }) {
  const declared = [...new Set(plan.missions.filter(m => m.executionConfig?.sandbox !== undefined && (m.executionBackend ?? 'native') === 'native').map(m => m.executionConfig.sandbox))];
  if (codexSandbox === undefined) {
    return declared.length ? { error: diag('permission-not-authorized', `Plan missions declare Codex sandbox ${declared.join(', ')}; the owner must authorize it for this run (--authorize-codex-sandbox); nothing launched`) } : {};
  }
  if (!CODEX_SANDBOXES.includes(codexSandbox)) return { error: diag('sandbox-invalid', `Codex sandbox authorization must be one of: ${CODEX_SANDBOXES.join(', ')}`) };
  const refuse = (code, message) => ({ error: diag(code, `${message}; nothing launched`) });
  // Every native mission of an authorized run must be a declared sandboxed Codex mission: claude or
  // undeclared codex processes would run outside the sandbox in a workspace the sandbox can write.
  // Every mission, whatever its backend (Paseo included), must be a native codex mission declaring the
  // sandbox: other processes would run outside it in a workspace the sandbox can write.
  if (plan.missions.some(m => (m.executionBackend ?? 'native') !== 'native' || m.adapter !== 'codex' || m.executionConfig?.sandbox !== codexSandbox)) {
    return refuse('sandbox-plan-mixed', 'With a Codex sandbox, every mission of the plan must be a native codex mission declaring that sandbox (no claude, Paseo or undeclared missions in the same workspace)');
  }
  // Conservative restriction (INT-09Z): one sandboxed mission at a time per workspace.
  if ((plan.concurrency ?? 1) > 1) return refuse('sandbox-concurrency', 'With a Codex sandbox, concurrency must be 1');
  const roots = await writableRoots(root);
  const env = await trustedEnv(roots);
  let codex, node, claude;
  try { codex = await resolveTrusted('codex', { roots, env }); } catch (error) { return refuse('codex-unavailable', `No trusted codex executable: ${error.message}`); }
  try { node = await assertTrustedExecutable(process.execPath, { roots, env }); } catch (error) { return refuse('critical-state-writable', `Node executable not trusted: ${error.message}`); }
  // The owner's CODEX_HOME (configuration, rules, login, traces) must itself be trusted; it is never swapped.
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const stateDir = quarantineRoot(process.env);
  if (!stateDir) return refuse('critical-state-writable', 'AEE_STATE_DIR must be absolute');
  if (!isAbsolute(codexHome)) return refuse('critical-state-writable', 'CODEX_HOME must be absolute');
  const journal = resolve(root, journalDir);
  const isolationRoot = process.env.AEE_ISOLATION_DIR ?? join(homedir(), '.local', 'share', 'aee-workspaces');
  const receiptRoot = join(journal, 'receipts');
  const generationRoot = join(stateDir, 'generations', `${await projectGenerationKey(root, { stateDir })}.git`);
  let git;
  try { git = await resolveTrustedGit({ roots, env }); }
  catch (error) { return refuse('git-unavailable', `No trusted Git executable: ${error.message}`); }
  const state = [resolve(fileURLToPath(new URL('../..', import.meta.url))), journal, join(journal, 'tmp'), codexHome, stateDir, ...(await gitIndirections(root)), ...(budgetFile ? [budgetFile] : []), ...(publicationAuthorization ? [publicationAuthorization] : [])];
  // The snapshot command runs unsandboxed: trusted executable, absolute trusted paths only, no inline
  // code, module, preload or env-file indirection, and quota-snapshot codex modes bound to the trusted codex.
  let snapshot = [];
  if (budgetFile) { try { snapshot = JSON.parse(readFileSync(budgetFile, 'utf8')).snapshotCommand ?? []; } catch { snapshot = []; } }
  if (snapshot.length) {
    if (snapshot.some(arg => typeof arg !== 'string')) return refuse('snapshot-command-invalid', 'snapshotCommand must be strings');
    // Allowlist: the trusted Node running one absolute trusted script (no interpreter options), run with a
    // protected working directory (the journal).
    if (await realPathOf(snapshot[0]) !== await realPathOf(node) || !isAbsolute(snapshot[1] ?? '') || !/\.(mjs|cjs|js)$/.test(snapshot[1])) {
      return refuse('snapshot-command-indirect', 'With a Codex sandbox, the snapshotCommand must be the trusted node followed by an absolute .mjs/.cjs/.js script');
    }
    try { await assertTrustedExecutable(snapshot[0], { roots, env }); } catch (error) { return refuse('critical-state-writable', `Snapshot executable not trusted: ${error.message}`); }
    const args = snapshot.slice(1);
    const indirection = /^(-e|--eval|-p|--print|-c|-m|-r|--require|--import|--loader|--experimental-loader|--env-file(-if-exists)?|-i|--interactive|-x)(=.*)?$/;
    if (args.some(arg => indirection.test(arg))) return refuse('snapshot-command-indirect', 'With a Codex sandbox, the snapshotCommand must not use inline code, modules, preloads or env files');
    const values = args.map(arg => arg.startsWith('-') && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg);
    const pathLike = arg => /\//.test(arg) || /\.(mjs|cjs|js|ts|py|sh|rb|pl|json|env)$/.test(arg);
    if (values.some(arg => pathLike(arg) && !isAbsolute(arg))) return refuse('snapshot-command-relative', 'With a Codex sandbox, every path in the budget snapshotCommand must be absolute (no relative script, module or preload)');
    state.push(...values.filter(arg => isAbsolute(arg)));
    if (args.includes('codex')) {
      const bin = args[args.indexOf('--codex-bin') + 1];
      if (!args.includes('--codex-bin') || !bin || await realPathOf(bin) !== await realPathOf(codex)) return refuse('snapshot-codex-unbound', 'With a Codex sandbox, a codex snapshot mode must pass --codex-bin equal to the trusted codex executable');
    }
  }
  for (const entry of state) {
    const bad = await untrustedLocation(entry, roots);
    const real = await realPathOf(entry);
    if (bad || roots.some(r => r === real || r.startsWith(real + sep))) return refuse('critical-state-writable', `Critical AEE state ${entry} traverses ${bad ?? real}, writable by the Codex workspace-write sandbox (workspace, /tmp or $TMPDIR); use --journal-dir and paths outside them`);
  }
  const gitAtGate = lstatSync(join(root, '.git'), { throwIfNoEntry: false }) !== undefined;
  try { await isolationTopology({ root, isolationRoot, receiptRoot, protect: [...state, generationRoot] }); }
  catch (error) { return refuse('isolation-invalid', error.message); }
  return { protect: state, codex, node, git, env, snapshotCwd: journal, stateDir, gitAtGate, isolationRoot, receiptRoot, generationRoot };
}

export async function prepareWorkflow({ planFile, cwd, engine, journalDir = DEFAULT_JOURNAL, requireGates = false, budgetFile, claudeDir, experimental = false, now, codexSandbox, publicationAuthorization }) {
  const shown = await showWorkflow({ planFile, cwd, journalDir });
  if (shown.status !== 'valid') return shown;
  const blockers = [];
  const root = workspace(cwd);
  if (root) {
    try { await workspaceGuard(root, { stateDir: quarantineRoot(process.env), readOnly: true }); }
    catch (error) { blockers.push(diag('workspace-quarantined', error.message)); }
    const gate = await sandboxGate({ plan: /** @type {any} */ (readPlan(planFile)).plan, root, journalDir, budgetFile, codexSandbox, publicationAuthorization });
    if (gate.error) blockers.push(gate.error);
  }
  if (!ENGINES.includes(engine)) blockers.push(diag('engine-required', 'Select the engine explicitly: programmatic or effect'));
  if (engine === 'effect' && experimental !== true) blockers.push(diag('experimental-required', 'Effect is experimental; explicit experimental selection required'));
  if (engine === 'effect') blockers.push(diag('effect-programmatic-only', 'Effect runs only with a trusted in-process synthetic activity (programmatic API), not from a plan or the CLI'));
  if (shown.engine && ENGINES.includes(engine) && shown.engine !== engine) blockers.push(diag('engine-mismatch', `Journal belongs to the ${shown.engine} engine; engines are never switched`));
  if (['active', 'locked-unverified', 'abandoned'].includes(shown.session.state)) {
    blockers.push(diag('session-' + shown.session.state, `Session ${shown.session.state}: ${shown.session.next ?? 'see session status'}`));
  }
  // Same rule as runMission: only unreconciled executions of this plan's missions block it.
  if (shown.session.state === 'reconciliation-required' && shown.session.planOutstanding) {
    blockers.push(diag('session-reconciliation-required', 'Unreconciled execution of a plan mission: reconcile it first'));
  }
  if (requireGates && !(shown.gates?.checks?.length > 0)) blockers.push(diag('gates-required', 'Plan declares no mandatory independent gates'));
  let budget = null;
  if (budgetFile !== undefined) {
    budget = checkBudget({ phase: 'execution', budgetFile, claudeDir, now });
    if (budget.status !== 'admissible') blockers.push(diag('budget-' + budget.status, 'Dry budget check does not admit execution'));
  }
  return { status: blockers.length ? 'blocked' : 'ready', engine: ENGINES.includes(engine) ? engine : null, plan: { missions: shown.missions.length, levels: shown.levels, gates: shown.gates },
    session: shown.session, observed: shown.observed, budget: budget ? { status: budget.status, reasons: budget.decision?.reasons ?? budget.errors } : 'not supplied',
    run: { providerContact: true, note: 'run launches native harness sessions with owner-selected models and effort' }, blockers, errors: [] };
}

/**
 * Loads a budget file for the runner (same shape and rules as the runner CLI): the
 * owner-selected snapshot command is executed by the runner at its own boundaries.
 * @param {string} file
 */
function runnerBudget(file, onSpawn, env, cwd) {
  const validation = validateBudget({ file });
  if (validation.status !== 'valid') return { error: validation.errors[0] };
  const { snapshotCommand, ...budget } = JSON.parse(readFileSync(file, 'utf8'));
  // INT-09C.6C: tracked asynchronous child (no shell, existing 30 s bound); cancellation
  // belongs to the caller's supervisor via `onSpawn`, plus the runner's own signal check.
  return { budget: { ...budget, snapshot: async ({ signal }) =>
    JSON.parse((await runChild(snapshotCommand[0], snapshotCommand.slice(1), { signal, timeoutMs: 30000, maxBuffer: 1 << 20, onSpawn, ...(env ? { env } : {}), ...(cwd ? { cwd } : {}) })).stdout) } };
}

/**
 * Classifies a runner report: requested operation, observed execution, verified
 * completion, and cancellation versus effective interruption versus resumability.
 * @param {any} report @param {AbortSignal|undefined} signal
 */
export function outcome(report, signal) {
  const verified = report.status === 'completed' && report.closure?.status === 'closed';
  return {
    // A completed run whose closure did not close is not reported as completed.
    status: report.status === 'refused' ? 'refused' : report.status === 'completed' && !verified ? 'completed-unverified' : report.status,
    dispatched: report.dispatched !== false,
    observed: report.status === 'refused' ? null : { run: report.status, missions: Object.fromEntries(Object.entries(report.missions ?? {}).map(([id, r]) => [id, /** @type {any} */ (r)?.status ?? null])), pending: report.pending ?? [] },
    verified: { completion: verified, closure: report.closure ? { status: report.closure.status, reasons: report.closure.reasons ?? [] } : null },
    cancellation: { requested: signal?.aborted === true, effectiveInterruption: report.status === 'interrupted', stopReason: report.stopReason ?? null },
    resumable: { session: report.session?.state ?? report.admission?.session?.state ?? null, next: report.session?.next ?? report.admission?.session?.next ?? null,
      semantics: 'rerun the same plan: verified journaled results are reused, changed inputs re-run' },
    ...(report.status === 'refused' ? { refusal: report.admission?.reason ?? null } : {}),
    ...(report.error ? { failure: { mission: report.error.id ?? null, message: sanitize(report.error.message) } } : {}),
  };
}

/**
 * Runs a validated plan with an explicit engine. `programmatic` delegates to the
 * integrated runner lifecycle (session admission, budget gate, gates, corrections,
 * closure) and launches native sessions (provider contact). `effect` requires
 * `experimental` and a trusted synthetic `activity` (programmatic callers only).
 * `adapters` and `activity` are trusted in-process injections for tests and
 * applications; a CLI must never map user input to them.
 * @param {{ planFile: string, cwd: string, engine: string, journalDir?: string, budgetFile?: string,
 *   requireGates?: boolean, recoverAbandoned?: boolean, signal?: AbortSignal, adapters?: object,
 *   experimental?: boolean, sdkRoot?: string, activity?: Function }} input
 */
export async function runWorkflow({ planFile, cwd, engine, journalDir = DEFAULT_JOURNAL, budgetFile, requireGates = false, recoverAbandoned = false,
  signal, adapters, experimental = false, sdkRoot, activity, onSpawn, codexSandbox, publicationAuthorization }) {
  if (!ENGINES.includes(engine)) return { status: 'invalid', errors: [diag('engine-required', 'Select the engine explicitly: programmatic or effect')] };
  const validation = validateWorkflow({ planFile });
  if (validation.status !== 'valid') return validation;
  const root = workspace(cwd);
  if (!root) return { status: 'invalid', errors: [diag('cwd-invalid', 'An explicit absolute, non-symlinked workspace is required')] };
  const plan = /** @type {any} */ (readPlan(planFile)).plan;
  const owner = engineOwner(root, journalDir);
  if (owner && owner !== engine) return { status: 'refused', errors: [diag('engine-mismatch', `Journal belongs to the ${owner} engine; engines are never switched`)] };
  if (engine === 'effect') {
    if (experimental !== true) return { status: 'refused', errors: [diag('experimental-required', 'Effect is experimental; explicit experimental selection required')] };
    if (typeof activity !== 'function') return { status: 'refused', errors: [diag('effect-programmatic-only', 'Effect requires a trusted synthetic activity supplied by application code')] };
    try {
      const report = await runEffectWorkflow(plan, { cwd: root, journalDir, sdkRoot, activity, signal });
      return { engine, ...outcome(report, signal), errors: [] };
    } catch (error) {
      return { engine, status: signal?.aborted ? 'interrupted' : 'failed', cancellation: { requested: signal?.aborted === true, effectiveInterruption: signal?.aborted === true },
        errors: [diag(signal?.aborted ? 'effect-interrupted' : 'effect-failed', sanitize(error))] };
    }
  }
  // INT-09E E-19: an owner-authorized Codex sandbox mode for this run only. Critical AEE state (program,
  // journal, budget) is protected: the adapter refuses to launch if it is writable by the sandbox.
  // A quarantined workspace or a changed trust set is never reused by AEE until released (common guard).
  try { await workspaceGuard(root, { stateDir: quarantineRoot(process.env) }); }
  catch (error) { return { status: 'refused', errors: [diag('workspace-quarantined', error.message)] }; }
  const gate = await sandboxGate({ plan, root, journalDir, budgetFile, codexSandbox, publicationAuthorization });
  if (gate.error) return { status: gate.error.code === 'sandbox-invalid' ? 'invalid' : 'refused', errors: [gate.error] };
  let tempRoot, artifactRoot;
  if (gate.protect) {
    tempRoot = join(resolve(root, journalDir), 'tmp');
    mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
    mkdirSync(gate.receiptRoot, { recursive: true, mode: 0o700 });
    const view = await prepareArtifactView({ root, plan, journalDir: resolve(root, journalDir), repo: gate.generationRoot, stateDir: gate.stateDir,
      gitPath: gate.git, env: gate.env, signal, timeoutMs: plan.timeoutMs });
    artifactRoot = view.artifactRoot;
    adapters = { ...(adapters ?? {}), codex: nativeAdapter('codex', { authorizedSandbox: codexSandbox,
      protect: [...gate.protect, artifactRoot], codexPath: gate.codex, env: gate.env, stateDir: gate.stateDir,
      isolationRoot: gate.isolationRoot, receiptRoot: gate.receiptRoot, generationRoot: gate.generationRoot,
      realProject: root, gitPath: gate.git, publicationAuthorization, viewGeneration: view.generation }) };
  }
  let budget;
  if (budgetFile !== undefined) {
    const loaded = runnerBudget(budgetFile, onSpawn, gate.env, gate.snapshotCwd);
    if (loaded.error) return { status: 'invalid', errors: [loaded.error] };
    budget = loaded.budget;
  }
  try {
    const report = await runMission(plan, { cwd: root, journalDir, signal, requireGates, recoverAbandoned, ...(budget ? { budget } : {}), ...(adapters ? { adapters } : {}), ...(tempRoot ? { tempRoot } : {}), ...(artifactRoot ? { artifactRoot } : {}) });
    return { engine, ...outcome(report, signal), errors: [] };
  } catch (error) {
    return { engine, status: 'failed', errors: [diag('run-failed', sanitize(error))] };
  }
}

/**
 * Application-level resume (programmatic engine): re-runs the same plan. The runner
 * reuses only verified journaled results (unchanged keys, inputs and evidence) and
 * re-executes everything else. Refused when the journal holds no rows for this plan.
 * Technical recovery of abandoned sessions stays `session recover` (INT-09D2).
 * @param {Parameters<typeof runWorkflow>[0]} input
 */
export async function resumeWorkflow(input) {
  // The Effect engine journals elsewhere and supports one synthetic mission: no resume.
  if (input.engine === 'effect') return { status: 'refused', errors: [diag('engine-unsupported', 'Resume is supported for the programmatic engine only')] };
  const root = workspace(input.cwd);
  const read = readPlan(input.planFile);
  if (!root || read.error) return runWorkflow(input);
  const observed = journalObservations(root, input.journalDir ?? DEFAULT_JOURNAL, read.plan);
  if (observed.journal !== 'present') return { status: 'refused', errors: [diag('nothing-to-resume', `No journal rows for this plan and workspace (${observed.journal})`)] };
  return runWorkflow(input);
}

/** Workspace-relative JSON input with its exact-byte SHA-256 reference (regular, non-linked file). */
function readReference(root, file) {
  if (typeof file !== 'string' || !file || isAbsolute(file) || file.split(/[\\/]/).includes('..')) return { error: diag('input-path-invalid', 'Inputs are workspace-relative paths without ..') };
  const full = join(root, file);
  let stat;
  try { stat = lstatSync(full, { throwIfNoEntry: false }); } catch { return { error: diag('input-unreadable', `${file} is not accessible`) }; }
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 1048576) return { error: diag('input-unsafe', `${file} must be an existing regular, non-linked file of at most 1 MiB`) };
  const bytes = readFileSync(full);
  try { return { value: JSON.parse(bytes.toString('utf8')), ref: { path: file.replace(/\\/g, '/'), sha256: sha(bytes) } }; }
  catch { return { error: diag('input-json', `${file} is not valid JSON`) }; }
}

const HARNESS_ADAPTER = { 'claude-code': 'claude', codex: 'codex' };

/**
 * Delegation planning (INT-09G.6, `workflow plan`): derives an INT-09G.2 task from qualified sources
 * (G.3 gate-view verification plan, G.4 recorded admission, G.1 verified handoffs), decides the execution
 * mode and, when fully delegated, projects the existing runner plan. Read-only and planning only: it
 * dispatches nothing, acquires no quota and grants no admission; `workflow run` executes a projected plan
 * under its own lifecycle, and principal-direct work and operations stay native.
 * @param {{ specFile: string, cwd: string, verificationPlanFile?: string, missionDir?: string, phase?: string,
 *   harness?: string, now?: number }} input
 */
export async function planDelegation({ specFile, cwd, verificationPlanFile, missionDir, phase = 'execution', harness, now = Date.now() }) {
  const root = workspace(cwd);
  if (!root) return { status: 'invalid', errors: [diag('cwd-invalid', 'An explicit absolute, non-symlinked workspace is required')] };
  if (harness !== undefined && !Object.hasOwn(HARNESS_ADAPTER, harness)) return { status: 'invalid', errors: [diag('harness-invalid', 'harness must be claude-code or codex')] };
  const read = readPlan(specFile);
  if (read.error) return { status: 'invalid', errors: [read.error] };
  const spec = read.plan;
  let plan, planRef;
  if (verificationPlanFile !== undefined) {
    const r = readReference(root, verificationPlanFile);
    if (r.error) return { status: 'invalid', errors: [r.error] };
    ({ value: plan, ref: planRef } = r);
  }
  const admission = missionDir === undefined ? undefined : delegationAdmission({ missionDir: resolve(root, missionDir), phase, now });
  const contexts = {};
  for (const item of Array.isArray(spec?.items) ? spec.items : []) {
    if (item?.context === undefined) continue;
    const c = item.context;
    if (!c || typeof c !== 'object' || Object.keys(c).sort().join() !== 'handoff,packet') return { status: 'invalid', errors: [diag('context-invalid', `${item.id}: context must be {packet, handoff}`)] };
    const p = readReference(root, c.packet), h = readReference(root, c.handoff);
    if (p.error || h.error) return { status: 'invalid', errors: [p.error ?? h.error] };
    // No recipient session is supplied: natively attested packets refuse here and must be rebuilt inline.
    const verified = await verifyContextHandoff({ directory: root, packet: p.value, handoff: h.value, now: new Date(now).toISOString() }).catch(() => false);
    contexts[item.id] = { verified, packet: p.value, handoff: h.value, packetRef: p.ref, handoffRef: h.ref };
  }
  let task, derivation, decision;
  try {
    ({ task, derivation } = deriveDelegationTask(spec, { plan, planRef, admission, contexts }));
    decision = decideDelegation(task);
  } catch (error) { return { status: 'invalid', errors: [diag('delegation-invalid', sanitize(error))] }; }
  let runner = { projectable: false, reason: 'no harness selected (--harness claude-code|codex)' };
  if (harness !== undefined) {
    try { runner = { projectable: true, adapter: HARNESS_ADAPTER[harness], plan: bindRunnerContext(toRunnerPlan(decision, { adapter: HARNESS_ADAPTER[harness] }), derivation) }; }
    catch (error) { runner = { projectable: false, reason: sanitize(error) }; }
  }
  return {
    status: decision.mode === 'stopped' ? 'refused' : 'planned', kind: 'aee.delegation.plan', version: 1,
    task: task.id, budgetSource: admission ? 'recorded G.4 decision' : 'declared in spec', derivation, decision,
    measurement: decision.mode === 'stopped' ? null : measureDecision(decision, task), runner,
    execution: decision.mode === 'stopped' ? 'stopped: no new or dependent work; the native lifecycle decides any resumption'
      : runner.projectable ? 'planned only: run the projected plan with `aee workflow run PLAN.json --budget B.json --require-gates`; each launch requires its own admission'
        : 'planned only: the principal executes direct work and operations natively and launches role missions by stage under native admission',
    errors: [],
  };
}

/**
 * INT-09E E-19-R3: owner-attested release of a quarantined workspace (audited; files are never touched).
 * @param {{ cwd: string, ownerAttested?: boolean, reason?: string }} input
 */
export async function releaseQuarantine({ cwd, ownerAttested, reason, dryRun = false }) {
  const root = workspace(cwd);
  if (!root) return { status: 'invalid', errors: [diag('cwd-invalid', 'An explicit absolute, non-symlinked workspace is required')] };
  const stateDir = quarantineRoot(process.env);
  if (!stateDir) return { status: 'invalid', errors: [diag('state-dir-invalid', 'AEE_STATE_DIR must be absolute')] };
  const current = await quarantineStatus(stateDir, root);
  const previous = current ? { status: current.status, mission: current.mission ?? null, at: current.at ?? null, undeclared: current.undeclared ?? [] } : null;
  if (dryRun) return { status: current ? 'quarantined' : 'unchanged', released: false, dryRun: true, previous, errors: [] };
  if (ownerAttested !== true) return { status: 'refused', errors: [diag('owner-attestation-required', 'Release requires --owner-attested after inspecting the workspace (AEE never deletes or restores files)')] };
  if (!current) return { status: 'unchanged', released: false, errors: [] };
  await quarantineClear(stateDir, root, { event: 'released', reason: reason ?? null, owner: true });
  return { status: 'released', released: true, previous, errors: [] };
}


/** Read-only quarantine evidence for an owner decision. */
export async function inspectQuarantine({ cwd, identityKey }) {
  const root = workspace(cwd), stateDir = quarantineRoot(process.env);
  if (!root || !stateDir) return { status: 'invalid', errors: [diag('quarantine-location-invalid', 'Explicit workspace and absolute state directory required')] };
  return { status: 'inspected', ...await inspectQuarantineState(stateDir, root, { identityKey }), errors: [] };
}

/** Owner rebind requires evidence from a current inspect operation. */
export async function rebindQuarantine({ cwd, ownerAttested, reason, inspectionHash, identityKey, dryRun = false }) {
  const root = workspace(cwd), stateDir = quarantineRoot(process.env);
  if (!root || !stateDir) return { status: 'invalid', errors: [diag('quarantine-location-invalid', 'Explicit workspace and absolute state directory required')] };
  if (dryRun) return { status: 'inspected', dryRun: true, ...await inspectQuarantineState(stateDir, root, { identityKey }), errors: [] };
  try { return { ...await rebindQuarantineState(stateDir, root, { owner: ownerAttested === true, reason, inspectionHash, identityKey }), errors: [] }; }
  catch (error) { return { status: 'refused', errors: [diag('quarantine-rebind-refused', error.message)] }; }
}
