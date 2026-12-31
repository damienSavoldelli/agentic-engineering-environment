#!/usr/bin/env node
// @ts-check
// Canonical AEE CLI entry (Node.js 22+). Legacy forms stay on the Python facade (`python3 aee`),
// which routes canonical-only domains here. No LLM, provider, network or configuration access.
import { createInterface } from 'node:readline';
import { RegistryError, loadRegistry } from './registry.mjs';
import { HANDLERS } from './handlers.mjs';
import { runCli } from './run.mjs';
import { EXIT, envelope, fail, redactText } from './result.mjs';

// Output consumer closure (INT-09D5): when a downstream reader closes stdout early (EPIPE, e.g. `| head`),
// further stdout writes are dropped instead of raising an unhandled error or stack trace. The result was
// not delivered, so a would-be success exits 1 (`failed`) with one stderr diagnostic; a non-zero result
// keeps its own exit code (interruption 130/143 included). A closed stderr is ignored silently.
// INT-09Z-B5 (Z-16): the cause of a lost stdout is remembered and reported once, at settlement, with the real code
// (consumer closure for EPIPE/destroyed streams, the write error otherwise); never two diagnostics.
const closed = { stdout: false, stderr: false };
const cause = { stdout: null };
const consumerClosed = code => code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED';
for (const [name, stream] of [['stdout', process.stdout], ['stderr', process.stderr]]) {
  stream.on('error', error => {
    closed[name] = true;
    if (name === 'stdout' && cause.stdout === null) cause.stdout = error?.code ?? 'unknown';
  });
}
const write = stream => text => {
  const name = stream === process.stdout ? 'stdout' : 'stderr';
  if (closed[name] || stream.destroyed) { closed[name] = true; return; }
  try { stream.write(text); } catch (error) {
    closed[name] = true;
    if (name === 'stdout' && cause.stdout === null) cause.stdout = error?.code ?? 'unknown';
    if (!consumerClosed(error?.code) && name !== 'stdout') throw error;
  }
};
// Resolves after pending stdout data is flushed (or the consumer is gone). Returns whether stdout was lost.
const flushStdout = () => new Promise(resolve => {
  if (closed.stdout || process.stdout.destroyed) return resolve(true);
  process.stdout.write('', error => { if (error && cause.stdout === null) cause.stdout = error.code ?? 'unknown'; resolve(Boolean(error) || closed.stdout); });
});
async function settleDelivery(code) {
  const lost = await flushStdout();
  if (!lost) return code;
  const code_ = cause.stdout ?? 'EPIPE';
  if (!closed.stderr) write(process.stderr)(consumerClosed(code_) ? 'aee: output not delivered: stdout was closed by its consumer (EPIPE)\n'
    : `aee: failed: output not delivered: stdout write error (${code_})\n`);
  return code === EXIT.success ? EXIT.failed : code;
}
const argv = process.argv.slice(2);
const major = Number(process.versions.node.split('.')[0]);

// TTY prompt that never blocks shutdown: Ctrl-C at the prompt is delivered as a real SIGINT (readline
// would otherwise only pause), and an abort (signal or deadline) closes the prompt as "not confirmed".
async function confirm(question, { signal } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  const onSigint = () => process.kill(process.pid, 'SIGINT');
  rl.on('SIGINT', onSigint);
  const onAbort = () => resolveAnswer(false);
  let resolveAnswer = () => {};
  try {
    return await new Promise(resolve => {
      resolveAnswer = resolve;
      if (signal?.aborted) return resolve(false);
      signal?.addEventListener('abort', onAbort, { once: true });
      rl.question(question, answer => resolve(answer.trim() === 'yes'));
    });
  } finally {
    signal?.removeEventListener('abort', onAbort);
    rl.off('SIGINT', onSigint);
    rl.close();
  }
}

function earlyFailure(code, message, exitCode) {
  const end = argv.indexOf('--');
  if ((end === -1 ? argv : argv.slice(0, end)).includes('--json')) write(process.stdout)(JSON.stringify(envelope(null, fail(code, message))) + '\n');
  write(process.stderr)(redactText(`aee: ${code}: ${message}\n`));
  process.exitCode = exitCode;
}

if (!Number.isInteger(major) || major < 22) {
  earlyFailure('unavailable', `Node.js 22+ is required (found ${process.versions.node})`, EXIT.unavailable);
  process.exitCode = await settleDelivery(Number(process.exitCode));  // INT-09Z-B8: same delivery rule as every path
} else {
  let registry = null;
  try {
    registry = loadRegistry({ handlers: HANDLERS });
  } catch (error) {
    if (error instanceof RegistryError) earlyFailure('conflict', error.message, EXIT.conflict);
    else earlyFailure('failed', `cannot load the CLI: ${error?.message ?? error}`, EXIT.failed);
    process.exitCode = await settleDelivery(Number(process.exitCode));  // INT-09Z-B8: same delivery rule as every path
  }
  if (registry) {
    // Every SIGINT/SIGTERM is forwarded (the second one forces immediate child termination); listeners
    // exist only while the command runs.
    const listeners = new Set();
    const onInt = () => listeners.forEach(l => l('SIGINT'));
    const onTerm = () => listeners.forEach(l => l('SIGTERM'));
    process.on('SIGINT', onInt);
    process.on('SIGTERM', onTerm);
    let forceExit = false;
    try {
      process.exitCode = await runCli(argv, {
        registry, handlers: HANDLERS, env: process.env, cwd: process.cwd(),
        onSignal: listener => { listeners.add(listener); return () => listeners.delete(listener); },
        // A handler that ignores cancellation is ended with the process after the single result is written.
        exitOnUnresolved: true, onSettled: outcome => { forceExit = outcome.forceExit; },
        io: { stdout: write(process.stdout), stderr: write(process.stderr), stdinIsTTY: process.stdin.isTTY === true, stderrIsTTY: process.stderr.isTTY === true, confirm },
      });
    } finally {
      process.off('SIGINT', onInt);
      process.off('SIGTERM', onTerm);
    }
    process.exitCode = await settleDelivery(Number(process.exitCode ?? 0));
    if (forceExit) {
      const code = process.exitCode;
      if (closed.stderr) process.exit(code);
      process.stderr.write('', () => process.exit(code));
    }
  }
}
