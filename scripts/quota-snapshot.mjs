#!/usr/bin/env node
// Prints one budget-gate quota snapshot on stdout for the runner's owner-selected `snapshotCommand`.
// Supported native interfaces only; failure exits non-zero so admission refuses. No identity is printed.
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fromCodexRateLimits, fromClaudeStatusline, manualSnapshot } from '../core/quota-snapshot.mjs';

const TIMEOUT_MS = 20000;
const USAGE = 'usage: quota-snapshot.mjs codex [--codex-bin ABSOLUTE_PATH] | claude-statusline --file STATUSLINE.json | manual --file SNAPSHOT.json';
let active;
// The runner's timeout or interruption terminates this process: never leave the app-server behind.
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { active?.kill('SIGKILL'); process.exit(1); });

// Codex app-server JSON-RPC over stdio: initialize, then the documented `account/rateLimits/read`.
function readCodex(bin) {
  return new Promise((resolve, reject) => {
    const child = active = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buffer = '', done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 1000).unref();
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('codex app-server did not answer in time')), TIMEOUT_MS);
    const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on('error', error => finish(new Error(`codex app-server unavailable: ${error.code ?? error.message}`)));
    child.on('exit', code => finish(new Error(`codex app-server exited (${code}) before answering`)));
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      buffer += chunk;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        let message;
        try { message = JSON.parse(line); } catch { return finish(new Error('codex app-server emitted invalid JSON')); }
        if ('method' in message) continue; // server notifications and requests are not our responses
        if (message.id === 1) {
          if (message.error) return finish(new Error('codex app-server initialization refused'));
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (message.id === 2) {
          if (message.error) return finish(new Error(`codex rate limits unavailable: ${message.error.message ?? 'error'}`));
          finish(null, { result: message.result, capturedAt: Date.now() });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'aee-quota-snapshot', version: '1' } } });
  });
}

async function main(args) {
  const [mode, flag, value, ...rest] = args;
  if (mode === 'codex' && (flag === undefined || (flag === '--codex-bin' && value && path.isAbsolute(value) && !rest.length))) {
    const { result, capturedAt } = await readCodex(value ?? 'codex');
    return fromCodexRateLimits(result, capturedAt);
  }
  // A saved status line document is as fresh as its last write, never the conversion time.
  if (mode === 'claude-statusline' && flag === '--file' && value && !rest.length) {
    const { mtimeMs } = await stat(value);
    return fromClaudeStatusline(JSON.parse(await readFile(value, 'utf8')), Math.floor(mtimeMs));
  }
  if (mode === 'manual' && flag === '--file' && value && !rest.length) return manualSnapshot(JSON.parse(await readFile(value, 'utf8')));
  throw new Error(USAGE);
}

try {
  process.stdout.write(`${JSON.stringify(await main(process.argv.slice(2)))}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
