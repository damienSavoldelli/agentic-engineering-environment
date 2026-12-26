import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, realpath, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { runEffectWorkflow } from '../orchestration/effect/workflow.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';
import { openSessionLifecycle } from '../core/session-lifecycle.mjs';
import { opaque, summarizeJournal, summarizeLifecycle } from '../observability/metrics.mjs';
import { claimEngine } from '../core/engine-ownership.mjs';

const sdkRoot = process.env.AEE_EFFECT_SDK_ROOT;
const optional = { skip: !sdkRoot && 'set AEE_EFFECT_SDK_ROOT to an existing qualified installation' };
const plan = () => ({ concurrency: 1, deadlineMs: 15000, timeoutMs: 10000,
  missions: [{ id: 'synthetic', adapter: 'codex', prompt: 'Synthetic local activity only',
    acceptance: ['Receipt'], dependsOn: [], inputs: [], outputs: ['receipt.txt'] }] });
async function temporary(t) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), 'aee-effect-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}
const receipt = async ({ mission, cwd }) => {
  await writeFile(path.join(cwd, 'receipt.txt'), 'synthetic effect');
  return { status: 'completed', summary: 'Synthetic receipt', evidence: mission.outputs };
};
const ledger = cwd => openSessionLifecycle(path.join(cwd, '.orchestration/lifecycle'));
const identity = cwd => opaque(JSON.stringify({ cwd, id: 'synthetic' }));
async function database(cwd) {
  const directory = path.join(cwd, '.orchestration');
  return path.join(directory, (await readdir(directory)).find(name => name.endsWith('.sqlite')));
}
async function reconcile(cwd, state, observe = async () => {}) {
  const store = await ledger(cwd);
  try {
    const row = store.get(identity(cwd));
    await store.reconcile(row.executionId, async current => {
      await observe(current);
      return { executionId: current.executionId, providerSessionId: current.providerSessionId, state };
    });
  } finally { await store.close(); }
}

test('Effect rejects unsupported contracts and missing dependencies without invoking activity', async t => {
  const cwd = await temporary(t);
  const activity = () => assert.fail('must not execute');
  for (const change of [p => { p.missions[0].executionBackend = 'paseo'; },
    p => { p.missions[0].model = 'forbidden'; }, p => { p.concurrency = 2; }]) {
    const p = plan(); change(p);
    await assert.rejects(runEffectWorkflow(p, { cwd, activity }), /synthetic|contract|one mission/);
  }
  await assert.rejects(runEffectWorkflow(plan(), { cwd, activity, sdkRoot: path.join(cwd, 'absent') }), /Cannot find module/);
  const bad = path.join(cwd, 'bad/node_modules/effect');
  await mkdir(bad, { recursive: true });
  await writeFile(path.join(bad, 'package.json'), JSON.stringify({ name: 'effect', version: '4.2.1' }));
  await assert.rejects(runEffectWorkflow(plan(), { cwd, activity, sdkRoot: path.join(cwd, 'bad') }), /4.2.2 required/);
});

test('engine claims preserve legacy ownership and reject corrupt ownership records', async t => {
  const cwd = await temporary(t);
  await writeFile(path.join(cwd, 'journal.jsonl'), '');
  await assert.rejects(claimEngine(cwd, 'effect'), /legacy journal/);
  await claimEngine(cwd, 'programmatic');
  await claimEngine(cwd, 'programmatic');
  await assert.rejects(claimEngine(cwd, 'effect'), /ownership mismatch/);
  await writeFile(path.join(cwd, 'engine.json'), '{');
  await assert.rejects(claimEngine(cwd, 'programmatic'), SyntaxError);
});

test('SQLite completion survives a fresh process and telemetry preserves unavailable usage', optional, async t => {
  const cwd = await temporary(t);
  assert.equal((await runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt })).status, 'completed');
  const moduleUrl = new URL('../orchestration/effect/workflow.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { runEffectWorkflow } from ${JSON.stringify(moduleUrl)};
    const report = await runEffectWorkflow(JSON.parse(process.env.TEST_PLAN), {
      cwd: process.env.TEST_CWD, sdkRoot: process.env.AEE_EFFECT_SDK_ROOT,
      activity: () => { throw new Error('must reuse durable result'); }
    });
    if (!report.reused) process.exitCode = 1;
  `], { env: { ...process.env, TEST_PLAN: JSON.stringify(plan()), TEST_CWD: cwd }, stdio: ['ignore', 'pipe', 'pipe'] });
  let diagnostics = ''; child.stderr.on('data', data => { diagnostics += data; });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, diagnostics);
  assert((await stat(await database(cwd))).size > 0);
  const metrics = await summarizeJournal(path.join(cwd, '.orchestration/metrics.jsonl'));
  assert(metrics.groups.some(g => g.events.reuse === 1));
  assert(metrics.groups.every(g => g.tokens.input.availability === 'unavailable'));
  assert.equal((await stat(path.join(cwd, '.orchestration'))).mode & 0o777, 0o700);
});

test('uncertain side effect blocks replay; exact reconciliation precedes an idempotent retry', optional, async t => {
  const cwd = await temporary(t);
  let submissions = 0;
  await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: async args => {
    submissions++;
    await receipt(args);
    throw new Error('synthetic response lost after side effect');
  } }), /response lost/);
  await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt }), /reconciliation/);
  await reconcile(cwd, 'unknown');
  await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt }), /reconciliation/);
  await reconcile(cwd, 'failed', async () => {
    assert.equal(await readFile(path.join(cwd, 'receipt.txt'), 'utf8'), 'synthetic effect');
  });
  const report = await runEffectWorkflow(plan(), { cwd, sdkRoot, activity: async ({ mission }) => {
    // The failed invocation has ended and its external receipt is reconciled.
    // Recover that receipt instead of repeating the external operation.
    assert.equal(await readFile(path.join(cwd, 'receipt.txt'), 'utf8'), 'synthetic effect');
    return { status: 'completed', summary: 'Reconciled existing receipt', evidence: mission.outputs };
  } });
  assert.equal(report.status, 'completed');
  assert.equal(submissions, 1);
  const history = await summarizeLifecycle(path.join(cwd, '.orchestration/lifecycle/sessions.jsonl'));
  assert.equal(history.groups.length, 2);
  assert(history.groups.some(g => g.operations.reconcile === 2));
});

test('tampered evidence and changed inputs fail closed or invalidate the durable key', optional, async t => {
  const cwd = await temporary(t), p = plan();
  await writeFile(path.join(cwd, 'input.txt'), 'first');
  p.missions[0].inputs = ['input.txt'];
  await runEffectWorkflow(p, { cwd, sdkRoot, activity: receipt });
  await writeFile(path.join(cwd, 'receipt.txt'), 'tampered');
  await assert.rejects(runEffectWorkflow(p, { cwd, sdkRoot, activity: () => assert.fail('no retry') }), /evidence/);
  await writeFile(path.join(cwd, 'input.txt'), 'second');
  assert.equal((await runEffectWorkflow(p, { cwd, sdkRoot, activity: receipt })).reused, false);
});

test('engine ownership prevents nesting or switching and leaves native execution independent', optional, async t => {
  const cwd = await temporary(t);
  await runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt });
  await assert.rejects(orchestrate(plan(), { cwd, adapters: { codex: () => assert.fail('no launch') } }), /ownership mismatch/);
  const native = await temporary(t);
  assert.equal((await orchestrate(plan(), { cwd: native, adapters: { codex: receipt } })).status, 'completed');
  await assert.rejects(runEffectWorkflow(plan(), { cwd: native, sdkRoot, activity: receipt }), /ownership mismatch/);
});

test('invalid results and cancellation remain uncertain without automatic activity retries', optional, async t => {
  for (const cancel of [false, true]) {
    const cwd = await temporary(t), controller = new AbortController();
    let calls = 0;
    await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, signal: controller.signal,
      activity: async () => { calls++; if (cancel) controller.abort(); return { status: 'completed' }; } }));
    assert.equal(calls, 1);
    await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt }), /reconciliation/);
  }
});

test('process death preserves state and blocks recovery until stopped execution and side effects are reconciled',
  { ...optional, timeout: 20000 }, async t => {
    const cwd = await temporary(t);
    const moduleUrl = new URL('../orchestration/effect/workflow.mjs', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { writeFile } from 'node:fs/promises';
      import path from 'node:path';
      import { runEffectWorkflow } from ${JSON.stringify(moduleUrl)};
      await runEffectWorkflow(JSON.parse(process.env.TEST_PLAN), {
        cwd: process.env.TEST_CWD, sdkRoot: process.env.AEE_EFFECT_SDK_ROOT,
        activity: async ({ cwd }) => {
          await writeFile(path.join(cwd, 'receipt.txt'), 'external synthetic receipt');
          process.stdout.write('side effect applied');
          await new Promise(() => {});
        }
      });
    `], { env: { ...process.env, TEST_PLAN: JSON.stringify(plan()), TEST_CWD: cwd }, stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
    const exited = once(child, 'exit');
    const ready = await Promise.race([once(child.stdout, 'data'), exited.then(() => { throw new Error('child exited before side effect'); })]);
    assert.match(String(ready[0]), /side effect applied/);
    // Both entry points share the same exclusive lock while the owner is live.
    await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt }), /locked/);
    child.kill('SIGKILL');
    await exited;
    assert((await stat(await database(cwd))).size > 0);
    await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt }), /locked/);
    // Manual stale-lock recovery is authorized only now that the child is dead.
    await rm(path.join(cwd, '.orchestration/lock'));
    await rm(path.join(cwd, '.orchestration/lifecycle/lock'));
    await assert.rejects(runEffectWorkflow(plan(), { cwd, sdkRoot, activity: receipt }), /reconciliation/);
    await reconcile(cwd, 'failed', async () => {
      assert.equal(await readFile(path.join(cwd, 'receipt.txt'), 'utf8'), 'external synthetic receipt');
    });
    const recovered = await runEffectWorkflow(plan(), { cwd, sdkRoot, activity: async ({ mission }) => ({
      status: 'completed', summary: 'Recovered reconciled external receipt', evidence: mission.outputs,
    }) });
    assert.equal(recovered.status, 'completed');
    assert.equal(await readFile(path.join(cwd, 'receipt.txt'), 'utf8'), 'external synthetic receipt');
  });
