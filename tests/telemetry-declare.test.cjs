// Declaration permission handling with synthetic helpers; no native AIDD installation is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { declare, TelemetryPermissionError } = require('../scripts/telemetry-context.cjs');
const CLI = path.join(__dirname, '../scripts/telemetry-context.cjs');

async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'aee-declare-')));
  const lib = path.join(root, 'lib'), home = path.join(root, 'codex'), repo = path.join(root, 'repo');
  await fs.mkdir(lib); await fs.mkdir(path.join(home, 'sessions'), { recursive: true }); await fs.mkdir(repo);
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, '-c', 'user.email=s@example.invalid', '-c', 'user.name=s', 'commit', '-q', '--allow-empty', '-m', 'init']);
  await fs.mkdir(path.join(root, 'aidd', 'ledger'), { recursive: true });
  await fs.writeFile(path.join(root, 'aidd', 'ledger', 'consents.jsonl'), '');
  await fs.writeFile(path.join(lib, 'telemetry-dir.cjs'), `module.exports = { telemetryDir: () => ${JSON.stringify(path.join(root, 'aidd'))} };`);
  await fs.writeFile(path.join(lib, 'git.cjs'), `const { spawnSync } = require('node:child_process');
module.exports = { git: (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' }), headOf: () => ({ branch: 'synthetic' }) };`);
  await fs.writeFile(path.join(lib, 'consent.cjs'), 'module.exports = { decideConsent: () => ({ granted: true }), parseConsentLog: () => [], identityFromStat: () => null };');
  const rollout = path.join(home, 'sessions', 'rollout-synthetic-thread.jsonl');
  await fs.writeFile(rollout, JSON.stringify({ type: 'session_meta', payload: { id: 'synthetic-thread', timestamp: '2026-12-26T10:00:00Z' } }) + '\n');
  const env = { ...process.env, AEE_AIDD_TELEMETRY_LIB: lib, CODEX_HOME: home, CODEX_THREAD_ID: 'synthetic-thread' };
  return { root, repo, rollout, env };
}

test('declaration permission denial is typed, explicit and leaves no partial state', async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores directory modes');
  const f = await fixture();
  const locked = path.join(f.root, 'locked');
  await fs.mkdir(locked, { mode: 0o500 });
  const store = path.join(locked, 'telemetry', 'bindings.jsonl');
  await assert.rejects(declare({ rollout: f.rollout, task: 'SYNTH', worktree: f.repo, store, env: f.env }),
    error => error instanceof TelemetryPermissionError && error.operation === 'store directory' && /not permitted/.test(error.message));
  assert.deepEqual(await fs.readdir(locked), []);
  const cli = spawnSync(process.execPath, [CLI, 'declare', '--rollout', f.rollout, '--task', 'SYNTH', '--worktree', f.repo, '--store', store], { env: f.env, encoding: 'utf8' });
  assert.equal(cli.status, 4);
  assert.deepEqual(JSON.parse(cli.stdout), { state: 'unavailable', reason: 'permission-denied', errno: 'EACCES', operation: 'store directory' });
  // The supported least-privilege path: a private store inside the declared workspace.
  const inside = path.join(f.repo, '.aee', 'telemetry', 'bindings.jsonl');
  const record = await declare({ rollout: f.rollout, task: 'SYNTH', worktree: f.repo, store: inside, env: f.env });
  assert.equal(record.declared.task, 'SYNTH');
  assert.equal((await fs.stat(path.dirname(inside))).mode & 0o777, 0o700);
  await fs.chmod(locked, 0o700);
});

test('a lock cleanup error never masks the original declaration failure', async () => {
  const f = await fixture();
  const store = path.join(f.repo, '.aee', 'telemetry', 'bindings.jsonl');
  const fsSync = require('node:fs');
  const { appendFileSync, unlinkSync } = fsSync;
  const denied = code => Object.assign(new Error(code), { code });
  fsSync.appendFileSync = () => { throw denied('EACCES'); };
  fsSync.unlinkSync = () => { throw denied('EPERM'); };
  try {
    await assert.rejects(declare({ rollout: f.rollout, task: 'SYNTH', worktree: f.repo, store, env: f.env }),
      error => error instanceof TelemetryPermissionError && error.operation === 'store append' && error.cause === 'EACCES');
    fsSync.appendFileSync = appendFileSync;
    await assert.rejects(declare({ rollout: f.rollout, task: 'SYNTH', worktree: f.repo, store: `${store}2`, env: f.env }),
      error => error instanceof TelemetryPermissionError && error.operation === 'store lock removal', 'cleanup failure alone is explicit');
  } finally { fsSync.appendFileSync = appendFileSync; fsSync.unlinkSync = unlinkSync; }
});
