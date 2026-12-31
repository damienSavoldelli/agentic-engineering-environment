import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { nativeAdapter } from '../integrations/harnesses/native-adapters.js';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { quarantineClear, quarantineStatus, workspaceGuard } from '../integrations/harnesses/trusted-exec.js';
import { reconcile as reconcileSession } from '../services/session/index.mjs';
import { publishProjectReceipt } from '../core/services/generation.mjs';

const run = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Every path belongs to this synthetic fixture. No model or owner session is used.
async function fixture(t) {
  const sidecar = path.resolve('.aee');
  await mkdir(sidecar, { recursive: true });
  const base = await mkdtemp(path.join(sidecar, 'generation-workflow-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const f = { base, root: path.join(base, 'project'), view: path.join(base, 'view'),
    isolationRoot: path.join(base, 'isolated'), receiptRoot: path.join(base, 'receipts'),
    generationRoot: path.join(base, 'generations.git'), journal: path.join(base, 'journal'),
    stateDir: path.join(base, 'state'), codexHome: path.join(base, 'codex-home') };
  await Promise.all(Object.entries(f).filter(([k]) => !['base', 'generationRoot'].includes(k)).map(([, p]) => mkdir(p, { recursive: true, mode: 0o700 })));
  // Apple's /usr/bin/git is a multiply linked dispatch shim. Use the actual installed tool,
  // retaining the production hard-link restriction rather than weakening it for a fixture.
  f.gitPath = (await run(process.platform === 'darwin' ? 'xcrun' : 'which', process.platform === 'darwin' ? ['--find', 'git'] : ['git'])).stdout.trim();
  await mkdir(path.join(f.root, '.codex'));
  await writeFile(path.join(f.root, '.codex/config.toml'), 'owner_setting = "preserved"\n');
  await writeFile(path.join(f.root, 'seed.txt'), 'owner seed\n');
  await writeFile(path.join(f.view, 'seed.txt'), 'owner seed\n');
  await run('git', ['init', '--template=', f.root]);
  await run('git', ['-C', f.root, '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'add', 'seed.txt']);
  const native = ['.git/HEAD', '.git/index', '.codex/config.toml', 'seed.txt'];
  f.original = Object.fromEntries(await Promise.all(native.map(async p => [p, digest(await readFile(path.join(f.root, p)))])));
  f.assertOwnerUnchanged = async () => {
    for (const [file, hash] of Object.entries(f.original)) assert.equal(digest(await readFile(path.join(f.root, file))), hash, file);
  };
  return f;
}

const tools = [{ type: 'namespace', name: 'functions', tools: [{ type: 'custom', name: 'exec', description: 'exec tool: exec_command, apply_patch' }] }];
async function declarations(cwd, approval = 'never') {
  const roots = [...new Set([await realpath(cwd), await realpath('/tmp'), await realpath(os.tmpdir())])];
  const text = `<permissions instructions>\n\`sandbox_mode\` is \`workspace-write\`: writable roots are ${roots.map(r => '\`' + r + '\`').join(', ')}.\nNetwork access is restricted.\nApproval policy is currently ${approval}.\n</permissions instructions>`;
  return { roots, text };
}

function fakeTransport(f, { execute, approval = 'never', traceApproval = 'never', malformed = false, cliVersion = 'codex-cli 0.180.0' } = {}) {
  const calls = [];
  const transport = async (command, args, options) => {
    const kind = args[0];
    const cwd = args.includes('-C') ? args[args.indexOf('-C') + 1] : options.cwd;
    calls.push({ kind, cwd, args: [...args], hostCwd: options.cwd });
    if (kind === '--version') return { stdout: cliVersion, stderr: '' };
    if (kind === 'login') return { stdout: 'Logged in using ChatGPT', stderr: '' };
    if (kind === 'mcp') return { stdout: '[]', stderr: '' };
    if (kind === 'debug') {
      const { text } = await declarations(cwd, approval);
      return { stdout: JSON.stringify([{ type: 'additional_tools', tools }, { type: 'message', role: 'developer', content: [{ type: 'input_text', text }] }]), stderr: '' };
    }
    if (kind === 'sandbox') {
      const protectedPaths = args.slice(args.indexOf('-e') + 3);
      return { stdout: JSON.stringify({ workspace: 'allowed', home: 'denied:EPERM', slashTmp: 'allowed', tmpdir: 'allowed', network: 'denied:EPERM',
        protected: Object.fromEntries(protectedPaths.map(p => [p, 'denied:EPERM'])) }), stderr: '' };
    }
    assert.equal(kind, 'exec');
    const envelope = JSON.parse(options.input);
    const result = execute ? await execute({ cwd, envelope, options, args, calls }) : undefined;
    const { roots, text } = await declarations(cwd);
    const now = new Date();
    const traces = path.join(f.codexHome, 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
    await mkdir(traces, { recursive: true });
    const records = [
      { type: 'session_meta', payload: { cwd, timestamp: now.toISOString() } },
      { type: 'response_item', payload: { type: 'additional_tools', tools } },
      { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text }] } },
      { type: 'turn_context', payload: { approval_policy: traceApproval, sandbox_policy: { type: 'workspace-write', network_access: false }, permission_profile: { network: 'restricted',
        file_system: { entries: [{ access: 'read', path: { type: 'special', value: { kind: 'root' } } }, { access: 'write', path: { type: 'path', path: roots[0] } },
          { access: 'write', path: { type: 'special', value: { kind: 'slash_tmp' } } }, { access: 'write', path: { type: 'special', value: { kind: 'tmpdir' } } }] } } } },
      { type: 'world_state', payload: { state: { permissions: { approved_command_prefixes: [] } } } },
    ];
    await writeFile(path.join(traces, `rollout-${randomUUID()}.jsonl`), records.map(r => JSON.stringify(r)).join('\n') + '\n');
    const message = malformed ? '{broken' : JSON.stringify(result ?? { status: 'completed', summary: 'verified fixture', evidence: envelope.mission.outputs });
    await writeFile(args[args.indexOf('--output-last-message') + 1], message);
    return { stdout: '', stderr: '' };
  };
  return { transport, calls };
}

const ordinary = output => ({ path: output, rationale: 'Fixture data consumed only by the next sandboxed mission', notLoadedByPrivilegedProcesses: true });
function mission(id, inputs, output, dependsOn = []) {
  return { id, adapter: 'codex', executionConfig: { sandbox: 'workspace-write', promotion: { ordinaryOutputs: [ordinary(output)] } },
    prompt: 'Write the declared fixture data.', acceptance: ['Produce the exact declared data.'], dependsOn, inputs, outputs: [output] };
}
function adapterFor(f, transport, extra = {}) {
  const ref = path.join(f.generationRoot, 'refs/aee/generations/current');
  return nativeAdapter('codex', { viewGeneration: existsSync(ref) ? readFileSync(ref, 'utf8').trim() : null,
    ...extra, authorizedSandbox: 'workspace-write', codexPath: '/usr/bin/false', run: transport,
    env: { ...process.env, CODEX_HOME: f.codexHome, PATH: `${path.dirname(f.gitPath)}:/usr/bin:/bin` }, stateDir: f.stateDir,
    realProject: f.root, isolationRoot: f.isolationRoot, receiptRoot: f.receiptRoot, generationRoot: f.generationRoot, gitPath: f.gitPath,
    protect: [f.root, f.view, f.journal, f.receiptRoot, f.generationRoot, f.stateDir, f.codexHome] });
}
async function executePlan(f, adapter, missions) {
  return orchestrate({ concurrency: 1, deadlineMs: 60000, timeoutMs: 30000, missions }, {
    cwd: f.root, artifactRoot: f.view, journalDir: f.journal, tempRoot: f.journal, adapters: { codex: adapter },
  });
}
async function output(cwd, name, bytes) {
  await mkdir(path.dirname(path.join(cwd, name)), { recursive: true, mode: 0o700 });
  await writeFile(path.join(cwd, name), bytes, { mode: 0o600 });
}

test('isolated adapter requires an explicit valid data-view generation before setup', () => {
  const options = { authorizedSandbox: 'workspace-write', codexPath: '/usr/bin/false' };
  for (const viewGeneration of [undefined, '', 'HEAD', '0'.repeat(39), 0]) {
    assert.throws(() => nativeAdapter('codex', { ...options, viewGeneration }), /viewGeneration/);
  }
  assert.doesNotThrow(() => nativeAdapter('codex', { ...options, viewGeneration: null }));
});

test('an unqualified native CLI version refuses before sandbox execution', async t => {
  for (const cliVersion of ['codex-cli 0.181.0', '', 'malformed version', 'codex-cli 0.180.0\nextra']) {
    const f = await fixture(t);
    const fake = fakeTransport(f, { cliVersion, execute: async ({ cwd }) => output(cwd, 'out/first.data', 'must not run\n') });
    const report = await executePlan(f, adapterFor(f, fake.transport), [mission('first', ['seed.txt'], 'out/first.data')]);
    assert.equal(report.status, 'failed');
    assert.match(report.error.message, /unqualified Codex version/);
    assert.equal(fake.calls.filter(c => c.kind === 'exec').length, 0);
    await assert.rejects(access(path.join(f.generationRoot, 'refs/aee/generations/current')), { code: 'ENOENT' });
  }
});

test('a cached native preflight rechecks CLI version before authentication or execution', async t => {
  const f = await fixture(t), m = mission('first', ['seed.txt'], 'out/first.data');
  let version = 'codex-cli 0.180.0';
  const fake = fakeTransport(f);
  const transport = (file, args, options) => args[0] === '--version' ? Promise.resolve({ stdout: version, stderr: '' }) : fake.transport(file, args, options);
  const adapter = adapterFor(f, transport), context = { mission: m, cwd: f.root, inputRoot: f.view, timeoutMs: 30000 };
  const identity = await adapter.identity(context);
  assert.equal(identity.probe.cliVersion, version);
  const receipts = await readdir(f.receiptRoot);
  assert.equal(receipts.length, 1);
  const proofFile = path.join(f.receiptRoot, receipts[0], 'sandbox-probe.json');
  const proof = JSON.parse(await readFile(proofFile, 'utf8'));
  assert.ok(Object.keys(proof.protected).length > 0);
  assert.ok(Object.values(proof.protected).every(v => v === 'denied:EPERM'));
  assert.equal((await lstat(proofFile)).mode & 0o777, 0o600);

  version = 'codex-cli 0.181.0';
  await assert.rejects(adapter({ ...context, prompt: JSON.stringify({ mission: m }) }), /unqualified Codex version/);
  assert.equal(fake.calls.filter(c => ['login', 'exec'].includes(c.kind)).length, 0);
});

test('isolated generations chain exact pinned outputs without changing owner configuration, HEAD or index', async t => {
  const f = await fixture(t);
  const scratch = [];
  const fake = fakeTransport(f, { execute: async ({ cwd, envelope }) => {
    scratch.push(cwd);
    assert.notEqual(cwd, f.root);
    await assert.rejects(access(path.join(cwd, '.codex/config.toml')), { code: 'ENOENT' });
    await assert.rejects(access(path.join(cwd, '.git')), { code: 'ENOENT' });
    if (envelope.mission.id === 'first') {
      assert.equal(await readFile(path.join(cwd, 'seed.txt'), 'utf8'), 'owner seed\n');
      await output(cwd, 'out/first.data', 'generation one\n');
    } else {
      assert.equal(await readFile(path.join(cwd, 'out/first.data'), 'utf8'), 'generation one\n');
      await output(cwd, 'out/second.data', 'generation two\n');
    }
  } });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('first', ['seed.txt'], 'out/first.data'), mission('second', ['out/first.data'], 'out/second.data', ['first'])]);
  assert.equal(report.status, 'completed', JSON.stringify(report));
  assert.equal(new Set(scratch).size, 2, 'one new sandbox workspace per mission');
  await f.assertOwnerUnchanged();
  await assert.rejects(access(path.join(f.root, 'out')), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(f.view, 'out/second.data'), 'utf8'), 'generation two\n');
  assert.equal(await quarantineStatus(f.stateDir, f.root), null);
  const first = adapter.publication('first'), second = adapter.publication('second');
  assert(first?.oid && second?.oid && first.oid !== second.oid);
  const { readGenerationFile } = await import('../integrations/harnesses/generation-store.js');
  const bytes = await readGenerationFile({ repo: f.generationRoot, oid: first.oid, path: 'out/first.data', gitPath: f.gitPath, projectKey: first.projectKey });
  assert.equal(bytes.toString(), 'generation one\n');
  const journal = (await readFile(report.journal, 'utf8')).trim().split('\n').map(JSON.parse);
  const results = journal.filter(r => r.type === 'result');
  assert.equal(results.length, 2);
  assert.equal(results[0].publication.oid, first.oid);
  assert.equal(results[1].publication.oid, second.oid);
});

test('dependency drift is refused before publishing a dependent generation', async t => {
  const f = await fixture(t);
  const fake = fakeTransport(f, { execute: async ({ cwd, envelope }) => {
    if (envelope.mission.id === 'first') return output(cwd, 'out/first.data', 'generation one\n');
    // This dependency is deliberately not a declared input of the second mission. The runner
    // still binds its evidence; the isolated copy's own input check alone cannot cover it.
    await writeFile(path.join(f.view, 'out/first.data'), 'concurrent dependency change\n');
    await output(cwd, 'out/second.data', 'must not publish\n');
  } });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('first', ['seed.txt'], 'out/first.data'),
    mission('second', ['seed.txt'], 'out/second.data', ['first'])]);
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /dependency evidence changed/);
  assert.equal(adapter.publication('second'), null);
  assert.equal((await readFile(path.join(f.generationRoot, 'refs/aee/generations/current'), 'utf8')).trim(), adapter.publication('first').oid);
  assert.equal((await quarantineStatus(f.stateDir, f.root))?.status, 'rejected');
  await f.assertOwnerUnchanged();
});

test('mission contract drift is refused before publishing its receipt', async t => {
  const f = await fixture(t), m = mission('first', ['seed.txt'], 'out/first.data');
  const fake = fakeTransport(f, { execute: async ({ cwd }) => {
    m.prompt = 'Changed after dispatch';
    await output(cwd, 'out/first.data', 'must not publish\n');
  } });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [m]);
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /mission inputs changed/);
  assert.equal(adapter.publication('first'), null);
  await assert.rejects(access(path.join(f.generationRoot, 'refs/aee/generations/current')), { code: 'ENOENT' });
  await f.assertOwnerUnchanged();
});

test('concurrent project trust changes refuse publication without rebinding them as accepted', async t => {
  const f = await fixture(t);
  const config = path.join(f.root, '.codex/config.toml');
  const fake = fakeTransport(f, { execute: async ({ cwd }) => {
    await writeFile(config, 'concurrent_setting = "unreviewed"\n');
    await output(cwd, 'out/first.data', 'must not publish\n');
  } });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('first', ['seed.txt'], 'out/first.data')]);
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /project trust set changed/);
  assert.equal(adapter.publication('first'), null);
  await assert.rejects(access(path.join(f.generationRoot, 'refs/aee/generations/current')), { code: 'ENOENT' });
  assert.equal((await quarantineStatus(f.stateDir, f.root))?.status, 'rejected');
  assert.equal(await readFile(config, 'utf8'), 'concurrent_setting = "unreviewed"\n', 'no automatic restoration of concurrent owner files');
});

test('a runtime permission-profile mismatch quarantines the real project and publishes no generation', async t => {
  const f = await fixture(t);
  const fake = fakeTransport(f, { traceApproval: 'on-request', execute: ({ cwd }) => output(cwd, 'out/result.data', 'unaccepted\n') });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('profile', ['seed.txt'], 'out/result.data')]);
  assert.equal(report.status, 'failed');
  assert.match(report.error.message, /approval policy|session differs/);
  assert.equal(adapter.publication('profile'), null);
  assert.equal((await quarantineStatus(f.stateDir, f.root)).status, 'rejected');
  await assert.rejects(access(path.join(f.view, 'out/result.data')), { code: 'ENOENT' });
  await f.assertOwnerUnchanged();
});

test('malformed structured results cannot publish or feed the next mission', async t => {
  const f = await fixture(t);
  const fake = fakeTransport(f, { malformed: true, execute: ({ cwd }) => output(cwd, 'out/result.data', 'unaccepted\n') });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('invalid', ['seed.txt'], 'out/result.data'), mission('next', ['out/result.data'], 'out/next.data', ['invalid'])]);
  assert.equal(report.status, 'failed');
  assert.equal(fake.calls.filter(c => c.kind === 'exec').length, 1);
  assert.equal(adapter.publication('invalid'), null);
  assert.equal((await quarantineStatus(f.stateDir, f.root)).status, 'rejected');
  await assert.rejects(access(path.join(f.view, 'out/result.data')), { code: 'ENOENT' });
  await f.assertOwnerUnchanged();
});

test('a concurrent generation-reference change rejects publication before updating the protected data view', async t => {
  const f = await fixture(t);
  let adapter;
  const fake = fakeTransport(f, { execute: async ({ cwd, envelope }) => {
    await output(cwd, envelope.mission.outputs[0], envelope.mission.id + '\n');
    if (envelope.mission.id === 'third') {
      await run('git', ['--git-dir=' + f.generationRoot, '-c', 'core.hooksPath=/dev/null', 'update-ref',
        'refs/aee/generations/current', adapter.publication('first').oid, adapter.publication('second').oid]);
    }
  } });
  adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('first', ['seed.txt'], 'out/one.data'),
    mission('second', ['seed.txt'], 'out/two.data', ['first']), mission('third', ['seed.txt'], 'out/three.data', ['second'])]);
  assert.equal(report.status, 'failed');
  assert.deepEqual(Object.keys(report.missions).sort(), ['first', 'second']);
  assert.equal(adapter.publication('third'), null);
  const active = await run('git', ['--git-dir=' + f.generationRoot, 'rev-parse', 'refs/aee/generations/current']);
  assert.equal(active.stdout.trim(), adapter.publication('first').oid);
  await assert.rejects(access(path.join(f.view, 'out/three.data')), { code: 'ENOENT' });
  assert.equal((await quarantineStatus(f.stateDir, f.root)).status, 'rejected');
  await f.assertOwnerUnchanged();
});

test('a generation published after the run built its data view refuses before launch; own publications advance the pin', async t => {
  const f = await fixture(t);
  const fake = fakeTransport(f, { execute: ({ cwd, envelope }) => output(cwd, envelope.mission.outputs[0], envelope.mission.id + '\n') });
  // Another writer (a concurrent run or a deferred owner publish) publishes G1 after this run's view (empty store).
  const other = adapterFor(f, fake.transport);
  assert.equal((await executePlan(f, other, [mission('other', ['seed.txt'], 'out/other.data')])).status, 'completed');
  const g1 = other.publication('other').oid;
  const stale = adapterFor(f, fake.transport, { viewGeneration: null });
  const execs = fake.calls.filter(c => c.kind === 'exec').length;
  const report = await executePlan(f, stale, [mission('late', ['seed.txt'], 'out/late.data')]);
  assert.equal(report.status, 'failed');
  assert.match(JSON.stringify(report), /changed since this run built its data view/);
  assert.equal(fake.calls.filter(c => c.kind === 'exec').length, execs, 'nothing launched');
  assert.equal(stale.publication('late'), null);
  assert.equal((await run('git', ['--git-dir=' + f.generationRoot, 'rev-parse', 'refs/aee/generations/current'])).stdout.trim(), g1);
  // A run whose view is pinned on G1 chains its own publications.
  const pinned = adapterFor(f, fake.transport, { viewGeneration: g1 });
  const chained = await executePlan(f, pinned, [mission('a', ['seed.txt'], 'out/a.data'), mission('b', ['seed.txt'], 'out/b.data', ['a'])]);
  assert.equal(chained.status, 'completed', JSON.stringify(chained));
  await f.assertOwnerUnchanged();
});

test('an accepted isolated run binds the project trust set; a later configuration change quarantines it', async t => {
  const f = await fixture(t);
  const fake = fakeTransport(f, { execute: ({ cwd }) => output(cwd, 'out/bound.data', 'bound\n') });
  assert.equal((await executePlan(f, adapterFor(f, fake.transport), [mission('bound', ['seed.txt'], 'out/bound.data')])).status, 'completed');
  await workspaceGuard(f.root, { stateDir: f.stateDir });
  await writeFile(path.join(f.root, '.codex/config.toml'), 'owner_setting = "changed"\n');
  await assert.rejects(workspaceGuard(f.root, { stateDir: f.stateDir }), /trust set changed/);
});

test('owner recovery patch preserves received binary bytes and detects a changed checkout before any apply', async t => {
  const f = await fixture(t);
  const binary = Buffer.from([0, 1, 2, 255, 254, 0, 128, 99]);
  const fake = fakeTransport(f, { execute: ({ cwd }) => output(cwd, 'seed.txt', binary) });
  const adapter = adapterFor(f, fake.transport);
  const report = await executePlan(f, adapter, [mission('binary', ['seed.txt'], 'seed.txt')]);
  assert.equal(report.status, 'completed', JSON.stringify(report));
  await f.assertOwnerUnchanged();
  const { readGeneration } = await import('../integrations/harnesses/generation-store.js');
  const generation = await readGeneration({ repo: f.generationRoot, gitPath: f.gitPath, projectKey: adapter.publication('binary').projectKey });
  const diff = await run('git', ['--git-dir=' + f.generationRoot, 'diff', '--binary', '--full-index', '--no-renames', '--no-color',
    '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', generation.baselineTree, generation.outputsTree, '--', 'seed.txt']);
  assert.match(diff.stdout, /GIT binary patch/);
  const patch = path.join(f.base, 'owner-preview.patch');
  await writeFile(patch, diff.stdout, { flag: 'wx', mode: 0o600 });
  await run('git', ['-C', f.root, '-c', 'core.fsmonitor=false', 'apply', '--check', patch]);
  await writeFile(path.join(f.root, 'seed.txt'), 'concurrent owner change\n');
  await assert.rejects(run('git', ['-C', f.root, '-c', 'core.fsmonitor=false', 'apply', '--check', patch]));
  assert.equal(await readFile(path.join(f.root, 'seed.txt'), 'utf8'), 'concurrent owner change\n');
  assert.deepEqual(await readFile(path.join(f.view, 'seed.txt')), binary);
  assert.equal(digest(await readFile(path.join(f.root, '.git/index'))), f.original['.git/index']);
});

test('rerunning a published plan reuses verified journal results without a new dispatch or publication', async t => {
  const f = await fixture(t);
  const fake = fakeTransport(f, { execute: async ({ cwd }) => output(cwd, 'out/first.data', 'generation one\n') });
  const plan = [mission('first', ['seed.txt'], 'out/first.data')];
  const report = await executePlan(f, adapterFor(f, fake.transport), plan);
  assert.equal(report.status, 'completed', JSON.stringify(report));
  const ref = path.join(f.generationRoot, 'refs/aee/generations/current'), published = await readFile(ref, 'utf8');
  const execs = () => fake.calls.filter(c => c.kind === 'exec').length, before = execs();
  const again = await executePlan(f, adapterFor(f, fake.transport), plan);
  assert.equal(again.status, 'completed', JSON.stringify(again));
  assert.equal(execs(), before, 'no second Codex dispatch');
  assert.equal(await readFile(ref, 'utf8'), published, 'generation reference unchanged');
  await f.assertOwnerUnchanged();
});

test('altered publication evidence refuses resume without reuse, dispatch or ref movement', async t => {
  for (const change of ['malformed', 'manifest', 'receipt', 'project', 'generation', 'missing', 'key']) {
    const f = await fixture(t);
    const fake = fakeTransport(f, { execute: async ({ cwd }) => output(cwd, 'out/first.data', 'generation one\n') });
    const missions = [mission('first', ['seed.txt'], 'out/first.data')];
    const initial = await executePlan(f, adapterFor(f, fake.transport), missions);
    assert.equal(initial.status, 'completed', JSON.stringify(initial));
    const ref = path.join(f.generationRoot, 'refs/aee/generations/current'), before = await readFile(ref, 'utf8');
    const records = (await readFile(initial.journal, 'utf8')).trim().split('\n').map(JSON.parse);
    const record = records.find(r => r.type === 'result');
    if (change === 'malformed') record.publication.oid = 'unbound';
    else if (change === 'missing') delete record.publication;
    else if (change === 'key') record.key = '0'.repeat(64);
    else record.publication[{ manifest: 'manifestSha256', receipt: 'receiptSha256', project: 'projectKey', generation: 'oid' }[change]] = '0'.repeat(change === 'generation' ? 40 : 64);
    await writeFile(initial.journal, records.map(r => JSON.stringify(r)).join('\n') + '\n');
    const calls = fake.calls.filter(c => c.kind === 'exec').length;
    if (change === 'malformed') await assert.rejects(executePlan(f, adapterFor(f, fake.transport), missions), /invalid journal publication evidence/);
    else {
      const resumed = await executePlan(f, adapterFor(f, fake.transport), missions);
      assert.equal(resumed.status, 'failed', `${change}: ${JSON.stringify(resumed)}`);
      assert.match(resumed.error.message, /publication|generation/, change);
    }
    assert.equal(fake.calls.filter(c => c.kind === 'exec').length, calls, change);
    assert.equal(await readFile(ref, 'utf8'), before, change);
  }
});

test('a published generation recovers an interrupted result without upstream redispatch', async t => {
  const f = await fixture(t);
  f.generationRoot = path.join(f.stateDir, 'generations', `${digest(await realpath(f.root))}.git`);
  const previous = process.env.AEE_STATE_DIR;
  process.env.AEE_STATE_DIR = f.stateDir;
  t.after(() => previous === undefined ? delete process.env.AEE_STATE_DIR : process.env.AEE_STATE_DIR = previous);
  const fake = fakeTransport(f, { execute: async ({ cwd }) => output(cwd, 'out/first.data', 'published before interruption\n') });
  const base = adapterFor(f, fake.transport);
  const interrupted = Object.assign(async context => {
    await base(context);
    throw new Error('simulated interruption after publication, before result journal');
  }, { identity: base.identity, publication: base.publication, verifyPublication: base.verifyPublication });
  const missions = [mission('first', ['seed.txt'], 'out/first.data')];
  const failed = await executePlan(f, interrupted, missions);
  assert.equal(failed.status, 'failed');
  const publication = base.publication('first');
  assert(publication?.oid);
  const planFile = path.join(f.base, 'recovery-plan.json');
  await writeFile(planFile, JSON.stringify({ concurrency: 1, deadlineMs: 60000, timeoutMs: 30000, missions }));
  const args = { cwd: f.root, journalDir: f.journal, planFile, missionId: 'first', outcome: 'published', generation: publication.oid };
  const journalBefore = await readFile(failed.journal, 'utf8');
  assert.equal(journalBefore.split('\n').filter(Boolean).map(JSON.parse).filter(r => r.type === 'result').length, 0);
  const dry = await reconcileSession({ ...args, dryRun: true });
  assert.equal(dry.wouldAttempt, 'published');
  assert.equal(await readFile(failed.journal, 'utf8'), journalBefore);
  await assert.rejects(access(path.join(f.journal, 'views')), { code: 'ENOENT' });
  assert.equal((await reconcileSession({ ...args, generation: '0'.repeat(40) })).reconciled, false);
  const missingExit = journalBefore.split('\n').filter(Boolean).map(JSON.parse).filter(r => r.type !== 'process-exit');
  await writeFile(failed.journal, missingExit.map(r => JSON.stringify(r)).join('\n') + '\n');
  assert.match((await reconcileSession(args)).reason, /no single recorded process completion/);
  await writeFile(failed.journal, journalBefore);
  const changedPlan = path.join(f.base, 'changed-plan.json');
  const changed = JSON.parse(await readFile(planFile, 'utf8'));
  changed.missions[0].prompt = 'Changed after execution';
  await writeFile(changedPlan, JSON.stringify(changed));
  assert.match((await reconcileSession({ ...args, planFile: changedPlan })).reason, /contract changed/);
  await writeFile(path.join(f.root, 'seed.txt'), 'concurrent input change\n');
  const drift = await reconcileSession(args);
  assert.equal(drift.reconciled, false);
  assert.match(drift.reason, /inputs or dependencies changed/);
  await writeFile(path.join(f.root, 'seed.txt'), 'owner seed\n');
  assert.equal(await readFile(failed.journal, 'utf8'), journalBefore, 'refusals never append accepted results');
  const ledger = path.join(f.journal, 'lifecycle/sessions.jsonl'), beforeLedger = await readFile(ledger, 'utf8');
  const recovered = await reconcileSession(args);
  assert.equal(recovered.reconciled, true, JSON.stringify(recovered));
  const acceptedJournal = await readFile(failed.journal, 'utf8');
  await writeFile(ledger, beforeLedger); // Crash after durable result/reconciliation, before lifecycle completion.
  const cli = await run(process.execPath, [path.resolve('cli/aee.mjs'), '--json', '-C', f.root, 'session', 'reconcile', planFile,
    '--mission', 'first', '--generation', publication.oid, '--journal-dir', f.journal]);
  assert.equal(JSON.parse(cli.stdout).data.reconciled, true);
  assert.equal(await readFile(failed.journal, 'utf8'), acceptedJournal, 'restarted reconciliation is idempotent');
  const calls = fake.calls.filter(c => c.kind === 'exec').length;
  const resumed = await executePlan(f, adapterFor(f, fake.transport), missions);
  assert.equal(resumed.status, 'completed', JSON.stringify(resumed));
  assert.equal(fake.calls.filter(c => c.kind === 'exec').length, calls);
  await f.assertOwnerUnchanged();
});

test('owner-deferred publication recovers its stopped execution without upstream redispatch', async t => {
  const previous = process.env.AEE_STATE_DIR;
  t.after(() => previous === undefined ? delete process.env.AEE_STATE_DIR : process.env.AEE_STATE_DIR = previous);
  for (const bound of [true, false]) {
    const f = await fixture(t);
    f.generationRoot = path.join(f.stateDir, 'generations', `${digest(await realpath(f.root))}.git`);
    process.env.AEE_STATE_DIR = f.stateDir;
    const file = 'scripts/build.sh', m = mission('first', ['seed.txt'], file);
    const fake = fakeTransport(f, { execute: async ({ cwd }) => output(cwd, file, '#!/bin/sh\necho fixture\n') });
    const failed = await executePlan(f, adapterFor(f, fake.transport), [m]);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error.message, /batch authorization/);
    const pending = await quarantineStatus(f.stateDir, f.root);
    assert.equal(pending.status, 'rejected');
    let manifestBytes = await readFile(path.join(pending.receiptDir, 'manifest.json'));
    if (!bound) {
      const legacy = JSON.parse(manifestBytes);
      delete legacy.executionKey;
      manifestBytes = Buffer.from(JSON.stringify(legacy) + '\n');
      await writeFile(path.join(pending.receiptDir, 'manifest.json'), manifestBytes);
    }
    const review = path.join(f.base, 'review.md'), authorization = path.join(f.base, 'authorization.json');
    await writeFile(review, 'Reviewed fixture output.\n');
    await writeFile(authorization, JSON.stringify({ manifestSha256: digest(manifestBytes), ownerAttested: true,
      review: { path: review, sha256: digest('Reviewed fixture output.\n') } }));
    const published = await publishProjectReceipt({ cwd: f.root, receiptDir: pending.receiptDir, authorizationFile: authorization, ownerAttested: true });
    assert.equal(published.status, 'published', JSON.stringify(published));
    const planFile = path.join(f.base, 'deferred-plan.json');
    await writeFile(planFile, JSON.stringify({ concurrency: 1, deadlineMs: 60000, timeoutMs: 30000, missions: [m] }));
    const recovered = await reconcileSession({ cwd: f.root, journalDir: f.journal, planFile, missionId: 'first', outcome: 'published', generation: published.generation });
    if (!bound) {
      assert.equal(recovered.reconciled, false);
      assert.match(recovered.reason, /does not bind this execution/);
      assert.equal(fake.calls.filter(c => c.kind === 'exec').length, 1);
      continue;
    }
    assert.equal(recovered.reconciled, true, JSON.stringify(recovered));
    // The actual workflow builds a fresh protected data view after deferred publication.
    await output(f.view, file, '#!/bin/sh\necho fixture\n');
    const calls = fake.calls.filter(c => c.kind === 'exec').length;
    const resumed = await executePlan(f, adapterFor(f, fake.transport), [m]);
    assert.equal(resumed.status, 'completed', JSON.stringify(resumed));
    assert.equal(fake.calls.filter(c => c.kind === 'exec').length, calls);
    await f.assertOwnerUnchanged();
  }
});

test('after a failed dependent mission and owner release, resume reuses the published mission and dispatches only the failed one', async t => {
  const f = await fixture(t);
  let failSecond = true;
  const fake = fakeTransport(f, { execute: async ({ cwd, envelope }) => {
    if (envelope.mission.id === 'first') return output(cwd, 'out/first.data', 'generation one\n');
    if (failSecond) return { status: 'blocked', summary: 'simulated failure', evidence: [] };
    assert.equal(await readFile(path.join(cwd, 'out/first.data'), 'utf8'), 'generation one\n');
    await output(cwd, 'out/second.data', 'generation two\n');
  } });
  const plan = [mission('first', ['seed.txt'], 'out/first.data'), mission('second', ['out/first.data'], 'out/second.data', ['first'])];
  const failed = await executePlan(f, adapterFor(f, fake.transport), plan);
  assert.notEqual(failed.status, 'completed');
  assert.equal((await quarantineStatus(f.stateDir, f.root))?.status, 'rejected');
  await quarantineClear(f.stateDir, f.root, { event: 'released', reason: 'fixture inspection', owner: true });
  // Existing lifecycle rule: an unfinished execution is reconciled by the owner before retry.
  const { reconcileExecution } = await import('../orchestration/programmatic/src/session.js');
  const r = await reconcileExecution({ cwd: f.root, journalDir: f.journal, plan: { concurrency: 1, deadlineMs: 60000, timeoutMs: 30000, missions: plan },
    missionId: 'second', outcome: 'failed' });
  assert.equal(r.reconciled, true, JSON.stringify(r));
  failSecond = false;
  const before = fake.calls.filter(c => c.kind === 'exec').length;
  const resumed = await executePlan(f, adapterFor(f, fake.transport), plan);
  assert.equal(resumed.status, 'completed', JSON.stringify(resumed));
  assert.equal(fake.calls.filter(c => c.kind === 'exec').length - before, 1, 'only the failed mission is dispatched again');
  assert.equal(await readFile(path.join(f.view, 'out/second.data'), 'utf8'), 'generation two\n');
  await f.assertOwnerUnchanged();
});
