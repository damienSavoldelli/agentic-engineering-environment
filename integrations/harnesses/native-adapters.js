import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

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
export function processRun(command, args, { cwd, input = '', signal, timeoutMs, env = process.env }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('interrupted'));
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let stdout = '', stderr = '', failure, killTimer;
    const kill = (sig) => {
      try { process.platform === 'win32' ? child.kill(sig) : process.kill(-child.pid, sig); } catch { /* Already exited. */ }
    };
    const stop = (reason) => {
      if (failure) return;
      failure = reason;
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
    child.once('error', error => { cleanup(); reject(error); });
    child.once('close', code => {
      if (failure) kill('SIGKILL');
      cleanup();
      if (failure) reject(Object.assign(new Error(failure), { code: failure === 'timeout' ? 'AEE_TIMEOUT' : 'AEE_EXECUTION_FAILED' }));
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

export function nativeAdapter(kind, { run = processRun } = {}) {
  if (!['codex', 'claude'].includes(kind)) throw new Error('unknown adapter');
  return async ({ prompt, cwd, signal, timeoutMs, schemaPath, outputPath, mission, retain = () => {} }) => {
    const forbidden = /^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY)$/;
    if (Object.entries(process.env).some(([key, value]) => value && forbidden.test(key))) {
      throw new Error('API credentials or provider overrides are forbidden; use native subscription login');
    }
    const permissions = kind === 'claude' ? claudePermissionArgs(mission?.outputs ?? []) : [];
    const started = Date.now();
    const options = { cwd, signal, timeoutMs };
    const auth = await run(kind, kind === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json'], options);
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
      await observedExit(retain, () => run('codex', ['exec', '--output-schema', schemaPath, '--output-last-message', outputPath, '-'], execution));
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
      try { return JSON.parse(finalMessage); } catch { throw unparsable(); }
    }
    const result = await observedExit(retain, () => run('claude', ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(mission ? missionResultSchema(mission) : resultSchema), ...permissions], execution));
    let envelope;
    try { envelope = JSON.parse(result.stdout); } catch { await retain({ exitCode: 0, finalMessage: result.stdout, providerSession: null }); throw unparsable(); }
    await retain({ exitCode: 0, providerSession: sessionRef('claude-json-session_id', envelope?.session_id),
      finalMessage: JSON.stringify({ subtype: envelope?.subtype ?? null, is_error: envelope?.is_error ?? null, result: envelope?.result ?? null, structured_output: envelope?.structured_output ?? null }) });
    if (envelope.is_error || envelope.subtype !== 'success') throw new Error('Claude execution failed');
    return envelope.structured_output;
  };
}
