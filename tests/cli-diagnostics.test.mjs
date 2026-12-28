// INT-09D1: output redaction, registry integrity and read-only diagnostics with synthetic fixtures.
// Synthetic secrets only; no real credentials, provider, LLM, network or owner configuration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegistryError, duplicateKeys, loadRegistry, parseRegistryText, validateRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS, createHandlers } from '../cli/handlers.mjs';
import { CliError, envelope, fail, ok, redact, redactText, sensitiveKey } from '../cli/result.mjs';
import { PINS } from '../services/diagnostics/inspect.mjs';
import { PINS as LIFECYCLE_PINS } from '../core/services/lifecycle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = JSON.parse(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8'));
const SECRETS = ['SYNTH-sk-ant-aaaaaaaaaaaaaaaaaaaaaaaa', 'ghp_SYNTHETICSYNTHETICSYNTHETIC1234', 'synthPassw0rd!', 'synthbearer0123456789', 'synthcookievalue', 'synth-url-pass'];
const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-d1-')));
const oneJson = out => { const lines = out.trim().split('\n'); assert.equal(lines.length, 1, out); return JSON.parse(lines[0]); };
const noSecrets = (text, label) => { for (const s of SECRETS) assert.ok(!text.includes(s), `${label}: leaked ${s}\n${text}`); };

async function run(argv, { registry, handlers, cwd = ROOT } = {}) {
  let stdout = '', stderr = '';
  const code = await runCli(argv, { registry: registry ?? loadRegistry({ handlers: handlers ?? HANDLERS }), handlers: handlers ?? HANDLERS, env: {}, cwd,
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: false, stderrIsTTY: false } });
  return { code, stdout, stderr };
}

function fixtureRegistry(run_) {
  const raw = structuredClone(RAW);
  raw.domains.demo = { summary: 'Synthetic', stability: 'stable' };
  raw.commands.push({ path: ['demo', 'show'], summary: 'Read', owner: 'D0', availability: 'implemented', stability: 'stable', effect: 'read', provider: false, handler: 'demo.show' });
  const handlers = { ...HANDLERS, 'demo.show': { run: run_ } };
  return { registry: validateRegistry(raw, { handlers }), handlers };
}

test('D1.1 secrets cannot leak through JSON, human, stderr, verbose or debug output', async () => {
  const [anth, gh, pw, bearer, cookie, urlpass] = SECRETS;
  const leaky = [
    () => { throw new CliError('failed', `request failed: Authorization: Bearer ${bearer} url=https://user:${urlpass}@host/x token=${anth}`,
      { headers: { Authorization: `Bearer ${bearer}`, 'Set-Cookie': cookie }, nested: [{ githubToken: gh, note: `password=${pw}` }], inputTokens: 1200 },
      [{ command: `aee x --api-key ${anth}`, reason: `retry with GITHUB_TOKEN=${gh}` }]); },
    () => fail('conflict', `drift; secret: "${pw}"`, { credentials: { user: 'u', password: pw } }, [], [`warning with api_key=${anth}`]),
    (_, c) => { c.log(1, `verbose ${gh}`); c.log(3, `argv --password=${pw} Cookie: x; session_token=${cookie}`); throw new Error(`boom with ${anth} and Bearer ${bearer}`); },
    () => ok({ kind: 'k', version: 1, config: { apiKey: anth, client_secret: pw, maxTokens: 5000 }, message: `Basic ${bearer}` }, { warnings: [`bad ${gh}`] }),
  ];
  for (const [i, fn] of leaky.entries()) {
    const f = fixtureRegistry(fn);
    for (const mode of [['--json'], [], ['-vvv'], ['--debug'], ['--json', '--debug']]) {
      const r = await run([...mode, 'demo', 'show'], f);
      noSecrets(r.stdout + r.stderr, `case ${i} ${mode.join(' ')}`);
      if (mode.includes('--json')) oneJson(r.stdout);
    }
  }
  // Useful diagnostics survive: measurements, status objects, ordinary prose.
  const env = envelope('x', fail('failed', 'invalid session token format; the password is required', { inputTokens: 1200, maxTokens: 5000, tokenCount: 3, authorization: { status: 'missing' } }));
  assert.equal(env.error.message, 'invalid session token format; the password is required');
  assert.deepEqual(env.error.details, { inputTokens: 1200, maxTokens: 5000, tokenCount: 3, authorization: { status: 'missing' } });
  for (const k of ['githubToken', 'x-api-key', 'AWS_SECRET_ACCESS_KEY', 'client_secret', 'sessionId', 'Set-Cookie', 'Authorization', 'privateKey', 'db_password']) assert.ok(sensitiveKey(k), k);
  for (const k of ['inputTokens', 'maxTokens', 'tokenCount', 'authorizationStatus', 'keyboard', 'monkey', 'passwordPolicy']) assert.ok(!sensitiveKey(k), k);
  assert.equal(redact({ password: 1234, token: null, enabled: true }).password, '[redacted]');
  assert.match(redactText('-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----'), /^\[redacted private key\]$/);
  assert.equal(redactText('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36P'), 'jwt [redacted]');
});

test('D1.1 correction: nested secret subtrees, key variants and text bypasses', () => {
  const v = 'plainSynthValue';
  const masked = redact({ token: { value: v }, credentials: { github: v, nested: [{ deep: v }], status: 'present' }, refreshTokens: [v], apiKeys: [v],
    authHeader: v, privateKeyPem: v, OPENAI_KEY: v, GITHUB_PAT: v, DB_PASS: v, authorization: { status: 'missing', value: v },
    maxToken: 4096, inputTokens: 1, sortKey: 'ok', bypass: 'ok' });
  assert.ok(!JSON.stringify(masked).includes(v), JSON.stringify(masked));
  assert.deepEqual([masked.credentials.status, masked.authorization.status, masked.maxToken, masked.inputTokens, masked.sortKey, masked.bypass], ['present', 'missing', 4096, 1, 'ok', 'ok']);
  for (const [input, expected] of [
    ['export DB_PASS=hunter2', 'export DB_PASS=[redacted]'],
    ['GET /x?key=abc123&q=1', 'GET /x?key=[redacted]&q=1'],
    ['tool --token SYNTHVAL --verbose', 'tool --token [redacted] --verbose'],
    ['secret: "abc\\"def" tail', 'secret: [redacted] tail'],
    ['token=[redacted]realsecret', 'token=[redacted]'],
    ['npm_abcdefghijklmnopqrstuvwxyz0123456789', '[redacted]'],
    ['defaultMode bypassPermissions', 'defaultMode bypassPermissions'],
  ]) assert.equal(redactText(input), expected, input);
});

test('D1-R1: diagnostic counters stay visible; compound and qualified secrets stay masked', async () => {
  const v = 'synthR1Value';
  // 1. Legitimate counters survive structural and text redaction.
  const summary = { pass: 11, warn: 1, fail: 0, unknown: 3 };
  assert.deepEqual(envelope('doctor', ok({ kind: 'aee.doctor', version: 1, summary })).data.summary, summary);
  for (const text of ['pass: 3', 'pass=3', '11 pass, 1 warn, 0 fail, 3 unknown', 'checks pass: 3', 'pat: 2']) assert.equal(redactText(text), text);
  assert.ok(!sensitiveKey('pass') && !sensitiveKey('pat') && !sensitiveKey('testsPass'));
  const w = world({ risky: false });
  try {
    let r = await run(['--json', '-C', w.project, 'doctor'], w);
    const data = oneJson(r.stdout).data;
    assert.equal(typeof data.summary.pass, 'number');
    assert.ok(data.summary.pass > 0);
    r = await run(['-C', w.project, 'doctor'], w);
    assert.match(r.stdout, new RegExp(`\\n${data.summary.pass} pass, `));
    const check = oneJson((await run(['--json', '-C', w.project, 'permissions', 'check'], w)).stdout).data;
    assert.equal(typeof check.summary.pass, 'number');
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
  // 2. Compound pass/pat credentials stay protected.
  for (const k of ['DB_PASS', 'GITHUB_PAT', 'smtp-pass', 'MYSQL_PASS']) assert.ok(sensitiveKey(k), k);
  assert.deepEqual(redact({ DB_PASS: v, GITHUB_PAT: v, pass: 2 }), { DB_PASS: '[redacted]', GITHUB_PAT: '[redacted]', pass: 2 });
  assert.equal(redactText(`export DB_PASS=${v} GITHUB_PAT=${v}`), 'export DB_PASS=[redacted] GITHUB_PAT=[redacted]');
  // 3. Qualified token/password keys are protected; measurement fields stay visible.
  for (const k of ['cachedToken', 'usageToken', 'inputPassword', 'outputSecret']) assert.ok(sensitiveKey(k), k);
  for (const k of ['maxToken', 'minToken', 'inputTokens', 'outputTokens', 'cachedTokens', 'maxTokens', 'tokenCount', 'tokenUsage']) assert.ok(!sensitiveKey(k), k);
  const m = redact({ cachedToken: v, usageToken: v, inputPassword: v, maxToken: 4096, inputTokens: 1200, cachedTokens: 7, tokenCount: 3 });
  assert.deepEqual(m, { cachedToken: '[redacted]', usageToken: '[redacted]', inputPassword: '[redacted]', maxToken: 4096, inputTokens: 1200, cachedTokens: 7, tokenCount: 3 });
  // 4. --token VALUE at the start of a string (and mid-string) is masked; flags without values are kept.
  assert.equal(redactText(`--token ${v} --verbose`), '--token [redacted] --verbose');
  assert.equal(redactText(`--api-key ${v}`), '--api-key [redacted]');
  assert.equal(redactText(`run --password ${v}`), 'run --password [redacted]');
  assert.equal(redactText('--token --dry-run'), '--token --dry-run');
  // Nested-secret redaction is preserved.
  assert.deepEqual(redact({ credentials: { github: v, status: 'present' } }), { credentials: { github: '[redacted]', status: 'present' } });
});

test('D1.2 registry rejects duplicate keys, malformed input and ambiguous definitions', () => {
  assert.deepEqual(duplicateKeys('{"a":1,"b":{"x":1,"x":2},"c":[{"k":1},{"k":1,"k":3}],"s":"q\\"{,","a":2}'), ['$.b.x', '$.c[1].k', '$.a']);
  assert.deepEqual(duplicateKeys(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8')), []);
  assert.deepEqual(duplicateKeys('{"a":{"b":1},"c":{"b":2},"d":[1,{"b":3}]}'), []);
  const dir = temp();
  try {
    const text = readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8');
    const cases = {
      top: text.replace('"contract": "aee.cli/v1",', '"contract": "aee.cli/v1",\n  "contract": "aee.cli/v1",'),
      option: text.replace('"options": {', '"options": {\n    "yes": {"summary": "shadow", "type": "boolean"},'),
      command: text.replace('"summary": "Read-only summary across domains",', '"summary": "Read-only summary across domains",\n      "effect": "write",'),
      malformed: text.slice(0, -10),
    };
    for (const [name, body] of Object.entries(cases)) {
      const file = path.join(dir, `${name}.json`);
      writeFileSync(file, body);
      assert.throws(() => loadRegistry({ path: file, handlers: HANDLERS }), RegistryError, name);
    }
    assert.throws(() => parseRegistryText(cases.command), /duplicate key \$\.commands\[0\]\.effect/);
    assert.equal(loadRegistry({ handlers: HANDLERS }).commands.length, RAW.commands.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Synthetic home/project with a risky Claude Code configuration and a Codex config.
function world({ risky = true } = {}) {
  const base = temp();
  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  mkdirSync(path.join(home, '.claude'), { recursive: true });
  mkdirSync(path.join(home, '.codex'), { recursive: true });
  mkdirSync(path.join(project, '.aee'), { recursive: true });
  mkdirSync(path.join(project, '.claude'), { recursive: true });
  const kit = '/kit/.aee/kit';
  writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({
    env: { ANTHROPIC_API_KEY: SECRETS[0], GH_TOKEN: SECRETS[1] },
    permissions: risky ? { defaultMode: 'bypassPermissions', allow: ['Bash(*)', 'Bash(git push:*)', 'Bash(git push --force:*)', 'Read'], deny: ['Read'] } : { defaultMode: 'default', allow: ['Bash(npm test)'], deny: ['Bash(git push:*)'] },
    statusLine: { type: 'command', command: `/usr/bin/node ${kit}/scripts/quota-snapshot.mjs claude-capture --store /x/claude.json` },
    hooks: { PreToolUse: [{ matcher: 'Task', hooks: [{ type: 'command', command: `node ${kit}/orchestration/native/mission.mjs hook --dir /m --token ${SECRETS[2]}` }] }] },
    mcpServers: { s: { headers: { Authorization: `Bearer ${SECRETS[3]}` } } },
  }));
  writeFileSync(path.join(project, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: ['Read'] } }));
  writeFileSync(path.join(home, '.codex', 'config.toml'), `${risky ? 'sandbox_mode = "danger-full-access"\napproval_policy = "never"' : 'sandbox_mode = "workspace-write"\napproval_policy = "on-request"'}\nmodel = "x"\n[mcp_servers.s]\nenv = { TOKEN = "${SECRETS[4]}" }\n[projects."/p"]\ntrust_level = "trusted"\n`);
  writeFileSync(path.join(project, '.aee', 'config.json'), JSON.stringify({ schemaVersion: 1, mode: 'native', harness: 'claude-code', methodology: 'none', telemetry: false, rtk: false, contextMode: false, dependencies: 'paseo' }));
  writeFileSync(path.join(project, '.aee', 'manifest.json'), JSON.stringify({ schemaVersion: 1, version: '0.1.0-rc.1', files: {} }));
  const handlers = createHandlers({ home, env: { PATH: '' }, managedPaths: [] });
  return { base, home, project, handlers, registry: loadRegistry({ handlers }) };
}

function tree(dir) {
  const out = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); const s = statSync(p); out.push(`${p}:${s.size}:${s.mtimeMs}`); if (e.isDirectory()) walk(p); } };
  walk(dir);
  return out.sort();
}

test('D1.3 status separates installed, configured, registered, enabled and qualified', async () => {
  const w = world();
  try {
    const before = tree(w.base);
    const r = await run(['--json', '-C', w.project, 'status'], w);
    assert.equal(r.code, 0);
    const data = oneJson(r.stdout).data;
    const cap = Object.fromEntries(data.capabilities.map(c => [c.name, c]));
    assert.deepEqual([data.project.sidecar, data.project.integrity, data.project.selection.harness], ['installed', 'unknown', 'claude-code']);
    assert.equal(cap['claude-code'].configured.value, 'yes');
    assert.equal(cap.codex.configured.value, 'no');
    assert.equal(cap['mission-hook'].registered.value, 'yes');
    assert.equal(cap['mission-hook'].enabled.value, 'unknown'); // registration is not activation
    assert.equal(cap['quota-statusline'].registered.value, 'yes');
    assert.equal(cap.paseo.configured.value, 'yes');
    assert.equal(cap.paseo.enabled.value, 'no');
    assert.equal(cap.paseo.qualified.status, 'unqualified');
    assert.equal(cap.effect.qualified.status, 'experimental');
    // Qualification records live in the source repository, not in a user-profile kit (D/E convergence).
    assert.equal(cap.effect.qualified.recordScope, 'source-repository');
    assert.equal(cap.aidd.qualified.record, null); assert.equal(cap.aidd.qualified.recordScope, null);
    assert.equal(cap.telemetry.registered.value, 'unknown');
    noSecrets(r.stdout + r.stderr, 'status');
    const human = await run(['-C', w.project, 'status'], w);
    assert.match(human.stdout, /mission-hook\s+n\/a\s+n\/a\s+yes\s+unknown/);
    assert.deepEqual(tree(w.base), before); // read-only
    // No evidence → unknown, never "no".
    const empty = temp();
    const e = createHandlers({ home: empty, env: {}, managedPaths: [] });
    const d = oneJson((await run(['--json', '-C', empty, 'status'], { handlers: e })).stdout).data;
    assert.equal(d.capabilities.find(c => c.name === 'claude-code').configured.value, 'unknown');
    assert.equal(d.project.sidecar, 'not-installed');
    rmSync(empty, { recursive: true, force: true });
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test('D1.3 doctor reports pass/warn/fail/unknown with next actions and exit codes', async () => {
  const w = world();
  const ok_ = world({ risky: false });
  try {
    const before = tree(w.base);
    let r = await run(['--json', '-C', w.project, 'doctor'], w);
    assert.equal(r.code, 1);
    let env = oneJson(r.stdout);
    assert.equal(env.error.code, 'failed');
    const byId = Object.fromEntries(env.data.checks.map(c => [c.id, c]));
    assert.equal(byId['permissions.claude.bypass'].status, 'fail');
    assert.equal(byId['permissions.claude.broad-shell'].status, 'fail');
    assert.equal(byId['permissions.claude.git-push'].status, 'warn');
    assert.equal(byId['permissions.codex.sandbox'].status, 'fail');
    assert.equal(byId['project.integrity'].status, 'unknown');
    assert.equal(byId['runtime.python3'].status, 'pass'); // optional legacy facade (INT-09E.3.2)
    assert.ok(env.data.checks.filter(c => c.status !== 'pass').every(c => typeof c.next === 'string'));
    noSecrets(r.stdout + r.stderr, 'doctor');
    r = await run(['-C', w.project, 'doctor'], w);
    assert.match(r.stdout, /FAIL permissions\.claude\.bypass/);
    assert.deepEqual(tree(w.base), before);
    r = await run(['--json', '-C', ok_.project, 'doctor'], ok_);
    env = oneJson(r.stdout);
    assert.equal(r.code, 0, JSON.stringify(env.data.checks.filter(c => c.status === 'fail')));
    assert.equal(env.data.summary.fail, 0);
    // Pin metadata only; --node must be absolute.
    const sdk = path.join(ok_.base, 'sdk');
    mkdirSync(path.join(sdk, 'node_modules', '@getpaseo', 'client'), { recursive: true });
    writeFileSync(path.join(sdk, 'node_modules', '@getpaseo', 'client', 'package.json'), JSON.stringify({ name: '@getpaseo/client', version: '0.22.4' }));
    env = oneJson((await run(['--json', '-C', ok_.project, 'doctor', '--sdk-root', sdk, '--node', process.execPath], ok_)).stdout);
    assert.equal(env.data.checks.find(c => c.id === 'dependencies.pins').status, 'warn');
    assert.equal(env.data.checks.find(c => c.id === 'runtime.node-option').status, 'pass');
    assert.equal((await run(['-C', ok_.project, 'doctor', '--node', 'node'], ok_)).code, 2);
  } finally {
    rmSync(w.base, { recursive: true, force: true });
    rmSync(ok_.base, { recursive: true, force: true });
  }
});

test('D1.3 permissions show/check/diff/explain are read-only and never expose secrets', async () => {
  const w = world();
  try {
    const before = tree(w.base);
    let r = await run(['--json', '-C', w.project, 'permissions', 'show'], w);
    assert.equal(r.code, 0);
    let data = oneJson(r.stdout).data;
    const user = data.harnesses['claude-code'].scopes.find(s => s.scope === 'user');
    assert.deepEqual([user.defaultMode, user.allow.length, user.hooks.PreToolUse], ['bypassPermissions', 4, 1]);
    assert.ok(!('env' in user) && !('mcpServers' in user));
    assert.equal(data.harnesses.codex.scopes[0].sandboxMode, 'danger-full-access');
    assert.deepEqual(data.controls.map(c => c.class), ['technical', 'confirmation', 'consent', 'authorization']);
    noSecrets(r.stdout + r.stderr, 'show');
    data = oneJson((await run(['--json', '-C', w.project, 'permissions', 'show', '--scope', 'effective', '--harness', 'claude-code'], w)).stdout).data;
    assert.deepEqual(data.harnesses['claude-code'].effective.defaultMode, { value: 'bypassPermissions', source: 'user' });
    assert.equal(data.harnesses.codex, undefined);
    r = await run(['--json', '-C', w.project, 'permissions', 'check'], w);
    assert.equal(r.code, 1);
    data = oneJson(r.stdout).data;
    assert.ok(data.checks.some(c => c.id === 'claude.history-rewrite' && c.status === 'fail'));
    assert.ok(data.checks.some(c => c.id === 'aee.authorization' && c.status === 'pass'));
    data = oneJson((await run(['--json', '-C', w.project, 'permissions', 'diff', '--harness', 'claude-code'], w)).stdout).data;
    assert.deepEqual(data.harnesses['claude-code'].contradictions, ['Read']);
    assert.deepEqual(data.harnesses['claude-code'].rules.find(e => e.rule === 'Read' && e.list === 'allow').scopes, ['local', 'user']);
    data = oneJson((await run(['--json', 'permissions', 'explain', 'mission', 'override'], w)).stdout).data;
    assert.deepEqual([data.match, data.gate], ['aee-command', 'authorization']);
    data = oneJson((await run(['--json', 'permissions', 'explain', 'git', 'push'], w)).stdout).data;
    assert.equal(data.categories[0].id, 'git-remote');
    // --root selects exactly one harness root; symlinked roots are refused by the dispatcher.
    assert.equal((await run(['-C', w.project, 'permissions', 'show', '--root', path.join(w.home, '.codex')], w)).code, 2);
    data = oneJson((await run(['--json', '-C', w.project, 'permissions', 'show', '--harness', 'codex', '--root', path.join(w.home, '.codex')], w)).stdout).data;
    assert.equal(data.harnesses.codex.scopes[0].trustedProjects, 1);
    symlinkSync(path.join(w.home, '.codex'), path.join(w.base, 'link'));
    assert.equal((await run(['-C', w.project, 'permissions', 'show', '--harness', 'codex', '--root', path.join(w.base, 'link')], w)).code, 3);
    assert.equal((await run(['permissions', 'propose'], w)).code, 5); // mutation stays unavailable
    assert.deepEqual(tree(w.base).filter(p => !p.includes(`${path.sep}link:`)), before);
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test('D1.3 correction: unrecognized modes, unset sandbox and symlinked settings', async () => {
  const w = world({ risky: false });
  try {
    writeFileSync(path.join(w.home, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'yolo' } }));
    writeFileSync(path.join(w.home, '.codex', 'config.toml'), 'approval_policy = "never"\n');
    const data = oneJson((await run(['--json', '-C', w.project, 'permissions', 'check'], w)).stdout).data;
    const byId = Object.fromEntries(data.checks.map(c => [c.id, c]));
    assert.equal(byId['claude.bypass'].status, 'unknown');
    assert.equal(byId['codex.approval'].status, 'unknown');
    rmSync(path.join(w.project, '.claude', 'settings.local.json'));
    symlinkSync(path.join(w.home, '.claude', 'settings.json'), path.join(w.project, '.claude', 'settings.local.json'));
    const show = oneJson((await run(['--json', '-C', w.project, 'permissions', 'show', '--harness', 'claude-code'], w)).stdout).data;
    assert.equal(show.harnesses['claude-code'].scopes.find(s => s.scope === 'local').state, 'symlink');
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test('D1.3 diagnostics stay deterministic, local and read-only by construction', () => {
  // INT-09E.3.2: the lifecycle (lifecycle.mjs) is the pin source; diagnostics keep a pure-import mirror.
  assert.deepEqual(PINS, LIFECYCLE_PINS);
  assert.deepEqual(PINS, { paseo: { '@getpaseo/client': '0.22.4' }, effect: { effect: '4.2.2', '@effect/sql-sqlite-node': '4.2.2' } });
  for (const file of ['inspect.mjs', 'index.mjs']) {
    const text = readFileSync(path.join(ROOT, 'services/diagnostics', file), 'utf8');
    for (const [, spec] of text.matchAll(/^import .* from '([^']+)';$/gm)) assert.ok(spec.startsWith('node:') || spec.startsWith('./') || spec === '../../core/quota-snapshot.mjs', `${file}: ${spec}`); // pure core reuse (INT-09D4.1)
    assert.doesNotMatch(text, /child_process|\bimport\(|writeFile|appendFile|mkdir|unlink|rename|rm\(|node:http|node:net|fetch\(|process\.(stdout|stderr|exit)|console\./, file);
  }
  const dir = temp();
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'cli/aee.mjs'), '--json', 'status'], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(oneJson(r.stdout).data.kind, 'aee.status');
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
