#!/usr/bin/env node
// Claude Code quota status line configuration entry (INT-09E.3.2), routed from `python3 aee claude-quota`
// and used for the interactive `aee quota statusline configure` menu. Implementation:
// core/services/statusline.mjs. Arguments are the facade's normalized form.
import { runStatusline } from '../core/services/statusline.mjs';

const major = Number(process.versions.node.split('.')[0]);
if (!Number.isInteger(major) || major < 22) {
  process.stderr.write(`ERROR: Node.js 22+ is required (found ${process.versions.node})\n`);
  process.exitCode = 1;
} else {
  const { code, stdout, stderr } = runStatusline(process.argv.slice(2));
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = code;
}
