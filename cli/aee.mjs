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

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  try {
    return await new Promise(resolve => rl.question(question, answer => resolve(answer.trim() === 'yes')));
  } finally {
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
    const controller = new AbortController();
    const onSignal = signal => controller.abort({ signal });
    const onInt = () => onSignal('SIGINT');
    const onTerm = () => onSignal('SIGTERM');
    process.on('SIGINT', onInt);
    process.on('SIGTERM', onTerm);
    try {
      process.exitCode = await runCli(argv, {
        registry, handlers: HANDLERS, env: process.env, cwd: process.cwd(), signal: controller.signal,
        io: { stdout: write(process.stdout), stderr: write(process.stderr), stdinIsTTY: process.stdin.isTTY === true, stderrIsTTY: process.stderr.isTTY === true, confirm },
      });
    } finally {
      process.off('SIGINT', onInt);
      process.off('SIGTERM', onTerm);
    }
  }
}
