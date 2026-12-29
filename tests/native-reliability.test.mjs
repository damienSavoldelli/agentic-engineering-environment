import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { begin, admit, close, freeze, recordGate, completeAnalysis, abandon, recover, advance, recordIntervention, missionEvidence, readMission, hook } from '../orchestration/native/mission.mjs';
import { telemetryReport, renderTelemetryReport } from '../core/services/telemetry.mjs';
const run = promisify(execFile);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const criteriaHash = sha('fixed acceptance criteria');
const reference = Date.now();
const reset = new Date(reference + 86400000).toISOString();
const snapshot = (used = 10, capturedAt = Date.now()) => ({ provider: 'claude', source: 'native', capturedAt: new Date(capturedAt).toISOString(), windows: { fiveHour: { usedPercent: used, resetsAt: reset } } });
const policy = () => ({ deadline: new Date(Date.now() + 3600000).toISOString(), maxSnapshotAgeMs: 120000, snapshotSources: ['native'],
  timeReserveMs: { correction: 60000, validation: 60000, closure: 60000 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 10, reserve: { correction: 1, validation: 2, closure: 1 } } } });
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-g43-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = path.join(root, 'provider.json'), calls = path.join(root, 'calls');
  const reader = path.join(root, 'reader.mjs');
  await writeFile(state, JSON.stringify({ used: 10, offset: 0 }));
  await writeFile(reader, `import {readFileSync,appendFileSync} from 'node:fs';
    const s=JSON.parse(readFileSync(process.argv[2])); appendFileSync(process.argv[3],'x');
    process.stdout.write(JSON.stringify({provider:'claude',source:'native',capturedAt:new Date(s.capturedAt??(Date.now()+(s.offset??0))).toISOString(),windows:{fiveHour:{usedPercent:s.used,resetsAt:${JSON.stringify(reset)}}}}));`);
  const budget = { policy: policy(), snapshotCommand: [process.execPath, reader, state, calls] };
  return { root, dir: path.join(root, 'mission'), budget, state, calls,
    set: value => writeFile(state, JSON.stringify(value)),
    count: () => readFile(calls, 'utf8').then(s => s.length, () => 0) };
}
async function gitCandidate(t, f) {
  const root = path.join(f.root, 'candidate'); await mkdir(root);
  await run('git', ['init', '-q', root]);
  await writeFile(path.join(root, 'input.txt'), 'candidate\n');
  await run('git', ['add', 'input.txt'], { cwd: root });
  // Disposable fixture identity only; no owner Git configuration is changed.
  await run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture'], { cwd: root });
  const base = (await run('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
  const checks = [process.execPath, '-e', 'process.stdout.write("synthetic structural check\\n")'];
  const candidate = 'SYNTHETIC-CANDIDATE';
  const result = await freeze(f.dir, { root, base, candidate, check: checks, admitValidation: false });
  assert.equal(result.ready, true);
  for (const role of ['validator', 'reviewer']) await recordGate(f.dir, { role, verdict: 'pass', candidate });
  return { root, candidate, base, checks };
}

test('implicit closure clock follows acquisition and reuses exactly one snapshot; explicit future/stale/regressing clocks still refuse', async t => {
  const f = await fixture(t);
  await f.set({ used: 10, capturedAt: reference });
  await begin(f.dir, f.budget, { criteriaHash, now: reference });
  await admit(f.dir, 'execution', { now: reference, snapshot: snapshot(10, reference) });
  await f.set({ used: 10, capturedAt: reference + 50 });
  const count = await f.count();
  // Fixed clocks demonstrate the old failure deterministically: entry=+10, capture=+50,
  // post-acquisition=+100. Explicit clocks below remain strict.
  const originalNow = Date.now;
  let clockReads = 0, implicit;
  Date.now = () => ++clockReads === 1 ? reference + 10 : reference + 100;
  try { implicit = await close(f.dir, { candidate: 'unfrozen', admitClosure: true }); }
  finally { Date.now = originalNow; }
  assert.equal(await f.count(), count + 1);
  assert.equal(implicit.budget.lastRefusal, null);
  assert.ok(Date.parse(implicit.closedAt) >= Date.parse(implicit.quota.capturedAt));
  const baseline = (await readMission(f.dir)).baseline;
  const explicit = await close(f.dir, { candidate: 'unfrozen', admitClosure: true,
    now: Date.parse(baseline.capturedAt), snapshot: snapshot(10, Date.parse(baseline.capturedAt) + 1) });
  assert.match(explicit.reasons.join(), /snapshot clock invalid/);
  const older = await admit(f.dir, 'closure', { now: Date.now(), snapshot: snapshot(10, Date.parse(baseline.capturedAt) - 1) });
  assert.match(older.reasons.join(), /snapshot clock invalid/);
  const stale = await admit(f.dir, 'closure', { now: Date.parse(baseline.capturedAt) + 120001, snapshot: baseline });
  assert.match(stale.reasons.join(), /stale snapshot/);
});

test('analysis completes from verified evidence without candidate or gates; implementation cannot use that route', async t => {
  const f = await fixture(t);
  await begin(f.dir, f.budget, { mode: 'analysis', criteriaHash });
  await admit(f.dir, 'execution');
  const file = path.join(f.root, 'analysis.txt'); await writeFile(file, 'analysis findings');
  const evidence = [{ path: file, sha256: sha(await readFile(file)) }];
  await assert.rejects(recordGate(f.dir, { role: 'validator', verdict: 'pass', candidate: 'artificial' }), /analysis/);
  await assert.rejects(freeze(f.dir, { candidate: 'artificial', admitValidation: false }), /analysis/);
  await assert.rejects(completeAnalysis(f.dir, { evidence: [{ path: file, sha256: '0'.repeat(64) }] }), /evidence changed/);
  const result = await completeAnalysis(f.dir, { evidence });
  assert.equal(result.status, 'completed-analysis'); assert.equal(result.qualified, false);
  assert.equal((await hook(f.dir, {})).code, 0);
  await assert.rejects(admit(f.dir, 'execution'), /terminal/);
  const impl = path.join(f.root, 'implementation'); await begin(impl, f.budget);
  await assert.rejects(completeAnalysis(impl, { evidence }), /analysis-only/);
  await assert.rejects(begin(path.join(f.root, 'empty-gates'), f.budget, { gates: [] }), /gates/);
});

test('abandonment is explicitly authorized, terminal and unqualified; historical refusals remain unchanged', async t => {
  const f = await fixture(t); await begin(f.dir, f.budget);
  await admit(f.dir, 'execution', { snapshot: false });
  const file = path.join(f.dir, 'decisions.jsonl'), history = await readFile(file, 'utf8');
  await assert.rejects(abandon(f.dir, { reason: 'cancelled' }), /owner authorization/);
  const result = await abandon(f.dir, { reason: 'owner cancelled mission', authorizedBy: 'owner' });
  assert.equal(result.status, 'abandoned'); assert.equal(result.qualified, false);
  assert.equal(await readFile(file, 'utf8'), history);
  await assert.rejects(close(f.dir, { candidate: 'fake' }), /terminal/);
  assert.equal((await hook(f.dir, {})).code, 0);
});

test('recovery seals historical accounting and preserves only applicable gates; changed criteria/candidate/hooks/source refuse', async t => {
  const f = await fixture(t); await begin(f.dir, f.budget, { criteriaHash }); await admit(f.dir, 'execution');
  const c = await gitCandidate(t, f);
  await f.set({ used: 20 });
  assert.equal((await admit(f.dir, 'closure')).admit, false);
  await close(f.dir, { candidate: c.candidate, snapshot: null });
  const before = await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8');
  const args = { into: path.join(f.root, 'episode2'), budget: { ...f.budget, policy: policy() }, candidate: c.candidate,
    criteriaHash, reason: 'new owner budget for blocked mission', authorizedBy: 'owner' };
  await assert.rejects(recover(f.dir, { ...args, criteriaHash: '0'.repeat(64) }), /criteria continuity/);
  const input = path.join(c.root, 'input.txt'); await writeFile(input, 'changed');
  await assert.rejects(recover(f.dir, args), /candidate evidence changed/); await writeFile(input, 'candidate\n');
  await mkdir(path.join(c.root, '.claude')); await writeFile(path.join(c.root, '.claude/settings.json'), '{"hooks":{}}');
  await assert.rejects(recover(f.dir, args), /candidate evidence changed|hook evidence changed/);
  await rm(path.join(c.root, '.claude'), { recursive: true });
  const result = await recover(f.dir, args);
  assert.equal(result.status, 'prepared'); assert.equal(result.admission, false);
  assert.equal(await readFile(path.join(f.dir, 'decisions.jsonl'), 'utf8'), before);
  const e = await missionEvidence(args.into);
  assert.equal(e.gates.length, 2); assert.equal(e.decisions.length, 0);
  assert.equal(e.mission.baseline.windows.fiveHour.usedPercent, 20);
  assert.equal(e.mission.recovery.source, f.dir);
  assert.equal((await admit(args.into, 'closure')).admit, true);
  assert.equal((await close(args.into, { candidate: c.candidate })).status, 'closed');
  // Later mutation of source history prevents interpreting imported gates as continuous evidence.
  await writeFile(path.join(f.dir, 'decisions.jsonl'), before.replace('"consumed":10', '"consumed":9'));
  await assert.rejects(readMission(args.into), /source evidence changed/);
});

test('deterministic assistance bundles transitions, records partial friction and avoids acquisition before missing closure prerequisites', async t => {
  const f = await fixture(t);
  assert.equal((await advance(f.dir, { phase: 'execution', budget: f.budget, beginOptions: { criteriaHash }, actor: 'agent' })).admit, true);
  const count = await f.count();
  await assert.rejects(advance(f.dir, { phase: 'closure', candidate: 'missing', actor: 'agent' }), /prerequisites missing/);
  assert.equal(await f.count(), count);
  await recordIntervention(f.dir, { kind: 'native-approval-request', actor: 'agent' });
  await recordIntervention(f.dir, { kind: 'manual-terminal-intervention', actor: 'owner', preparationMs: 0 });
  const report = await telemetryReport({ dir: f.dir });
  assert.equal(report.data.lifecycle.nativeApprovalRequests.count, 1);
  assert.equal(report.data.lifecycle.manualTerminalInterventions.count, 1);
  assert.equal(report.data.lifecycle.preparation.valueMs, 0);
  assert.match(renderTelemetryReport(report), /native approval requests 1; manual terminal interventions 1; preparation 0ms \(declared\)/);
  assert.equal(report.data.duration.humanSupervision.status, 'unavailable');
  const file = path.join(f.dir, 'events.jsonl');
  const data = await readFile(file, 'utf8'); await writeFile(file, data.replace('"actor":"owner"', '"actor":"agent"'));
  await assert.rejects(telemetryReport({ dir: f.dir }), /event chain/);
});

test('comparable lifecycle scenario measures six manual transition calls versus three assisted calls, keeping both gates', async t => {
  const f = await fixture(t); let manualCalls = 0;
  await begin(f.dir, f.budget, { criteriaHash }); manualCalls++;
  await admit(f.dir, 'execution'); manualCalls++;
  const c = await gitCandidate(t, f); manualCalls++; // freeze, without validation admission
  await admit(f.dir, 'validation'); manualCalls++;
  await admit(f.dir, 'closure'); manualCalls++;
  assert.equal((await close(f.dir, { candidate: c.candidate })).status, 'closed'); manualCalls++;
  const other = { ...f, dir: path.join(f.root, 'assisted') }; let assistedCalls = 0;
  await advance(other.dir, { phase: 'execution', budget: f.budget, beginOptions: { criteriaHash } }); assistedCalls++;
  // The actual native freeze is used with the same disposable root/check command through its existing API.
  await freeze(other.dir, { root: c.root, base: c.base, candidate: c.candidate, check: c.checks }); assistedCalls++;
  for (const role of ['validator', 'reviewer']) await recordGate(other.dir, { role, verdict: 'pass', candidate: c.candidate });
  assert.equal((await advance(other.dir, { phase: 'closure', candidate: c.candidate })).status, 'closed'); assistedCalls++;
  assert.deepEqual([manualCalls, assistedCalls], [6, 3]);
  assert.equal((await missionEvidence(other.dir)).gates.length, 2);
  // This measures command calls, not owner interventions: shell grouping and native approvals are separate.
  assert.equal((await telemetryReport({ dir: other.dir })).data.lifecycle.manualTerminalInterventions.count, 0);
});

test('persistent harness profiles require autonomous native approval selection without weakening security', async () => {
  const root = new URL('../', import.meta.url);
  for (const role of ['explorer', 'executor', 'validator', 'reviewer']) {
    for (const [harness, ext] of [['codex', 'toml'], ['claude-code', 'md']]) {
      const text = await readFile(new URL(`integrations/harnesses/${harness}/profiles/${role}.${ext}`, root), 'utf8');
      assert.match(text, /proactively use the supported native approval mechanism/);
      assert.match(text, /only when no supported authorized execution mechanism is available/);
      assert.match(text, /Never bypass security restrictions/);
      assert.match(text, /full mission lifecycle/);
      assert.match(text, /Distinguish native approval requests from manual terminal interventions/);
    }
  }
});

test('analysis entry CLI uses mode-aware gates while implementation keeps independent gates', async t => {
  const f = await fixture(t);
  const file = path.join(f.root, 'budget.json');
  await writeFile(file, JSON.stringify({ ...f.budget, baseline: snapshot() }));
  const cli = new URL('../orchestration/native/mission.mjs', import.meta.url).pathname;
  const args = ['begin', '--dir', f.dir, '--budget', file, '--mode', 'analysis'];
  const analysis = JSON.parse((await run(process.execPath, [cli, ...args])).stdout);
  assert.equal(analysis.mode, 'analysis');
  assert.deepEqual(analysis.gates, []);
  const implementation = JSON.parse((await run(process.execPath, [cli, 'begin', '--dir', path.join(f.root, 'implementation'), '--budget', file])).stdout);
  assert.equal(implementation.mode, 'implementation');
  assert.deepEqual(implementation.gates, ['validator', 'reviewer']);
  await assert.rejects(run(process.execPath, [cli, 'begin', '--dir', path.join(f.root, 'invalid'), '--budget', file,
    '--mode', 'analysis', '--gates', 'validator,reviewer']), /gates must be/);
});
