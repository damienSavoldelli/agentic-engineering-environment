// INT-09D2.1B: dispatcher deadline aborts are journaled as 'deadline' by the programmatic orchestrator.
// In-process synthetic adapters only (no subprocess, provider or LLM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';

test('D2.1B deadline journal mapping: dispatcher deadline recorded as "deadline", signal and timeout unchanged', async t => {
  const mission = id => ({ id, adapter: 'codex', prompt: 'Synthetic only', acceptance: [`${id} receipt`], dependsOn: [], inputs: [], outputs: [`${id}.md`] });
  const plan = { concurrency: 1, deadlineMs: 10000, timeoutMs: 5000, missions: [mission('deliver')] };
  // Handles an abort that lands before the adapter is invoked (otherwise the promise could never settle under load).
  const slow = async ({ signal }) => new Promise((_resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const run = async reason => {
    const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-d21-')));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const controller = new AbortController();
    setTimeout(() => controller.abort(reason), 50);
    const report = await orchestrate(plan, { cwd, signal: controller.signal, adapters: { codex: slow } });
    const closure = JSON.parse(await readFile(report.closure.record, 'utf8'));
    return { report, closure };
  };
  let { report, closure } = await run({ reason: 'deadline' });
  assert.deepEqual([report.status, report.stopReason, closure.run.stopReason], ['interrupted', 'deadline', 'deadline']);
  ({ report, closure } = await run({ reason: 'signal', signal: 'SIGINT' }));
  assert.deepEqual([report.stopReason, closure.run.stopReason], ['interrupted', 'cancel-requested']);
  assert.notEqual(closure.status, 'closed');
});
