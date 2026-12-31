import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, writeFile, readFile, stat, chmod, symlink, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, symlinkSync } from 'node:fs';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { admit, begin, close, freeze, hook, hookObservations, hookPhase, override, recordGate, status } from '../orchestration/native/mission.mjs';

const { INTERFACE: MEASUREMENT_INTERFACE } = createRequire(import.meta.url)('../scripts/telemetry-measure.cjs');
const CLI = fileURLToPath(new URL('../orchestration/native/mission.mjs', import.meta.url));
const T0 = Date.parse('2026-12-26T20:00:00Z');
const at = minutes => new Date(T0 + minutes * 60000).toISOString();
const RESET = { fiveHour: at(300), weekly: at(10000) };
const zero = { correction: 0, validation: 0, closure: 0 };
const policy = { deadline: at(60), timeReserveMs: zero, maxSnapshotAgeMs: 600000, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 10, reserve: { correction: 2, validation: 2, closure: 1 } } } };
const claude = (minute, used) => ({ provider: 'claude', source: 'native', capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: used, resetsAt: RESET.fiveHour }, weekly: { usedPercent: 5, resetsAt: RESET.weekly } } });

// Synthetic snapshot command: prints the content of a file the test controls (no native CLI).
async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-native-'));
  const snap = path.join(dir, 'snapshot.json');
  const reader = path.join(dir, 'reader.mjs');
  await writeFile(reader, "import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[2], 'utf8'));\n");
  const budget = { policy, snapshotCommand: [process.execPath, reader, snap] };
  const set = s => writeFile(snap, JSON.stringify(s));
  await set(claude(0, 20));
  return { dir, mission: path.join(dir, 'mission'), budget, set, snap };
}

test('begin acquires the baseline into private state and refuses a restart', async () => {
  const f = await fixture();
  const record = await begin(f.mission, f.budget, { task: 'SYNTH', telemetry: { status: 'declared', reason: 'native task binding' }, now: T0 });
  assert.equal(record.baseline.windows.fiveHour.usedPercent, 20);
  assert.deepEqual(record.prerequisites.telemetry, { status: 'declared', reason: 'native task binding' });
  assert.equal((await stat(f.mission)).mode & 0o777, 0o700);
  assert.equal((await stat(path.join(f.mission, 'mission.json'))).mode & 0o777, 0o600);
  await assert.rejects(begin(f.mission, f.budget), /already begun/);
  await assert.rejects(begin(path.join(f.dir, 'bad'), { ...f.budget, snapshotCommand: ['relative'] }), /absolute executable/);
  await assert.rejects(begin(path.join(f.dir, 'bad2'), f.budget, { gates: ['author'] }), /gates must be/);
});

test('begin blocks when the baseline snapshot is unavailable', async () => {
  const f = await fixture();
  await rm(f.snap);
  await assert.rejects(begin(f.mission, f.budget, { now: T0 }), /blocked: baseline quota snapshot unavailable/);
  await assert.rejects(stat(path.join(f.mission, 'mission.json')), /ENOENT/);
});

test('admission reuses the budget gate per phase and records every decision', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { now: T0 });
  await f.set(claude(10, 24));
  assert.equal((await admit(f.mission, 'execution', { now: T0 + 11 * 60000 })).admit, true);
  await f.set(claude(20, 25));
  const refused = await admit(f.mission, 'execution', { now: T0 + 21 * 60000 });
  assert.equal(refused.admit, false);
  assert.match(refused.reasons.join(), /fiveHour: execution budget exhausted \(5\/5\)/);
  assert.equal((await admit(f.mission, 'validation', { now: T0 + 21 * 60000 })).admit, true, 'validation reserve stays available');
  assert.equal((await admit(f.mission, 'correction', { now: T0 + 21 * 60000 })).admit, true);
  assert.match((await admit(f.mission, 'correction', { now: T0 + 21 * 60000 })).reasons.join(), /correction allowance exhausted/);
  await assert.rejects(admit(f.mission, 'deploy'), /phase must be/);
  assert.equal((await status(f.mission, { now: T0 + 22 * 60000 })).admissions, 5);
});

test('acquisition failure, stale captures and the deadline refuse admission', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { now: T0 });
  await writeFile(f.snap, 'not json');
  const failed = await admit(f.mission, 'execution', { now: T0 + 60000 });
  assert.equal(failed.admit, false);
  assert.match(failed.reasons.join(), /missing or invalid current snapshot.*acquisition:/);
  await f.set(claude(1, 21));
  assert.match((await admit(f.mission, 'execution', { now: T0 + 30 * 60000 })).reasons.join(), /stale snapshot/);
  await f.set(claude(59, 21));
  assert.match((await admit(f.mission, 'closure', { now: T0 + 60 * 60000 })).reasons.join(), /closure deadline expired/);
});

test('overrides are append-only owner records', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { now: T0 });
  await assert.rejects(override(f.mission, { ...policy, deadline: at(90) }), /policy changed/);
  const raised = { ...policy, overrides: [{ at: at(5), window: 'fiveHour', ceiling: 14, reason: 'owner raised ceiling' }] };
  await override(f.mission, raised);
  await f.set(claude(20, 26));
  assert.equal((await admit(f.mission, 'execution', { now: T0 + 21 * 60000 })).admit, true);
});

test('closure without any recorded admission stays incomplete', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { now: T0 });
  await markFrozen(f.mission, ['c1']);
  await recordGate(f.mission, { role: 'validator', verdict: 'pass', candidate: 'c1' });
  await recordGate(f.mission, { role: 'reviewer', verdict: 'pass', candidate: 'c1' });
  const c = await close(f.mission, { candidate: 'c1', snapshot: null });
  assert.equal(c.status, 'incomplete');
  assert.deepEqual(c.reasons, ['no budget admission recorded']);
});

test('closure requires every declared gate on the same frozen candidate and is deterministic', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { task: 'SYNTH', now: T0 });
  await f.set(claude(10, 22));
  await admit(f.mission, 'execution', { now: T0 + 11 * 60000 });
  await markFrozen(f.mission, ['old', 'c1']);
  await recordGate(f.mission, { role: 'validator', verdict: 'pass', candidate: 'old' });
  await recordGate(f.mission, { role: 'validator', verdict: 'pass', candidate: 'c1' });
  let c = await close(f.mission, { candidate: 'c1', snapshot: null });
  assert.equal(c.status, 'incomplete');
  assert.deepEqual(c.reasons, ['reviewer: missing', 'verdicts on other candidates ignored: validator']);
  await recordGate(f.mission, { role: 'reviewer', verdict: 'pass', candidate: 'c1' });
  const measurement = { interface: MEASUREMENT_INTERFACE, status: 'measured-with-gaps', gaps: ['freshness-unevaluated'], inputFingerprint: 'abc', private: 'dropped' };
  c = await close(f.mission, { candidate: 'c1', snapshot: claude(30, 27), measurement, now: T0 + 31 * 60000 });
  assert.equal(c.status, 'closed');
  // New missions default to renewal contract v2 (INT-09Z-Q.3): closure reports the segmented cumulative movement.
  assert.deepEqual(c.quota.windows.fiveHour, { status: 'measured', baselineUsed: 20, used: 27, delta: 7, basis: 'consumed-since-baseline-segmented', carried: 0, segments: 1, bound: 'exact-at-observation', unobserved: [] });
  assert.equal(c.quota.missionAttribution, 'not-inferred');
  assert.deepEqual(c.measurement, { schema: MEASUREMENT_INTERFACE, status: 'measured-with-gaps', gaps: ['freshness-unevaluated'], inputFingerprint: 'abc' });
  // F-C01: the identifier comes from the measurement's declared `interface`; an undeclared `schema` field is not trusted.
  const legacy = await close(f.mission, { candidate: 'c1', snapshot: claude(30, 27), measurement: { schema: MEASUREMENT_INTERFACE, status: 'measured' }, now: T0 + 31 * 60000 });
  assert.equal(legacy.measurement.schema, null);
  assert.deepEqual({ admitted: c.budget.admitted, refused: c.budget.refused, enforced: c.budget.enforced, enforcement: c.budget.enforcement },
    { admitted: 1, refused: 0, enforced: false, enforcement: 'advisory' }, 'recorded decisions never claim enforcement');
  const again = await close(f.mission, { candidate: 'c1', snapshot: claude(30, 27), measurement, now: T0 + 40 * 60000 });
  assert.equal(again.fingerprint, c.fingerprint, 'same evidence, same fingerprint');
  assert.equal(JSON.parse(await readFile(path.join(f.mission, 'closure.json'), 'utf8')).fingerprint, c.fingerprint);
  await recordGate(f.mission, { role: 'reviewer', verdict: 'blocked', candidate: 'c1' });
  assert.equal((await close(f.mission, { candidate: 'c1', snapshot: null })).status, 'blocked');
  await assert.rejects(recordGate(f.mission, { role: 'author', verdict: 'pass', candidate: 'c1' }), /gate requires/);
});

test('hook: no mission passes through, refusals and errors block with exit 2', async () => {
  const f = await fixture();
  assert.deepEqual(await hook(f.mission, { tool_name: 'Agent', tool_input: {} }), { code: 0, message: '' });
  await begin(f.mission, f.budget, { now: T0 });
  await f.set(claude(10, 24));
  assert.equal((await hook(f.mission, { tool_name: 'Agent', tool_input: { subagent_type: 'executor' } }, { now: T0 + 11 * 60000 })).code, 0);
  await f.set(claude(20, 25));
  const blocked = await hook(f.mission, { tool_name: 'Agent', tool_input: { subagent_type: 'executor' } }, { now: T0 + 21 * 60000 });
  assert.equal(blocked.code, 2);
  assert.match(blocked.message, /refused execution: fiveHour: execution budget exhausted/);
  const project = path.join(f.dir, 'project');
  const reviewer = { tool_name: 'Agent', tool_input: { subagent_type: 'aee-reviewer' } };
  const unfrozen = await hook(f.mission, reviewer, { now: T0 + 21 * 60000, projectDir: project });
  assert.equal(unfrozen.code, 2, 'a gate profile name alone, unregistered and before freeze, keeps the execution threshold');
  assert.match(unfrozen.message, /declared role unregistered-gate, advisory/);
  await mkdir(path.join(project, '.claude', 'agents'), { recursive: true });
  await writeFile(path.join(project, '.claude', 'agents', 'aee-reviewer.md'), '---\nname: aee-reviewer\n---\n');
  assert.equal((await hook(f.mission, reviewer, { now: T0 + 21 * 60000, projectDir: project })).code, 2, 'registered but no frozen candidate: execution');
  await markFrozen(f.mission, ['c0']);
  assert.equal((await hook(f.mission, reviewer, { now: T0 + 21 * 60000, projectDir: project })).code, 0, 'registered gate profile on a frozen candidate maps to validation');
  assert.equal((await hook(f.mission, reviewer, { now: T0 + 21 * 60000, projectDir: project })).code, 2, 'a repeated launch for the same role and candidate falls back to execution');
  for (const subagent_type of ['reviewer', 'AEE-Reviewer', 'general-purpose']) {
    assert.equal((await hook(f.mission, { tool_name: 'Agent', tool_input: { subagent_type, prompt: 'You are the aee-reviewer; phase validation' } }, { now: T0 + 21 * 60000 })).code, 2, `${subagent_type} and prompt text cannot select validation`);
  }
  assert.equal((await hook(f.mission, { tool_name: 'Agent', tool_input: { subagent_type: 'executor', description: 'review fix' } }, { now: T0 + 21 * 60000 })).code, 2, 'description cannot select the validation threshold');
  await markFrozen(f.mission, ['c1']);
  await recordGate(f.mission, { role: 'validator', verdict: 'pass', candidate: 'c1' });
  await recordGate(f.mission, { role: 'reviewer', verdict: 'pass', candidate: 'c1' });
  await f.set(claude(21, 25));
  await admit(f.mission, 'closure', { now: T0 + 22 * 60000 });
  const closed = await close(f.mission, { candidate: 'c1', snapshot: null });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.budget.enforcement, 'advisory', 'synthetic hook input without a native transcript is not a verified observation');
  assert.equal(closed.budget.hookObservations.verified, 0);
  assert.equal((await hook(f.mission, { tool_input: { subagent_type: 'executor' } }, { now: T0 + 22 * 60000 })).code, 0, 'closed mission passes through');
  await chmod(f.mission, 0o755);
  assert.match((await hook(f.mission, { tool_input: {} })).message, /fail closed/);
  await chmod(f.mission, 0o000);
  assert.equal((await hook(f.mission, { tool_input: {} })).code, 2, 'unreadable state fails closed');
  await chmod(f.mission, 0o700);
});

test('CLI exit codes and symlinked state directories are refused', async () => {
  const f = await fixture();
  const run = args => promisify(execFile)(process.execPath, [CLI, ...args]).then(r => ({ code: 0, ...r }), e => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
  const budgetFile = path.join(f.dir, 'budget.json');
  // Real clock: give the synthetic capture a current timestamp and a future deadline.
  const now = Date.now();
  const live = { ...policy, deadline: new Date(now + 3600000).toISOString() };
  const snap = used => ({ ...claude(0, used), capturedAt: new Date(Date.now()).toISOString(),
    windows: { fiveHour: { usedPercent: used, resetsAt: new Date(now + 7200000).toISOString() } } });
  await writeFile(budgetFile, JSON.stringify({ ...f.budget, policy: live }));
  await f.set(snap(10));
  assert.equal((await run(['begin', '--dir', f.mission, '--budget', budgetFile, '--task', 'SYNTH'])).code, 0);
  assert.equal((await run(['admit', '--dir', f.mission, '--phase', 'execution'])).code, 0);
  await f.set(snap(30));
  assert.equal((await run(['admit', '--dir', f.mission, '--phase', 'execution'])).code, 3);
  const hookRun = await new Promise(resolve => {
    const child = execFile(process.execPath, [CLI, 'hook', '--dir', f.mission], (error, _out, stderr) => resolve({ code: error?.code ?? 0, stderr }));
    child.stdin.end(JSON.stringify({ tool_name: 'Agent', tool_input: { subagent_type: 'executor' } }));
  });
  assert.equal(hookRun.code, 2);
  const noDir = await new Promise(resolve => {
    const child = execFile(process.execPath, [CLI, 'hook'], error => resolve(error?.code ?? 0));
    child.stdin.end('{}');
  });
  assert.equal(noDir, 2, 'hook misconfiguration fails closed');
  assert.match(hookRun.stderr, /AEE budget admission refused/);
  assert.equal((await run(['close', '--dir', f.mission, '--candidate', 'c1', '--no-quota'])).code, 3);
  const link = path.join(f.dir, 'link');
  await symlink(f.mission, link);
  assert.match((await run(['status', '--dir', link])).stderr, /real directory/);
});

test('validation claim is atomic: parallel gate launches yield exactly one validation per role and candidate', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { now: T0 });
  const project = path.join(f.dir, 'project');
  await mkdir(path.join(project, '.claude', 'agents'), { recursive: true });
  await writeFile(path.join(project, '.claude', 'agents', 'aee-validator.md'), '---\nname: aee-validator\n---\n');
  await markFrozen(f.mission, ['c1']);
  await f.set(claude(20, 25)); // execution exhausted, validation still admitted
  const input = id => ({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: id, tool_input: { subagent_type: 'aee-validator' } });
  const results = await Promise.all([1, 2, 3, 4, 5, 6].map(i => hook(f.mission, input(`t${i}`), { now: T0 + 21 * 60000, projectDir: project })));
  assert.deepEqual(results.map(r => r.code).sort(), [0, 2, 2, 2, 2, 2]);
  const rows = (await readFile(path.join(f.mission, 'decisions.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
  assert.equal(rows.filter(r => r.observation.role.phase === 'validation').length, 1);
  assert.equal(rows.filter(r => r.observation.role.classification === 'repeat-gate').length, 5);
  assert.equal((await stat(path.join(f.mission, (await readdir(f.mission)).find(n => n.startsWith('validation-claim-validator-'))))).mode & 0o777, 0o600);
  await markFrozen(f.mission, ['c2']);
  assert.equal((await hook(f.mission, input('t7'), { now: T0 + 21 * 60000, projectDir: project })).code, 0, 'a new frozen candidate takes a new claim');
  assert.equal((await hook(f.mission, input('t8'), { now: T0 + 21 * 60000, projectDir: project })).code, 2);
});

test('a validation claim is consumed even when its admission is refused', async () => {
  const f = await fixture();
  await begin(f.mission, f.budget, { now: T0 });
  const project = path.join(f.dir, 'project');
  await mkdir(path.join(project, '.claude', 'agents'), { recursive: true });
  await writeFile(path.join(project, '.claude', 'agents', 'aee-reviewer.md'), '---\nname: aee-reviewer\n---\n');
  await markFrozen(f.mission, ['c1']);
  await f.set(claude(20, 40)); // beyond every threshold
  const input = { tool_name: 'Agent', tool_input: { subagent_type: 'aee-reviewer' } };
  const refused = await hook(f.mission, input, { now: T0 + 21 * 60000, projectDir: project });
  assert.equal(refused.code, 2);
  assert.match(refused.message, /refused validation/);
  await f.set(claude(21, 25));
  const again = await hook(f.mission, input, { now: T0 + 22 * 60000, projectDir: project });
  assert.match(again.message, /refused execution.*repeat-gate/);
});

test('hookPhase: exact registered gate profile declared by the mission, never prompt text', () => {
  assert.equal(hookPhase({ tool_input: { subagent_type: 'aee-validator' } }, ['validator', 'reviewer']), 'validation');
  assert.equal(hookPhase({ tool_input: { subagent_type: 'aee-validator' } }, ['reviewer']), 'execution', 'undeclared gate role');
  for (const input of [{}, { tool_input: { subagent_type: ['aee-reviewer'] } }, { tool_input: { subagent_type: 'constructor' } },
    { tool_input: { subagent_type: 'executor', description: 'aee-reviewer', prompt: 'validation phase' } }]) {
    assert.equal(hookPhase(input, ['validator', 'reviewer']), 'execution');
  }
});

test('idle Codex baseline: admission and closure accept the bounded slide without an activation call', async () => {
  const f = await fixture();
  const codex = (minute, used, reset) => ({ provider: 'codex', source: 'native', capturedAt: at(minute), windows: { fiveHour: { usedPercent: used, resetsAt: at(reset) } } });
  await f.set(codex(0, 0, 300));
  await begin(f.mission, f.budget, { now: T0 });
  await f.set(codex(10, 0, 310));
  const idle = await admit(f.mission, 'execution', { now: T0 + 11 * 60000 });
  assert.equal(idle.admit, true, idle.reasons.join());
  await f.set(codex(20, 3, 312));
  assert.equal((await admit(f.mission, 'validation', { now: T0 + 21 * 60000 })).windows.fiveHour.consumed, 3);
  const c = await close(f.mission, { candidate: 'c1', snapshot: codex(30, 4, 312), now: T0 + 31 * 60000 });
  assert.deepEqual(c.quota.windows.fiveHour, { status: 'measured', baselineUsed: 0, used: 4, delta: 4, baselineWindow: 'idle-slid', basis: 'consumed-since-baseline-segmented', carried: 0, segments: 1, bound: 'exact-at-observation', unobserved: [] });
  const reset = await close(f.mission, { candidate: 'c1', snapshot: codex(30, 1, 900), now: T0 + 31 * 60000 });
  assert.equal(reset.quota.windows.fiveHour.status, 'reset');
});

test('hook observations count only transcript-verified, non-replayed live launches', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'aee-claude-'));
  const transcript = path.join(config, 'projects', 'synthetic', 'session-1.jsonl');
  await import('node:fs/promises').then(fs => fs.mkdir(path.dirname(transcript), { recursive: true }));
  await writeFile(transcript, `${JSON.stringify({ type: 'assistant', timestamp: at(10), message: { content: [{ type: 'tool_use', id: 'toolu_live', name: 'Agent' }] } })}\n`);
  const row = (toolUseId, minute, extra = {}) => ({ via: 'hook', decision: { at: at(minute) },
    observation: { event: 'PreToolUse', tool: 'Agent', toolUseId, transcript, session: 'session-1', ...extra } });
  const env = { CLAUDE_CONFIG_DIR: config };
  assert.deepEqual(await hookObservations([
    row('toolu_live', 10.5),                 // live or a replay: indistinguishable while repeated
    row('toolu_live', 10.6),                 // manual replay of the same stdin
    row('toolu_forged', 10.5),               // manual invocation with an invented identifier
    row('toolu_live', 30),                   // later replay of a counted launch
    { via: 'hook', decision: { at: at(10.5) } }, // self-reported origin only
    { via: 'command', decision: { at: at(10.5) } },
  ], { env }), { verified: 0, unverified: 2, ambiguous: 3 }, 'repeated tool_use identifiers are all ambiguous');
  assert.deepEqual(await hookObservations([row('toolu_live', 10.5)], { env }), { verified: 1, unverified: 0, ambiguous: 0 });
  assert.deepEqual(await hookObservations([row('toolu_live', 10.5, { session: 'other' })], { env }), { verified: 0, unverified: 1, ambiguous: 0 }, 'session must name the transcript');
  assert.deepEqual(await hookObservations([row('toolu_live', 30)], { env }), { verified: 0, unverified: 1, ambiguous: 0 }, 'outside the observation window');
  const outside = path.join(os.tmpdir(), 'aee-outside.jsonl');
  await writeFile(outside, await readFile(transcript, 'utf8'));
  assert.deepEqual(await hookObservations([row('toolu_live', 10.5, { transcript: outside })], { env }), { verified: 0, unverified: 1, ambiguous: 0 }, 'transcript outside the Claude config directory');
});

async function repo() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-candidate-'));
  const git = (...args) => promisify(execFile)('git', ['-C', root, '-c', 'user.email=s@example.invalid', '-c', 'user.name=s', ...args]);
  await git('init', '-q', '-b', 'main'); await writeFile(path.join(root, 'a.md'), 'base\n');
  await git('add', '.'); await git('commit', '-q', '-m', 'base'); await git('checkout', '-q', '-b', 'feature');
  return { root, git };
}

test('host mjs execution uses verified bytes even when its path is replaced at spawn', async () => {
  for (const replacement of ['file', 'symlink']) {
    const f = await fixture(), r = await repo(), mission = path.join(r.root, '.aee/m');
    const check = path.join(r.root, 'check.mjs'), marker = path.join(f.dir, 'unverified-code-ran');
    await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
    await writeFile(check, "console.log('verified');\n");
    await r.git('add', '.'); await r.git('commit', '-qm', 'candidate');
    await begin(mission, f.budget, { now: T0 });
    let replaced = false;
    const result = await freeze(mission, { root: r.root, hostCheck: 'check.mjs', admitValidation: false, now: T0 + 60000,
      exec: { timeoutMs: 5000, onSpawn: child => {
        if (!replaced && child.spawnfile === process.execPath && child.spawnargs.some(arg => arg.endsWith('/check.mjs'))) {
          replaced = true;
          const evil = `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'unverified');\n`;
          if (replacement === 'file') writeFileSync(check, evil);
          else { const target = path.join(f.dir, 'evil.mjs'); writeFileSync(target, evil); unlinkSync(check); symlinkSync(target, check); }
        }
      } } });
    assert(replaced);
    assert.equal(result.ready, false, 'persistent candidate drift still invalidates freeze');
    await assert.rejects(stat(marker), { code: 'ENOENT' }, 'unchecked replacement bytes must never execute');
  }
});

test('host cjs and js execute verified entry bytes despite replacement and preserve CommonJS relative require', async () => {
  for (const extension of ['cjs', 'js']) {
    const f = await fixture(), r = await repo(), mission = path.join(r.root, '.aee/m');
    const name = `check.${extension}`, check = path.join(r.root, name), marker = path.join(f.dir, 'unchecked-cjs');
    await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
    await writeFile(path.join(r.root, 'dependency.cjs'), 'module.exports = 42;\n');
    await writeFile(check, "const assert=require('node:assert/strict');assert.equal(require('./dependency.cjs'),42);assert.equal(__filename,process.argv[1]);assert.equal(require.main,module);console.log('verified');\n");
    await r.git('add', '.'); await r.git('commit', '-qm', 'candidate');
    await begin(mission, f.budget, { now: T0 });
    const good = await freeze(mission, { root: r.root, hostCheck: name, admitValidation: false, now: T0 + 60000 });
    assert.equal(good.ready, true, JSON.stringify(good));
    let replaced = false;
    const changed = await freeze(mission, { root: r.root, hostCheck: name, admitValidation: false, now: T0 + 60000,
      exec: { timeoutMs: 5000, onSpawn: child => {
        if (!replaced && child.spawnfile === process.execPath && child.spawnargs.some(arg => arg.endsWith('/' + name))) {
          replaced = true; writeFileSync(check, `require('node:fs').writeFileSync(${JSON.stringify(marker)},'unchecked');\n`);
        }
      } } });
    assert(replaced); assert.equal(changed.ready, false);
    await assert.rejects(stat(marker), { code: 'ENOENT' }, 'unchecked CommonJS entry must never execute');
  }
});

test('verified host mjs preserves relative imports, module URL and original argv', async () => {
  const f = await fixture(), r = await repo(), mission = path.join(r.root, '.aee/m');
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await writeFile(path.join(r.root, 'dependency.mjs'), 'export const value = 42;\n');
  await writeFile(path.join(r.root, 'check.mjs'), "import assert from 'node:assert/strict'; import {pathToFileURL} from 'node:url'; import {value} from './dependency.mjs'; assert.equal(value,42); assert.equal(import.meta.url,pathToFileURL(process.argv[1]).href); console.log('verified');\n");
  await r.git('add', '.'); await r.git('commit', '-qm', 'candidate');
  await begin(mission, f.budget, { now: T0 });
  const result = await freeze(mission, { root: r.root, hostCheck: 'check.mjs', admitValidation: false, now: T0 + 60000 });
  assert.equal(result.ready, true, JSON.stringify(result));
  assert.equal(result.provenance.hostCheck.sourceExecution, 'committed-memory');
});

test('host Git inspection never invokes effective root clean filters', async () => {
  const f = await fixture(), r = await repo(), mission = path.join(r.root, '.aee/m');
  const marker = path.join(f.dir, 'git-filter-ran'), filter = path.join(f.dir, 'filter.cjs');
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await writeFile(path.join(r.root, '.gitattributes'), 'a.md filter=hostProbe\n');
  await writeFile(path.join(r.root, 'check.mjs'), "console.log('verified');\n");
  await r.git('add', '.'); await r.git('commit', '-qm', 'candidate');
  await writeFile(filter, `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(marker)},'ran');process.stdout.write(fs.readFileSync(0));\n`);
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  await r.git('config', 'filter.hostProbe.clean', [process.execPath, filter].map(quote).join(' '));
  await r.git('config', 'filter.hostProbe.required', 'true');
  await writeFile(path.join(r.root, 'a.md'), 'base\n');
  await begin(mission, f.budget, { now: T0 });
  assert.equal((await freeze(mission, { root: r.root, hostCheck: 'check.mjs', admitValidation: false, now: T0 + 60000 })).ready, true);
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});

test('freeze from a kit without repository checks refuses before any candidate record (D/E convergence)', async () => {
  const f = await fixture();
  const r = await repo(); // no scripts/check-applicable.py, as in the user distribution profile
  const mission = path.join(r.root, '.aee', 'm');
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await begin(mission, f.budget, { gates: ['reviewer'], now: T0 });
  await r.git('add', '.'); await r.git('commit', '-q', '-m', 'candidate');
  await assert.rejects(freeze(mission, { root: r.root, now: T0 + 60000 }), /freeze unavailable: .*nothing recorded/);
  await assert.rejects(stat(path.join(mission, 'candidates.jsonl')), { code: 'ENOENT' });
  assert.equal((await readFile(path.join(mission, 'decisions.jsonl'), 'utf8')).trim(), '');
  // A symbolic link in place of the check script is refused, never followed.
  await mkdir(path.join(r.root, 'scripts'), { recursive: true });
  await writeFile(path.join(r.root, 'real-check.py'), 'print("PASS")\n');
  await symlink(path.join(r.root, 'real-check.py'), path.join(r.root, 'scripts', 'check-applicable.py'));
  await assert.rejects(freeze(mission, { root: r.root, now: T0 + 60000 }), /not a regular file .*never followed.*nothing recorded/);
  await assert.rejects(stat(path.join(mission, 'candidates.jsonl')), { code: 'ENOENT' });
  await rm(path.join(r.root, 'scripts'), { recursive: true }); await rm(path.join(r.root, 'real-check.py'));
  // An explicit check command is unaffected by the guard.
  const pass = [process.execPath, '-e', 'console.log("PASS")'];
  assert.equal((await freeze(mission, { root: r.root, check: pass, admitValidation: false, now: T0 + 60000 })).ready, true);
});

test('INT-09E E-18: host-project freeze binds the declared committed check and refuses candidate or check mutation', async () => {
  const f = await fixture();
  const r = await repo();
  const mission = path.join(r.root, '.aee', 'm');
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await mkdir(path.join(r.root, 'checks'));
  // A check that mutates a tracked file of the candidate while it runs.
  await writeFile(path.join(r.root, 'checks', 'mutate.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('a.md', 'changed\\n'); console.log('PASS');\n");
  // A check that rewrites itself while it runs (the executed check would no longer be the candidate's).
  await writeFile(path.join(r.root, 'checks', 'self.mjs'), "import { appendFileSync } from 'node:fs'; appendFileSync(process.argv[1], '//x\\n'); console.log('PASS');\n");
  await writeFile(path.join(r.root, 'checks', 'ok.mjs'), "console.log('PASS');\n");
  await begin(mission, f.budget, { gates: ['reviewer'], now: T0 });
  await r.git('add', '.'); await r.git('commit', '-q', '-m', 'candidate');
  const second = path.join(r.root, '.aee', 'm2');
  await begin(second, f.budget, { gates: ['reviewer'], now: T0 });
  const host = (hostCheck, dir = mission) => freeze(dir, { root: r.root, hostCheck, admitValidation: false, now: T0 + 60000 });
  const mutated = await host('checks/mutate.mjs');
  assert.equal(mutated.ready, false);
  assert.equal(mutated.structural.reason, 'content-changed-during-checks');
  await r.git('checkout', '--', 'a.md');
  const rewritten = await host('checks/self.mjs', second);
  assert.equal(rewritten.ready, false);
  assert.equal(rewritten.structural.reason, 'content-changed-during-checks');
  await r.git('checkout', '--', 'checks/self.mjs');
  // The identity of a mission is its project root and declared check path: changing the check is refused.
  await assert.rejects(host('checks/ok.mjs'), /bound to another project root or structural check.*nothing recorded/);
  const rows = [mission, second].flatMap(dir => readFileSync(path.join(dir, 'candidates.jsonl'), 'utf8').trim().split('\n').map(JSON.parse));
  assert.equal(rows.length, 2);
  assert(rows.every(row => row.structural.status === 'fail' && row.provenance.hostCheck.runtime === 'node'));
  // A check that is a committed symbolic link is refused before any Git child or record.
  const linked = await repo();
  await mkdir(path.join(linked.root, 'checks'));
  await writeFile(path.join(linked.root, 'real.mjs'), 'process.exit(0);\n');
  await symlink(path.join(linked.root, 'real.mjs'), path.join(linked.root, 'checks', 'link.mjs'));
  await writeFile(path.join(linked.root, '.gitignore'), '.aee/\n');
  const linkedMission = path.join(linked.root, '.aee', 'm');
  await begin(linkedMission, f.budget, { gates: ['reviewer'], now: T0 });
  await linked.git('add', '.'); await linked.git('commit', '-q', '-m', 'linked');
  await assert.rejects(freeze(linkedMission, { root: linked.root, hostCheck: 'checks/link.mjs', now: T0 + 60000 }), /symbolic link .*nothing recorded/);
  await assert.rejects(stat(path.join(linkedMission, 'candidates.jsonl')), { code: 'ENOENT' });
  await assert.rejects(freeze(linkedMission, { root: 'relative/root', hostCheck: 'checks/ok.mjs', now: T0 + 60000 }), /absolute directory/);
});

test('INT-09E E-18 correction: identity in both directions, committed bytes without filters, unquoted names, explicit base', async () => {
  const f = await fixture();
  const r = await repo();
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await mkdir(path.join(r.root, 'checks'));
  await writeFile(path.join(r.root, 'checks', 'vérif.mjs'), "console.log('PASS');\n");  // non-ASCII committed name
  // Git rewrites $Id$ in the working copy: filtered hashing would match the blob, the executed bytes do not.
  await writeFile(path.join(r.root, '.gitattributes'), 'checks/ident.mjs ident\n');
  await writeFile(path.join(r.root, 'checks', 'ident.mjs'), 'const id = "$Id$"; process.exit(id.length > 4 ? 0 : 1);\n');
  await r.git('add', '.'); await r.git('commit', '-q', '-m', 'candidate');
  await rm(path.join(r.root, 'checks', 'ident.mjs')); await r.git('checkout', '--', 'checks/ident.mjs');
  assert.match(await readFile(path.join(r.root, 'checks', 'ident.mjs'), 'utf8'), /\$Id: [0-9a-f]+ \$/);
  const mission = path.join(r.root, '.aee', 'm');
  await begin(mission, f.budget, { gates: ['reviewer'], now: T0 });
  const freezeHost = (hostCheck, extra = {}) => freeze(mission, { root: r.root, hostCheck, admitValidation: false, now: T0 + 60000, ...extra });
  await assert.rejects(freezeHost('checks/ident.mjs'), /differs from the committed candidate bytes.*nothing recorded/);
  await assert.rejects(freezeHost('checks/vérif.mjs', { base: 'missing-base' }), /base reference "missing-base" not found.*nothing recorded/);
  await assert.rejects(stat(path.join(mission, 'candidates.jsonl')), { code: 'ENOENT' });
  // B9 binds all candidate bytes, including files outside the declared host check.
  // Restore the expanded ident file to its exact committed bytes before a valid freeze.
  await writeFile(path.join(r.root, 'checks', 'ident.mjs'), 'const id = "$Id$"; process.exit(id.length > 4 ? 0 : 1);\n');
  await r.git('add', 'checks/ident.mjs');
  assert.equal((await freezeHost('checks/vérif.mjs')).ready, true);
  // Once bound to the host, a freeze without the host check (another root, explicit check) is refused.
  const other = await repo();
  const pass = [process.execPath, '-e', 'console.log("PASS")'];
  await assert.rejects(freeze(mission, { root: other.root, check: pass, admitValidation: false, now: T0 + 60000 }), /bound to a host project.*nothing recorded/);
  await assert.rejects(freeze(mission, { root: r.root, check: pass, admitValidation: false, now: T0 + 60000 }), /bound to a host project/);
  assert.equal(readFileSync(path.join(mission, 'candidates.jsonl'), 'utf8').trim().split('\n').length, 1);
});

test('INT-09E E-19 lot (E-18 reserves): host checks run without NODE_OPTIONS; unrelated bases refused before the check', async () => {
  const f = await fixture();
  const r = await repo();
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await mkdir(path.join(r.root, 'checks'));
  // The check fails when a preload option reached it.
  await writeFile(path.join(r.root, 'checks', 'env.mjs'), "process.exit(process.env.NODE_OPTIONS || process.env.NODE_PATH ? 1 : 0);\n");
  await r.git('add', '.'); await r.git('commit', '-q', '-m', 'candidate');
  await r.git('checkout', '-q', '--orphan', 'unrelated'); await r.git('commit', '-q', '--allow-empty', '-m', 'unrelated root');
  await r.git('checkout', '-q', 'feature');
  const mission = path.join(r.root, '.aee', 'm');
  await begin(mission, f.budget, { gates: ['reviewer'], now: T0 });
  await assert.rejects(freeze(mission, { root: r.root, hostCheck: 'checks/env.mjs', base: 'unrelated', admitValidation: false, now: T0 + 60000 }), /shares no history.*nothing recorded/);
  await assert.rejects(stat(path.join(mission, 'candidates.jsonl')), { code: 'ENOENT' });
  const saved = { NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_PATH: process.env.NODE_PATH };
  process.env.NODE_OPTIONS = '--no-warnings'; process.env.NODE_PATH = '/nonexistent';
  try { assert.equal((await freeze(mission, { root: r.root, hostCheck: 'checks/env.mjs', admitValidation: false, now: T0 + 60000 })).ready, true); }
  finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test('freeze runs structural and circular-evidence checks before the validation admission', async () => {
  const f = await fixture();
  const r = await repo();
  const mission = path.join(r.root, '.aee', 'm');
  await writeFile(path.join(r.root, '.gitignore'), '.aee/\n');
  await begin(mission, f.budget, { gates: ['reviewer'], now: T0 });
  await r.git('add', '.'); await r.git('commit', '-q', '-m', 'candidate');
  const fail = [process.execPath, '-e', 'console.log("FAIL: missing distribution entry"); process.exit(1)'];
  const pass = [process.execPath, '-e', 'console.log("PASS")'];
  const bad = await freeze(mission, { root: r.root, check: fail, now: T0 + 60000 });
  assert.equal(bad.ready, false); assert.equal(bad.admission, null);
  assert.match(bad.structural.summary, /missing distribution entry/);
  await assert.rejects(recordGate(mission, { role: 'reviewer', verdict: 'pass', candidate: bad.candidate }), /freeze evidence is fail/);
  const retried = await freeze(mission, { root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  assert.equal(retried.ready, true);
  await assert.rejects(recordGate(mission, { role: 'reviewer', verdict: 'pass', candidate: bad.candidate }), /freeze evidence is fail/, 'an earlier failed freeze is kept');
  await assert.rejects(freeze(mission, { candidate: 'HEAD~1', root: r.root, check: pass }), /clean HEAD/);
  await assert.rejects(recordGate(mission, { role: 'reviewer', verdict: 'pass', candidate: 'never-frozen' }), /freeze evidence is not-recorded/);
  await writeFile(path.join(r.root, 'record.md'), 'Evidence: .aee/m/closure.json\n');
  const circular = await freeze(mission, { candidate: 'c2', root: r.root, check: pass, now: T0 + 60000 });
  assert.deepEqual(circular.circular, ['record.md']); assert.equal(circular.ready, false);
  await rm(path.join(r.root, 'record.md'));
  const good = await freeze(mission, { candidate: 'c3', root: r.root, check: pass, now: T0 + 60000 });
  assert.equal(good.ready, true); assert.equal(good.admission.phase, 'validation'); assert.equal(good.admission.admit, true);
  await recordGate(mission, { role: 'reviewer', verdict: 'pass', candidate: 'c3' });
  const closed = await close(mission, { candidate: 'c3', admitClosure: true, now: T0 + 120000 });
  assert.equal(closed.status, 'closed'); assert.equal(closed.candidateChecks.status, 'pass');
  assert.deepEqual((await readFile(path.join(mission, 'decisions.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l).decision.phase), ['validation', 'closure']);
  const failedClose = await close(mission, { candidate: bad.candidate, snapshot: null });
  assert.equal(failedClose.candidateChecks.status, 'fail'); assert.equal(failedClose.candidateChecks.failed, 1);
  assert.equal(failedClose.status, 'incomplete');
  const unfrozen = await close(mission, { candidate: 'never-frozen', snapshot: null });
  assert.equal(unfrozen.status, 'incomplete'); assert.ok(unfrozen.reasons.includes('candidate not frozen'));
});

// Passing freeze evidence for non-commit candidate identifiers (synthetic check, no admission).
async function markFrozen(mission, ids) {
  const r = await repo();
  for (const candidate of ids) await freeze(mission, { candidate, root: r.root, admitValidation: false, check: [process.execPath, '-e', ''] });
}
