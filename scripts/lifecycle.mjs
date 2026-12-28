#!/usr/bin/env node
// Lifecycle entry (INT-09E.3): `install|update|validate|status|config|uninstall|rollback`, routed from the
// Python compatibility facade (`python3 aee ...`). Implementation: core/services/lifecycle.mjs.
import { runLifecycle } from '../core/services/lifecycle.mjs';

const major = Number(process.versions.node.split('.')[0]);
if (!Number.isInteger(major) || major < 22) {
  process.stderr.write(`ERROR: Node.js 22+ is required (found ${process.versions.node})\n`);
  process.exitCode = 1;
} else {
  const { code, stdout, stderr } = runLifecycle(process.argv.slice(2));
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = code;
}
