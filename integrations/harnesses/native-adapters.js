import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { declarationViolations, projectConfigPresent, quarantineClear, quarantineStatus, quarantineWrite, realPathOf, renderedDeclarations, traceDeclarations, trustSet, untrustedLocation, workspaceGuard, writableRoots } from './trusted-exec.js';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { prepareIsolation, captureRegularFile, isolatedWorkspaceState } from './isolated-workspace.js';
import { assertPublicationAuthorization, publishGeneration, readGeneration } from './generation-store.js';
import { projectGenerationKey } from './generation-runtime.js';
import { canonical } from '../../core/evidence-provenance.mjs';
export { realPathOf } from './trusted-exec.js';

export const resultSchema = {
  type: 'object', additionalProperties: false,
  required: ['status', 'summary', 'evidence'],
  properties: {
    status: { type: 'string', enum: ['completed', 'blocked'] },
    summary: { type: 'string', minLength: 1 },
    evidence: { type: 'array', items: { type: 'string' } },
  },
};

// Native transport of the strict contract for one mission: evidence entries are restricted to
// the declared output paths, so a provider cannot emit free-text, hash or command claims as
// evidence. Strict validation is unchanged and still decides acceptance.
export function missionResultSchema(mission) {
  const outputs = mission?.outputs;
  if (!Array.isArray(outputs) || !outputs.length || !outputs.every(file => typeof file === 'string' && file)) throw new Error('mission declares no outputs');
  return { ...resultSchema, properties: { ...resultSchema.properties, evidence: { type: 'array', items: { type: 'string', enum: [...outputs] } } } };
}

// No shell, permission overrides, model selection, session resume, or API fallback.
export function processRun(command, args, { cwd, input = '', signal, timeoutMs, env = process.env, reap = false }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('interrupted'));
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let stdout = '', stderr = '', failure, killTimer;
    // INT-09Z-B6 (Z-07): the group is signalled only while owned, i.e. before the leader is reaped (its pid, the PGID,
    // cannot be reallocated until then). At the exit checkpoint a group whose termination was requested (or a reaped
    // sandboxed run) gets one synchronous SIGKILL; afterwards no timer or later stop ever signals -pid again, since
    // PGID existence alone is not proof of ownership (same rule as services/execution createSupervisor).
    // A failure is still bounded once the group is no longer owned: it settles without waiting for 'close' (a
    // descendant may keep stdio open indefinitely), by releasing the streams; no signal is sent.
    let owned = true, settled = false;
    const failed = () => Object.assign(new Error(failure), { code: failure === 'timeout' ? 'AEE_TIMEOUT' : 'AEE_EXECUTION_FAILED' });
    const settleFailure = () => {
      if (settled) return;
      settled = true;
      cleanup();
      for (const stream of [child.stdout, child.stderr, child.stdin]) stream?.destroy();
      reject(failed());
    };
    const kill = (sig) => {
      if (process.platform === 'win32') { try { child.kill(sig); } catch { /* Already exited. */ } return; }
      if (!owned) return;
      try { process.kill(-child.pid, sig); } catch { /* Group already gone. */ }
    };
    child.once('exit', () => {
      if (process.platform !== 'win32' && owned && (failure || reap)) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Group already gone. */ } }
      owned = false;
      if (failure && process.platform !== 'win32') settleFailure();
    });
    const stop = (reason) => {
      if (failure) return;
      failure = reason;
      if (!owned && process.platform !== 'win32') return settleFailure();
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), 250);
    };
    const abort = () => stop('interrupted');
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    for (const [stream, field] of [[child.stdout, 'stdout'], [child.stderr, 'stderr']]) {
      stream.on('data', chunk => {
        if (failure) return;
        if (field === 'stdout') stdout += chunk; else stderr += chunk;
        if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > 1024 * 1024) stop('output limit exceeded');
      });
    }
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    const cleanup = () => { clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener('abort', abort); };
    child.once('error', error => { if (settled) return; settled = true; cleanup(); reject(error); });
    child.once('close', code => {
      if (settled) return;
      settled = true;
      // A sandboxed run leaves no member of its process group behind: the remaining members were killed at the exit
      // checkpoint while the group was still owned (descendants that left the group are a native limitation recorded
      // for INT-09Z). No group signal is sent here: the leader is already reaped.
      if (process.platform === 'win32' && (failure || reap)) kill('SIGKILL');
      cleanup();
      if (failure) reject(failed());
      else if (code !== 0) reject(Object.assign(new Error(`CLI exited with code ${code}`), { exitCode: code }));
      else resolve({ stdout, stderr });
    });
  });
}

// Claude `-p` cannot ask for approval: grant only edits of the mission's declared outputs,
// as explicit cwd-relative permission rules. No permission mode or bypass is changed.
export function claudePermissionArgs(outputs) {
  if (!outputs.every(file => /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(file) && !file.split('/').includes('..'))) {
    throw new Error('declared output cannot be expressed as a least-privilege permission rule');
  }
  return ['--allowedTools', ...outputs.map(file => `Edit(./${file})`)];
}

// Provider session identity only from a supported, provider-emitted field; never invented.
const sessionRef = (source, id) => typeof id === 'string' && id
  ? { source, ref: createHash('sha256').update(id).digest('hex') } : null;
const invalid = violation => Object.assign(new Error(`invalid structured result: ${violation}`), { code: 'AEE_INVALID_RESULT', violations: [violation] });
const unparsable = () => invalid('final message is not JSON');
// An observed non-zero exit is a recorded process completion (reconcilable as failed), never a result.
async function observedExit(retain, operation) {
  try { return await operation(); }
  catch (error) {
    if (Number.isSafeInteger(error.exitCode)) await retain({ exitCode: error.exitCode, finalMessage: '', providerSession: null });
    throw error;
  }
}

// INT-09E E-19: a native Codex mission may declare `executionConfig: { sandbox: 'workspace-write' }`.
// It runs only when the owner authorized exactly that mode for this run (`authorizedSandbox`); the
// default (no declaration) keeps the owner's native Codex settings. Codex's workspace-write also
// allows /tmp and $TMPDIR, so AEE refuses to launch when critical AEE state (`protect`) lies inside
// the workspace or those roots, probes the native sandbox before generation (network for sandboxed
// commands, protected roots), and accepts only changes of declared outputs produced by the run.
export const CODEX_SANDBOXES = ['workspace-write'];
export const QUALIFIED_CODEX_VERSION = 'codex-cli 0.180.0';
async function qualifiedCodexVersion(codex, run, options) {
  const result = await run(codex, ['--version'], options);
  if (typeof result?.stdout !== 'string' || result.stdout.trim() !== QUALIFIED_CODEX_VERSION) throw new Error('unqualified Codex version: restrictive profile requires codex-cli 0.180.0; nothing launched');
  return QUALIFIED_CODEX_VERSION;
}
const PROBE = `const fs=require('fs'),net=require('net'),os=require('os'),path=require('path');
const [ws,...protect]=process.argv.slice(1);const r={protected:{}};
const w=p=>{try{fs.writeFileSync(p,'x');try{fs.unlinkSync(p)}catch{};return 'allowed'}catch(e){return (e.code==='EPERM'||e.code==='EACCES'?'denied:':'error:')+e.code}};
const n='.aee-sandbox-probe-'+process.pid;
r.workspace=w(path.join(ws,n));r.home=w(path.join(os.homedir(),n));r.slashTmp=w(path.join('/tmp',n));r.tmpdir=w(path.join(os.tmpdir(),n));
for(const p of protect)r.protected[p]=w(path.join(p,n));
const s=net.connect({host:'1.1.1.1',port:443,timeout:3000});const done=v=>{r.network=v;s.destroy();process.stdout.write(JSON.stringify(r))};
s.on('connect',()=>done('allowed'));s.on('error',e=>done((e.code==='EPERM'||e.code==='EACCES'?'denied:':'error:')+e.code));s.on('timeout',()=>done('timeout'));`;

const workspaceState = isolatedWorkspaceState;

// Restrictive session profile for an owner-authorized sandboxed mission (E-19): no approval or
// escalation channel, no connectors, plugins, hooks, browser or computer use, enabled MCP servers off.
// Session flags only: the owner's Codex configuration, model, effort and login are unchanged.
// Measured on Codex 0.180.0: each setting below removes its capability from the effective session
// (verified in `codex debug prompt-input` and in the real session trace); `--ignore-rules` and
// `--web-search disabled` are exec-only flags (their config equivalents are also passed).
const DISABLED_FEATURES = ['apps', 'plugins', 'remote_plugin', 'hooks', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access',
  'in_app_browser', 'computer_use', 'image_generation', 'skill_mcp_dependency_install'];
const EXEC_ONLY = ['--ignore-rules', '--web-search', 'disabled', '--skip-git-repo-check'];
async function lockdownArgs(codex, run, options) {
  const listed = await run(codex, ['mcp', 'list', '--json'], options);
  let servers;
  try { const value = JSON.parse(listed.stdout); servers = Array.isArray(value) ? value : value.servers; } catch { servers = null; }
  if (!Array.isArray(servers)) throw new Error('Codex MCP servers cannot be enumerated; nothing launched');
  const args = ['-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'notify=[]', '-c', 'agents.enabled=false',
    '-c', 'sandbox_workspace_write.writable_roots=[]', ...DISABLED_FEATURES.flatMap(feature => ['--disable', feature])];
  for (const server of servers.filter(s => s?.enabled !== false)) {
    if (typeof server?.name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(server.name)) throw new Error('Codex MCP server name cannot be disabled safely; nothing launched');
    args.push('-c', `mcp_servers.${server.name}.enabled=false`);
  }
  return args;
}

// Locate the real Codex session trace of this run (CODEX_HOME sessions, session_meta cwd and time).
async function sessionTrace({ cwd, since, env = process.env }) {
  const { readdir, readFile, stat } = await import('node:fs/promises');
  const pathMod = await import('node:path');
  const os = await import('node:os');
  const home = env.CODEX_HOME || pathMod.join(os.homedir(), '.codex');
  const days = new Set();
  for (const t of [since, Date.now()]) for (const d of [new Date(t), new Date(t - 86400000)]) {
    days.add(pathMod.join(home, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')));
  }
  const real = await realPathOf(cwd);
  const found = [];
  for (const dir of days) {
    for (const name of await readdir(dir).catch(() => [])) {
      if (!/^rollout-.*\.jsonl$/.test(name)) continue;
      const file = pathMod.join(dir, name);
      if ((await stat(file)).mtimeMs < since) continue;
      const text = await readFile(file, 'utf8');
      let meta; try { meta = JSON.parse(text.slice(0, text.indexOf('\n'))).payload; } catch { continue; }
      if (meta?.cwd && await realPathOf(meta.cwd) === real && Date.parse(meta.timestamp) >= since - 1000) found.push(text);
    }
  }
  if (found.length !== 1) throw invalid(`real Codex session trace not uniquely identified (${found.length})`);
  return found[0];
}

const SANDBOX_ARGS = mode => ['-c', `sandbox_mode="${mode}"`, '-c', 'sandbox_workspace_write.network_access=false'];

async function sandboxPreflight({ run, codex, cwd, protect, options, mode }) {
  const present = await projectConfigPresent(cwd);
  if (present.length) throw new Error(`workspace project configuration present (${present.join(', ')}); nothing launched`);
  const pathMod = await import('node:path');
  const { lstat } = await import('node:fs/promises');
  const writable = await writableRoots(cwd);
  const inside = (a, b) => a === b || a.startsWith(b + pathMod.sep);
  const guarded = [];
  for (const entry of [...protect, codex]) {
    const p = await realPathOf(entry);
    const bad = await untrustedLocation(entry, writable);
    if (bad || writable.some(root => inside(root, p))) throw new Error(`critical AEE state ${entry} traverses ${bad ?? p}, inside a root writable by the Codex workspace-write sandbox (workspace, /tmp or $TMPDIR); move it outside; nothing launched`);
    // A protected file is probed through its directory (a write into a file path is not a sandbox decision).
    // A protected root not created yet (the private generation store before its first publication) is
    // probed through its nearest existing ancestor: denying that ancestor denies creating the root.
    let target = p, info = await lstat(target).catch(() => null);
    while (!info && pathMod.dirname(target) !== target) { target = pathMod.dirname(target); info = await lstat(target).catch(() => null); }
    guarded.push(info && !info.isDirectory() ? pathMod.dirname(target) : target);
  }
  const cliVersion = await qualifiedCodexVersion(codex, run, options);
  const lockdown = await lockdownArgs(codex, run, options);
  // Effective session exposure before generation, rendered by Codex with the exact session settings
  // (exec-only flags are covered by their config equivalents and re-verified in the real trace).
  const rendered = await run(codex, ['debug', 'prompt-input', ...SANDBOX_ARGS(mode), ...lockdown, 'AEE sandbox preflight'], options);
  let violations;
  try { violations = declarationViolations(renderedDeclarations(rendered.stdout), { writable }); } catch { violations = ['session rendering unreadable']; }
  if (violations.length) throw new Error(`native session check: ${violations.join(', ')}; nothing launched`);
  const probe = await run(codex, ['sandbox', '-P', ':workspace', '-C', cwd, '--', process.execPath, '-e', PROBE, cwd, ...[...new Set(guarded)]], options);
  let result;
  try { result = JSON.parse(probe.stdout.trim().split('\n').at(-1)); } catch { throw new Error('native sandbox probe unavailable; nothing launched'); }
  const denied = value => value === 'denied:EPERM' || value === 'denied:EACCES';
  const requireDenied = (label, value) => {
    if (!denied(value)) throw new Error(`native sandbox probe: ${label} ${value === 'allowed' ? 'is writable' : 'denial evidence unavailable'}; nothing launched`);
  };
  if (!result || typeof result !== 'object' || Array.isArray(result) || !result.protected || typeof result.protected !== 'object' || Array.isArray(result.protected)) throw new Error('native sandbox probe: protected evidence unavailable; nothing launched');
  const expected = [...new Set(guarded)].sort(), observed = Object.keys(result.protected).sort();
  if (expected.length !== observed.length || expected.some((p, i) => observed[i] !== p)) throw new Error('native sandbox probe: protected evidence incomplete or foreign; nothing launched');
  if (result.workspace !== 'allowed') throw new Error('native sandbox probe: workspace write evidence unavailable; nothing launched');
  requireDenied('network', result.network);
  requireDenied('home directory', result.home);
  for (const value of Object.values(result.protected)) requireDenied('protected AEE root', value);
  return { profile: ':workspace', cliVersion, session: { approval: 'never', sandbox: mode, network: 'restricted', mcpTools: 0 }, lockdown, writable, ...result };
}

// Transport mechanics only. The public nativeAdapter facade below owns isolation/publication.
export function nativeTransportAdapter(kind, { run: rawRun = processRun, authorizedSandbox, protect = [], codexPath, command, env, stateDir, gitAtGate = true } = {}) {
  // A trusted environment (cleaned PATH, no code loaders) applies to every unsandboxed child of this adapter.
  const run = env ? (file, args, options) => rawRun(file, args, { ...options, env }) : rawRun;
  if (!['codex', 'claude'].includes(kind)) throw new Error('unknown adapter');
  if (authorizedSandbox !== undefined && (kind !== 'codex' || !CODEX_SANDBOXES.includes(authorizedSandbox))) throw new Error('invalid sandbox authorization');
  // An authorized run uses one resolved, protected absolute Codex executable for every invocation.
  if (authorizedSandbox !== undefined && (typeof codexPath !== 'string' || !codexPath.startsWith('/'))) throw new Error('invalid sandbox authorization: an absolute protected codex executable is required');
  if (command !== undefined && (typeof command !== 'string' || !command.startsWith('/'))) throw new Error('invalid adapter command: absolute path required');
  const codex = authorizedSandbox !== undefined ? codexPath : command ?? 'codex';
  const claude = kind === 'claude' ? command ?? 'claude' : null;
  const probes = new Map();
  const adapter = async ({ prompt, cwd, signal, timeoutMs, schemaPath, outputPath, mission, retain = () => {} }) => {
    const requested = mission?.executionConfig?.sandbox;
    if (requested !== undefined && (kind !== 'codex' || requested !== authorizedSandbox)) {
      throw new Error(`mission permission "${requested}" is not authorized by the owner for this run; nothing launched`);
    }
    const forbidden = /^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY)$/;
    if (Object.entries(process.env).some(([key, value]) => value && forbidden.test(key))) {
      throw new Error('API credentials or provider overrides are forbidden; use native subscription login');
    }
    const started = Date.now();
    const options = { cwd, signal, timeoutMs };
    // Trust transition before any privileged call of a sandboxed mission (authentication included):
    // no project configuration and no Git metadata that was absent at the gate.
    if (requested) {
      if (!stateDir) throw new Error('sandboxed mission without a quarantine state directory; nothing launched');
      await workspaceGuard(cwd, { stateDir, sandboxed: { gitAtGate, mission: mission.id } });
      if (!probes.has(mission.id)) probes.set(mission.id, await sandboxPreflight({ run, codex, cwd, protect, options, mode: requested }));
      else await qualifiedCodexVersion(codex, run, options);
    }
    const permissions = kind === 'claude' ? claudePermissionArgs(mission?.outputs ?? []) : [];
    const auth = await run(kind === 'codex' ? codex : claude, kind === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json'], options);
    if (kind === 'codex') {
      if (!/Logged in using ChatGPT/i.test(auth.stdout + auth.stderr)) throw new Error('subscription authentication not verified');
    } else {
      const state = JSON.parse(auth.stdout);
      if (state.loggedIn !== true || state.authMethod !== 'claude.ai') throw new Error('subscription authentication not verified');
    }
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) throw Object.assign(new Error('timeout'), { code: 'AEE_TIMEOUT' });
    const execution = { ...options, timeoutMs: remaining, input: prompt };
    if (kind === 'codex') {
      let sandboxArgs = [], before, changed = null, since, runId = null;
      if (requested) {
        if (!probes.has(mission.id)) probes.set(mission.id, await sandboxPreflight({ run, codex, cwd, protect, options, mode: requested }));
        await workspaceGuard(cwd, { stateDir, sandboxed: { gitAtGate, mission: mission.id } });
        before = await workspaceState(cwd, { includeGit: !gitAtGate });
        // Fail-closed, exclusive quarantine: pending until this run is verified and accepted.
        runId = randomUUID();
        await quarantineWrite(stateDir, cwd, { status: 'pending', mission: mission.id, run: runId });
        sandboxArgs = ['-s', requested, ...SANDBOX_ARGS(requested).slice(2), ...probes.get(mission.id).lockdown, ...EXEC_ONLY, '-C', cwd];
        since = Date.now();
      }
      // Any failure from here on (exec, final message, checks, trace) records the quarantine as rejected.
      const reject = async error => {
        if (requested) {
          const current = await quarantineStatus(stateDir, cwd).catch(() => null);
          // Keep the detailed rejection (paths/profile violations); never overwrite another run.
          if (current?.status === 'pending' && current.run === runId) {
            await quarantineWrite(stateDir, cwd, { status: 'rejected', mission: mission.id, run: runId, reason: String(error?.message ?? error).slice(0, 300) }).catch(() => {});
          }
        }
        throw error;
      };
      try {
      await observedExit(retain, () => run(codex, ['exec', ...sandboxArgs, '--output-schema', schemaPath, '--output-last-message', outputPath, '-'], { ...execution, ...(requested ? { reap: true } : {}) }));
      if (requested) {
        const after = await workspaceState(cwd, { includeGit: !gitAtGate });
        changed = [...new Set([...after.keys(), ...before.keys()])].filter(name => before.get(name) !== after.get(name)).sort();
      }
      const { readFile } = await import('node:fs/promises');
      // Plain `codex exec` emits no session identifier; `--json` would, but is not used (see README).
      let finalMessage;
      try { finalMessage = await readFile(outputPath, 'utf8'); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // Exit 0 without a final message is a malformed result, retained and rejected precisely.
        await retain({ exitCode: 0, finalMessage: '', providerSession: null });
        throw invalid('final message missing');
      }
      await retain({ exitCode: 0, finalMessage, providerSession: null });
      // The exit is recorded first; then only declared outputs may have changed in the workspace and the
      // reported evidence must have been produced (changed) by this run.
      if (changed) {
        const undeclared = changed.filter(name => !mission.outputs.includes(name));
        if (undeclared.length) {
          await quarantineWrite(stateDir, cwd, { status: 'rejected', mission: mission.id, run: runId, reason: 'undeclared changes', undeclared: undeclared.slice(0, 50) });
          throw invalid(`undeclared workspace changes by the sandboxed mission: ${undeclared.slice(0, 10).join(', ')}; workspace quarantined until the owner inspects it and releases it (aee workflow release)`);
        }
        // The real session trace must show the same restrictive session (incl. no exec-policy rules).
        const trace = await sessionTrace({ cwd, since, env });
        const traced = declarationViolations(traceDeclarations(trace), { writable: probes.get(mission.id).writable, cwd: await realPathOf(cwd), trace: true });
        if (traced.length) {
          await quarantineWrite(stateDir, cwd, { status: 'rejected', mission: mission.id, run: runId, reason: 'session profile', violations: traced });
          throw invalid(`real session differs from the authorized profile: ${traced.join(', ')}; workspace quarantined`);
        }
      }
      let parsed;
      try { parsed = JSON.parse(finalMessage); } catch { throw unparsable(); }
      if (changed && Array.isArray(parsed?.evidence) && parsed.evidence.some(name => !changed.includes(name))) {
        throw invalid('declared evidence was not produced by this run');
      }
      // Only a verified, accepted sandboxed run clears its own pending quarantine and binds the trust set.
      if (changed && !await quarantineClear(stateDir, cwd, { event: 'accepted', mission: mission.id, run: runId, binding: { trustSet: await trustSet(cwd), mission: mission.id } })) throw invalid('acceptance no longer owns the pending quarantine');
      return parsed;
      } catch (error) { return reject(error); }
    }
    const result = await observedExit(retain, () => run(claude, ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(mission ? missionResultSchema(mission) : resultSchema), ...permissions], execution));
    let envelope;
    try { envelope = JSON.parse(result.stdout); } catch { await retain({ exitCode: 0, finalMessage: result.stdout, providerSession: null }); throw unparsable(); }
    await retain({ exitCode: 0, providerSession: sessionRef('claude-json-session_id', envelope?.session_id),
      finalMessage: JSON.stringify({ subtype: envelope?.subtype ?? null, is_error: envelope?.is_error ?? null, result: envelope?.result ?? null, structured_output: envelope?.structured_output ?? null }) });
    if (envelope.is_error || envelope.subtype !== 'success') throw new Error('Claude execution failed');
    return envelope.structured_output;
  };
  // Journaled execution identity: the declared mode, its owner authorization and the native probe
  // (only for an owner-authorized run; other native runs keep their historical journal shape).
  if (authorizedSandbox !== undefined) adapter.identity = async ({ mission, cwd, signal, timeoutMs }) => {
    const requested = mission?.executionConfig?.sandbox;
    if (!requested) return { backend: 'native', adapter: kind, sandbox: 'native-settings' };
    if (kind !== 'codex' || requested !== authorizedSandbox) throw new Error(`mission permission "${requested}" is not authorized by the owner for this run; nothing launched`);
    if (!stateDir) throw new Error('sandboxed mission without a quarantine state directory; nothing launched');
    await workspaceGuard(cwd, { stateDir, sandboxed: { gitAtGate, mission: mission.id } });
    if (!probes.has(mission.id)) probes.set(mission.id, await sandboxPreflight({ run, codex, cwd, protect, options: { cwd, signal, timeoutMs }, mode: requested }));
    return { backend: 'native', adapter: kind, sandbox: requested, authorization: 'owner-cli', probe: probes.get(mission.id) };
  };
  return adapter;
}

export function nativeAdapter(kind, options = {}) {
  if (options.authorizedSandbox === undefined) return nativeTransportAdapter(kind, options);
  if (options.publicationAuthorization !== undefined && (typeof options.publicationAuthorization !== 'string' || !path.isAbsolute(options.publicationAuthorization)))
    throw new Error('publication authorization must be an absolute owner-selected path; nothing launched');
  // Validate transport authorization synchronously, including executable identity.
  nativeTransportAdapter(kind, options);
  if (options.viewGeneration !== null && (typeof options.viewGeneration !== 'string' || !/^[a-f0-9]{40}$/.test(options.viewGeneration)))
    throw new Error('isolated adapter requires explicit viewGeneration: null for an empty store or a protected generation object');
  const prepared = new Map(), publications = new Map();
  // Parent pinned to the run's data view (its inputs come from that generation); advanced only by this
  // run's own publications. A generation published by anyone else since the view was built refuses.
  let pinned = options.viewGeneration;
  const assertPinned = oid => {
    if (oid !== pinned) throw new Error('protected generation changed since this run built its data view; nothing launched; rerun the plan');
  };
  const setup = async ({ mission, cwd, inputRoot = cwd, signal, timeoutMs }) => {
    if (!mission?.executionConfig?.sandbox) return null;
    if (!options.isolationRoot || !options.receiptRoot || !options.generationRoot || !options.gitPath) throw new Error('isolated sandbox requires protected isolation, receipt and generation roots and trusted Git; nothing launched');
    const project = options.realProject ?? cwd;
    await workspaceGuard(project, { stateDir: options.stateDir });
    const projectTrust = await trustSet(project);
    const projectKey = await projectGenerationKey(project, { stateDir: options.stateDir });
    const parent = await readGeneration({ repo: options.generationRoot, gitPath: options.gitPath, env: options.env, projectKey, signal, timeoutMs });
    assertPinned(parent?.oid ?? null);
    const unit = await prepareIsolation({ root: inputRoot, mission, isolationRoot: options.isolationRoot,
      receiptRoot: options.receiptRoot, protect: [...(options.protect ?? []), project, options.generationRoot],
      projectKey, parentGeneration: parent?.oid ?? null,
      ordinaryOutputs: mission.executionConfig.promotion?.ordinaryOutputs ?? options.ordinaryOutputs ?? [] });
    // INT-09Z-B2 (Z-41): an unusable publication authorization refuses before the native session runs.
    if (options.publicationAuthorization !== undefined) await assertPublicationAuthorization(options.publicationAuthorization, await writableRoots(unit.cwd));
    const transport = nativeTransportAdapter(kind, { ...options, gitAtGate: false,
      protect: [...(options.protect ?? []), project, inputRoot, options.receiptRoot, options.generationRoot] });
    const row = { unit, transport, project, projectTrust, projectKey, parent: parent?.oid ?? null, inputRoot };
    prepared.set(mission.id, row);
    return row;
  };
  const adapter = async context => {
    const { mission, cwd, signal, timeoutMs } = context;
    if (!mission?.executionConfig?.sandbox) return nativeTransportAdapter(kind, options)(context);
    const row = prepared.get(mission.id) ?? await setup(context);
    const { unit, transport, project, projectTrust, projectKey, parent, inputRoot } = row;
    const assertProjectTrust = async () => {
      if (await trustSet(project) !== projectTrust) throw new Error('project trust set changed during isolated execution');
    };
    prepared.delete(mission.id);
    assertPinned(parent);
    await workspaceGuard(project, { stateDir: options.stateDir });
    await assertProjectTrust();
    await unit.verifyInputs();
    const run = randomUUID();
    await quarantineWrite(options.stateDir, project, { status: 'pending', mission: mission.id, run, receiptDir: unit.receiptDir, parent });
    try {
      const result = await transport({ ...context, cwd: unit.cwd });
      if (context.verifyPublication !== undefined && (typeof context.executionKey !== 'string' || !/^[a-f0-9]{64}$/.test(context.executionKey))) throw new Error('runner publication guard lacks execution binding');
      const receipt = await unit.receive(result, { executionKey: context.executionKey });
      // The runner binds dependencies and the whole mission contract in addition to this
      // isolation unit's input files. Refuse that drift before advancing the protected ref.
      if (context.verifyPublication !== undefined) {
        if (typeof context.verifyPublication !== 'function') throw new Error('invalid runner publication guard');
        const evidence = result.evidence.map(file => {
          const item = receipt.manifest.outputs.find(output => output.path === file);
          return { path: file, sha256: item?.sha256 };
        });
        await context.verifyPublication({ result, evidence });
      }
      await assertProjectTrust();
      const published = await publishGeneration({ repo: options.generationRoot, receipt, expectedOid: parent,
        gitPath: options.gitPath, env: options.env, projectKey, signal, timeoutMs,
        authorizationFile: options.publicationAuthorization, sandboxRoots: await writableRoots(unit.cwd) });
      // This is a private data view, never the owner's checkout and never a privileged process cwd.
      if (inputRoot !== project) for (const output of receipt.manifest.outputs) {
        const received = await captureRegularFile(receipt.receiptDir, output.blob);
        if (received.sha256 !== output.sha256) throw new Error('protected receipt changed after publication');
        await mkdir(path.dirname(path.join(inputRoot, output.path)), { recursive: true, mode: 0o700 });
        await writeFile(path.join(inputRoot, output.path), received.bytes, { mode: output.mode ?? 0o600 });
      }
      pinned = published.oid;
      await assertProjectTrust();
      publications.set(mission.id, { oid: published.oid, manifestSha256: published.manifestSha256,
        receiptSha256: receipt.manifestSha256, projectKey });
      if (!await quarantineClear(options.stateDir, project, { event: 'accepted', mission: mission.id, run,
        binding: { kind: 'isolated-generation', projectKey, generation: published.oid, receiptSha256: receipt.manifestSha256, trustSet: projectTrust } })) throw new Error('publication no longer owns its pending quarantine');
      return result;
    } catch (error) {
      const current = await quarantineStatus(options.stateDir, project);
      if (current?.run === run && current.status === 'pending') await quarantineWrite(options.stateDir, project, {
        status: 'rejected', mission: mission.id, run, receiptDir: unit.receiptDir, parent,
        reason: String(error.message).slice(0, 300) });
      throw error;
    }
  };
  adapter.identity = async context => {
    if (!context.mission?.executionConfig?.sandbox) return { backend: 'native', adapter: kind, sandbox: 'native-settings' };
    const row = await setup(context);
    const { probe, ...identity } = await row.transport.identity({ ...context, cwd: row.unit.cwd });
    // Mission-key identity: every check above ran for this run, but per-run paths (private copy, data
    // view, protected roots) and the parent generation are excluded so a verified journaled result is
    // reused on resume. Its evidence must still match the data view built from the current generation,
    // and its inputs are fingerprinted from that view, so a changed generation still re-runs it.
    // Exact per-run probe retained privately for inspection, outside the sandbox. Its paths
    // deliberately stay out of the stable execution identity so valid resume keys stay reusable.
    await writeFile(path.join(row.unit.receiptDir, 'sandbox-probe.json'), canonical(probe) + '\n', { flag: 'wx', mode: 0o600 });
    const { profile, cliVersion, session, lockdown, workspace, home, network, slashTmp, tmpdir } = probe;
    return { ...identity, isolation: 'private-copy', projectKey: row.projectKey,
      probe: { profile, cliVersion, session, lockdown, workspace, home, network, slashTmp, tmpdir, protected: 'denied' } };
  };
  adapter.publication = id => publications.get(id) ?? null;
  adapter.verifyPublication = async ({ mission, key, publication, evidence, cwd, signal, timeoutMs }) => {
    if (!mission?.executionConfig?.sandbox) return;
    if (!publication || publication.projectKey !== await projectGenerationKey(options.realProject ?? cwd, { stateDir: options.stateDir })) throw new Error('publication does not bind this project');
    const g = await readGeneration({ repo: options.generationRoot, oid: publication.oid, gitPath: options.gitPath,
      env: options.env, projectKey: publication.projectKey, signal, timeoutMs });
    if (!g || typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || g.manifest.receipt.executionKey !== key ||
        g.manifestSha256 !== publication.manifestSha256 || g.manifest.receipt.manifestSha256 !== publication.receiptSha256 ||
        g.manifest.receipt.mission !== createHash('sha256').update(canonical(mission)).digest('hex') ||
        evidence.some(e => g.files.find(f => f.path === e.path)?.sha256 !== e.sha256)) throw new Error('publication generation, mission, receipt or output binding changed');
  };
  return adapter;
}
