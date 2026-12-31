// INT-09D4.4 targeted regressions: acquisition strategy provenance on new decisions, historical
// compatibility, and the read-only canonical `telemetry report` (consent, unavailable versus zero,
// deduplication through the existing measurement interface, attribution scope). Synthetic only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { admit, begin, changeStrategy, close, nativeApiObservation, recordIntervention } from '../orchestration/native/mission.mjs';
import { missionAdmit } from '../core/services/mission.mjs';
import { telemetryReport, renderTelemetryReport } from '../core/services/telemetry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/quota-snapshot.mjs');
const now = Date.now();
const iso = ms => new Date(ms).toISOString();
const snapshot = (used, at = now) => ({ provider: 'claude', source: 'native', capturedAt: iso(at), windows: { fiveHour: { usedPercent: used, resetsAt: iso(now + 4 * 3600000) } } });
const policy = { deadline: iso(now + 3600000), maxSnapshotAgeMs: 900000, timeReserveMs: { correction: 0, validation: 0, closure: 0 }, correction: { maxCycles: 1 },
  snapshotSources: ['native'], windows: { fiveHour: { ceiling: 30, reserve: { correction: 2, validation: 2, closure: 1 } } } };
const tmp = async t => { const d = await mkdtemp(path.join(os.tmpdir(), 'aee-d44-')); t.after(() => rm(d, { recursive: true, force: true })); return d; };
const rows = async dir => (await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const tree = async dir => Promise.all((await readdir(dir)).sort().map(async n => [n, await readFile(path.join(dir, n), 'utf8').catch(() => 'dir')]));

async function nativeMission(t, task = 'SYNTHETIC-TASK') {
  const root = await tmp(t);
  const store = path.join(root, 'claude.json');
  await writeFile(store, JSON.stringify(snapshot(12)), { mode: 0o600 });
  await chmod(store, 0o600);
  const dir = path.join(root, 'mission');
  await begin(dir, { policy, baseline: snapshot(10, now - 60000), snapshotCommand: [process.execPath, SCRIPT, 'claude', '--store', store] }, { task });
  return { root, dir, store };
}

test('new decisions record the effective strategy; changes are traced by sequence and hash, no command or path', async t => {
  const { dir } = await nativeMission(t);
  assert.equal((await admit(dir, 'execution')).admit, true);
  const changed = await changeStrategy(dir, { to: 'prefer-manual', manualFile: '/abs/absent-manual.json', reason: 'synthetic', authorizedBy: 'owner' });
  await admit(dir, 'execution');
  const [first, second] = await rows(dir);
  assert.deepEqual(first.acquisition, { strategy: 'native', origin: 'begun', sequence: null, hash: null, acquiredBy: 'native-helper' });
  // INT-09Z-A3 (Z-12): the selection reason (manual file absent: native used) is part of the provenance.
  assert.deepEqual(second.acquisition, { strategy: 'prefer-manual', origin: 'strategy-journal', sequence: 1, hash: changed.hash, acquiredBy: 'native-helper', selection: 'manual-absent' });
  assert.doesNotMatch(JSON.stringify(second.acquisition), /\//);
});

test('caller-acquired snapshots carry the caller strategy; superseded and missing provenance stay explicit', async t => {
  const { dir } = await nativeMission(t);
  const r = await missionAdmit({ dir, phase: 'execution', exec: { timeoutMs: 10000, onSpawn: () => {} } });
  assert.equal(r.status, 'admitted');
  await admit(dir, 'execution', { snapshot: snapshot(13), acquisitionStrategy: { strategy: 'native', origin: 'strategy-journal', sequence: 1, hash: 'a'.repeat(64) } });  // a valid but stale journal head (INT-09Z-B4 validates descriptor values)
  await admit(dir, 'execution', { snapshot: snapshot(13) });
  const [canonical, superseded, bare] = await rows(dir);
  assert.deepEqual(canonical.acquisition, { strategy: 'native', origin: 'begun', sequence: null, hash: null, acquiredBy: 'caller' });
  assert.equal(superseded.acquisition.superseded, true);
  assert.deepEqual(bare.acquisition, { strategy: 'unknown', acquiredBy: 'caller', reason: 'snapshot supplied without strategy provenance' });
});

test('historical decisions without strategy stay unknown; nothing is reconstructed', async t => {
  const { dir } = await nativeMission(t);
  await admit(dir, 'execution');
  const file = path.join(dir, 'decisions.jsonl');
  const legacy = (await rows(dir)).map(({ acquisition, ...row }) => row); // a pre-D4.4 row shape
  await writeFile(file, `${legacy.map(r => JSON.stringify(r)).join('\n')}\n`, { mode: 0o600 });
  const report = await telemetryReport({ dir });
  assert.deepEqual(report.data.acquisition.decisions, { unknown: 1 });
  assert.equal(report.data.acquisition.unrecorded, 1);
  assert.equal(await readFile(file, 'utf8'), `${JSON.stringify(legacy[0])}\n`);
});

test('report is read-only; unavailable is null with a reason, never zero; quota is account-level only', async t => {
  const { dir } = await nativeMission(t);
  await admit(dir, 'execution');
  const before = await tree(dir);
  let called = false;
  const open = await telemetryReport({ dir, measure: () => { called = true; } });
  assert.equal(called, false, 'no measurement without an explicitly supplied ledger');
  assert.deepEqual(await tree(dir), before, 'no file created or changed');
  const d = open.data;
  assert.equal(d.status, 'open');
  assert.deepEqual([d.duration.execution.value, d.duration.humanSupervision.value, d.quota.value], [null, null, null]);
  assert.equal(d.tokens.status, 'not-supplied');
  assert.equal(d.quota.missionAttribution, 'not-inferred');
  assert.equal(d.interventions.permissionRequests.status, 'unavailable');
  assert.deepEqual([d.cost.estimatedApiCost, d.cost.actualBilling], ['not-computed', 'not-available']);
  assert.match(renderTelemetryReport(open), /supervision: unknown/);
  // An open mission with a ledger still needs an explicit end: no clock read.
  assert.equal((await telemetryReport({ dir, ledgerDir: dir })).data.tokens.status, 'refused');
  const closed = await close(dir, { candidate: 'unfrozen', snapshot: snapshot(14) });
  const report = (await telemetryReport({ dir })).data;
  assert.equal(report.status, closed.status);
  assert.equal(report.duration.execution.status, 'measured');
  assert.equal(report.quota.scope, 'account-level');
  assert.equal(report.quota.missionAttribution, 'not-inferred');
  assert.equal(report.quota.windows.fiveHour.delta, 4);
});

test('token usage comes only from the existing measurement interface: exact duplicates counted once, roles kept', async t => {
  const { root, dir } = await nativeMission(t);
  const ledgerDir = path.join(root, 'ledger'), nativeBindings = path.join(root, 'bindings');
  await mkdir(ledgerDir); await mkdir(nativeBindings);
  const day = iso(now).slice(0, 10);
  const at = iso(now - 30000);
  const row = (key, extra = {}) => ({ tool: 'claude-code', key, session_id: 'synthetic-session', at, agent: 'main', input: 10, output: 5, cache_read: 100, cache_write: 20, cache_write_1h: null, reasoning: null, ...extra });
  const encode = list => list.map(v => `${JSON.stringify(v)}\n`).join('');
  await writeFile(path.join(ledgerDir, `${day}.jsonl`), encode([row('main-1'), row('main-1'), row('sub-1', { agent: 'subagent', input: 3 })]));
  await writeFile(path.join(nativeBindings, 'sessions.jsonl'), encode([{ session_id: 'synthetic-session', task: 'SYNTHETIC-TASK', ticket: null, none: false, declared_at: iso(now - 120000), by: 'command' }]));
  const report = await telemetryReport({ dir, ledgerDir, nativeBindings, until: iso(now + 1000), from: iso(now - 90000) });
  const m = report.data.tokens.measurement;
  assert.ok(m, JSON.stringify(report.data.tokens));
  assert.equal(m.integrity.exactDuplicates, 1);
  assert.equal(m.integrity.uniqueRowsInWindow, 2);
  assert.equal(report.data.tokens.scope, 'rows-attributed-to-task');
  assert.equal(report.data.agents.status, 'from-measurement');
  assert.equal(m.estimatedApiCost, 'not-computed');
});

test('correction: report errors carry no absolute path; tampered strategy journal fails closed (Validator/Reviewer findings)', async t => {
  const { root, dir } = await nativeMission(t);
  const missing = path.join(root, 'absent-ledger');
  const refused = await telemetryReport({ dir, ledgerDir: missing, until: iso(now + 1000) });
  assert.equal(refused.data.tokens.status, 'refused');
  assert.ok(!refused.data.tokens.reason.includes(root), refused.data.tokens.reason);
  const { runCli } = await import('../cli/run.mjs');
  const { loadRegistry } = await import('../cli/registry.mjs');
  const { createHandlers } = await import('../cli/handlers.mjs');
  let text = '';
  const absent = path.join(root, 'absent-mission');
  const handlers = createHandlers();
  const code = await runCli(['--json', 'telemetry', 'report', '--dir', absent], { registry: loadRegistry({ handlers }), handlers, env: {}, cwd: root,
    io: { stdout: s => { text += s; }, stderr: s => { text += s; }, stdinIsTTY: false, stderrIsTTY: false } });
  assert.equal(code, 5);
  assert.match(text, /telemetry report unavailable/);
  assert.ok(!text.includes(absent), text);
  await changeStrategy(dir, { to: 'prefer-manual', manualFile: '/abs/m.json', reason: 'synthetic', authorizedBy: 'owner' });
  const file = path.join(dir, 'strategies.jsonl');
  const row = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, `${JSON.stringify({ ...row, to: 'native', authorizedBy: 'someone' })}\n`, { mode: 0o600 });
  await assert.rejects(telemetryReport({ dir }), /invalid acquisition strategy record 1/);
});

test('budget visibility projects the recorded decision and reserves without measurement or writes', async t => {
  const { dir } = await nativeMission(t);
  const decision = await admit(dir, 'execution', { snapshot: snapshot(12) });
  const before = await tree(dir);
  const report = await telemetryReport({ dir, measure: () => { throw new Error('unexpected measurement'); } });
  assert.deepEqual(await tree(dir), before);
  const b = report.data.budget;
  assert.deepEqual([b.status, b.phase, b.admitted, b.source], ['recorded', 'execution', true, 'native']);
  assert.equal(b.recordedAt, decision.at);
  assert.equal(b.deadline, decision.deadline);
  assert.equal(b.observationCapturedAt.status, 'unavailable');
  assert.equal(b.observationCapturedAt.value, null);
  assert.deepEqual([b.scope, b.missionAttribution], ['account-level', 'not-inferred']);
  const w = b.windows.fiveHour;
  for (const field of ['basis', 'baselineUsed', 'used', 'consumed', 'threshold', 'stopAtUsed', 'ceiling', 'reserve']) {
    assert.deepEqual(w[field], decision.windows.fiveHour[field], field);
  }
  assert.equal(w.consumed, 2);
  assert.equal(w.threshold, 25);
  assert.deepEqual([report.data.overhead.correctionsUsed, report.data.overhead.correctionAllowance], [0, 1]);
  const human = renderTelemetryReport(report);
  assert.match(human, /historical, account-level, not mission-attributed; grants no admission/);
  assert.match(human, /measurement capture time unknown/);
  assert.match(human, /consumed 2 \/ phase threshold 25 pp/);
  assert.match(human, /reserves correction\/validation\/closure 2\/2\/1 pp/);
});

test('budget visibility keeps a latest refusal and preserves genuine zero consumption', async t => {
  const { dir } = await nativeMission(t);
  await admit(dir, 'execution', { snapshot: snapshot(10) });
  assert.equal((await telemetryReport({ dir })).data.budget.windows.fiveHour.consumed, 0);
  const refused = await admit(dir, 'execution', { snapshot: snapshot(35) });
  assert.equal(refused.admit, false);
  const report = await telemetryReport({ dir });
  assert.equal(report.data.budget.admitted, false);
  assert.equal(report.data.budget.windows.fiveHour.consumed, 25);
  assert.match(renderTelemetryReport(report), /execution refused/);
  // An acquisition refusal has no window data: never fall back to the earlier successful decision.
  await admit(dir, 'validation', { snapshot: false });
  const missing = (await telemetryReport({ dir })).data.budget;
  assert.equal(missing.phase, 'validation');
  assert.equal(missing.admitted, false);
  assert.equal(missing.windows.fiveHour.status, 'unavailable');
  assert.equal(missing.windows.fiveHour.value, null);
});

test('legacy budget fields stay unknown without reconstructing from current policy', async t => {
  const { dir } = await nativeMission(t);
  const empty = await telemetryReport({ dir });
  assert.equal(empty.data.budget.status, 'unavailable');
  assert.equal(empty.data.budget.value, null);
  assert.match(renderTelemetryReport(empty), /budget decision: unavailable/);
  await admit(dir, 'execution', { snapshot: snapshot(12) });
  const recorded = await rows(dir);
  delete recorded[0].decision.source;
  for (const key of ['basis', 'threshold', 'reserve']) delete recorded[0].decision.windows.fiveHour[key];
  const file = path.join(dir, 'decisions.jsonl');
  await writeFile(file, `${JSON.stringify(recorded[0])}\n`);
  const report = await telemetryReport({ dir });
  assert.equal(report.data.budget.source, null);
  const w = report.data.budget.windows.fiveHour;
  assert.equal(w.basis, null);
  assert.equal(w.threshold, null);
  assert.deepEqual(w.reserve, { correction: null, validation: null, closure: null });
  assert.match(renderTelemetryReport(report), /phase threshold unknown/);
  assert.match(renderTelemetryReport(report), /reserves correction\/validation\/closure unknown\/unknown\/unknown/);
});


test('successor CLI report combines historical budget and partial friction in JSON and human output without writes', async t => {
  const { root, dir } = await nativeMission(t);
  await admit(dir, 'execution', { snapshot: snapshot(12) });
  await recordIntervention(dir, { kind: 'native-approval-request', actor: 'agent' });
  const { runCli } = await import('../cli/run.mjs');
  const { loadRegistry } = await import('../cli/registry.mjs');
  const { createHandlers } = await import('../cli/handlers.mjs');
  const handlers = createHandlers(), registry = loadRegistry({ handlers });
  const before = await tree(dir);
  let json = '', human = '', errors = '';
  const context = { registry, handlers, env: {}, cwd: root };
  const capture = append => ({ stdout: append, stderr: s => { errors += s; }, stdinIsTTY: false, stderrIsTTY: false });
  assert.equal(await runCli(['--json', 'telemetry', 'report', '--dir', dir], { ...context, io: capture(s => { json += s; }) }), 0);
  const envelope = JSON.parse(json);
  assert.equal(envelope.ok, true);
  const d = envelope.data;
  assert.equal(d.kind, 'aee.telemetry.report');
  assert.equal(d.budget.phase, 'execution');
  assert.equal(d.budget.windows.fiveHour.consumed, 2);
  assert.equal(d.budget.observationCapturedAt.status, 'unavailable');
  assert.equal(d.budget.missionAttribution, 'not-inferred');
  assert.equal(d.lifecycle.nativeApprovalRequests.count, 1);
  assert.equal(d.lifecycle.manualTerminalInterventions.count, 0);
  assert.equal(d.lifecycle.preparation.status, 'unavailable');
  assert.equal(d.duration.humanSupervision.status, 'unavailable');
  assert.equal(d.tokens.status, 'not-supplied');
  assert.equal(await runCli(['telemetry', 'report', '--dir', dir], { ...context, io: capture(s => { human += s; }) }), 0);
  assert.match(human, /historical, account-level, not mission-attributed; grants no admission/);
  assert.match(human, /consumed 2 \/ phase threshold 25 pp/);
  assert.match(human, /native approval requests 1; manual terminal interventions 0; preparation unknown/);
  assert.equal(errors, '');
  assert.deepEqual(await tree(dir), before);
});


test('historical budget headroom exposes integer margin and validation correction risk alongside friction', async t => {
  const { dir } = await nativeMission(t);
  await admit(dir, 'validation', { snapshot: snapshot(35) });
  const report = await telemetryReport({ dir });
  const w = report.data.budget.windows.fiveHour;
  assert.equal(report.data.budget.admitted, true);
  assert.equal(w.threshold, 29);
  assert.equal(w.headroom.distanceToRefusal, 4);
  assert.equal(w.headroom.additionalWholePointsBeforeRefusal, 3);
  assert.equal(w.correctionAfterValidation.threshold, 27);
  assert.match(w.correctionAfterValidation.note, /does not guarantee/);
  assert.match(renderTelemetryReport(report), /correction warning: validation admission does not guarantee/);
  assert.match(renderTelemetryReport(report), /distance to refusal 4 pp/);
  assert.equal(report.data.lifecycle.preparation.status, 'unavailable');
  const rows = JSON.parse((await readFile(path.join(dir, 'decisions.jsonl'), 'utf8')).trim());
  delete rows.decision.windows.fiveHour.threshold;
  delete rows.decision.windows.fiveHour.reserve;
  await writeFile(path.join(dir, 'decisions.jsonl'), JSON.stringify(rows) + '\n');
  const legacy = (await telemetryReport({ dir })).data.budget.windows.fiveHour;
  assert.equal(legacy.headroom.status, 'unavailable');
  assert.equal(legacy.correctionAfterValidation.status, 'unavailable');
});

test('INT-09Z-A4 (Z-14): six standardized metrics, measured with a basis or unavailable with a reason, never a fabricated zero', async t => {
  const { dir } = await nativeMission(t);
  await admit(dir, 'execution');
  // Synthetic freeze and verdict records (shapes accepted by the native readers) to measure gate latency.
  const C = 'a'.repeat(40), t0 = Date.now();
  await writeFile(path.join(dir, 'candidates.jsonl'), JSON.stringify({ type: 'candidate', candidate: C, structural: { status: 'pass' }, circular: [], at: iso(t0) }) + '\n', { mode: 0o600 });
  await writeFile(path.join(dir, 'gates.jsonl'), [JSON.stringify({ type: 'gate', role: 'validator', verdict: 'pass', candidate: C, freeze: 1, at: iso(t0 + 90000) }),
    JSON.stringify({ type: 'gate', role: 'reviewer', verdict: 'pass', candidate: C, freeze: 1, at: iso(t0 + 60000) })].join('\n') + '\n', { mode: 0o600 });
  await recordIntervention(dir, { kind: 'manual-terminal-intervention', actor: 'owner', preparationMs: 120000 });
  const report = await telemetryReport({ dir });
  const m = report.data.metrics;
  assert.equal(m.missionDuration.status, 'unavailable');            // open mission: no clock read
  assert.equal(m.nativeApiTime.status, 'unavailable');
  assert.equal(m.toolsAndTests.status, 'unavailable');
  assert.deepEqual([m.subagentsAndWaits.gates.count, m.subagentsAndWaits.gates.totalMs, m.subagentsAndWaits.gates.maxMs], [2, 150000, 90000]);
  assert.deepEqual([m.subagentsAndWaits.waits.status, m.subagentsAndWaits.waits.count], ['measured', 0]);
  assert.deepEqual([m.humanInterventions.count, m.humanInterventions.byNature, m.humanInterventions.durationMs.valueMs], [1, { 'manual-terminal-intervention': 1 }, 120000]);
  assert.equal(m.observedConsumption.scope, 'account-level');
  assert.equal(m.observedConsumption.missionAttribution, 'not-inferred');
  const text = renderTelemetryReport(report);
  assert.match(text, /six metrics \(INT-09Z\):/);
  assert.match(text, /4 sub-agents and waits: gates 2 verdicts, 150s total, max 90s/);
  // Without lifecycle events, interventions are unknown, not zero.
  const { dir: bare } = await nativeMission(t);
  await admit(bare, 'execution');
  assert.equal((await telemetryReport({ dir: bare })).data.metrics.humanInterventions.status, 'unavailable');
});

test('INT-09Z-A5: waits per refusal run with unresolved runs, interventions by actor, consumption status per window', async t => {
  const { dir } = await nativeMission(t);
  const rows = [
    { phase: 'execution', admit: false, at: iso(1000) }, { phase: 'execution', admit: false, at: iso(5000) }, { phase: 'execution', admit: true, at: iso(11000) },
    { phase: 'validation', admit: false, at: iso(20000) },
  ].map(d => JSON.stringify({ type: 'budget', id: 'native', via: 'command', decision: { reasons: [], windows: {}, ...d } }));
  await writeFile(path.join(dir, 'decisions.jsonl'), rows.join('\n') + '\n', { mode: 0o600 });
  await recordIntervention(dir, { kind: 'manual-terminal-intervention', actor: 'owner' });
  await recordIntervention(dir, { kind: 'native-approval-request', actor: 'agent' });
  const m = (await telemetryReport({ dir })).data.metrics;
  assert.deepEqual([m.subagentsAndWaits.waits.count, m.subagentsAndWaits.waits.totalMs, m.subagentsAndWaits.waits.unresolved], [1, 10000, 1]);
  assert.deepEqual(m.humanInterventions.byActor, { owner: 1, agent: 1 });
});

test('INT-09Z-A5 correction: verdicts of several candidates map to their own freeze (per-candidate freeze stamp)', async t => {
  const { dir } = await nativeMission(t);
  await admit(dir, 'execution');
  const A = 'a'.repeat(40), B = 'b'.repeat(40), t0 = Date.now();
  const cand = (c, s) => JSON.stringify({ type: 'candidate', candidate: c, structural: { status: 'pass' }, circular: [], at: iso(t0 + s * 1000) });
  const gate = (c, role, freeze, s) => JSON.stringify({ type: 'gate', role, verdict: 'pass', candidate: c, freeze, at: iso(t0 + s * 1000) });
  // A frozen twice (refreeze), then B once (correction cycle): every verdict names its own candidate's freeze count.
  await writeFile(path.join(dir, 'candidates.jsonl'), [cand(A, 0), cand(A, 100), cand(B, 200)].join('\n') + '\n', { mode: 0o600 });
  await writeFile(path.join(dir, 'gates.jsonl'), [gate(A, 'validator', 1, 30), gate(A, 'validator', 2, 160), gate(A, 'reviewer', 2, 150), gate(B, 'validator', 1, 260), gate(B, 'reviewer', 1, 240)].join('\n') + '\n', { mode: 0o600 });
  const g = (await telemetryReport({ dir })).data.metrics.subagentsAndWaits.gates;
  assert.deepEqual([g.count, g.totalMs, g.maxMs], [5, (30 + 60 + 50 + 60 + 40) * 1000, 60000]);
});

test('INT-09Z-Z33a: observed account-level native API time and measured mandatory check durations', async t => {
  const { dir, store } = await nativeMission(t);
  const activity = sessions => writeFile(`${store}.activity`, JSON.stringify({ schemaVersion: 3, sessions }), { mode: 0o600 });
  await activity({ a1b2c3d4e5f60718: 1000, ffeeddccbbaa9988: 5000 });
  assert.deepEqual(await nativeApiObservation([process.execPath, SCRIPT, 'claude', '--store', store]), { totalMs: 6000, sessions: 2, source: 'claude-status-line-activity' });
  assert.equal(await nativeApiObservation([process.execPath, '-e', 'x']), null, 'custom commands carry no API observation');
  await admit(dir, 'execution');
  await activity({ a1b2c3d4e5f60718: 4000, ffeeddccbbaa9988: 9000 });
  await admit(dir, 'execution');
  const decisions = await rows(dir);
  assert.deepEqual(decisions.map(r => r.nativeApi?.totalMs), [6000, 13000]);
  assert.doesNotMatch(JSON.stringify(decisions.map(r => r.nativeApi)), /a1b2c3d4|ffeedd/, 'no session key persisted');
  const C = 'c'.repeat(40);
  await writeFile(path.join(dir, 'candidates.jsonl'), [JSON.stringify({ type: 'candidate', candidate: C, structural: { status: 'pass' }, circular: [], checksMs: 42000, at: iso(Date.now()) }),
    JSON.stringify({ type: 'candidate', candidate: C, structural: { status: 'pass' }, circular: [], at: iso(Date.now()) })].join('\n') + '\n', { mode: 0o600 });
  const m = (await telemetryReport({ dir })).data.metrics;
  assert.deepEqual([m.nativeApiTime.status, m.nativeApiTime.valueMs, m.nativeApiTime.missionAttribution], ['observed-account-level', 7000, 'not-inferred']);
  assert.deepEqual([m.toolsAndTests.status, m.toolsAndTests.valueMs, m.toolsAndTests.count], ['measured-partial', 42000, 1]);
  // Eviction or reset (a lower total) infers nothing.
  await activity({ ffeeddccbbaa9988: 9000 });
  await admit(dir, 'execution');
  assert.equal((await telemetryReport({ dir })).data.metrics.nativeApiTime.status, 'unavailable');
});

test('INT-09Z-Z33a correction: the activity record is read only as a private bounded regular file (no link, FIFO or oversize)', async t => {
  const { root, store } = await nativeMission(t);
  const { symlink, chmod: chmodFile } = await import('node:fs/promises');
  const { execFileSync } = await import('node:child_process');
  const command = [process.execPath, SCRIPT, 'claude', '--store', store];
  const target = path.join(root, 'elsewhere.json');
  await writeFile(target, JSON.stringify({ sessions: { k: 5 } }), { mode: 0o600 });
  await symlink(target, `${store}.activity`);
  assert.equal(await nativeApiObservation(command), null, 'symlink refused');
  await rm(`${store}.activity`);
  execFileSync('mkfifo', [`${store}.activity`]);
  const started = Date.now();
  assert.equal(await nativeApiObservation(command), null, 'FIFO refused without blocking');
  assert.ok(Date.now() - started < 2000);
  await rm(`${store}.activity`);
  await writeFile(`${store}.activity`, JSON.stringify({ sessions: { k: 5 } }), { mode: 0o644 });
  await chmodFile(`${store}.activity`, 0o644);
  assert.equal(await nativeApiObservation(command), null, 'group/world-readable refused');
  await writeFile(`${store}.activity`, JSON.stringify({ sessions: { k: 5 }, pad: 'x'.repeat(70000) }), { mode: 0o600 });
  await chmodFile(`${store}.activity`, 0o600);
  assert.equal(await nativeApiObservation(command), null, 'oversize refused');
  await writeFile(`${store}.activity`, JSON.stringify({ sessions: { k: 5 } }), { mode: 0o600 });
  assert.deepEqual(await nativeApiObservation(command), { totalMs: 5, sessions: 1, source: 'claude-status-line-activity' });
});
