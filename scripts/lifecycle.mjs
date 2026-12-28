#!/usr/bin/env node
// Lifecycle entry (INT-09E.3): `install|update|validate|status|config|uninstall|rollback`, routed from the
// Python compatibility facade (`python3 aee ...`). Implementation: core/services/lifecycle.mjs.
//
// Interruption (INT-09E.3.2-R1): the lifecycle is synchronous; SIGINT/SIGTERM received during the transaction
// (snapshot, writes, manifest, rollback pointer) are deferred until it completes, then reported as exit 130/143.
// Interactive selection prompts (`--interactive`) write nothing and stay interruptible until the write starts.
import { runLifecycle } from '../core/services/lifecycle.mjs';
import { deferSignals } from '../core/services/signals.mjs';

const major = Number(process.versions.node.split('.')[0]);
if (!Number.isInteger(major) || major < 22) {
  process.stderr.write(`ERROR: Node.js 22+ is required (found ${process.versions.node})\n`);
  process.exitCode = 1;
} else {
  const argv = process.argv.slice(2);
  const signals = deferSignals({ now: !argv.includes('--interactive') });
  const { code, stdout, stderr } = runLifecycle(argv, { guard: signals.arm });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = await signals.settle(code);
}
