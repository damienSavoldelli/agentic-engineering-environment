// Synthetic fixtures only: temporary project, Claude configuration directory and transcripts.
// These tests exercise the decision logic; they are not live native qualification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { classifyRole, hookState, nextAction, preflight } from '../orchestration/native/doctor.mjs';

const CLI = fileURLToPath(new URL('../orchestration/native/mission.mjs', import.meta.url));
const exec = promisify(execFile);
const T = Date.parse('2026-12-27T10:00:00Z');
const iso = ms => new Date(ms).toISOString();
const COMMAND = 'node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook --dir "$CLAUDE_PROJECT_DIR"/.aee/native/current';
const settings = command => JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command }] }] } });

async function fixture() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'aee-doctor-'));
  const project = path.join(base, 'project'), config = path.join(base, 'config');
  await mkdir(path.join(project, '.claude'), { recursive: true });
  await mkdir(path.join(project, 'orchestration', 'native'), { recursive: true });
  await writeFile(path.join(project, 'orchestration', 'native', 'mission.mjs'), '');
  await mkdir(path.join(config, 'projects', 'p'), { recursive: true });
  const transcript = path.join(config, 'projects', 'p', 'S1.jsonl');
  await writeFile(transcript, `${JSON.stringify({ timestamp: iso(T) })}\n`);
  const env = { CLAUDE_CONFIG_DIR: config };
  const userSettings = path.join(config, 'settings.json');
  const local = path.join(project, '.claude', 'settings.local.json');
  // Date every configuration path explicitly relative to the session start.
  const date = async ms => { for (const p of [local, path.join(project, '.claude'), userSettings]) await utimes(p, ms / 1000, ms / 1000).catch(() => {}); };
  const row = ms => ({ via: 'hook', decision: { at: iso(ms), admit: true, phase: 'execution', reasons: [] }, observation: { session: 'S1', transcript } });
  return { base, project, config, env, local, date, row };
}

test('removed registration with a later hook observation is stale-active, never inactive', async () => {
  const f = await fixture();
  await writeFile(path.join(f.config, 'settings.json'), '{}');
  await writeFile(f.local, settings(COMMAND));
  await f.date(T - 60000);
  const before = await hookState({ projectDir: f.project, decisions: [f.row(T + 60000)], session: 'S1', env: f.env });
  assert.equal(before.configured.length, 1);
  assert.equal(before.configured[0].installed, 'installed');
  assert.deepEqual(before.configured[0].issues, []);
  assert.equal(before.nextSession, 'will-register');
  assert.equal(before.current.effective, 'observed-active');
  assert.equal(before.current.restartRequired, false);

  // Owner deletes the registration mid-session; the running session keeps invoking the hook.
  await rm(f.local);
  await f.date(T + 120000);
  const removed = await hookState({ projectDir: f.project, decisions: [f.row(T + 60000)], session: 'S1', env: f.env });
  assert.equal(removed.nextSession, 'will-not-register');
  assert.equal(removed.current.effective, 'undetermined', 'removal after the last observation cannot prove inactivity');
  assert.equal(removed.current.restartRequired, true);
  assert.match(removed.next, /Restart Claude Code/);
  const after = await hookState({ projectDir: f.project, decisions: [f.row(T + 60000), f.row(T + 180000)], session: 'S1', env: f.env });
  assert.equal(after.current.effective, 'stale-active');
  assert.match(after.next, /still runs in this session/);
  for (const r of [before, removed, after]) assert.notEqual(r.current.effective, 'inactive');
});

test('configuration changes after session start require restart; unknown session is undetermined', async () => {
  const f = await fixture();
  await writeFile(path.join(f.config, 'settings.json'), '{}');
  await writeFile(f.local, settings(COMMAND));
  await f.date(T + 60000);
  const added = await hookState({ projectDir: f.project, session: 'S1', env: f.env });
  assert.equal(added.nextSession, 'will-register');
  assert.equal(added.current.effective, 'undetermined');
  assert.equal(added.current.restartRequired, true);
  const unknown = await hookState({ projectDir: f.project, env: f.env });
  assert.equal(unknown.current.effective, 'undetermined');
  assert.match(unknown.next, /--session/);
  const missing = await hookState({ projectDir: f.project, session: 'S9', env: f.env });
  assert.equal(missing.current.restartRequired, null);
  assert.match(missing.next, /unknown/);
  await rm(f.local);
  await f.date(T - 60000);
  await rm(path.join(f.config, 'settings.json'));
  const undated = await hookState({ projectDir: f.project, session: 'S1', env: f.env });
  assert.equal(undated.current.effective, 'undetermined', 'an absent user settings file cannot date a removal');
  const user = path.join(f.config, 'settings.json');
  await writeFile(user, '{}');
  await utimes(user, (T - 60000) / 1000, (T - 60000) / 1000);
  const none = await hookState({ projectDir: f.project, session: 'S1', env: f.env });
  assert.equal(none.current.effective, 'not-observed');
});

test('deleting the project .claude directory never yields not-observed', async () => {
  const f = await fixture();
  await writeFile(path.join(f.config, 'settings.json'), '{}');
  await writeFile(f.local, settings(COMMAND));
  await f.date(T - 60000);
  assert.equal((await hookState({ projectDir: f.project, session: 'S1', env: f.env })).nextSession, 'will-register');
  await rm(path.join(f.project, '.claude'), { recursive: true });
  const r = await hookState({ projectDir: f.project, session: 'S1', env: f.env });
  assert.equal(r.nextSession, 'will-not-register');
  assert.equal(r.current.effective, 'undetermined', 'an undated removal of .claude/ cannot prove inactivity');
  assert.notEqual(r.current.restartRequired, false);
  assert.match(r.next, /restart Claude Code/i);
  const observed = await hookState({ projectDir: f.project, decisions: [f.row(T + 60000)], session: 'S1', env: f.env });
  assert.equal(observed.current.effective, 'undetermined', 'an earlier observation is not proof either way once removal is undated');
});

test('duplicate, user-scope, cross-worktree and broken registrations are reported with a fix', async () => {
  const f = await fixture();
  await writeFile(f.local, settings('node /elsewhere/aee/orchestration/native/mission.mjs hook --dir /elsewhere/aee/.aee/native/current'));
  await writeFile(path.join(f.config, 'settings.json'), settings(COMMAND));
  await writeFile(path.join(f.project, '.claude', 'settings.json'), settings('node "$CLAUDE_PROJECT_DIR"/missing/mission.mjs hook'));
  const r = await hookState({ projectDir: f.project, env: f.env });
  assert.equal(r.configured.length, 3);
  const text = r.issues.join('\n');
  assert.match(text, /3 AEE hook registrations/);
  assert.match(text, /user-scope registration/);
  assert.match(text, /outside this project\/worktree: \/elsewhere/);
  assert.match(text, /missing --dir/);
  assert.equal(r.configured.find(c => c.scope === 'project').installed, 'missing-script');
  assert.match(r.next, /^Fix: /);
  await writeFile(f.local, '{ not json');
  assert.equal((await hookState({ projectDir: f.project, env: f.env })).nextSession, 'undetermined');
});

test('role classification: declared type is advisory and uncertainty never grants validation', async () => {
  const f = await fixture();
  const input = subagent_type => ({ tool_input: { subagent_type, prompt: 'aee-validator validation phase' } });
  const opts = { gates: ['validator', 'reviewer'], projectDir: f.project, frozen: 'c1' };
  for (const [type, classification] of [[undefined, 'missing'], ['', 'missing'], ['general-purpose', 'other'], ['AEE-Validator', 'ambiguous'], ['aee_validator ', 'ambiguous'], ['aee-validator', 'unregistered-gate']]) {
    const r = await classifyRole(input(type), opts);
    assert.equal(r.classification, classification, String(type));
    assert.equal(r.phase, 'execution');
    assert.equal(r.trust, 'advisory');
  }
  await mkdir(path.join(f.project, '.claude', 'agents'));
  await writeFile(path.join(f.project, '.claude', 'agents', 'aee-validator.md'), '---\nname: something-else\n---\n');
  assert.equal((await classifyRole(input('aee-validator'), opts)).registration, 'invalid');
  await writeFile(path.join(f.project, '.claude', 'agents', 'aee-validator.md'), '---\nname: aee-validator\n---\n');
  assert.equal((await classifyRole(input('aee-validator'), { ...opts, projectDir: null })).phase, 'execution', 'no project: registration unknown');
  assert.equal((await classifyRole(input('aee-validator'), { ...opts, gates: ['reviewer'] })).classification, 'undeclared-gate');
  assert.equal((await classifyRole(input('aee-validator'), { ...opts, frozen: null })).classification, 'no-frozen-candidate');
  const ok = await classifyRole(input('aee-validator'), opts);
  assert.deepEqual([ok.classification, ok.phase, ok.trust, ok.candidate], ['gate-profile', 'validation', 'advisory', 'c1']);
  assert.equal((await classifyRole(input('aee-validator'), { ...opts, used: [ok] })).classification, 'repeat-gate');
  assert.equal((await classifyRole(input('aee-validator'), { ...opts, used: [ok], frozen: 'c2' })).phase, 'validation', 'a new frozen candidate renews the gate');
});

test('preflight resolves instructions within the worktree and never approves trust', async () => {
  const f = await fixture();
  const git = (...args) => exec('git', ['-C', f.project, '-c', 'user.email=s@example.invalid', '-c', 'user.name=s', ...args]);
  await git('init', '-q', '-b', 'main');
  let r = await preflight(f.project);
  assert.deepEqual(r.instructions, { 'AGENTS.md': 'missing', 'CLAUDE.md': 'missing' });
  assert.equal(r.trust, 'native-owner-confirmation');
  assert.match(r.next, /AGENTS\.md missing/);
  await writeFile(path.join(f.project, 'AGENTS.md'), '# shared\n');
  await writeFile(path.join(f.base, 'outside.md'), 'Read AGENTS.md\n');
  await symlink(path.join(f.base, 'outside.md'), path.join(f.project, 'CLAUDE.md'));
  r = await preflight(f.project);
  assert.equal(r.instructions['CLAUDE.md'], 'outside-scope');
  await rm(path.join(f.project, 'CLAUDE.md'));
  await writeFile(path.join(f.project, 'CLAUDE.md'), 'no link\n');
  assert.match((await preflight(f.project)).issues.join(), /does not reference AGENTS\.md/);
  await writeFile(path.join(f.project, 'CLAUDE.md'), 'Read [AGENTS.md](AGENTS.md)\n');
  await writeFile(path.join(f.base, 'CLAUDE.md'), 'ancestor\n');
  await git('add', '.'); await git('commit', '-q', '-m', 'base');
  await git('worktree', 'add', '-q', path.join(f.base, 'wt'));
  const wt = await preflight(path.join(f.base, 'wt'));
  assert.equal(wt.worktree, 'linked');
  assert.deepEqual(wt.issues, []);
  assert.ok(wt.ancestors.includes(path.join(await realpath(f.base), 'CLAUDE.md')), 'ancestor instructions are surfaced as out-of-scope');
  assert.equal((await preflight(f.project)).worktree, 'main');
});

test('nextAction gives one deterministic next step per lifecycle state', () => {
  const pass = { structural: { status: 'pass' }, circular: [], candidate: 'c1' };
  const ok = { decision: { admit: true, phase: 'execution', reasons: [] } };
  assert.match(nextAction({}), /admit --phase execution/);
  assert.match(nextAction({ decisions: [{ decision: { admit: false, phase: 'execution', reasons: ['x'] } }] }), /refused.*report to the owner/);
  assert.match(nextAction({ decisions: [ok], remainingMs: 0 }), /Deadline passed/);
  assert.match(nextAction({ decisions: [ok] }), /Freeze/);
  assert.match(nextAction({ decisions: [ok], candidates: [{ ...pass, structural: { status: 'fail' } }] }), /failed a freeze/);
  assert.match(nextAction({ decisions: [ok], candidates: [{ ...pass, structural: { status: 'fail' } }, pass] }), /failed a freeze/, 'a passing re-freeze does not revive a failed candidate');
  assert.match(nextAction({ decisions: [ok], candidates: [pass], declared: ['validator', 'reviewer'] }), /validator and reviewer.*c1/);
  const gates = [{ role: 'validator', verdict: 'pass', candidate: 'c1' }, { role: 'reviewer', verdict: 'fail', candidate: 'c1' }];
  assert.match(nextAction({ decisions: [ok], candidates: [pass], declared: ['validator', 'reviewer'], gates }), /correction/);
  gates[1].verdict = 'pass';
  assert.match(nextAction({ decisions: [ok], candidates: [pass], declared: ['validator', 'reviewer'], gates }), /close --candidate c1 --admit/);
  assert.match(nextAction({ closure: { status: 'closed' } }), /restart Claude Code/);
});

test('doctor CLI is read-only, works without a mission and reports an unreadable one', async () => {
  const f = await fixture();
  await exec('git', ['-C', f.project, 'init', '-q', '-b', 'main']);
  const run = (...args) => exec(process.execPath, [CLI, 'doctor', '--project', f.project, ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: f.config } }).then(r => JSON.parse(r.stdout));
  const none = await run();
  assert.equal(none.mission.state, 'not-supplied');
  assert.equal(none.hooks.current.effective, 'undetermined');
  assert.equal(none.codex.hook, 'unsupported (admission advisory)');
  assert.ok(none.next);
  const dir = path.join(f.base, 'state');
  assert.equal((await run('--dir', dir)).mission.state, 'none');
  await mkdir(dir, { mode: 0o755 });
  const bad = await run('--dir', dir, '--session', 'S1');
  assert.equal(bad.mission.state, 'unreadable');
  assert.match(bad.next, /unreadable/);
});
