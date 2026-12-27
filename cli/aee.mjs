#!/usr/bin/env node
// @ts-check
// Canonical AEE CLI entry (Node.js 22+). Legacy forms stay on the Python facade (`python3 aee`),
// which routes canonical-only domains here. No LLM, provider, network or configuration access.
import { createInterface } from 'node:readline';
import { RegistryError, loadRegistry } from './registry.mjs';
import { HANDLERS } from './handlers.mjs';
import { runCli } from './run.mjs';
import { EXIT, envelope, fail, redactText } from './result.mjs';

const write = stream => text => { stream.write(text); };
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
  if ((end === -1 ? argv : argv.slice(0, end)).includes('--json')) process.stdout.write(JSON.stringify(envelope(null, fail(code, message))) + '\n');
  process.stderr.write(redactText(`aee: ${code}: ${message}\n`));
  process.exitCode = exitCode;
}

if (!Number.isInteger(major) || major < 22) {
  earlyFailure('unavailable', `Node.js 22+ is required (found ${process.versions.node})`, EXIT.unavailable);
} else {
  let registry = null;
  try {
    registry = loadRegistry({ handlers: HANDLERS });
  } catch (error) {
    if (error instanceof RegistryError) earlyFailure('conflict', error.message, EXIT.conflict);
    else earlyFailure('failed', `cannot load the CLI: ${error?.message ?? error}`, EXIT.failed);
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
    if (forceExit) {
      const code = process.exitCode;
      process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
    }
  }
}
