// INT-08 consolidated integration: cross-workstream corrections (synthetic fixtures only;
// no live native qualification, no model call).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, utimes } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { begin, close, freeze, hook, recordGate } from '../orchestration/native/mission.mjs';
import { hookState, nextAction } from '../orchestration/native/doctor.mjs';

const T0 = Date.parse('2026-12-26T20:00:00Z');
const at = minutes => new Date(T0 + minutes * 60000).toISOString();
const pass = [process.execPath, '-e', 'console.log("PASS")'];
const snap = (used, source = 'native', minute = 0) => ({ provider: 'claude', source, capturedAt: at(minute),
  windows: { fiveHour: { usedPercent: used, resetsAt: at(300) }, weekly: { usedPercent: 5, resetsAt: at(10000) } } });

async function repo() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aee-int08-'));
  const git = (...args) => promisify(execFile)('git', ['-C', root, '-c', 'user.email=s@example.invalid', '-c', 'user.name=s', ...args]);
  await git('init', '-q', '-b', 'main'); await writeFile(path.join(root, 'a.md'), 'base\n');
  await writeFile(path.join(root, '.gitignore'), '.aee/\n');
  await git('add', '.'); await git('commit', '-q', '-m', 'base'); await git('checkout', '-q', '-b', 'feature');
  return { root, git };
}
async function mission(root, { gates = ['validator'], baseline = snap(20) } = {}) {
  const dir = path.join(root, '.aee', 'm'), reader = path.join(root, '.aee', 'reader.mjs'), file = path.join(root, '.aee', 'snap.json');
  await mkdir(path.dirname(dir), { recursive: true });
  await writeFile(reader, "import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[2], 'utf8'));\n");
  await writeFile(file, JSON.stringify(baseline));
  const policy = { deadline: at(60), timeReserveMs: { correction: 0, validation: 0, closure: 0 }, maxSnapshotAgeMs: 600000,
    snapshotSources: ['native', 'manual'], correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling: 10, reserve: { correction: 2, validation: 2, closure: 1 } } } };
  await begin(dir, { policy, snapshotCommand: [process.execPath, reader, file] }, { gates, now: T0 });
  return { dir, set: s => writeFile(file, JSON.stringify(s)) };
}

test('native closure delegates to the core quotaMovement: a manual end is observed, never measured', async () => {
  const r = await repo();
  const m = await mission(r.root);
  await freeze(m.dir, { candidate: 'c1', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  const manual = await close(m.dir, { candidate: 'c1', snapshot: snap(20, 'manual', 5), now: T0 + 6 * 60000 });
  assert.equal(manual.quota.status, 'observed');
  assert.equal(manual.quota.windows.fiveHour.status, 'observed');
  assert.equal(manual.quota.windows.fiveHour.delta, null, 'identical manual readings are not zero consumption');
  const native = await close(m.dir, { candidate: 'c1', snapshot: snap(23, 'native', 5), now: T0 + 6 * 60000 });
  assert.equal(native.quota.status, 'measured');
  assert.equal(native.quota.windows.fiveHour.delta, 3);
});

test('hook validation privilege requires an intact freeze binding; a refreeze takes a new claim', async () => {
  const r = await repo();
  const m = await mission(r.root);
  await mkdir(path.join(r.root, '.claude', 'agents'), { recursive: true });
  await writeFile(path.join(r.root, '.claude', 'agents', 'aee-validator.md'), '---\nname: aee-validator\n---\n');
  await writeFile(path.join(r.root, 'work.md'), 'frozen\n');
  await freeze(m.dir, { candidate: 'wip', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  const input = id => ({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: id, tool_input: { subagent_type: 'aee-validator' } });
  const role = async id => { await hook(m.dir, input(id), { now: T0 + 2 * 60000, projectDir: r.root });
    const { readFile } = await import('node:fs/promises');
    return JSON.parse((await readFile(path.join(m.dir, 'decisions.jsonl'), 'utf8')).trim().split('\n').at(-1)).observation.role; };
  await writeFile(path.join(r.root, 'work.md'), 'edited after freeze\n');
  assert.equal((await role('t1')).classification, 'no-frozen-candidate', 'drifted content gets no validation privilege');
  await freeze(m.dir, { candidate: 'wip', root: r.root, check: pass, admitValidation: false, now: T0 + 60000 });
  const renewed = await role('t2');
  assert.deepEqual([renewed.classification, renewed.phase, renewed.freeze], ['gate-profile', 'validation', 2]);
  assert.equal((await role('t3')).classification, 'repeat-gate', 'still once per role, candidate and freeze');
});

test('a commit candidate whose worktree is modified during the checks fails the freeze', async () => {
  const r = await repo();
  const m = await mission(r.root);
  const editing = [process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(path.join(r.root, 'a.md'))}, 'during\\n')`];
  const frozen = await freeze(m.dir, { root: r.root, check: editing, admitValidation: false, now: T0 + 60000 });
  assert.equal(frozen.provenance.binding.kind, 'commit');
  assert.equal(frozen.ready, false);
  assert.equal(frozen.structural.reason, 'content-changed-during-checks');
  await assert.rejects(recordGate(m.dir, { role: 'validator', verdict: 'pass', candidate: frozen.candidate }), /freeze evidence is fail/);
});

test('unreadable settings or observations never report a loaded hook as inactive or stale', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'aee-int08-doctor-'));
  const project = path.join(base, 'project'), config = path.join(base, 'config');
  await mkdir(path.join(project, '.claude'), { recursive: true });
  await mkdir(path.join(config, 'projects', 'p'), { recursive: true });
  const transcript = path.join(config, 'projects', 'p', 'S1.jsonl');
  const start = T0;
  await writeFile(transcript, `${JSON.stringify({ timestamp: new Date(start).toISOString() })}\n`);
  await writeFile(path.join(config, 'settings.json'), '{ not json');
  for (const p of [path.join(config, 'settings.json'), path.join(project, '.claude')]) await utimes(p, (start - 60000) / 1000, (start - 60000) / 1000);
  const env = { CLAUDE_CONFIG_DIR: config };
  const quiet = await hookState({ projectDir: project, session: 'S1', env });
  assert.equal(quiet.nextSession, 'undetermined');
  assert.equal(quiet.current.effective, 'undetermined', 'unreadable settings cannot prove inactivity');
  assert.match(quiet.next, /unreadable/);
  const row = { via: 'hook', decision: { at: new Date(start + 60000).toISOString(), admit: true, phase: 'execution', reasons: [] }, observation: { session: 'S1', transcript } };
  const seen = await hookState({ projectDir: project, decisions: [row], session: 'S1', env });
  assert.notEqual(seen.current.effective, 'stale-active', 'a registration may still exist in the unreadable file');
  await writeFile(path.join(config, 'settings.json'), '{}');
  await utimes(path.join(config, 'settings.json'), (start - 60000) / 1000, (start - 60000) / 1000);
  const unknown = await hookState({ projectDir: project, decisions: null, session: 'S1', env });
  assert.equal(unknown.current.effective, 'undetermined', 'unreadable mission observations are not an empty history');
  assert.ok(unknown.issues.some(i => /observations unreadable/.test(i)));
});

test('nextAction reuses the budget gate owner action and ignores verdicts of an earlier freeze', () => {
  const refused = { decision: { admit: false, phase: 'validation', reasons: ['stale snapshot'], next: ['write the owner manual observation'] } };
  assert.match(nextAction({ decisions: [refused] }), /Owner action: write the owner manual observation\./);
  const ok = { decision: { admit: true, phase: 'execution', reasons: [] } };
  const frozen = { candidate: 'wip', structural: { status: 'pass' }, circular: [] };
  const gates = [{ role: 'validator', verdict: 'pass', candidate: 'wip', freeze: 1 }];
  assert.match(nextAction({ decisions: [ok], candidates: [frozen], gates, declared: ['validator'] }), /^Close with/);
  assert.match(nextAction({ decisions: [ok], candidates: [frozen, frozen], gates, declared: ['validator'] }), /^Run independent validator/);
});
