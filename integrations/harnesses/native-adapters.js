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
      else if (code !== 0) reject(new Error(`CLI exited with code ${code}`));
      else resolve({ stdout, stderr });
    });
  });
}

export function nativeAdapter(kind, { run = processRun } = {}) {
  if (!['codex', 'claude'].includes(kind)) throw new Error('unknown adapter');
  return async ({ prompt, cwd, signal, timeoutMs, schemaPath, outputPath }) => {
    const forbidden = /^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY)$/;
    if (Object.entries(process.env).some(([key, value]) => value && forbidden.test(key))) {
      throw new Error('API credentials or provider overrides are forbidden; use native subscription login');
    }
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
      await run('codex', ['exec', '--output-schema', schemaPath, '--output-last-message', outputPath, '-'], execution);
      const { readFile } = await import('node:fs/promises');
      return JSON.parse(await readFile(outputPath, 'utf8'));
    }
    const result = await run('claude', ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(resultSchema)], execution);
    const envelope = JSON.parse(result.stdout);
    if (envelope.is_error || envelope.subtype !== 'success') throw new Error('Claude execution failed');
    return envelope.structured_output;
  };
}
