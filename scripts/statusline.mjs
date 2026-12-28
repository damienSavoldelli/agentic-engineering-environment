#!/usr/bin/env node
// Claude Code quota status line configuration entry (INT-09E.3.2), routed from `python3 aee claude-quota`
// and used for the interactive `aee quota statusline configure` menu. Implementation:
// core/services/statusline.mjs. Arguments are the facade's normalized form.
//
// Interruption (INT-09E.3.2-R1): a writing step is synchronous; SIGINT/SIGTERM received during it are deferred
// until it completes (never a cut between the state and settings writes), then reported as exit 130/143.
// Menu prompts write nothing and stay interruptible immediately (default signal behaviour).
import { runStatusline } from '../core/services/statusline.mjs';
import { deferSignals } from '../core/services/signals.mjs';

const major = Number(process.versions.node.split('.')[0]);
if (!Number.isInteger(major) || major < 22) {
  process.stderr.write(`ERROR: Node.js 22+ is required (found ${process.versions.node})\n`);
  process.exitCode = 1;
} else {
  const argv = process.argv.slice(2);
  const interactive = argv.includes('--interactive') || argv.includes('configure');
  const signals = deferSignals({ now: !interactive });
  const { code, stdout, stderr } = runStatusline(argv, { guard: signals.arm });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = await signals.settle(code);
}
