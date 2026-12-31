// INT-09D5 targeted regressions: output-consumer closure (EPIPE), JSON integrity, redaction of
// harmless metric labels versus credentials, explicit unavailable rendering, registry-generated
// completion (static, read-only, bash 3.2/zsh) and help/registry consistency. Synthetic only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactText } from '../cli/result.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { completionScript, completionTables } from '../cli/completion.mjs';
import { helpModel, renderHelp } from '../cli/help.mjs';
import { renderTelemetryReport } from '../core/services/telemetry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli/aee.mjs');
const registry = loadRegistry({ handlers: HANDLERS });

// Runs the real CLI with its stdout read end closed before any output is written.
const closedConsumer = args => new Promise(resolve => {
  const child = spawn(process.execPath, [CLI, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.destroy();
  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  child.on('close', code => resolve({ code, stderr }));
});

test('closed output consumer: no stack trace, one diagnostic, no claimed success (human and JSON)', async () => {
  for (const args of [['help'], ['--json', 'help'], ['--json', 'version'], ['-q', 'help'], ['completion', 'zsh']]) {
    const { code, stderr } = await closedConsumer(args);
    assert.equal(code, 1, args.join(' '));
    assert.doesNotMatch(stderr, /Unhandled|node:events|at .*\(node:/, args.join(' '));
    assert.equal(stderr.match(/output not delivered/g)?.length, 1, stderr);
  }
  // A non-zero result keeps its own exit code when the consumer is gone.
  const usage = await closedConsumer(['--json', 'no-such-domain']);
  assert.equal(usage.code, 2);
});

test('open output channel: exactly one valid aee.cli/v1 envelope, exit codes unchanged', () => {
  for (const [args, exit] of [[['--json', 'help'], 0], [['--json', 'completion', 'bash'], 0], [['--json', 'completion', 'fish'], 5], [['--json', 'nope'], 2]]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(r.status, exit, args.join(' '));
    const lines = r.stdout.trim().split('\n');
    assert.equal(lines.length, 1);
    const env = JSON.parse(lines[0]);
    assert.equal(env.schema, 'aee.cli/v1');
    assert.equal(env.exitCode, exit);
  }
});

test('redaction: harmless "Token counters" label survives; credentials stay masked', () => {
  assert.equal(redactText('Token counters come only from the native ledger'), 'Token counters come only from the native ledger');
  for (const [input, expected] of [
    ['Authorization: Token abc123def456', 'Authorization: Token [redacted]'],
    ['Token ghp_abcdefghijklmnopqrstuv1234', 'Token [redacted]'],
    ['Token abcdefghijklmnopqrstuvwxyz', 'Token [redacted]'],
    ['Bearer abcdefgh', 'Bearer [redacted]'],
    ['Basic dXNlcjpwYXNz', 'Basic [redacted]'],
    ['token=secret123', 'token=[redacted]'],
    ['curl -H "Authorization: Token deadbeefcafe"', 'curl -H "Authorization: Token [redacted]"'], // correction B1
    ['Authorization: Token AbCdEfGhIjKlMnOpQr', 'Authorization: Token [redacted]'],
    ['authorization=Token QwErTyUiOpAsDf', 'authorization=Token [redacted]'],
    ['"authorization": "Token abcdefg"', '"authorization": "Token [redacted]"'],
    ['sk-ant-abcdefghijklmnopqrstuv', '[redacted]'],
  ]) assert.equal(redactText(input), expected, input);
});

test('telemetry summary: closure without quota renders an explicit unavailable state, never undefined', () => {
  const base = { task: 'T', status: 'closed', duration: { execution: { valueMs: 1000 } }, phases: {}, overhead: { freezes: 0, gateVerdicts: [], correctionsUsed: 0, correctionAllowance: 1 },
    tokens: { status: 'not-supplied' }, acquisition: { decisions: {}, changes: [] } };
  for (const quota of [{ scope: 'account-level', missionAttribution: 'not-inferred', status: 'not-requested' }, { scope: 'account-level', status: 'unavailable', value: null, reason: 'mission not closed' }, { scope: 'account-level' }]) {
    const text = renderTelemetryReport({ ...base, quota });
    assert.doesNotMatch(text, /undefined/);
    assert.match(text, /quota \(account-level, not mission-attributed\): unavailable \(/);
  }
  const measured = renderTelemetryReport({ ...base, quota: { windows: { fiveHour: { status: 'measured', delta: 0 }, weekly: { status: 'observed', delta: null } } } });
  assert.match(measured, /fiveHour 0, weekly unknown \(observed\)/); // zero stays zero, unknown stays unknown
});

test('completion: generated from the registry, static, offers only runnable commands, survives redaction', () => {
  const t = completionTables(registry);
  const top = t.children.get('');
  for (const c of registry.commands) {
    const offered = (t.children.get(c.path.slice(0, -1).join(' ')) ?? []).includes(c.path.at(-1));
    if (c.stability === 'hidden') assert.ok(!top.includes(c.path[0]) || registry.commands.some(o => o.path[0] === c.path[0] && o.stability !== 'hidden'), c.id);
    if (c.availability === 'implemented' && c.stability !== 'hidden') assert.ok(offered, `${c.id} offered`);
  }
  assert.ok((t.children.get('telemetry') ?? []).includes('status'), 'implemented telemetry status offered');
  assert.deepEqual(t.argValues.get('completion'), ['bash', 'zsh']);
  for (const shell of ['bash', 'zsh']) {
    const script = completionScript(registry, shell);
    assert.equal(completionScript(registry, shell), script, 'deterministic');
    assert.equal(redactText(script), script, 'human output redaction leaves the script intact');
    // Only the script's own table functions and compgen are invoked; no external program or aee call.
    assert.deepEqual([...new Set([...script.matchAll(/\$\(([a-z_]+)/g)].map(m => m[1]))].sort(), ['_aee_argvalues', '_aee_children', '_aee_options', '_aee_values', 'compgen'], 'executes nothing');
    assert.doesNotMatch(script, /\b(curl|wget|eval|source \$)/);
    assert.match(script, /never|yourself/);
  }
  assert.throws(() => completionScript(registry, 'fish'), /not available yet/);
});

test('completion scripts run under the system bash and zsh without touching shell configuration', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'aee-completion-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bashFile = path.join(home, 'aee.bash');
  await writeFile(bashFile, completionScript(registry, 'bash'));
  const run = (shell, script) => spawnSync(shell, ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, ZDOTDIR: home } });
  const bash = run('/bin/bash', `source '${bashFile}'; COMP_WORDS=(aee mission ''); COMP_CWORD=2; _aee; echo "\${COMPREPLY[*]}"; COMP_WORDS=(aee quota read --harness ''); COMP_CWORD=4; _aee; echo "\${COMPREPLY[*]}"`);
  assert.equal(bash.status, 0, bash.stderr);
  const [missionWords, harnesses] = bash.stdout.trim().split('\n');
  assert.ok(missionWords.split(' ').includes('renew') && !missionWords.split(' ').includes('hook'), missionWords);
  assert.equal(harnesses, 'codex claude-code');
  const zshPath = spawnSync('/bin/sh', ['-c', 'command -v zsh'], { encoding: 'utf8' }).stdout.trim();
  if (zshPath) {
    const zshFile = path.join(home, '_aee');
    await writeFile(zshFile, completionScript(registry, 'zsh'));
    const zsh = spawnSync(zshPath, ['-f', '-c', `autoload -U compinit; compinit -u -d '${home}/dump'; source '${zshFile}'; COMP_WORDS=(aee completion ''); COMP_CWORD=3; _aee; echo "\${COMPREPLY[*]}"`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, ZDOTDIR: home } });
    assert.equal(zsh.status, 0, zsh.stderr);
    assert.equal(zsh.stdout.trim(), 'bash zsh');
  }
  assert.deepEqual((await readdir(home)).filter(n => /rc$|profile/.test(n)), [], 'no shell startup file created');
});

test('help reflects registry availability, experimental status and consent/authorization gates', () => {
  const r = spawnSync(process.execPath, [CLI, 'help', 'telemetry'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(r.stdout, /status .*\[experimental\]/);
  assert.doesNotMatch(r.stdout.split('\n').find(line => /^  status /.test(line)) ?? '', /unavailable: planned/);
  assert.match(r.stdout, /report /);
  const mission = spawnSync(process.execPath, [CLI, 'help', 'mission'], { cwd: ROOT, encoding: 'utf8' }).stdout;
  assert.match(mission, /override .*\[owner authorization\]/);
  const root = spawnSync(process.execPath, [CLI, 'help'], { cwd: ROOT, encoding: 'utf8' }).stdout;
  assert.match(root, /aee completion zsh/);
  const planned = spawnSync(process.execPath, [CLI, 'harness', 'doctor'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(planned.status, 5);
  assert.match(planned.stderr, /unavailable/);
});

// INT-09Z-B5 (Z-16): a non-EPIPE stdout write error (here EBADF: stdout is a read-only descriptor) is reported once
// with its real code, never as a consumer closure; exit codes follow the same rules.
test('stdout write error other than EPIPE: one diagnostic naming the real code, codes unchanged', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-b5-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'ro.txt');
  await writeFile(file, '');
  const { openSync, closeSync } = await import('node:fs');
  for (const [args, exit] of [[['help'], 1], [['--json', 'help'], 1], [['-q', '--json', 'version'], 1], [['--json', 'no-such-domain'], 2]]) {
    const fd = openSync(file, 'r');
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8' });
    closeSync(fd);
    assert.equal(r.status, exit, args.join(' '));
    assert.doesNotMatch(r.stderr, /Unhandled|node:events|at .*\(node:/, args.join(' '));
    assert.doesNotMatch(r.stderr, /closed by its consumer/, args.join(' '));
    assert.equal(r.stderr.match(/output not delivered: stdout write error \(EBADF\)/g)?.length, 1, r.stderr);
  }
});

// Z17: a directory named like a command must remain an option operand.
test('completion keeps separate and attached directory operands out of command traversal in bash and zsh', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-completion-directory-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const shells = [['/bin/bash', 'bash', 0]];
  const zsh = spawnSync('/bin/sh', ['-c', 'command -v zsh'], { encoding: 'utf8' }).stdout.trim();
  if (zsh) shells.push([zsh, 'zsh', 1]);
  for (const [bin, shell, offset] of shells) {
    const file = path.join(dir, shell);
    await writeFile(file, completionScript(registry, shell));
    const init = shell === 'zsh' ? `autoload -U compinit; compinit -u -d '${dir}/dump'; ` : '';
    for (const [args, current, expected, absent] of [
      ["aee -C mission ''", 3, 'status', 'admit'],
      ["aee --directory mission ''", 3, 'status', 'admit'],
      ["aee --directory=mission ''", 2, 'status', 'admit'],
      ["aee quota -C read r", 4, 'read', 'codex'],
      ["aee -C 'mission with spaces' quota r", 4, 'read', 'admit'],
    ]) {
      const r = spawnSync(bin, ['-f', '-c', `${init}source '${file}'; COMP_WORDS=(${args}); COMP_CWORD=${current + offset}; _aee; printf '%s\\n' "\${COMPREPLY[@]}"`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, ZDOTDIR: dir } });
      assert.equal(r.status, 0, `${shell} ${args}: ${r.stderr}`);
      const words = r.stdout.trim().split(/\s+/);
      assert.ok(words.includes(expected), `${shell} ${args}: ${r.stdout}`);
      assert.ok(!words.includes(absent), `${shell} ${args}: ${r.stdout}`);
    }
  }
});

test('help exposes conditional gate targets and fixed resource requirements without invoking handlers', () => {
  const group = renderHelp(helpModel(registry, ['project']));
  assert.match(group, /recover .*\[[^\]]*conditional gates\]/);
  const model = helpModel(registry, ['project', 'recover']);
  assert.deepEqual(model.gateRules[0].target.require, ['harness', 'scope']);
  const action = renderHelp(model);
  assert.match(action, /when harness=codex\|claude-code: consent/);
  assert.match(action, /Requires explicit --harness, --scope/);
  assert.match(action, /Requires explicit --root when scope=global/);
  const fixed = renderHelp(helpModel(registry, ['config', 'snapshots', 'unpin']));
  assert.match(fixed, /Target scope: project/);
  assert.match(fixed, /Exact snapshot resource: <id>/);
});


test('path completion preserves spaces in directory operands', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'aee-completion-space-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(path.join(home, 'mission space'));
  const script = path.join(home, 'completion.bash');
  await writeFile(script, completionScript(registry, 'bash'));
  const result = spawnSync('/bin/bash', ['-c', `source "$1"; COMP_WORDS=(aee -C 'mission'); COMP_CWORD=2; _aee; printf '%s\\n' "\${#COMPREPLY[@]}" "\${COMPREPLY[0]}"`, '--', script], { cwd: home, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), ['1', 'mission space']);
});
