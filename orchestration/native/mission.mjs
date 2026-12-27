#!/usr/bin/env node
// Native mission lifecycle helper for direct Codex / Claude Code sessions (no runner).
// Reuses the budget gate, quota snapshot commands and closure budget summary. Deterministic:
// no model call, no dispatch, no network access except the owner-selected snapshot command.
// It records and decides; only a registered native hook (Claude Code PreToolUse) can block.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appendFile, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { admitDispatch, assertPolicyContinuation, idleSlide, normalizeSnapshot, PHASES, validateBudgetPolicy } from '../../core/budget-gate.mjs';
import { budgetSummary } from '../../core/mission-closure.mjs';

const VERSION = 1;
const ROLES = ['validator', 'reviewer'];
const VERDICTS = ['pass', 'fail', 'blocked'];
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const hash = value => createHash('sha256').update(value).digest('hex');
const files = dir => ({ mission: path.join(dir, 'mission.json'), decisions: path.join(dir, 'decisions.jsonl'),
  gates: path.join(dir, 'gates.jsonl'), closure: path.join(dir, 'closure.json') });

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

const append = (file, record) => appendFile(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
async function lines(file) {
  let text;
  try { text = await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// Same budget file as the runner: { policy, snapshotCommand: [absolute executable, ...args], baseline? }.
export function validateBudgetFile(budget) {
  const { policy, snapshotCommand } = budget ?? {};
  validateBudgetPolicy(policy);
  if (!Array.isArray(snapshotCommand) || !snapshotCommand.length || !snapshotCommand.every(a => typeof a === 'string') || !path.isAbsolute(snapshotCommand[0])) {
    throw new Error('budget snapshotCommand must be an argument array with an absolute executable');
  }
  return budget;
}

// Acquisition failure is not an error for admission: the gate refuses a missing snapshot.
export async function acquire(command, { timeout = 30000 } = {}) {
  try {
    const { stdout } = await promisify(execFile)(command[0], command.slice(1), { timeout, maxBuffer: 1 << 20 });
    const snapshot = JSON.parse(stdout);
    normalizeSnapshot(snapshot);
    return { snapshot, error: null };
  } catch (error) {
    return { snapshot: undefined, error: String(error.message ?? error).split('\n')[0].slice(0, 300) };
  }
}

export async function readMission(dir) {
  await privateDir(dir, false);
  return JSON.parse(await readFile(files(dir).mission, 'utf8'));
}

// Entry gate: validates the budget, acquires the baseline and records prerequisites. Refuses to restart.
export async function begin(dir, budget, { task = null, gates = ROLES, telemetry = { status: 'unknown', reason: 'not supplied' }, now = Date.now() } = {}) {
  validateBudgetFile(budget);
  if (!gates.length || gates.some(g => !ROLES.includes(g)) || new Set(gates).size !== gates.length) throw new Error(`gates must be distinct values of ${ROLES.join(', ')}`);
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
  } else normalizeSnapshot(baseline);
  const record = { version: VERSION, startedAt: new Date(now).toISOString(), task, gates, policy: budget.policy,
    snapshotCommand: budget.snapshotCommand, baseline, prerequisites };
  await writeAtomic(f.mission, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

// Owner overrides may only be appended (same rule as the runner journal).
export async function override(dir, policy) {
  const mission = await readMission(dir);
  validateBudgetPolicy(policy);
  assertPolicyContinuation(mission.policy, policy);
  await writeAtomic(files(dir).mission, `${JSON.stringify({ ...mission, policy }, null, 2)}\n`);
  return policy;
}

// One admission decision at a native boundary; every decision is recorded, including refusals.
export async function admit(dir, phase, { now, snapshot, via = 'command' } = {}) {
  if (!PHASES.includes(phase)) throw new Error(`phase must be one of ${PHASES.join(', ')}`);
  const mission = await readMission(dir);
  const prior = await lines(files(dir).decisions);
  const correctionsUsed = prior.filter(d => d.decision.phase === 'correction' && d.decision.admit).length;
  let current = snapshot, acquisitionError = null;
  if (current === undefined) ({ snapshot: current, error: acquisitionError } = await acquire(mission.snapshotCommand));
  const decision = admitDispatch({ policy: mission.policy, phase, baseline: mission.baseline, current, now: now ?? Date.now(), correctionsUsed });
  if (acquisitionError) decision.reasons.push(`acquisition: ${acquisitionError}`);
  await append(files(dir).decisions, { type: 'budget', id: 'native', via, decision });
  return decision;
}

export async function recordGate(dir, { role, verdict, candidate, now = Date.now() }) {
  await readMission(dir);
  if (!ROLES.includes(role) || !VERDICTS.includes(verdict) || typeof candidate !== 'string' || !candidate.trim()) {
    throw new Error(`gate requires role (${ROLES.join('|')}), verdict (${VERDICTS.join('|')}) and a candidate identifier`);
  }
  const record = { type: 'gate', role, verdict, candidate, at: new Date(now).toISOString() };
  await append(files(dir).gates, record);
  return record;
}

// Account-level window movement since the baseline; never attributed to the mission alone.
function quotaMovement(baseline, current) {
  if (!current) return { status: 'unavailable' };
  const before = normalizeSnapshot(baseline), after = normalizeSnapshot(current);
  const windows = {};
  for (const [name, w] of Object.entries(after.windows)) {
    const b = before.windows[name];
    const slid = b && b.resetsAt !== w.resetsAt;
    windows[name] = !b ? { status: 'missing-baseline' } : slid && !idleSlide(before, name, b, w) ? { status: 'reset', used: w.used }
      : { status: 'measured', baselineUsed: b.used, used: w.used, delta: w.used - b.used, ...(slid ? { baselineWindow: 'idle-slid' } : {}) };
  }
  return { status: 'measured', source: after.source, capturedAt: after.capturedAt, windows, missionAttribution: 'not-inferred' };
}

// Deterministic native closure: gates on the frozen candidate, recorded budget decisions,
// optional quota movement and an optional telemetry-measure result (status/gaps/fingerprint only).
export async function close(dir, { candidate, snapshot, measurement = null, now = Date.now() } = {}) {
  const mission = await readMission(dir);
  if (typeof candidate !== 'string' || !candidate.trim()) throw new Error('close requires the frozen candidate identifier');
  const decisions = await lines(files(dir).decisions);
  const gateRows = await lines(files(dir).gates);
  const reasons = new Set();
  const verdicts = mission.gates.map(role => {
    const last = gateRows.filter(g => g.role === role && g.candidate === candidate).at(-1);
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
  let quota = { status: 'not-requested' };
  if (snapshot !== null) {
    let current = snapshot;
    if (current === undefined) current = (await acquire(mission.snapshotCommand)).snapshot;
    try { quota = quotaMovement(mission.baseline, current); } catch { quota = { status: 'invalid' }; }
  }
  const measured = measurement ? { schema: measurement.schema ?? null, status: measurement.status ?? null, gaps: measurement.gaps ?? [],
    inputFingerprint: measurement.inputFingerprint ?? null } : { status: 'not-supplied' };
  const status = verdicts.some(v => v.verdict === 'blocked') || (lastDecision && !lastDecision.admit) ? 'blocked'
    : verdicts.every(v => v.verdict === 'pass') && decisions.length ? 'closed' : 'incomplete';
  const body = { version: VERSION, task: mission.task, status, reasons: [...reasons].sort(), candidate, gates: verdicts,
    // Recorded decisions are not proof of enforcement: only hook decisions blocked anything natively.
    budget: { ...budget, enforced: false, enforcement: decisions.some(d => d.via === 'hook') ? 'hook-subagent-launch-only' : 'advisory', correctionsUsed: decisions.filter(d => d.decision.phase === 'correction' && d.decision.admit).length },
    quota, measurement: measured, prerequisites: mission.prerequisites,
    limitations: ['Native admission is enforced only where a registered native hook calls it; otherwise it is advisory.',
      'Quota movement is account-level and includes concurrent sessions; it is not mission attribution.',
      'Gate verdicts are recorded by the coordinating session; independence relies on native fresh contexts.'] };
  const closure = { ...body, fingerprint: hash(canonical(body)), closedAt: new Date(now).toISOString() };
  await writeAtomic(files(dir).closure, `${JSON.stringify(closure, null, 2)}\n`);
  return closure;
}

export async function status(dir, { now = Date.now() } = {}) {
  const mission = await readMission(dir);
  const decisions = await lines(files(dir).decisions);
  const gateRows = await lines(files(dir).gates);
  return { task: mission.task, startedAt: mission.startedAt, deadline: mission.policy.deadline,
    remainingMs: Date.parse(mission.policy.deadline) - now, admissions: decisions.length,
    lastDecision: decisions.at(-1)?.decision ?? null, gates: gateRows.slice(-4), prerequisites: mission.prerequisites };
}

// Registered AEE Claude Code profile names (integrations/harnesses/claude-code/profiles) -> gate role.
export const GATE_PROFILES = { 'aee-validator': 'validator', 'aee-reviewer': 'reviewer' };
// Validation only for an exact registered gate profile name whose role the mission declared.
// Prompt, description and any other model text are never read; everything else is execution,
// the stricter threshold. The type is still model-selected: classification is not identity proof.
export function hookPhase(input, gates) {
  const type = input?.tool_input?.subagent_type;
  const role = typeof type === 'string' && Object.hasOwn(GATE_PROFILES, type) ? GATE_PROFILES[type] : null;
  return role && gates.includes(role) ? 'validation' : 'execution';
}

// Claude Code PreToolUse adapter for subagent launches. Exit 2 blocks the tool call natively.
// No active mission (none begun, or closed) in the directory: pass through outside AEE missions.
export async function hook(dir, input, { now } = {}) {
  // Only a missing mission passes through; any other inspection error fails closed.
  try { await lstat(files(dir).mission); } catch (error) {
    if (error.code === 'ENOENT') return { code: 0, message: '' };
    return { code: 2, message: `AEE budget admission unavailable (${error.code ?? error.message}); delegation refused (fail closed).` };
  }
  try {
    await privateDir(dir, false);
    const phase = hookPhase(input, (await readMission(dir)).gates);
    const closed = await readFile(files(dir).closure, 'utf8').then(text => JSON.parse(text).status === 'closed', () => false);
    if (closed) return { code: 0, message: '' };
    const decision = await admit(dir, phase, { now, via: 'hook' });
    return decision.admit ? { code: 0, message: '' }
      : { code: 2, message: `AEE budget admission refused ${phase}: ${decision.reasons.join('; ')}. Stop new delegation; report to the owner.` };
  } catch (error) {
    return { code: 2, message: `AEE budget admission unavailable (${error.message}); delegation refused (fail closed).` };
  }
}

const USAGE = `usage: mission.mjs <command> --dir DIR [options]
  begin    --budget BUDGET.json [--task NAME] [--gates validator,reviewer] [--telemetry declared|unavailable|not-authorized|unknown --telemetry-reason TEXT]
  admit    --phase execution|correction|validation|closure     (exit 0 admitted, 3 refused)
  gate     --role validator|reviewer --verdict pass|fail|blocked --candidate ID
  override --policy POLICY.json                                 (appended owner overrides only)
  status
  close    --candidate ID [--measurement MEASUREMENT.json] [--no-quota]   (exit 0 closed, 3 otherwise)
  hook     (Claude Code PreToolUse stdin; exit 2 blocks the subagent launch)`;

function options(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!key.startsWith('--')) throw new Error(`unexpected argument ${key}`);
    if (key === '--no-quota') { out['no-quota'] = true; continue; }
    if (i + 1 >= args.length) throw new Error(`${key} requires a value`);
    out[key.slice(2)] = args[++i];
  }
  return out;
}

async function main([command, ...rest]) {
  let o;
  try { o = options(rest); } catch (error) { if (command === 'hook') { process.stderr.write(`${error.message}; delegation refused (fail closed).\n`); return 2; } throw error; }
  if (!o.dir) { if (command === 'hook') { process.stderr.write('AEE hook requires --dir; delegation refused (fail closed).\n'); return 2; } throw new Error(USAGE); }
  const dir = path.resolve(o.dir);
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  const print = value => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  if (command === 'begin') {
    print(await begin(dir, await json(o.budget), { task: o.task ?? null, gates: o.gates ? o.gates.split(',') : ROLES,
      telemetry: { status: o.telemetry ?? 'unknown', reason: o['telemetry-reason'] ?? (o.telemetry ? '' : 'not supplied') } }));
    return 0;
  }
  if (command === 'admit') { const d = await admit(dir, o.phase); print(d); return d.admit ? 0 : 3; }
  if (command === 'gate') { print(await recordGate(dir, { role: o.role, verdict: o.verdict, candidate: o.candidate })); return 0; }
  if (command === 'override') { print(await override(dir, await json(o.policy))); return 0; }
  if (command === 'status') { print(await status(dir)); return 0; }
  if (command === 'close') {
    const c = await close(dir, { candidate: o.candidate, snapshot: o['no-quota'] ? null : undefined, measurement: o.measurement ? await json(o.measurement) : null });
    print(c);
    return c.status === 'closed' ? 0 : 3;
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
