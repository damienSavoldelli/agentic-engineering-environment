import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { orchestrate, validatePlan, validateResult } from '../orchestration/programmatic/src/orchestrator.js';
import { resolveAdapter } from '../orchestration/programmatic/src/adapters.js';
import { paseoAdapter, loadPaseoClient, paseoRuntimeEnvironment } from '../integrations/harnesses/paseo-adapter.js';

const config = { url: 'ws://127.0.0.1:48733/ws', agentId: 'synthetic-agent' };
const mission = (id = 'deliver', extra = {}) => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: ['Receipt exists'], dependsOn: [], inputs: [], outputs: [`${id}.md`], ...extra });
const plan = missions => ({ concurrency: 2, timeoutMs: 2000, deadlineMs: 10000, missions });
const completed = m => ({ status: 'completed', summary: 'Synthetic receipt', evidence: m.outputs });
const hash = value => createHash('sha256').update(value).digest('hex');
async function temporary(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'aee-paseo-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  return realpath(cwd);
}
function synthetic(cwd, m = mission()) {
  const calls = [];
  const state = { id: config.agentId, provider: 'codex', cwd, workspaceId: 'synthetic-workspace', status: 'idle',
    runtimeInfo: { provider: 'codex', sessionId: 'synthetic-provider-session' },
    pendingPermissions: [], model: 'owner-configured-model', thinkingOptionId: 'owner-configured-effort',
    options: { sandbox_mode: 'workspace-write', approval_policy: 'on-request' } };
  const daemon = { providers: { codex: { enabled: true } }, pluginsEnabled: false, tools: { enabled: false }, mcp: { injectIntoAgents: false }, metadataGeneration: { providers: [] } };
  let listener;
  const agent = {
    current: () => state,
    refresh: async () => { calls.push('refresh'); return state; },
    subscribe: fn => { listener = fn; calls.push('subscribe'); return () => { listener = undefined; calls.push('unsubscribe'); }; },
    run: async (prompt, options) => {
      calls.push({ prompt, options });
      await writeFile(path.join(cwd, m.outputs[0]), 'receipt');
      return { status: 'idle', error: null, final: { ...state }, lastMessage: JSON.stringify(completed(m)) };
    },
  };
  const client = {
    connect: async () => { calls.push('connect'); },
    getConnectionState: () => ({ status: 'connected' }),
    config: { get: async () => ({ config: daemon }) },
    agents: { ref: id => { assert.equal(id, config.agentId); return agent; } },
    workspaces: { ref: id => { assert.equal(id, state.workspaceId); return { directory: cwd, refresh: async () => {} }; } },
    close: async () => { calls.push('close'); }, dispose: async () => { calls.push('dispose'); },
  };
  const options = { createClient: opts => { calls.push(opts); return client; }, run: async (kind, args) => {
    calls.push({ kind, args }); return { stdout: 'Logged in using ChatGPT', stderr: '' };
  }, verifySubscription: async () => true, validate: validateResult };
  return { calls, state, daemon, agent, client, options, event: () => listener?.(), invoke: (overrides = {}) => paseoAdapter(config, options)({ mission: m, cwd, prompt: 'synthetic prompt', timeoutMs: 500, ...overrides }) };
}

test('legacy and explicit native selection retain fixtures; invalid injections never fall back', () => {
  const fixture = () => {};
  for (const extra of [{}, { executionBackend: 'native' }]) {
    const m = mission('deliver', extra);
    assert.equal(validatePlan(plan([m])).missions[0], m);
    assert.equal(resolveAdapter(m, { adapters: { codex: fixture } }), fixture);
    for (const invalid of [null, undefined, {}, false, 'fixture']) assert.throws(() => resolveAdapter(m, { adapters: { codex: invalid } }), /invalid injected/);
  }
  const m = mission('deliver', { executionBackend: 'paseo', executionConfig: config });
  assert.equal(resolveAdapter(m, { adapters: { codex: null, paseo: fixture } }), fixture);
  assert.throws(() => resolveAdapter(m, { adapters: { codex: fixture, paseo: null } }), /invalid injected/);
});

test('unknown and malformed backends/configuration fail before execution', async () => {
  for (const backend of [null, undefined, '', 'Paseo', {}, [], false, 1]) assert.throws(() => validatePlan(plan([mission('deliver', { executionBackend: backend })])), /backend/);
  for (const executionConfig of [undefined, null, {}, { ...config, model: 'forbidden' }, { ...config, url: 'ws://remote/ws' }, { ...config, url: 'ws://user:secret@127.0.0.1:48733/ws' }]) {
    assert.throws(() => validatePlan(plan([mission('deliver', { executionBackend: 'paseo', executionConfig })])), /Paseo/);
  }
  assert.throws(() => validatePlan(plan([mission('deliver', { executionConfig: config })])), /native/);
  const m = mission('deliver', { executionBackend: 'paseo', executionConfig: config });
  assert.throws(() => validatePlan(plan([m, { ...m, id: 'check', outputs: ['check.md'] }])), /distinct/);
});

test('SDK absence fails closed without native execution; native remains offline', async t => {
  const cwd = await temporary(t);
  let native = 0;
  const m = mission('deliver', { executionBackend: 'paseo', executionConfig: config });
  const result = await orchestrate(plan([m]), { cwd, paseo: { sdkRoot: cwd }, adapters: { codex: () => { native++; } } });
  assert.equal(result.status, 'failed');
  assert.match(result.error.message, /SDK unavailable/);
  assert.equal(native, 0);
  const nativeResult = await orchestrate(plan([mission()]), { cwd, adapters: { codex: async ({ mission: m }) => {
    await writeFile(path.join(cwd, m.outputs[0]), 'native'); return completed(m);
  } } });
  assert.equal(nativeResult.status, 'completed');
  await assert.rejects(loadPaseoClient(cwd), /SDK unavailable/);
});

test('real SDK contract fixture accepts only strict output, preserves owner configuration and closes its client', async t => {
  const cwd = await temporary(t);
  const fixture = synthetic(cwd);
  const result = await fixture.invoke();
  assert.deepEqual(result, completed(mission()));
  assert.equal(fixture.calls.filter(c => typeof c === 'object' && 'prompt' in c).length, 1);
  assert.deepEqual(fixture.calls.find(c => typeof c === 'object' && 'kind' in c), { kind: 'codex', args: ['login', 'status'] });
  assert.deepEqual(fixture.calls.slice(-3), ['unsubscribe', 'close', 'dispose']);
  assert.equal(fixture.state.model, 'owner-configured-model');
  assert.equal(fixture.state.thinkingOptionId, 'owner-configured-effort');
  assert.equal(fixture.calls[0].reconnect.enabled, false);
});

test('idle, invalid, refused, incomplete, attention, timeout and provider error results cannot fabricate completion', async t => {
  const cwd = await temporary(t);
  for (const value of [null, {}, { status: 'completed' }, { ...completed(mission()), extra: 1 }, { ...completed(mission()), evidence: [] }, { ...completed(mission()), status: 'refused' }, { ...completed(mission()), evidence: ['../escape'] }]) {
    const f = synthetic(cwd);
    f.agent.run = async () => ({ status: 'idle', error: null, final: f.state, lastMessage: JSON.stringify(value) });
    await assert.rejects(f.invoke(), /invalid structured result/);
    assert(f.calls.includes('dispose'));
  }
  for (const status of ['permission', 'timeout', 'error', 'completed', undefined]) {
    const f = synthetic(cwd);
    f.agent.run = async () => ({ status, final: f.state, lastMessage: JSON.stringify(completed(mission())) });
    await assert.rejects(f.invoke(), /unambiguous|permission required|turn timeout|provider turn failed/);
  }
  const f = synthetic(cwd);
  f.agent.run = async () => ({ status: 'idle', final: f.state, lastMessage: 'done' });
  await assert.rejects(f.invoke(), /JSON/);
});

test('preflight rejects unsafe subscription, sandbox, permission, harness, workspace and daemon settings', async t => {
  const cwd = await temporary(t);
  for (const mutate of [
    f => { f.options.run = async () => ({ stdout: 'Logged in using API key', stderr: '' }); },
    f => { delete f.options.verifySubscription; },
    f => { f.options.verifySubscription = async () => false; },
    f => { f.state.options.sandbox_mode = 'danger-full-access'; },
    f => { f.state.options.approval_policy = 'never'; },
    f => { f.state.provider = 'claude'; },
    f => { f.state.providerUnavailable = true; },
    f => { f.state.cwd = os.tmpdir(); },
    f => { f.state.requiresAttention = true; },
    f => { f.state.pendingPermissions = [{ id: 'synthetic-permission' }]; },
    f => { f.state.status = 'running'; },
    f => { f.daemon.providers.codex.env = { OPENAI_API_KEY: 'synthetic' }; },
    f => { f.daemon.providers.codex.command = ['custom']; },
    f => { f.daemon.metadataGeneration.providers = [{ provider: 'codex' }]; },
    f => { f.daemon.mcp.injectIntoAgents = true; },
    f => { f.daemon.tools.enabled = true; },
    f => { f.daemon.pluginsEnabled = true; },
    f => { f.client.getConnectionState = () => ({ status: 'disconnected' }); },
  ]) {
    const f = synthetic(cwd); mutate(f);
    await assert.rejects(f.invoke(), /Paseo/);
    assert(!f.calls.some(c => typeof c === 'object' && 'prompt' in c));
    assert(f.calls.includes('dispose'));
  }
  const f = synthetic(cwd, mission('deliver', { adapter: 'claude' }));
  f.state.provider = 'claude'; f.state.runtimeInfo.provider = 'claude'; f.daemon.providers.claude = { enabled: true };
  f.options.run = async () => ({ stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }), stderr: '' });
  await assert.rejects(f.invoke(), /Claude permission parity/);
});

test('events, cancellation, hangs, operation failures and cleanup failures fail closed without stopping remote sessions', async t => {
  const cwd = await temporary(t);
  for (const mode of ['abort', 'timeout', 'attention', 'permission', 'failure', 'cleanup']) {
    const f = synthetic(cwd), controller = new AbortController();
    f.agent.run = async () => {
      if (mode === 'abort') controller.abort();
      if (mode === 'attention') { f.state.requiresAttention = true; f.event(); }
      if (mode === 'permission') { f.state.pendingPermissions = [{}]; f.event(); }
      if (mode === 'failure') throw new Error('Paseo private details must not leak');
      if (mode === 'cleanup') return { status: 'idle', error: null, final: f.state, lastMessage: JSON.stringify(completed(mission())) };
      return new Promise(() => {});
    };
    if (mode === 'cleanup') f.client.close = async () => { throw new Error('private cleanup details'); };
    await assert.rejects(f.invoke({ signal: controller.signal, timeoutMs: 25 }), error => {
      assert(!error.message.includes('private details'));
      assert(!error.message.includes('private cleanup details')); return true;
    });
    assert(f.calls.includes('unsubscribe'));
    assert(f.calls.includes('dispose'));
  }
  const f = synthetic(cwd), c = new AbortController(); c.abort();
  await assert.rejects(f.invoke({ signal: c.signal }), /interrupted/);
  assert.equal(f.calls.length, 0);
});

test('backend changes invalidate only affected work and descendants; independent gates see the same candidate', async t => {
  const cwd = await temporary(t), calls = [];
  const missions = [mission('frame'), mission(), mission('validator', { dependsOn: ['deliver'] }), mission('reviewer', { dependsOn: ['deliver'] }), mission('unrelated')];
  const fixture = async ({ mission: m, prompt }) => {
    calls.push({ id: m.id, prompt: JSON.parse(prompt) });
    await writeFile(path.join(cwd, m.outputs[0]), `receipt ${m.id}`); return completed(m);
  };
  const options = { cwd, adapters: { codex: fixture, paseo: fixture } };
  const p = { ...plan(missions), correction: { deliver: 'deliver', checks: ['validator', 'reviewer'], maxCycles: 0 } };
  assert.equal((await orchestrate(p, options)).status, 'completed');
  assert.equal((await orchestrate(p, options)).status, 'completed');
  assert.equal(calls.length, 5);
  missions[1] = { ...missions[1], executionBackend: 'paseo', executionConfig: config };
  assert.equal((await orchestrate(p, options)).status, 'completed');
  assert.deepEqual(calls.slice(5).map(c => c.id).sort(), ['deliver', 'reviewer', 'validator']);
  const checks = calls.slice(5).filter(c => c.id !== 'deliver');
  assert.deepEqual(checks[0].prompt.candidateEvidence, checks[1].prompt.candidateEvidence);
  assert.match(checks[0].prompt.candidateEvidence[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal((await orchestrate(p, options)).status, 'completed');
  assert.equal(calls.length, 8);
  missions[1] = mission();
  assert.equal((await orchestrate(p, options)).status, 'completed');
  assert.deepEqual(calls.slice(8).map(c => c.id).sort(), ['deliver', 'reviewer', 'validator']);
});

test('workspace-scoped and exact-plan legacy native journals remain reusable', async t => {
  for (const workspaceScoped of [true, false]) {
    const cwd = await temporary(t), m = mission(), p = plan([m]);
    const content = 'legacy receipt'; await writeFile(path.join(cwd, m.outputs[0]), content);
    const evidence = [{ path: m.outputs[0], sha256: hash(content) }];
    const key = hash(JSON.stringify({ mission: m, inputs: [], dependencies: [] }));
    await mkdir(path.join(cwd, '.orchestration'));
    await writeFile(path.join(cwd, '.orchestration/journal.jsonl'), JSON.stringify({ type: 'result', id: m.id, key, result: completed(m), evidence,
      ...(workspaceScoped ? { workspace: cwd, contractHash: hash(JSON.stringify(m)) } : { planHash: hash(JSON.stringify({ plan: p, cwd })) }) }) + '\n');
    const result = await orchestrate(p, { cwd, adapters: { codex: () => { throw new Error('must reuse'); } } });
    assert.equal(result.status, 'completed');
    const journal = await readFile(path.join(cwd, '.orchestration/journal.jsonl'), 'utf8');
    assert(journal.includes('"type":"reuse"'));
  }
});

test('effective Paseo configuration changes affect reuse identity; metadata stays outside results', async t => {
  const cwd = await temporary(t), m = mission('deliver', { executionBackend: 'paseo', executionConfig: config });
  const f = synthetic(cwd, m);
  const options = { cwd, paseo: f.options };
  assert.equal((await orchestrate(plan([m]), options)).status, 'completed');
  assert.equal((await orchestrate(plan([m]), options)).status, 'completed');
  assert.equal(f.calls.filter(c => typeof c === 'object' && 'prompt' in c).length, 1);
  f.state.options.sandbox_mode = 'read-only';
  const result = await orchestrate(plan([m]), options);
  assert.equal(result.status, 'completed');
  assert.equal(f.calls.filter(c => typeof c === 'object' && 'prompt' in c).length, 2);
  assert.deepEqual(Object.keys(result.missions.deliver).sort(), ['evidence', 'status', 'summary']);
});


test('candidate tampering still fails and bounded corrections still require both independent gates', async t => {
  const cwd = await temporary(t);
  const missions = [mission(), mission('validator', { dependsOn: ['deliver'] }), mission('reviewer', { dependsOn: ['deliver'] })];
  const p = { ...plan(missions), correction: { deliver: 'deliver', checks: ['validator', 'reviewer'], maxCycles: 1 } };
  let deliveries = 0;
  const calls = [];
  const fixture = async ({ mission: m, prompt }) => {
    calls.push({ id: m.id, prompt: JSON.parse(prompt) });
    if (m.id === 'deliver') deliveries++;
    await writeFile(path.join(cwd, m.outputs[0]), `receipt ${deliveries}`);
    return { ...completed(m), status: m.id !== 'deliver' && deliveries === 1 ? 'blocked' : 'completed' };
  };
  const result = await orchestrate(p, { cwd, adapters: { codex: fixture } });
  assert.equal(result.status, 'completed');
  assert.equal(result.cycles, 1);
  assert.equal(calls.length, 6);
  assert.equal(calls[3].prompt.correctionFeedback.length, 2);
  assert.deepEqual(calls[4].prompt.candidateEvidence, calls[5].prompt.candidateEvidence);
  assert.notDeepEqual(calls[1].prompt.candidateEvidence, calls[4].prompt.candidateEvidence);
  const altered = await orchestrate(p, { cwd, journalDir: '.tamper', adapters: { codex: async args => {
    const r = await fixture(args);
    if (args.mission.id === 'reviewer') await writeFile(path.join(cwd, 'deliver.md'), 'tampered');
    return r;
  } } });
  assert.equal(altered.status, 'failed');
  assert.match(altered.error.message, /evidence changed/);
});

test('preflight timeout and configuration drift clean up without sending work', async t => {
  const cwd = await temporary(t);
  const f = synthetic(cwd);
  f.client.connect = () => new Promise(() => {});
  await assert.rejects(f.invoke({ timeoutMs: 20 }), /timeout/);
  assert(f.calls.includes('dispose'));
  const g = synthetic(cwd), adapter = paseoAdapter(config, g.options);
  const args = { mission: mission(), cwd, prompt: 'synthetic', timeoutMs: 500 };
  await adapter.identity(args);
  g.state.options.sandbox_mode = 'read-only';
  await assert.rejects(adapter(args), /configuration changed/);
  assert(!g.calls.some(c => typeof c === 'object' && 'prompt' in c));
});

test('unrelated daemon/provider display settings do not invalidate a mission identity', async t => {
  const cwd = await temporary(t), f = synthetic(cwd), adapter = paseoAdapter(config, f.options);
  const args = { mission: mission(), cwd, timeoutMs: 500 };
  const before = await adapter.identity(args);
  f.daemon.providers.unrelated = { enabled: false };
  f.daemon.app = { baseUrl: 'synthetic-display-setting' };
  assert.deepEqual(await adapter.identity(args), before);
});

test('unavailable subscription verification blocks before any native auth command or agent work', async t => {
  const cwd = await temporary(t), f = synthetic(cwd);
  delete f.options.verifySubscription;
  await assert.rejects(f.invoke(), /daemon-effective subscription authentication is unverified/);
  assert(!f.calls.some(c => typeof c === 'object' && ('prompt' in c || 'kind' in c)));
});

test('incorrect installed SDK version is rejected before module evaluation', async t => {
  const cwd = await temporary(t);
  const directory = path.join(cwd, 'node_modules/@getpaseo/client');
  await mkdir(path.join(directory, 'dist'), { recursive: true });
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name: '@getpaseo/client', version: '0.22.5', type: 'module', exports: './dist/index.js' }));
  await writeFile(path.join(directory, 'dist/index.js'), 'throw new Error("must never evaluate incompatible package");');
  await assert.rejects(loadPaseoClient(cwd), /exactly 0.22.4/);
});


test('cleanup timeout still attempts disposal and rejects completion', async t => {
  const cwd = await temporary(t), f = synthetic(cwd);
  f.client.close = () => new Promise(() => {});
  await assert.rejects(f.invoke(), /cleanup timeout/);
  assert(f.calls.includes('dispose'));
});

test('snapshot identity and configuration changes during execution are rejected', async t => {
  const cwd = await temporary(t);
  for (const change of [state => { state.id = 'different-agent'; }, state => { state.workspaceId = 'different-workspace'; }, state => { state.model = 'changed'; }]) {
    const f = synthetic(cwd);
    f.agent.run = async () => {
      change(f.state);
      return { status: 'idle', error: null, final: { ...f.state }, lastMessage: JSON.stringify(completed(mission())) };
    };
    await assert.rejects(f.invoke(), /Paseo/);
  }
});

test('controlled environment preparation inherits nothing and cannot accept overlays', () => {
  const input = { home: '/synthetic/home', paseoHome: '/synthetic/runtime', executableDirectories: ['/synthetic/bin', '/usr/bin'] };
  const before = process.env.AEE_SYNTHETIC_INHERITANCE;
  process.env.AEE_SYNTHETIC_INHERITANCE = 'must-not-inherit';
  try {
    const env = paseoRuntimeEnvironment(input);
    assert.deepEqual(env, { HOME: input.home, PASEO_HOME: input.paseoHome, PATH: '/synthetic/bin:/usr/bin', LANG: 'C.UTF-8' });
    assert(Object.isFrozen(env));
    assert.throws(() => { env.OPENAI_API_KEY = 'synthetic'; }, TypeError);
    input.executableDirectories.push('/later');
    assert.equal(env.PATH, '/synthetic/bin:/usr/bin');
    for (const invalid of [null, {}, { ...input, env: {} }, { ...input, model: 'not-authorized' },
      { ...input, home: 'relative' }, { ...input, paseoHome: input.home },
      { ...input, home: '/synthetic/../home' }, { ...input, home: '/synthetic\nhome' },
      { ...input, executableDirectories: [] }, { ...input, executableDirectories: Array(1) },
      ...['', '.', 'relative', '/bin:', '/bin\0', '/bin/../bin'].map(value => ({ ...input, executableDirectories: [value] }))]) {
      assert.throws(() => paseoRuntimeEnvironment(invalid), /^Error: invalid controlled Paseo environment specification$/);
    }
  } finally {
    if (before === undefined) delete process.env.AEE_SYNTHETIC_INHERITANCE;
    else process.env.AEE_SYNTHETIC_INHERITANCE = before;
  }
});

test('subscription verifier receives a frozen binding for the inspected agent on every preflight', async t => {
  const cwd = await temporary(t), f = synthetic(cwd), bindings = [];
  f.options.verifySubscription = async ({ binding, client }) => {
    assert.equal(client, f.client);
    assert(Object.isFrozen(binding));
    assert(f.calls.includes('refresh'));
    assert(!f.calls.some(c => typeof c === 'object' && 'kind' in c));
    bindings.push(binding);
    return true; // Synthetic verifier only, never a production authentication check.
  };
  const adapter = paseoAdapter(config, f.options);
  const args = { mission: mission(), cwd, prompt: 'synthetic', timeoutMs: 500 };
  const identity = await adapter.identity(args);
  f.calls.length = 0;
  await adapter(args);
  assert.equal(bindings.length, 2);
  assert.deepEqual(bindings[0], bindings[1]);
  assert.deepEqual(bindings[0], { ...config, provider: 'codex', cwd, workspaceId: f.state.workspaceId,
    providerSessionId: f.state.runtimeInfo.sessionId,
    configuration: identity.configuration, sdkVersion: '0.22.4' });
});

test('subscription verification rejects non-true, thrown, hanging and inconsistent provenance', async t => {
  const cwd = await temporary(t);
  for (const outcome of [false, undefined, null, {}, 'true', 1, 'throw', 'hang']) {
    const f = synthetic(cwd);
    f.options.verifySubscription = async () => {
      if (outcome === 'throw') throw new Error('synthetic-sensitive-verifier-detail');
      if (outcome === 'hang') return new Promise(() => {});
      return outcome;
    };
    await assert.rejects(f.invoke({ timeoutMs: 25 }), error => {
      assert.match(error.message, /unverified|SDK operation failed|timeout/);
      assert(!error.message.includes('synthetic-sensitive-verifier-detail'));
      return true;
    });
    assert(!f.calls.some(c => typeof c === 'object' && ('prompt' in c || 'kind' in c)));
    assert(f.calls.includes('dispose'));
  }
  for (const mutate of [f => { f.state.model = 'changed'; }, f => { f.state.workspaceId = 'changed'; },
    f => { f.state.runtimeInfo.sessionId = 'changed'; },
    f => { f.state.options.approval_policy = 'never'; },
    f => { f.daemon.providers.codex.env = { OPENAI_API_KEY: 'synthetic' }; }]) {
    const f = synthetic(cwd);
    f.options.verifySubscription = async () => { mutate(f); return true; };
    await assert.rejects(f.invoke(), /configuration changed|sandbox\/approval/);
    assert(!f.calls.some(c => typeof c === 'object' && 'prompt' in c));
    assert(f.calls.includes('dispose'));
  }
});

test('provider session binding is mandatory and changes invalidate reuse and completion', async t => {
  const cwd = await temporary(t);
  for (const runtimeInfo of [undefined, {}, { provider: 'codex', sessionId: null },
    { provider: 'codex', sessionId: ' ' }, { provider: 'claude', sessionId: 'synthetic' }]) {
    const f = synthetic(cwd);
    f.state.runtimeInfo = runtimeInfo;
    let verified = false;
    f.options.verifySubscription = async () => { verified = true; return true; };
    await assert.rejects(f.invoke(), /provider session binding/);
    assert.equal(verified, false);
    assert(!f.calls.some(c => typeof c === 'object' && ('prompt' in c || 'kind' in c)));
  }
  const f = synthetic(cwd), adapter = paseoAdapter(config, f.options);
  const args = { mission: mission(), cwd, prompt: 'synthetic', timeoutMs: 500 };
  const first = await adapter.identity(args);
  f.state.runtimeInfo.sessionId = 'synthetic-replacement-session';
  await assert.rejects(adapter(args), /configuration changed after reuse/);
  assert.notDeepEqual(await adapter.identity(args), first);
  f.agent.run = async () => {
    f.state.runtimeInfo.sessionId = 'synthetic-replaced-during-turn';
    return { status: 'idle', error: null, final: f.state, lastMessage: JSON.stringify(completed(mission())) };
  };
  await assert.rejects(adapter(args), /configuration changed during execution/);
});
