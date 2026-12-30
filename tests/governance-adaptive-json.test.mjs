// INT-09Z convergence: a delegated adaptive governance plan exported with `aee --json governance plan` re-applies
// (authorization 'preauthorized-adaptive' survives redaction), while redaction and the exact-plan integrity check
// stay strict: falsified authorizations are refused at apply and never change the policy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defaultBudgetPolicy } from '../core/budget-gate.mjs';
import { planGovernanceChange } from '../core/services/governance.mjs';
import { begin, readMission } from '../orchestration/native/mission.mjs';
import { envelope, fail, ok } from '../cli/result.mjs';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';

const T = Date.parse('2026-12-28T12:00:00Z');
const iso = ms => new Date(ms).toISOString();
const SECRET = 'S3cr3tValue_9f8e7d6c5b4a';
const snap = () => ({ provider: 'codex', source: 'native', capturedAt: iso(T), windows: { fiveHour: { usedPercent: 10, resetsAt: iso(T + 18000000) }, weekly: { usedPercent: 20, resetsAt: iso(T + 604800000) } } });
const adaptive = () => {
  const p = defaultBudgetPolicy();
  p.budgetMode = 'adaptive'; p.allowAdaptiveAllocation = true;
  for (const w of Object.values(p.windows)) w.hardCeiling = w.ceiling + 10;
  return p;
};
const raise = p => ({ windows: { fiveHour: { ceiling: p.windows.fiveHour.ceiling + 5 } } });

async function fixture(t, p) {
  const root = await mkdtemp(path.join(tmpdir(), 'aee-adaptive-json-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'mission');
  await begin(dir, { policy: p, snapshotCommand: [process.execPath, '-e', 'process.exit(1)'], baseline: snap() }, { now: T });
  const handlers = createHandlers({ home: root, env: {} }), registry = loadRegistry({ handlers });
  const cli = async args => { let out = ''; const code = await runCli(['--json', ...args], { cwd: root, env: {}, handlers, registry, io: { stdout: s => out += s, stderr: () => {}, stdinIsTTY: false, stderrIsTTY: false } }); return { code, data: JSON.parse(out) }; };
  const exported = async (changes, reason) => {
    const request = path.join(root, `request-${Math.random().toString(16).slice(2)}.json`);
    await writeFile(request, JSON.stringify({ changes, reason }));
    const planned = await cli(['governance', 'plan', '--dir', dir, '--file', request]);
    assert.equal(planned.code, 0, JSON.stringify(planned));
    return planned.data.data;
  };
  const write = async plan => { const file = path.join(root, `plan-${Math.random().toString(16).slice(2)}.json`); await writeFile(file, JSON.stringify(plan)); return file; };
  return { root, dir, cli, exported, write };
}

test('exported adaptive plan keeps preauthorized-adaptive and re-applies without owner attestation', async t => {
  const p = adaptive(), f = await fixture(t, p);
  const plan = await f.exported(raise(p), 'Adaptive allocation within the hard envelope');
  assert.equal(plan.authorization, 'preauthorized-adaptive');
  const applied = await f.cli(['governance', 'apply', '--dir', f.dir, '--file', await f.write(plan)]);
  assert.equal(applied.code, 0, JSON.stringify(applied));
  const overrides = (await readMission(f.dir)).policy.overrides;
  assert.equal(overrides.length, 1);
  assert.equal(overrides[0].ceiling, p.windows.fiveHour.ceiling + 5);
});

test('falsified or tampered authorizations are refused at apply and leave the policy unchanged', async t => {
  const p = adaptive(), f = await fixture(t, p);
  const before = JSON.stringify((await readMission(f.dir)).policy);
  const ownerPlan = await f.exported({ deadline: null }, 'Owner-only change');
  assert.equal(ownerPlan.authorization, 'owner');
  const adaptivePlan = await f.exported(raise(p), 'Adaptive allocation');
  const cases = [
    ['owner plan relabelled preauthorized-adaptive, no attestation', { ...ownerPlan, authorization: 'preauthorized-adaptive' }, []],
    ['owner plan relabelled preauthorized-adaptive, with attestation', { ...ownerPlan, authorization: 'preauthorized-adaptive' }, ['--owner-attested']],
    ['adaptive plan relabelled owner, with attestation', { ...adaptivePlan, authorization: 'owner' }, ['--owner-attested']],
    ['adaptive plan with a raised ceiling it was not computed for', { ...adaptivePlan, changes: { windows: { fiveHour: { ceiling: p.windows.fiveHour.ceiling + 10 } } } }, []],
    ['adaptive plan claiming a hardCeiling change', { ...adaptivePlan, changes: { windows: { fiveHour: { ceiling: p.windows.fiveHour.ceiling + 5, hardCeiling: 99 } } } }, []],
    ['owner plan without attestation', ownerPlan, []],
  ];
  for (const [label, plan, flags] of cases) {
    const result = await f.cli(['governance', 'apply', '--dir', f.dir, '--file', await f.write(plan), ...flags]);
    assert.notEqual(result.code, 0, label);
    assert.match(JSON.stringify(result.data), /governance plan changed|explicit owner authorization required|invalid/, label);
    assert.equal(JSON.stringify((await readMission(f.dir)).policy), before, `${label}: policy unchanged`);
  }
});

test('redaction restores only the two enum literals at the root of a delegable, exactly shaped successful plan', () => {
  const p = adaptive(), now = Date.now();
  const adaptivePlan = planGovernanceChange({ policy: p, changes: raise(p), reason: `Authorization: Bearer ${SECRET}`, now });
  assert.equal(adaptivePlan.authorization, 'preauthorized-adaptive');
  const visible = envelope('governance.plan', ok({ ...adaptivePlan }));
  assert.equal(visible.data.authorization, 'preauthorized-adaptive');
  assert.doesNotMatch(JSON.stringify(visible), new RegExp(SECRET));
  const ownerPlan = planGovernanceChange({ policy: p, changes: { deadline: null }, reason: 'owner', now });
  const masked = [
    ['owner shape labelled adaptive', 'governance.plan', ok({ ...ownerPlan, authorization: 'preauthorized-adaptive' })],
    ['adaptive with hardCeiling in changes', 'governance.plan', ok({ ...adaptivePlan, changes: { windows: { fiveHour: { ceiling: 1, hardCeiling: 2 } } } })],
    ['adaptive with extra change key', 'governance.plan', ok({ ...adaptivePlan, changes: { ...adaptivePlan.changes, deadline: null } })],
    ['other enum-like value', 'governance.plan', ok({ ...adaptivePlan, authorization: 'preauthorized' })],
    ['secret value', 'governance.plan', ok({ ...adaptivePlan, authorization: SECRET })],
    ['other command', 'governance.apply', ok({ ...adaptivePlan })],
    ['extra field', 'governance.plan', ok({ ...adaptivePlan, headers: { authorization: `Bearer ${SECRET}` } })],
    ['failed result', 'governance.plan', fail('refused', 'x', {}, [], [], { ...adaptivePlan })],
  ];
  for (const [label, command, result] of masked) {
    const out = envelope(command, result);
    const value = out.data?.authorization ?? out.error?.data?.authorization ?? '[redacted]';
    assert.equal(value, '[redacted]', label);
    assert.doesNotMatch(JSON.stringify(out), new RegExp(SECRET), label);
  }
  const nested = envelope('governance.plan', ok({ response: adaptivePlan, authorization: 'preauthorized-adaptive' }));
  assert.equal(nested.data.authorization, '[redacted]');
  assert.equal(nested.data.response.authorization, '[redacted]');
});
