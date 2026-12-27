// @ts-check
// Dispatcher: parse → help/version → resolve -C → availability → safety gate → trusted handler → one result.
// The CLI is a presentation and dispatch boundary: services keep business policy and re-validate paths.
import { lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgv } from './parse.mjs';
import { helpModel, renderHelp } from './help.mjs';
import { CliError, EXIT, envelope, exitCodeFor, fail, normalizeResult, redactText } from './result.mjs';
import { createSupervisor, resolveDeadline } from '../services/execution/index.mjs';

const DESCENDANT_STATES = ['confirmed', 'unresolved', 'unobserved', 'not-applicable'];
const text = (v, max = 300) => (typeof v === 'string' && v.length <= max ? v : null);
const count = v => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/**
 * Validate handler-reported execution evidence (INT-09D2.1). Unknown or malformed fields are dropped; a missing
 * or invalid descendant state is never upgraded. Bounded: whitelisted fields, short strings, integer counts.
 * @returns {{ descendants: { state: string, boundary: string|null, reason: string|null, runnerManaged: { tracked: number, confirmed: number, unresolved: number }|null },
 *   reconcile: { required: boolean, command: string|null, reason: string|null }|null }|null}
 */
export function validateExecutionEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object') return null;
  const d = evidence.descendants && typeof evidence.descendants === 'object' ? evidence.descendants : {};
  const state = DESCENDANT_STATES.includes(d.state) ? d.state : 'unobserved';
  const rm = d.runnerManaged;
  const rmValid = rm && typeof rm === 'object' && [rm.tracked, rm.confirmed, rm.unresolved].every(x => count(x) !== null) && rm.confirmed + rm.unresolved <= rm.tracked;
  const runnerManaged = rmValid ? { tracked: rm.tracked, confirmed: rm.confirmed, unresolved: rm.unresolved } : null;
  const boundary = text(d.boundary, 200);
  // Fail closed: malformed counts degrade to unresolved; counts admitting unresolved or unconfirmed descendants are
  // never resolved; "confirmed" needs strictly positive fully confirmed counts or a named boundary (zero counts
  // establish nothing).
  let coherent = state;
  if (rm !== undefined && !rmValid) coherent = 'unresolved';
  else if (state !== 'unresolved' && runnerManaged && (runnerManaged.unresolved > 0 || runnerManaged.confirmed < runnerManaged.tracked)) coherent = 'unresolved';
  else if (state === 'confirmed' && !fullyConfirmed(runnerManaged) && !boundary) coherent = 'unobserved';
  const r = evidence.reconcile && typeof evidence.reconcile === 'object' ? evidence.reconcile : null;
  return {
    descendants: { state: coherent, boundary, reason: text(d.reason), runnerManaged, source: 'handler-reported' },
    // A reconcile requirement that is not exactly `false` is treated as required.
    reconcile: r ? { required: r.required !== false, command: text(r.command), reason: text(r.reason) } : null,
  };
}

/** Strictly positive, internally consistent, fully confirmed counts. */
export const fullyConfirmed = rm => Boolean(rm) && rm.tracked > 0 && rm.confirmed === rm.tracked && rm.unresolved === 0;
const UNCERTAIN = ['unresolved', 'unobserved'];

/** Accumulated uncertainty of a report: carried boundaries (null = unnamed, never resolvable) and tracked floor. */
const carryOf = d => d.uncertainty ?? { boundaries: [d.boundary ?? null], trackedFloor: d.runnerManaged?.tracked ?? 0 };

/**
 * Single transition rule for successive descendant reports (INT-09D2.1-R2). Uncertainty accumulates and never
 * resets: successive unresolved/unobserved reports merge their boundaries and keep the highest tracked count, and the
 * strongest state (unresolved over unobserved). Only a `confirmed` report with fully confirmed, strictly positive
 * counts that covers the single carried, named boundary and at least the carried tracked floor resolves it.
 * Anything else — not-applicable, absent, zero, partial or invalid counts, another, missing or several boundaries —
 * keeps the uncertainty. A first report, or one following resolved evidence, is taken as validated.
 * @returns the effective descendants (uncertain ones carry `uncertainty: { boundaries, trackedFloor }`)
 */
export function transitionEvidence(previous, next) {
  const uncertain = d => Boolean(d) && UNCERTAIN.includes(d.state);
  if (!uncertain(previous)) return uncertain(next) ? { ...next, uncertainty: carryOf(next) } : next;
  const carried = carryOf(previous);
  if (uncertain(next)) {
    const incoming = carryOf(next);
    return { ...next, state: previous.state === 'unresolved' || next.state === 'unresolved' ? 'unresolved' : 'unobserved',
      uncertainty: { boundaries: [...new Set([...carried.boundaries, ...incoming.boundaries])], trackedFloor: Math.max(carried.trackedFloor, incoming.trackedFloor) } };
  }
  const [only] = carried.boundaries;
  const covers = next.state === 'confirmed' && fullyConfirmed(next.runnerManaged) && carried.boundaries.length === 1 && only !== null
    && next.boundary === only && next.runnerManaged.tracked >= carried.trackedFloor;
  return covers ? next : { ...previous, reason: `resolution rejected: insufficient evidence for ${carried.boundaries.map(b => b ?? '(unnamed)').join(', ')}` };
}

/**
 * Effective gate for the parsed invocation. Unknown or missing classifications fail closed.
 * @returns {{gate: string, reason: string|null, target: any}}
 */
export function effectiveGate(command, values) {
  if (command.effect === 'read') return { gate: 'read', reason: null, target: null };
  if (command.effect !== 'write') return { gate: 'refused', reason: 'missing safety classification', target: null };
  for (const rule of command.gateRules ?? []) {
    if (Object.entries(rule.when).every(([k, allowed]) => values[k] !== undefined && [].concat(values[k]).some(v => allowed.includes(v)))) {
      return { gate: rule.gate, reason: rule.reason, target: rule.target ?? command.target ?? null };
    }
  }
  const known = ['none', 'confirmation', 'consent', 'authorization', 'refused'];
  return known.includes(command.gate) ? { gate: command.gate, reason: null, target: command.target ?? null } : { gate: 'refused', reason: 'unknown safety classification', target: null };
}

/**
 * Explicit root for writes outside the project. Lexical checks are not sufficient: the root itself
 * must not be a symbolic link, and services re-validate every write path at apply time.
 */
export async function validateRoot(root) {
  if (!path.isAbsolute(root)) throw new CliError('usage', '--root must be an absolute path');
  const info = await lstat(root).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) return { path: path.normalize(root), real: null, exists: false };
  if (info.isSymbolicLink()) throw new CliError('refused', `symlinked root refused: ${root}`, { gate: 'root' }, [{ command: 'aee ... --root REAL_DIRECTORY', reason: 'Pass the real directory explicitly' }]);
  if (!info.isDirectory()) throw new CliError('usage', `--root is not a directory: ${root}`);
  return { path: path.normalize(root), real: await realpath(root), exists: true };
}

function requireTarget(command, target, values) {
  if (!target) return null;
  for (const name of target.require ?? []) {
    if (values[name] === undefined || (Array.isArray(values[name]) && values[name].length !== 1)) {
      throw new CliError('usage', `aee ${command.path.join(' ')} requires an explicit single --${name}`, { gate: 'target', missing: name });
    }
  }
  const rootNeeded = target.root === 'required' || (target.rootWhen && Object.entries(target.rootWhen).every(([k, allowed]) => allowed.includes(values[k])));
  if (rootNeeded && values.root === undefined) throw new CliError('usage', `aee ${command.path.join(' ')} writes outside the project and requires an explicit --root`, { gate: 'target', missing: 'root' });
  if (target.scope && values.scope !== undefined && values.scope !== target.scope) throw new CliError('usage', 'scope does not match the resource target');
  const selector = target.resource;
  const id = selector ? values[selector.argument ?? selector.option] : undefined;
  if (selector && (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id))) throw new CliError('usage', 'consent requires one exact resource identifier');
  return Object.freeze({ ownership: target.ownership ?? 'native', scope: target.scope ?? values.scope,
    ...(selector ? { resource: Object.freeze({ kind: selector.kind, id }) } : {}),
    ...(values.harness !== undefined ? { harness: Array.isArray(values.harness) ? values.harness[0] : values.harness } : {}),
    ...(values.root !== undefined ? { root: values.root } : {}), command: command.path.join('.') });
}

/**
 * Decide whether the dispatcher may invoke the handler. Business authorization is never satisfiable here.
 * @returns {Promise<{class: string, satisfiedBy: 'yes'|'prompt'|'dry-run'|null}|null>}
 */
export async function enforceGate(command, parsed, io, interactive, signal = undefined) {
  const values = { ...parsed.args, ...parsed.options };
  const { gate, reason, target } = effectiveGate(command, values);
  if (gate === 'read') return null;
  const dryRun = parsed.options['dry-run'] === true;
  const id = command.path.join(' ');
  if (gate === 'refused') {
    throw new CliError('refused', `aee ${id} is refused: ${reason ?? 'fail-closed'}`, { gate }, []);
  }
  if (gate === 'authorization') {
    throw new CliError('refused', `aee ${id} requires business authorization, which the v1.0 CLI cannot satisfy (not by --yes, a prompt or the environment)`,
      { gate }, [{ command: 'owner decision', reason: 'The owner records the authorization through the reviewed owner-controlled mechanism' }]);
  }
  const binding = requireTarget(command, target, values);
  const decision = satisfiedBy => Object.freeze({ class: gate, satisfiedBy, ...(binding ? { target: binding } : {}) });
  if (gate === 'none') return decision(null);
  if (dryRun) return decision('dry-run');
  if (parsed.options.yes === true) return decision('yes');
  // Contract §3.2: consent is satisfied by --yes together with the explicit target, never by a bare prompt.
  if (gate === 'confirmation' && interactive && io.confirm) {
    const accepted = await io.confirm(`Confirm: aee ${id}? Type yes: `, { signal });
    if (signal?.aborted) return { class: gate, satisfiedBy: null, interrupted: true };
    if (accepted) return decision('prompt');
    throw new CliError('refused', `aee ${id} was not confirmed; nothing changed`, { gate });
  }
  throw new CliError('refused', `aee ${id} requires ${gate}; rerun with --yes${gate === 'consent' ? ' and the explicit target' : ''} (use --dry-run to see the plan)`,
    { gate }, [{ command: `aee ${id} --dry-run`, reason: 'Review the plan first' }]);
}

/**
 * Run one CLI invocation. Writes exactly one result to io.stdout; diagnostics go to io.stderr.
 * @param {string[]} argv
 * @param {{ registry: any, handlers: Record<string, any>, io: { stdout: (s: string) => void, stderr: (s: string) => void,
 *   stdinIsTTY?: boolean, stderrIsTTY?: boolean, confirm?: (q: string) => Promise<boolean> }, env?: Record<string, string|undefined>,
 *   cwd?: string, signal?: AbortSignal, onSignal?: (listener: (name: 'SIGINT'|'SIGTERM') => void) => () => void,
 *   graceMs?: number, killMs?: number, exitOnUnresolved?: boolean, onSettled?: (outcome: { forceExit: boolean }) => void }} deps
 * @returns {Promise<number>} exit code
 */
export async function runCli(argv, deps) {
  const { registry, handlers } = deps;
  // Every human-readable byte (stdout text, stderr diagnostics, verbose/debug) is text-redacted.
  // The JSON envelope is redacted structurally in envelope() and written unaltered (stays valid JSON).
  const io = { ...deps.io, stderr: s => deps.io.stderr(redactText(s)), stdoutText: s => deps.io.stdout(redactText(s)), stdoutJson: s => deps.io.stdout(s) };
  const env = deps.env ?? {};
  let parsed = null;
  let commandId = null;
  // Execution supervision (INT-09D2): one stop request (first signal or deadline) aborts context.signal;
  // a second signal forces immediate child termination. Exactly one terminal result is emitted.
  const graceMs = deps.graceMs ?? 2000;
  const killMs = deps.killMs ?? 2000;
  const startedAt = Date.now();
  const controller = new AbortController();
  const supervisor = createSupervisor({ graceMs, killMs, ...(deps.signalProcess ? { signalProcess: deps.signalProcess } : {}) });
  let stop = null;
  let forced = false;
  let wakeForce = () => {};
  const forcedPromise = new Promise(resolve => { wakeForce = resolve; });
  const timers = [];
  const requestStop = request => {
    if (!stop) { stop = request; controller.abort(request); return; }
    if (request.reason === 'signal' && !forced) { forced = true; supervisor.terminate({ force: true }); wakeForce(); }
  };
  const onExternalAbort = () => requestStop({ reason: 'signal', signal: deps.signal?.reason?.signal === 'SIGTERM' ? 'SIGTERM' : 'SIGINT' });
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const unsubscribe = deps.onSignal?.(name => requestStop({ reason: 'signal', signal: name })) ?? (() => {});
  let emitted = false;
  let forceExit = false;
  const jsonRequested = (() => { const end = argv.indexOf('--'); return (end === -1 ? argv : argv.slice(0, end)).includes('--json'); })();
  const quietRequested = argv.slice(0, argv.indexOf('--') === -1 ? undefined : argv.indexOf('--')).some(a => a === '-q' || a === '--quiet');
  const emit = (result, render) => {
    if (emitted) return exitCodeFor(normalizeResult(result).error);
    emitted = true;
    const normalized = normalizeResult(result);
    const json = parsed?.globals.json ?? jsonRequested;
    const quiet = parsed?.globals.quiet ?? quietRequested;
    const env_ = envelope(commandId, normalized);
    if (json) io.stdoutJson(JSON.stringify(env_) + '\n');
    else if (env_.data) io.stdoutText(render ? render(env_.data) : JSON.stringify(env_.data, null, 2) + '\n');
    if (!quiet) for (const w of env_.warnings) io.stderr(`warning: ${w}\n`);
    if (!normalized.ok) {
      const e = env_.error;
      if (!quiet || !json) {
        io.stderr(`aee: ${e.code}: ${e.message}\n`);
        if (e.details?.suggestions?.length) io.stderr(`did you mean: ${e.details.suggestions.join(', ')}?\n`);
      }
    }
    if (!quiet) for (const n of env_.next) io.stderr(`next: ${n.command} — ${n.reason}\n`);
    return env_.exitCode;
  };
  try {
    parsed = parseArgv(argv, registry);
    const g = parsed.globals;
    const interactive = Boolean(io.stdinIsTTY && io.stderrIsTTY) && !g.nonInteractive && !g.json && env.AEE_NON_INTERACTIVE !== '1';
    const log = (level, message) => { if (!g.quiet && g.verbose >= level) io.stderr(`aee: ${message}\n`); };
    if (parsed.kind === 'root' || parsed.kind === 'help') {
      commandId = 'help';
      return emit(normalizeResult({ ok: true, data: helpModel(registry, parsed.path), warnings: [], next: [], error: null }), renderHelp);
    }
    const command = parsed.command;
    commandId = command.id;
    // Resolution root for project-scoped commands; never chdir, children get explicit paths.
    const base = deps.cwd ?? process.cwd();
    const directory = g.directory === null ? base : path.resolve(base, g.directory);
    const dirInfo = await stat(directory).catch(() => null);
    if (!dirInfo?.isDirectory()) throw new CliError('unavailable', `-C directory not found: ${directory}`);
    if (command.availability !== 'implemented') {
      throw new CliError('unavailable', `aee ${command.path.join(' ')} is planned (${command.owner}) and not implemented in this version; nothing was executed`,
        { availability: command.availability, owner: command.owner, ...(command.legacy ? { legacy: `aee ${command.legacy}` } : {}) },
        command.legacy ? [{ command: `aee ${command.legacy}`, reason: 'Existing legacy form (compatibility facade)' }] : []);
    }
    const entry = Object.hasOwn(handlers, command.handler) ? handlers[command.handler] : null;
    if (!entry || typeof entry.run !== 'function') throw new CliError('failed', `no trusted handler for ${command.id}`);
    const root = parsed.options.root !== undefined ? await validateRoot(parsed.options.root) : null;
    const stopError = (started, extra = {}) => new CliError('interrupted',
      stop.reason === 'deadline' ? `deadline exceeded for aee ${command.path.join(' ')}` : `aee ${command.path.join(' ')} interrupted by ${stop.signal}`,
      { reason: stop.reason, ...(stop.signal ? { signal: stop.signal } : {}), cancellation: { requested: true, executionStarted: started, ...extra } },
      extra.termination === 'unresolved' || extra.reconciliation?.required
        ? [extra.reconciliation?.command ? { command: extra.reconciliation.command, reason: extra.reconciliation.reason ?? 'Reconcile before any retry' }
          : { command: 'aee session status', reason: 'Execution state unresolved; reconcile before any retry' }] : []);
    // Deadline: the earliest applicable deadline (contract §4.6); handlers that own their deadline
    // (e.g. session wait) get a backstop one grace period later.
    const { deadline } = resolveDeadline({ start: startedAt, cliTimeoutMs: parsed.options.timeout ?? null });
    if (deadline !== null) {
      const at = deadline + (entry.ownsDeadline ? graceMs : 0);
      timers.push(setTimeout(() => requestStop({ reason: 'deadline' }), Math.max(0, at - Date.now())));
    }
    if (stop) throw stopError(false);
    const gateDecision = await enforceGate(command, parsed, io, interactive, controller.signal);
    const resolvedDirectory = await realpath(directory);
    const gate = gateDecision?.target ? Object.freeze({ ...gateDecision,
      target: Object.freeze({ ...gateDecision.target, directory: resolvedDirectory }) }) : gateDecision;
    if (stop || gate?.interrupted) throw stopError(false);
    log(2, `resolved ${command.id} in ${directory}${gate ? ` (gate ${gate.class}${gate.satisfiedBy ? ` via ${gate.satisfiedBy}` : ''})` : ''}`);
    const request = Object.freeze({ arguments: Object.freeze({ ...parsed.args }), options: Object.freeze({ ...parsed.options }), passthrough: Object.freeze([...parsed.passthrough]) });
    const signal = controller.signal;
    // Latest handler-reported execution evidence; read synchronously at shutdown (never awaited).
    let reported = null;
    let groupRefused = false;
    const context = Object.freeze({
      command: command.id, cwd: resolvedDirectory, root, dryRun: parsed.options['dry-run'] === true, gate,
      output: Object.freeze({ json: g.json, quiet: g.quiet, verbosity: g.verbose, debug: g.debug, color: !g.json && !g.noColor && Boolean(io.stderrIsTTY) && env.NO_COLOR === undefined, interactive }),
      timeoutMs: parsed.options.timeout ?? null, deadline, signal, log, registry,
      // Register a spawned ChildProcess for bounded termination on cancellation. Process-group mode stays
      // disabled (INT-09D2 restriction, SEC-02) unless a test harness explicitly enables it.
      track: (child, options) => {
        if (options?.group && deps.allowGroupTracking !== true) {
          // Never leave the child untracked: fall back to direct-child tracking and report the refusal.
          groupRefused = true;
          log(1, 'process-group tracking is disabled until SEC-02 is qualified; tracking the direct child only');
          return supervisor.track(child);
        }
        return supervisor.track(child, options);
      },
      // Report execution evidence about boundaries the dispatcher cannot observe (e.g. runner-managed or
      // app-server descendants). Synchronous and bounded; the last valid report wins.
      reportExecution: evidence => {
        const v = validateExecutionEvidence(evidence);
        if (!v) return false;
        // One transition rule: uncertainty is only cleared by covering, fully confirmed, positive evidence.
        // Reconciliation is monotonic: once required it stays required (an earlier command is kept unless replaced).
        const reconcile = reported?.reconcile?.required
          ? { ...reported.reconcile, ...(v.reconcile?.required && v.reconcile.command ? { command: v.reconcile.command, reason: v.reconcile.reason } : {}), required: true }
          : v.reconcile;
        reported = { ...v, reconcile, descendants: transitionEvidence(reported?.descendants ?? null, v.descendants), afterStop: Boolean(stop) };
        return true;
      },
    });
    let handlerSettled = null;
    const settled = Promise.resolve().then(() => entry.run(request, context)).then(value => ({ value }), error => ({ error }))
      .then(r => { handlerSettled = r.error ? 'threw' : 'returned'; return r; });
    const aborted = new Promise(resolve => { if (signal.aborted) resolve(null); else signal.addEventListener('abort', () => resolve(null), { once: true }); });
    const outcome = await Promise.race([settled, aborted]);
    if (outcome && !stop) {
      // Cleanup of children still tracked at completion; an unconfirmed group is reported, never guessed.
      const cleanup = supervisor.size ? await supervisor.terminate() : { unresolved: 0 };
      if (outcome.error) throw outcome.error;
      const extraWarnings = [
        ...(cleanup.unresolved ? [`${cleanup.unresolved} tracked process(es) or group(s) not confirmed terminated; ownership could not be established, no signal sent`] : []),
        ...(groupRefused ? ['process-group tracking refused (SEC-02); only the direct child was tracked'] : []),
      ];
      const value = extraWarnings.length && outcome.value && Array.isArray(outcome.value.warnings)
        ? { ...outcome.value, warnings: [...outcome.value.warnings, ...extraWarnings] } : outcome.value;
      return emit(value, entry.render);
    }
    // Stop requested while the handler runs: request → acknowledge (bounded) → confirm termination.
    const children = supervisor.terminate({ force: forced });
    const sleep = ms => new Promise(resolve => { timers.push(setTimeout(resolve, ms)); });
    const acknowledged = outcome ? true : await Promise.race([settled.then(() => true), sleep(graceMs).then(() => false), forcedPromise.then(() => false)]);
    const childResult = await children;
    const inProcess = acknowledged ? 'stopped' : deps.exitOnUnresolved ? 'terminated-by-exit' : 'unresolved';
    forceExit = !acknowledged && Boolean(deps.exitOnUnresolved);
    // Descendants: a direct-child exit never implies descendant termination. Without a handler report, any
    // tracked direct child leaves its descendants `unobserved`; with none tracked, no boundary was registered.
    // A process group observed empty (test-only group mode) is direct evidence for its in-group descendants.
    const cov = supervisor.coverage();
    const groupEvidence = cov.tracked > 0 && cov.groups === cov.tracked && cov.groupsGone === cov.tracked
      ? { state: 'confirmed', boundary: 'tracked process groups', reason: 'every tracked group observed empty', runnerManaged: null, source: 'supervisor' } : null;
    // A handler still pending at shutdown cannot confirm through a report made before the stop request.
    let usable = reported && !(handlerSettled === null && !reported.afterStop && ['confirmed', 'not-applicable'].includes(reported.descendants.state))
      ? reported.descendants
      : reported ? { ...reported.descendants, state: 'unobserved', reason: 'report predates the stop and the handler did not settle' } : null;
    // "not-applicable" is incoherent while a direct child was tracked: a relevant execution boundary exists.
    if (usable?.state === 'not-applicable' && childResult.tracked > 0) usable = { ...usable, state: 'unobserved', reason: 'a direct child was tracked; descendant termination not observed' };
    const descendants = usable ?? groupEvidence ?? { state: childResult.tracked ? 'unobserved' : 'not-applicable', boundary: null, reason: childResult.tracked ? 'no descendant evidence reported' : null, runnerManaged: null, source: 'dispatcher' };
    const termination = inProcess !== 'unresolved' && childResult.unresolved === 0 && ['confirmed', 'not-applicable'].includes(descendants.state) ? 'confirmed' : 'unresolved';
    const reconcileRequired = termination !== 'confirmed' || reported?.reconcile?.required === true;
    const handlerOutcome = handlerSettled ?? 'pending';
    throw stopError(true, { acknowledged, handler: handlerOutcome, inProcess, children: childResult, directChildren: childResult, descendants, termination,
      reconciliation: { required: reconcileRequired, ...(reported?.reconcile?.command ? { command: reported.reconcile.command } : {}), ...(reported?.reconcile?.reason ? { reason: reported.reconcile.reason } : {}) },
      retry: termination === 'confirmed' && !reconcileRequired ? 'reconcile recorded side effects before any retry' : 'blocked until reconciled' });
  } catch (error) {
    if (error instanceof CliError) {
      if (commandId === null && typeof error.commandId === 'string') commandId = error.commandId;
      return emit(fail(error.code, error.message, error.details, error.next));
    }
    if (parsed?.globals.debug && error?.stack) io.stderr(`${error.stack}\n`);
    return emit(fail('failed', error?.message ?? String(error)));
  } finally {
    for (const t of timers) clearTimeout(t);
    deps.signal?.removeEventListener('abort', onExternalAbort);
    unsubscribe();
    supervisor.dispose();
    deps.onSettled?.({ forceExit });
  }
}

export { EXIT, exitCodeFor };
