// INT-09Z-FIN-P1b: valid under `node --test` and when run directly (`node tests/state-root-direct.test.mjs`): in
// both cases a test file never resolves the user's default AEE state directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { quarantineRoot } from '../integrations/harnesses/trusted-exec.js';

test('a test file resolves the private test state root, never the default user state', () => {
  const root = quarantineRoot();
  if (process.env.AEE_STATE_DIR_EXPECTED_EXPLICIT) { assert.equal(root, process.env.AEE_STATE_DIR_EXPECTED_EXPLICIT); return; }
  const base = path.join(fileURLToPath(new URL('..', import.meta.url)), '.aee', 'test-state');
  assert.ok(root && (root === base || root.startsWith(base + path.sep) || process.env.AEE_STATE_DIR === root), String(root));
  assert.notEqual(root, path.join(os.homedir(), '.local', 'state', 'aee'));
});
