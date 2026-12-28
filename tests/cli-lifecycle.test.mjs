// INT-09C.6D1 project and global harness lifecycle, adoption and replacement through
// the canonical CLI. Synthetic projects and global roots in an isolated temporary root;
// no real installation, provider or owner configuration is touched.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { createTempRoot } from './temp-root.mjs';
import { lifecycleChild, runLifecycle } from '../core/services/lifecycle.mjs';
import { activeCaptureScripts, captureDependency, registeredNode, registeredScript } from '../core/services/statusline-command.mjs';
import { inspectInstallation, parseConfigText, validateConfig } from '../core/services/installation.mjs';
import { lifecycle as lockedLifecycle } from '../core/services/integration.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c6d1-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const handlers = createHandlers({ home: fresh(), env: {} });
const registry = loadRegistry({ handlers });
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const sha = data => createHash('sha256').update(data).digest('hex');
const write = (dir, rel, data) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data); };
const HOOK = 'node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook --dir "$CLAUDE_PROJECT_DIR"/.aee/native/current';

async function cli(argv, { cwd }) {
  let stdout = '';
  const code = await runCli(['--json', ...argv], { registry, handlers, env: {}, cwd, graceMs: 200, killMs: 500,
    io: { stdout: s => { stdout += s; }, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } });
  const lines = stdout.trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1, stdout);
  return { code, envelope: JSON.parse(lines[0]) };
}
function tree(dir) {
  const out = {};
  const walk = (p, rel) => {
    const s = lstatSync(p);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? sha(readFileSync(p)) : ''];
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}
/** Makes the installed kit look older than this distribution (consistent manifest). */
function olderKit(p) {
  const manifest = JSON.parse(readFileSync(join(p, '.aee/manifest.json'), 'utf8'));
  write(p, '.aee/kit/README.md', 'older kit');
  manifest.files['kit/README.md'] = sha('older kit');
  write(p, '.aee/manifest.json', JSON.stringify(manifest));
}

test('project update refreshes managed resources only, with confirmation (D1-04, D1-10)', async () => {
  const p = installed();
  write(p, 'notes.md', 'user file');
  write(p, '.aee/rules/backups/keep.txt', 'evidence');
  assert.equal((await cli(['project', 'update', '--dry-run'], { cwd: p })).envelope.data.status, 'unchanged', 'current kit: nothing to do');
  olderKit(p);
  const before = tree(BASE);
  const dry = await cli(['project', 'update', '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.status, dry.envelope.data.write], [0, 'ready', ['kit/README.md']]);
  assert.equal(tree(BASE), before, 'dry run writes nothing');
  assert.equal((await cli(['project', 'update'], { cwd: p })).code, 3, 'confirmation required');
  const done = await cli(['project', 'update', '--yes'], { cwd: p });
  assert.deepEqual([done.code, done.envelope.data.status], [0, 'updated']);
  assert.notEqual(readFileSync(join(p, '.aee/kit/README.md'), 'utf8'), 'older kit');
  assert.equal(readFileSync(join(p, 'notes.md'), 'utf8'), 'user file');
  assert.equal(readFileSync(join(p, '.aee/rules/backups/keep.txt'), 'utf8'), 'evidence');
  const config = join(fresh(), 'config.json');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8')), rtk: true }));
  assert.equal((await cli(['project', 'update', '--config', config, '--yes'], { cwd: p })).envelope.data.status, 'updated');
  assert.equal(JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8')).rtk, true, 'configuration applied through the rc.1 lifecycle');
  assert.match(lifecycle('status', '--project', p), /"changed": \[\]/);
  write(p, '.aee/kit/AGENTS.md', 'user edit of a managed file');
  assert.equal((await cli(['project', 'update', '--yes'], { cwd: p })).code, 4, 'managed drift refuses');
  assert.equal((await cli(['project', 'update', '--yes'], { cwd: fresh() })).code, 5, 'not installed');
});

test('project remove deletes only manifest resources and refuses while AEE owns registrations (D1-05, D1-08)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  write(p, 'src/app.js', 'user code');
  const hook = await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.equal(hook.envelope.data.status, 'applied');
  const blocked = await cli(['project', 'remove', '--yes'], { cwd: p });
  assert.deepEqual([blocked.code, blocked.envelope.error.details.code], [3, 'owned-registrations-present']);
  assert.ok(existsSync(join(p, '.aee/kit')), 'nothing removed while ownership is outstanding');
  await cli(['harness', 'hook', 'remove', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  const dry = await cli(['project', 'remove', '--dry-run'], { cwd: p });
  assert.ok(dry.envelope.data.remove.includes('config.json'));
  assert.ok(dry.envelope.data.kept.includes('transaction journals'));
  assert.equal((await cli(['project', 'remove'], { cwd: p })).code, 3, 'confirmation required');
  const removed = await cli(['project', 'remove', '--yes'], { cwd: p });
  assert.deepEqual([removed.code, removed.envelope.data.status, removed.envelope.data.installation], [0, 'removed', 'uninstalled']);
  assert.equal(readFileSync(join(p, 'src/app.js'), 'utf8'), 'user code');
  assert.ok(existsSync(join(p, '.aee/history')), 'history kept');
  assert.ok(existsSync(join(p, '.aee/transactions')), 'transaction evidence kept');
  assert.ok(existsSync(join(p, '.claude/settings.local.json')), 'native settings file kept');
  assert.equal((await cli(['project', 'remove', '--yes'], { cwd: p })).code, 5, 'repeat: not installed');
  assert.match(lifecycle('status', '--project', p), /uninstalled/);
});

test('global harness lifecycle needs explicit harness, root and consent; roots are isolated (D1-01, D1-03, D1-13)', async () => {
  const cwd = fresh();
  const codexRoot = fresh();
  assert.equal((await cli(['harness', 'install', 'codex', '--yes'], { cwd })).code, 2, '--root is required');
  assert.equal((await cli(['harness', 'install', 'codex', '--root', codexRoot], { cwd })).code, 3, 'consent requires --yes');
  const before = tree(codexRoot);
  assert.equal((await cli(['harness', 'install', 'codex', '--root', codexRoot, '--dry-run'], { cwd })).envelope.data.status, 'ready');
  assert.equal(tree(codexRoot), before, 'dry run writes nothing');
  const installedR = await cli(['harness', 'install', 'codex', '--root', codexRoot, '--yes'], { cwd });
  assert.deepEqual([installedR.code, installedR.envelope.data.installation, installedR.envelope.data.native.activation], [0, 'installed', 'unknown']);
  const status = await cli(['harness', 'status', 'codex', '--root', codexRoot], { cwd });
  assert.deepEqual([status.envelope.data.status, status.envelope.data.configured.harness], ['installed', 'codex']);
  assert.equal((await cli(['harness', 'validate', 'codex', '--root', codexRoot], { cwd })).code, 0);
  assert.equal((await cli(['harness', 'install', 'claude-code', '--root', codexRoot, '--yes'], { cwd })).code, 4, 'another harness in this root is a conflict');
  assert.equal((await cli(['harness', 'update', 'codex', '--root', codexRoot, '--yes'], { cwd })).envelope.data.status, 'unchanged');
  const removed = await cli(['harness', 'remove', 'codex', '--root', codexRoot, '--yes'], { cwd });
  assert.equal(removed.envelope.data.installation, 'uninstalled');
  const rolled = await cli(['harness', 'rollback', 'codex', '--root', codexRoot, '--yes'], { cwd });
  assert.equal(rolled.envelope.data.installation, 'installed', 'rc.1 rollback restores the previous snapshot');
  const claudeRoot = fresh();
  write(claudeRoot, 'settings.json', '{"permissions":{"deny":["Bash(rm:*)"]}}');
  assert.equal((await cli(['harness', 'install', 'claude-code', '--root', claudeRoot, '--yes'], { cwd })).code, 0);
  assert.equal(readFileSync(join(claudeRoot, 'settings.json'), 'utf8'), '{"permissions":{"deny":["Bash(rm:*)"]}}', 'native settings untouched');
  const link = join(fresh(), 'link');
  symlinkSync(fresh(), link);
  assert.equal((await cli(['harness', 'install', 'codex', '--root', link, '--yes'], { cwd })).code, 3, 'symlinked root refused');
  assert.equal((await cli(['harness', 'status', 'codex'], { cwd })).code, 2);
});

test('adoption is explicit and non-destructive; replacement is explicit, run-time-fingerprint-checked and recoverable (D1-06, D1-07)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  write(p, '.claude/settings.local.json', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: HOOK }] }] } }));
  const nativeBefore = tree(join(p, '.claude'));
  assert.equal((await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).code, 3, 'compatible manual entry needs --adopt');
  const adopted = await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--adopt', '--yes'], { cwd: p });
  assert.deepEqual([adopted.code, adopted.envelope.data.actions[0].action], [0, 'adopt']);
  assert.equal(tree(join(p, '.claude')), nativeBefore, 'adoption never edits native files');
  write(p, '.claude/agents/aee-validator.md', 'my own validator');
  assert.equal((await cli(['agent', 'profile', 'register', 'validator', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p })).code, 4, 'collision refused by default');
  assert.equal((await cli(['agent', 'profile', 'register', 'validator', '--harness', 'claude-code', '--scope', 'project', '--adopt', '--yes'], { cwd: p })).code, 4, '--adopt never takes over an incompatible entry');
  const dry = await cli(['agent', 'profile', 'register', 'validator', '--harness', 'claude-code', '--scope', 'project', '--replace-existing', '--dry-run'], { cwd: p });
  assert.equal(dry.envelope.data.actions[0].action, 'replace');
  assert.equal(readFileSync(join(p, '.claude/agents/aee-validator.md'), 'utf8'), 'my own validator');
  const replaced = await cli(['agent', 'profile', 'register', 'validator', '--harness', 'claude-code', '--scope', 'project', '--replace-existing', '--yes'], { cwd: p });
  assert.deepEqual([replaced.code, replaced.envelope.data.actions[0].action], [0, 'replace']);
  const journal = JSON.parse(readFileSync(join(p, `.aee/transactions/${replaced.envelope.data.transaction}/journal.json`), 'utf8'));
  const backup = journal.files.find(f => f.path === '.claude/agents/aee-validator.md').backup;
  assert.equal(readFileSync(join(p, `.aee/transactions/${replaced.envelope.data.transaction}/${backup}`), 'utf8'), 'my own validator', 'replaced bytes recoverable');
});

test('global commands never bypass project safeguards on a project root (D1-05, D1-08)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  // A project whose configured harness matches the global command.
  const config = JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8'));
  const file = join(fresh(), 'c.json');
  writeFileSync(file, JSON.stringify({ ...config, harness: 'claude-code' }));
  assert.equal((await cli(['project', 'update', '--config', file, '--yes'], { cwd: p })).envelope.data.status, 'updated');
  await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  for (const op of ['remove', 'update', 'rollback']) {
    const r = await cli(['harness', op, 'claude-code', '--root', p, '--yes'], { cwd: fresh() });
    assert.deepEqual([r.code, r.envelope.error.details.code], [4, 'project-sidecar'], op);
  }
  assert.match(lifecycle('status', '--project', p), /"changed": \[\]/, 'project sidecar intact');
  assert.equal(JSON.parse(readFileSync(join(p, '.aee/registrations.json'), 'utf8')).entries['claude-code:hook:mission-admission'] !== undefined, true);
});

test('unsupported harness capabilities stay explicit (D1-02, D1-09)', async () => {
  const p = installed();
  for (const argv of [['agent', 'profile', 'register', 'executor', '--harness', 'codex', '--scope', 'project', '--yes'],
    ['harness', 'hook', 'register', 'mission-admission', '--harness', 'codex', '--scope', 'project', '--yes'],
    ['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'global', '--root', fresh(), '--yes']]) {
    const r = await cli(argv, { cwd: p });
    assert.equal(r.code, 3, argv.join(' '));
  }
  const list = await cli(['harness', 'list'], { cwd: p });
  assert.equal(list.envelope.data.capabilities.codex.supported, false);
  assert.ok(list.envelope.data.harnesses.find(h => h.harness === 'claude-code').entries.every(e => e.activation === 'unknown'));
});

test('lifecycle code never enables process-group tracking (D1-12)', () => {
  for (const file of ['core/services/sidecar.mjs', 'services/adoption/index.mjs', 'services/orchestration/index.mjs']) {
    assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /group\s*:\s*true/, file);
  }
});

test('INT-09E.3.2 R4: in-process lifecycle interruption points (before start refuses, nothing written)', async () => {
  const project = join(BASE, 'r4 interrupted');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(lifecycleChild(['install', '--project', project], { signal: controller.signal }), error => error.aborted === true);
  assert.equal(existsSync(project), false);
  // Not aborted: the transaction runs to completion in process (no child, no timeout needed).
  const done = await lifecycleChild(['install', '--project', project]);
  assert.equal(JSON.parse(done.stdout).command, 'install');
  const manifest = readFileSync(join(project, '.aee', 'manifest.json'));
  // Locked service path, aborted before start: refused as interrupted, nothing changed.
  const run = await lockedLifecycle(project, ['update', '--project', project, '--dependencies', 'paseo'], 'project-update', () => null, { signal: controller.signal });
  assert.equal(run.ok, false);
  assert.equal(run.result.errors[0].code, 'interrupted');
  assert.deepEqual(readFileSync(join(project, '.aee', 'manifest.json')), manifest);
});

test('INT-09E.3.2-R1: facade entries defer SIGINT/SIGTERM until the synchronous transaction completes', () => {
  const signals = new URL('../core/services/signals.mjs', import.meta.url).href;
  for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const script = `import { deferSignals } from ${JSON.stringify(signals)}; const s = deferSignals();
      const end = Date.now() + 300; process.kill(process.pid, '${name}'); while (Date.now() < end) {}
      process.stdout.write('completed'); process.exitCode = await s.settle(0);`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    assert.equal(run.stdout, 'completed', run.stderr);
    assert.equal(run.status, code, run.stderr);
    assert.match(run.stderr, new RegExp(`${name} received; it was deferred until the operation completed`));
  }
  // Without a signal the result code is unchanged; an unarmed (interactive prompt) phase keeps default behaviour.
  const quiet = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { deferSignals } from ${JSON.stringify(signals)}; const s = deferSignals(); process.exitCode = await s.settle(4);`], { encoding: 'utf8' });
  assert.equal(quiet.status, 4);
  const unarmed = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { deferSignals } from ${JSON.stringify(signals)}; deferSignals({ now: false }); process.kill(process.pid, 'SIGINT'); setTimeout(() => {}, 1000);`], { encoding: 'utf8' });
  assert.equal(unarmed.signal, 'SIGINT');
});

test('INT-09E.5: status line command parsing and the shared harness-kit removal guard', () => {
  assert.equal(registeredScript("/usr/bin/node '/a b/.aee/kit/scripts/quota-snapshot.mjs' claude-capture --store '/a b/aee-quota/claude.json'"), '/a b/.aee/kit/scripts/quota-snapshot.mjs');
  assert.equal(registeredScript('/usr/bin/node /x/s.mjs other --store y'), null);
  assert.equal(registeredScript("node 'unterminated"), null);
  assert.equal(registeredScript(undefined), null);
  const root = join(BASE, 'e5 claude root');
  mkdirSync(root);
  assert.equal(runLifecycle(['install', '--global-harness', 'claude-code', '--global-root', root]).code, 0);
  const capture = join(root, '.aee', 'kit', 'scripts', 'quota-snapshot.mjs');
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `${process.execPath} '${capture}' claude-capture --store x`, padding: 0 } }));
  assert.equal(activeCaptureScripts(root).length, 1);
  const refused = runLifecycle(['uninstall', '--global-harness', 'claude-code', '--global-root', root, '--dry-run']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /statusline-active/);
  assert.equal(existsSync(capture), true);
  writeFileSync(join(root, 'settings.json'), '{}');
  assert.equal(runLifecycle(['uninstall', '--global-harness', 'claude-code', '--global-root', root]).code, 0);
  assert.equal(existsSync(capture), false);
});

test('INT-09E.6.1 E-08/E-09: conservative guard on uncertain settings, global Claude Code roots only', () => {
  assert.equal(registeredNode("/opt/homebrew/bin/node '/k/scripts/quota-snapshot.mjs' claude-capture --store s"), '/opt/homebrew/bin/node');
  const root = join(BASE, 'e61 claude root');
  mkdirSync(root);
  assert.equal(runLifecycle(['install', '--global-harness', 'claude-code', '--global-root', root]).code, 0);
  const capture = join(root, '.aee', 'kit', 'scripts', 'quota-snapshot.mjs');
  // E-08: a symbolic-link settings.json is never followed; the dependency is uncertain, so removal is refused.
  const elsewhere = join(BASE, 'e61 linked settings.json');
  writeFileSync(elsewhere, JSON.stringify({ statusLine: { type: 'command', command: `${process.execPath} '${capture}' claude-capture --store x` } }));
  symlinkSync(elsewhere, join(root, 'settings.json'));
  assert.match(captureDependency(root).uncertain, /settings\.json is a symbolic link/);
  const refused = runLifecycle(['uninstall', '--global-harness', 'claude-code', '--global-root', root, '--dry-run']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /statusline-unknown/);
  rmSync(join(root, 'settings.json'));
  mkdirSync(join(root, 'settings.json'));  // not a regular file: uncertain as well
  assert.match(runLifecycle(['uninstall', '--global-harness', 'claude-code', '--global-root', root, '--dry-run']).stderr, /statusline-unknown/);
  rmSync(join(root, 'settings.json'), { recursive: true });
  writeFileSync(join(root, 'settings.json'), '{not json');  // a regular non-JSON file carries no status line
  assert.equal(captureDependency(root).uncertain, null);
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ theme: 'dark' }));
  assert.equal(captureDependency(root).uncertain, null);
  assert.equal(runLifecycle(['uninstall', '--global-harness', 'claude-code', '--global-root', root]).code, 0);
  // E-09: a project lifecycle is never blocked by a settings.json that names its kit (only global kits are registered).
  const project = join(BASE, 'e61 project');
  mkdirSync(project);
  assert.equal(runLifecycle(['install', '--project', project]).code, 0);
  writeFileSync(join(project, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `${process.execPath} '${join(project, '.aee', 'kit', 'scripts', 'quota-snapshot.mjs')}' claude-capture --store x` } }));
  assert.equal(runLifecycle(['uninstall', '--project', project]).code, 0);
});

test('INT-09E.6.1 E-15: configuration schemaVersion contract shared by read and write sides', () => {
  assert.deepEqual(validateConfig(parseConfigText('{"schemaVersion":1.0,"mode":"direct","harness":"both","methodology":"none","telemetry":false,"rtk":false,"contextMode":false}')).map(e => e.code), ['config-schema']);
  assert.deepEqual(validateConfig(parseConfigText('{"schemaVersion":1,"mode":"direct","harness":"both","methodology":"none","telemetry":false,"rtk":false,"contextMode":false}')), []);
  const project = join(BASE, 'e61 schema project');
  mkdirSync(project);
  assert.equal(runLifecycle(['install', '--project', project]).code, 0);
  const config = join(project, '.aee', 'config.json');
  const original = readFileSync(config, 'utf8');
  writeFileSync(config, original.replace('"schemaVersion": 1', '"schemaVersion": 1.0'));
  const read = inspectInstallation(join(project, '.aee'));
  assert.equal(read.status, 'invalid');
  assert.ok(read.errors.some(e => e.code === 'config-schema'), JSON.stringify(read.errors)); // read side refuses 1.0 too
  assert.equal(runLifecycle(['validate', '--project', project]).code, 1); // write side refuses as before
});
