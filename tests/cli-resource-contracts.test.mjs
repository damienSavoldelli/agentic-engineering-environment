// D2.2 shared contracts. Synthetic isolated service doubles; no C/D operational claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRegistry, loadRegistry, RegistryError } from '../cli/registry.mjs';
import { parseArgv } from '../cli/parse.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { ok } from '../cli/result.mjs';
import { authorizeResourcePlan, createRecoveryHandler, snapshotUnpinInput } from '../cli/resource-contracts.mjs';

const RAW = JSON.parse(readFileSync(new URL('../cli/registry.json', import.meta.url), 'utf8'));
const ID = 'abcdef-1234abcd';
const OTHER = 'abcdef-5678abcd';
const EXPECTED = 'a'.repeat(64);
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

function fixture({ gate = 'confirmation', outcomes = ['revert', 'accept'], status = 'ready', errors = [], drift = false, change = {} } = {}) {
  const raw = structuredClone(RAW);
  const calls = [];
  const service = {
    planRecovery(input) { calls.push(['plan', input]); return { status, gate, state: 'recovery-required', files: [], outcomes, transaction: input.transaction, precondition: EXPECTED, errors, ...change }; },
    applyRecovery(input) {
      calls.push(['apply', input]);
      if (drift || input.expected !== EXPECTED) return { status: 'refused', errors: [{ code: 'stale-plan', message: 'State changed' }] };
      return { status: 'recovered', transaction: input.transaction, outcome: input.outcome, recoveryTransaction: OTHER, errors: [] };
    },
  };
  const handlers = { ...HANDLERS, 'project.recover': createRecoveryHandler(service),
    'config.snapshots.unpin': { run(request, context) {
      const input = snapshotUnpinInput(request, context);
      calls.push([context.dryRun ? 'preview-unpin' : 'unpin', input, context]);
      return ok({ kind: 'test.unpin', version: 1, dryRun: context.dryRun });
    } },
    'config.rollback': { async run(request, context) {
      const plan = { status: 'ready', gate, precondition: EXPECTED };
      const flags = await authorizeResourcePlan(request, context, plan);
      calls.push([context.dryRun ? 'preview-rollback' : 'rollback', flags]);
      return ok({ kind: 'test.rollback', version: 1 });
    } },
  };
  for (const c of raw.commands) if (['project.recover', 'config.snapshots.unpin', 'config.rollback'].includes(c.handler)) c.availability = 'implemented';
  return { registry: validateRegistry(raw, { handlers }), handlers, calls };
}

async function run(argv, f, tty = false, json = true) {
  let stdout = '', stderr = '', prompts = 0;
  const code = await runCli([...(json ? ['--json'] : []), ...argv], { ...f, cwd: ROOT,
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: tty, stderrIsTTY: tty,
      confirm: async () => { prompts++; return true; } } });
  return { code, result: json ? JSON.parse(stdout) : stdout, stderr, prompts };
}
const recovery = (...options) => ['project', 'recover', '--transaction', ID, '--action', 'revert', ...options];

test('D2.2 grammar requires exact transaction, action and rollback snapshot; no wildcard or implicit scope', () => {
  const registry = loadRegistry({ handlers: HANDLERS });
  const valid = [recovery(), ['project', 'recover', '--transaction', ID, '--action', 'accept'], ['config', 'rollback', '--to', ID], ['config', 'snapshots', 'unpin', ID]];
  for (const argv of valid) assert.equal(parseArgv(argv, registry).kind, 'command');
  for (const argv of [
    ['project', 'recover'], ['project', 'recover', '--transaction', ID], ['project', 'recover', '--action', 'revert'],
    ['project', 'recover', '--transaction', ID, '--action', 'guess'], [...recovery(), '--action', 'accept'],
    ['project', 'recover', ID, '--action', 'revert'], ['config', 'rollback'],
    ...['*', '../snapshot', 'a?b', 'a/b', '[id]', ''].map(id => ['config', 'snapshots', 'unpin', id]),
    ['config', 'snapshots', 'unpin', ID, OTHER], ['config', 'snapshots', 'unpin', ID, '--harness', 'codex'],
    [...recovery(), '--scope', 'effective'],
  ]) assert.throws(() => parseArgv(argv, registry), undefined, argv.join(' '));
});

test('D2.2 registry refuses ambiguous ownership, missing identity, missing scope and native protection weakening', () => {
  const mutate = changes => {
    const raw = structuredClone(RAW);
    changes(raw.commands.find(c => c.handler === 'config.snapshots.unpin'), raw);
    assert.throws(() => validateRegistry(raw), RegistryError);
  };
  for (const apply of [
    c => { c.target.ownership = 'unknown'; }, c => { delete c.target.resource; }, c => { delete c.target.scope; },
    c => { c.target.scope = '*'; }, c => { c.target.resource.argument = 'missing'; },
    c => { c.target.resource.option = 'transaction'; }, c => { c.target.resource.kind = '*'; },
    c => { c.arguments[0].required = false; }, c => { c.arguments[0].type = 'string'; },
    c => { c.target.ownership = 'native'; }, c => { c.target.require = 'harness'; },
  ]) mutate(apply);
  const raw = structuredClone(RAW);
  delete raw.commands.find(c => c.handler === 'harness.install').target;
  assert.throws(() => validateRegistry(raw), /consent requires explicit harness, scope and root rule/);
});

test('D2.2 exact AEE snapshot consent: confirmation, dry-run, identity and cross-project reuse', async () => {
  for (const [options, code, call] of [[[], 3, null], [['--yes'], 0, 'unpin'], [['--dry-run'], 0, 'preview-unpin'], [['--dry-run', '--yes'], 0, 'preview-unpin']]) {
    const f = fixture();
    const r = await run(['config', 'snapshots', 'unpin', ID, ...options], f, true);
    assert.equal(r.code, code);
    assert.equal(r.prompts, 0, 'consent cannot be supplied by a prompt');
    if (!call) { assert.equal(f.calls.length, 0); continue; }
    const [name, input, context] = f.calls[0];
    assert.equal(name, call);
    assert.equal(input.transaction, ID);
    assert.equal(context.gate.target.ownership, 'aee');
    assert.equal(context.gate.target.resource.id, ID);
    assert.ok(Object.isFrozen(context.gate.target.resource));
    assert.equal(input.consent !== undefined, call === 'unpin');
    assert.throws(() => snapshotUnpinInput({ arguments: { id: OTHER } }, context), /exact protected resource/);
    assert.throws(() => snapshotUnpinInput({ arguments: { id: ID } }, { ...context, cwd: '/another-project' }), /exact protected resource/);
  }
});

test('D2.2 recovery action × ownership × scope × confirmation × dry-run matrix', async () => {
  for (const gate of ['confirmation', 'consent']) for (const action of ['revert', 'accept']) {
    for (const [extra, expected] of [
      [[], 3], [['--yes'], gate === 'consent' ? 2 : 0], [['--dry-run'], gate === 'consent' ? 2 : 0],
      [['--harness', 'claude-code', '--yes'], 2], [['--scope', 'project', '--yes'], 2],
      [['--harness', 'claude-code', '--scope', 'project'], 3],
      [['--harness', 'claude-code', '--scope', 'project', '--yes'], gate === 'consent' ? 0 : 4],
      [['--harness', 'claude-code', '--scope', 'project', '--dry-run', '--yes'], gate === 'consent' ? 0 : 4],
      [['--harness', 'codex', '--scope', 'project', '--yes'], gate === 'consent' ? 3 : 4],
      [['--harness', 'claude-code', '--scope', 'local', '--yes'], gate === 'consent' ? 3 : 4],
      [['--harness', 'codex', '--harness', 'claude-code', '--scope', 'project', '--yes'], 2],
      [['--harness', 'claude-code', '--scope', 'global', '--yes'], 2],
    ]) {
      const f = fixture({ gate });
      const r = await run(['project', 'recover', '--transaction', ID, '--action', action, ...extra], f);
      assert.equal(r.code, expected, JSON.stringify({ gate, action, extra, result: r.result }));
      const apply = f.calls.find(c => c[0] === 'apply');
      const shouldApply = expected === 0 && !extra.includes('--dry-run');
      assert.equal(Boolean(apply), shouldApply);
      if (apply) {
        assert.equal(apply[1].expected, EXPECTED);
        assert.equal(apply[1].outcome, action);
        assert.equal(apply[1].consent !== undefined, gate === 'consent');
      }
    }
  }
});

test('D2.2 a real confirmation prompt authorizes AEE recovery but never supplies native consent', async () => {
  const local = fixture();
  const permitted = await run(recovery(), local, true, false);
  assert.equal(permitted.code, 0);
  assert.equal(permitted.prompts, 1);
  const native = fixture({ gate: 'consent' });
  const refused = await run(recovery(), native, true, false);
  assert.equal(refused.code, 2);
  assert.equal(refused.prompts, 1);
  assert.equal(native.calls.some(c => c[0] === 'apply'), false);
});

test('D2.2 uncertain plans, unsupported actions, expected-state mismatch and apply-time drift fail closed', async () => {
  const cases = [
    [{ status: 'refused', errors: [{ code: 'drifted' }] }, [], 4, false],
    [{ status: 'recovery-required' }, [], 3, false], [{ gate: 'unknown' }, [], 3, false],
    [{ change: { precondition: undefined } }, [], 3, false],
    [{ change: { transaction: OTHER } }, [], 3, false],
    [{ change: { state: 'unknown' } }, [], 3, false], [{ change: { files: undefined } }, [], 3, false],
    [{ outcomes: ['accept'] }, [], 3, false],
    [{}, ['--expected', 'b'.repeat(64)], 4, false],
    [{ drift: true }, [], 4, true],
  ];
  for (const [settings, extra, code, applied] of cases) {
    const f = fixture(settings);
    const r = await run(recovery('--yes', ...extra), f);
    assert.equal(r.code, code, JSON.stringify(r.result));
    assert.equal(f.calls.some(c => c[0] === 'apply'), applied);
  }
  const f = fixture();
  assert.equal((await run(recovery('--yes', '--expected', EXPECTED), f)).code, 0);
});

test('D2.2 native rollback requires harness AND scope, including dry-run; AEE rollback stays confirmation', async () => {
  for (const [gate, extra, code] of [
    ['confirmation', ['--yes'], 0], ['confirmation', ['--dry-run'], 0],
    ['consent', ['--yes'], 2], ['consent', ['--dry-run'], 2],
    ['consent', ['--harness', 'claude-code', '--yes'], 2], ['consent', ['--scope', 'project', '--yes'], 2],
    ['consent', ['--harness', 'claude-code', '--scope', 'project', '--yes'], 0],
    ['consent', ['--harness', 'claude-code', '--scope', 'project', '--dry-run', '--yes'], 0],
    ['consent', ['--harness', 'claude-code', '--scope', 'global', '--root', ROOT, '--yes'], 3],
    ['consent', ['--harness', 'claude-code', '--scope', 'project', '--key', 'telemetry', '--yes'], 2],
  ]) {
    const f = fixture({ gate });
    const r = await run(['config', 'rollback', '--to', ID, ...extra], f);
    assert.equal(r.code, code, JSON.stringify(r.result));
    if (extra.includes('--dry-run')) assert.ok(f.calls.every(c => !c[1].consent && c[1].confirmed === false));
  }
});

test('D2.2 shipped operational entries are wired to the C services (INT-09C.6D3)', async () => {
  const registry = loadRegistry({ handlers: HANDLERS });
  for (const id of ['project.recover', 'config.rollback', 'config.snapshots.unpin']) assert.equal(registry.index.get(id).availability, 'implemented', id);
  // Outside an installed project the C services refuse; the entries are no longer `planned`.
  for (const argv of [recovery('--yes'), ['config', 'rollback', '--to', ID, '--yes'], ['config', 'snapshots', 'unpin', ID, '--yes']]) {
    const result = await run(argv, { registry, handlers: HANDLERS });
    assert.notEqual(result.code, 0);
    assert.doesNotMatch(JSON.stringify(result), /is planned/);
  }
});
