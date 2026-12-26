import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { processRun } from './native-adapters.js';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const forbidden = /^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY)$/;
const diagnostic = message => Object.assign(new Error(message), { paseoDiagnostic: true });
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

export function validatePaseoConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      Object.keys(config).length !== 2 || !own(config, 'url') || !own(config, 'agentId') ||
      typeof config.url !== 'string' || typeof config.agentId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(config.agentId)) throw diagnostic('invalid Paseo configuration: url and owner-provisioned agentId required');
  let url;
  try { url = new URL(config.url); } catch { throw diagnostic('invalid Paseo URL'); }
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/ws' || url.username || url.password || url.search || url.hash) throw diagnostic('Paseo requires an explicit local ws://127.0.0.1:<port>/ws endpoint without credentials');
  return config;
}

// Lazy and optional. sdkRoot is an explicitly supplied local package location;
// it is never searched for, installed, or persisted in mission evidence.
export async function loadPaseoClient(sdkRoot) {
  const require = createRequire(sdkRoot ? path.join(path.resolve(sdkRoot), 'package.json') : import.meta.url);
  let entry;
  try { entry = require.resolve('@getpaseo/client'); } catch { throw diagnostic('Paseo SDK unavailable; explicitly provide an installed @getpaseo/client@0.22.4'); }
  const metadata = JSON.parse(await readFile(path.resolve(path.dirname(entry), '../package.json'), 'utf8'));
  if (metadata.name !== '@getpaseo/client' || metadata.version !== '0.22.4') throw diagnostic('Paseo SDK must be exactly 0.22.4');
  const sdk = await import(pathToFileURL(entry).href);
  if (typeof sdk.createPaseoClient !== 'function') throw diagnostic('invalid Paseo SDK export');
  return sdk.createPaseoClient;
}

function checkSnapshot(snapshot, mission, cwd, agentId) {
  if (!snapshot || snapshot.id !== agentId || snapshot.provider !== mission.adapter || snapshot.cwd !== cwd || !snapshot.workspaceId || snapshot.providerUnavailable || snapshot.archivedAt || snapshot.lastError ||
      !Array.isArray(snapshot.pendingPermissions) || snapshot.pendingPermissions.length || snapshot.requiresAttention || snapshot.attentionReason === 'permission' || snapshot.attentionReason === 'error') throw diagnostic('Paseo agent unavailable, mismatched, or requires attention');
  if (snapshot.status !== 'idle' || snapshot.activeTurn || snapshot.nextTurnPending || snapshot.waitingOn || snapshot.localWaitingOn || snapshot.backgroundWork?.count) throw diagnostic('Paseo agent is not exclusively idle; reconcile before execution');
  // Claude permission/isolation parity was not qualified in INT-02. Do not infer it.
  if (mission.adapter !== 'codex') throw diagnostic('Paseo Claude permission parity is unqualified');
  if (!['read-only', 'workspace-write'].includes(snapshot.options?.sandbox_mode) || snapshot.options?.approval_policy !== 'on-request') throw diagnostic('Paseo native sandbox/approval configuration is not verified');
}

export function paseoAdapter(config, { sdkRoot, createClient, run = processRun, verifySubscription, validate } = {}) {
  validatePaseoConfig(config);
  if (typeof validate !== 'function') throw diagnostic('Paseo requires the runner result validator');
  let expected;
  const session = async ({ mission, cwd, signal, timeoutMs }, action) => {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw diagnostic('invalid Paseo timeout');
    let client, unsubscribe, timer, aborted, rejectStop;
    const stop = new Promise((_, reject) => { rejectStop = reject; });
    const fail = message => rejectStop(diagnostic(`${message}; remote agent termination is unverified; reconcile before retry`));
    const abort = () => { aborted = true; fail('Paseo interrupted'); };
    const wait = task => Promise.race([Promise.resolve().then(() => {
      if (aborted || signal?.aborted) throw diagnostic('Paseo interrupted; remote agent termination is unverified');
      return task();
    }), stop]);
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => { aborted = true; fail('Paseo timeout'); }, timeoutMs);
    try {
      if (signal?.aborted) throw diagnostic('Paseo interrupted before connection');
      if (Object.entries(process.env).some(([key, value]) => value && forbidden.test(key))) throw diagnostic('Paseo API credentials or provider overrides are forbidden');
      const factory = createClient !== undefined ? createClient : await wait(() => loadPaseoClient(sdkRoot));
      if (typeof factory !== 'function') throw diagnostic('invalid Paseo client factory');
      client = factory({ url: config.url, connectTimeoutMs: timeoutMs, reconnect: { enabled: false } });
      await wait(() => client.connect());
      if (client.getConnectionState().status !== 'connected') throw diagnostic('Paseo connection not verified');
      const { config: daemonConfig } = await wait(() => client.config.get());
      const provider = daemonConfig?.providers?.[mission.adapter];
      // Reject custom binaries, env, provider profiles and options rather than attempting to sanitize them.
      const allowed = ['enabled', 'shownModels', 'additionalModels', 'paseoTools'];
      if (!daemonConfig || !provider || provider.enabled === false) throw diagnostic('Paseo configured harness is unavailable or disabled');
      if (Object.keys(provider).some(key => !allowed.includes(key))) throw diagnostic('Paseo provider command, environment or configuration overrides are forbidden');
      if (daemonConfig.metadataGeneration?.providers?.length) throw diagnostic('Paseo auxiliary metadata providers must be disabled');
      if (daemonConfig.mcp?.injectIntoAgents !== false) throw diagnostic('Paseo agent MCP injection must be explicitly disabled');
      if (daemonConfig.pluginsEnabled !== false) throw diagnostic('Paseo plugins must be explicitly disabled');
      if (daemonConfig.tools?.enabled !== false) throw diagnostic('Paseo daemon tools must be explicitly disabled');
      // The SDK exposes no authoritative daemon-effective authentication receipt.
      // A caller-side CLI login alone cannot prove the daemon has no API env.
      // Until an independently trusted runtime check is supplied, do not send work.
      if (typeof verifySubscription !== 'function' || await wait(() => verifySubscription({ client, mission, cwd, signal, timeoutMs })) !== true) {
        throw diagnostic('Paseo daemon-effective subscription authentication is unverified; INT-06A execution blocked');
      }
      // Only a read-only native auth query, never exec, login, API credentials or fallback.
      const auth = await wait(() => run(mission.adapter, mission.adapter === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json'], { cwd, signal, timeoutMs }));
      if (mission.adapter === 'codex' ? !/Logged in using ChatGPT/i.test(auth.stdout + auth.stderr) : (() => { const s = JSON.parse(auth.stdout); return s.loggedIn !== true || s.authMethod !== 'claude.ai'; })()) throw diagnostic('Paseo subscription authentication not verified');
      const agent = client.agents.ref(config.agentId);
      await wait(() => agent.refresh());
      const snapshot = agent.current();
      checkSnapshot(snapshot, mission, cwd, config.agentId);
      const workspace = client.workspaces.ref(snapshot.workspaceId);
      await wait(() => workspace.refresh());
      if (await wait(() => realpath(workspace.directory)) !== cwd) throw diagnostic('Paseo workspace does not match the authorized working directory');
      const identityFor = state => ({ backend: 'paseo', sdkVersion: '0.22.4', configuration: digest({ config, provider, workspaceId: state.workspaceId, model: state.model,
        thinkingOptionId: state.thinkingOptionId, effectiveThinkingOptionId: state.effectiveThinkingOptionId,
        mode: state.currentModeId, options: state.options, controls: { pluginsEnabled: daemonConfig.pluginsEnabled,
          toolsEnabled: daemonConfig.tools.enabled, injectIntoAgents: daemonConfig.mcp.injectIntoAgents, metadataProviders: daemonConfig.metadataGeneration?.providers ?? [] } }) });
      const identity = identityFor(snapshot);
      if (!action) return identity;
      if (expected && JSON.stringify(identity) !== JSON.stringify(expected)) throw diagnostic('Paseo configuration changed after reuse identity was established');
      unsubscribe = agent.subscribe(() => {
        const state = agent.current();
        if (state?.pendingPermissions?.length || state?.requiresAttention || state?.lastError || ['error', 'closed'].includes(state?.status)) fail('Paseo permission, attention or provider failure');
      });
      const result = await wait(() => agent.run(action.prompt, { timeoutMs }));
      const outcomeError = { permission: 'Paseo permission required', timeout: 'Paseo turn timeout', error: 'Paseo provider turn failed' }[result?.status];
      if (outcomeError) throw diagnostic(`${outcomeError}; remote agent termination is unverified; reconcile before retry`);
      await wait(() => agent.refresh());
      checkSnapshot(agent.current(), mission, cwd, config.agentId);
      if (result?.status !== 'idle' || result.error || !result.final || typeof result.lastMessage !== 'string' || Buffer.byteLength(result.lastMessage) > 1024 * 1024) throw diagnostic('Paseo turn did not return an unambiguous structured result');
      checkSnapshot(result.final, mission, cwd, config.agentId);
      if ([agent.current(), result.final].some(state => JSON.stringify(identityFor(state)) !== JSON.stringify(identity))) throw diagnostic('Paseo configuration changed during execution');
      let parsed;
      try { parsed = JSON.parse(result.lastMessage); } catch { throw diagnostic('invalid Paseo structured result JSON'); }
      return validate(parsed, mission);
    } catch (error) {
      // Do not copy SDK errors: they can contain credentials, prompts and runtime identifiers.
      if (error.paseoDiagnostic === true) throw error;
      if (error.message === 'invalid structured result') throw diagnostic('invalid structured result');
      throw diagnostic('Paseo SDK operation failed; inspect private runtime state; remote agent termination is unverified');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      try {
        try { unsubscribe?.(); } catch { throw diagnostic('Paseo client unsubscribe failed; remote agent termination is unverified'); }
      } finally {
        // Bound each local cleanup step so disposal is attempted even if close hangs.
        // Never archive/detach/stop a session or daemon.
        if (client) {
          const cleanup = async operation => {
            let cleanupTimer;
            try {
              await Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
                cleanupTimer = setTimeout(() => reject(diagnostic('Paseo client cleanup timeout; remote agent termination is unverified')), 500);
              })]);
            } catch (error) {
              if (error.paseoDiagnostic) throw error;
              throw diagnostic('Paseo client cleanup failed; remote agent termination is unverified');
            } finally { clearTimeout(cleanupTimer); }
          };
          try { await cleanup(() => client.close()); } finally { await cleanup(() => client.dispose()); }
        }
      }
    }
  };
  const adapter = args => session(args, args);
  adapter.identity = async args => { expected = await session(args); return expected; };
  return adapter;
}
