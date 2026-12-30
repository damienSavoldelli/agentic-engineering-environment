import test from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { begin, readMission } from '../orchestration/native/mission.mjs';
import assert from 'node:assert/strict';
import { defaultBudgetPolicy, validateBudgetPolicy, reserveRecommendation, phaseCapacity, admitDispatch, governanceAt } from '../core/budget-gate.mjs';
import { applyGovernanceChange, planGovernanceChange, resolveGovernance } from '../core/services/governance.mjs';
const NOW = Date.parse('2026-12-30T12:00:00Z');
const evidenceSha256 = 'a'.repeat(64);
const sample = (provider, window, phase, points) => ({ provider, window, phase, points, evidenceSha256 });
const calibration = (mode = 'enforce') => ({ version: 1, mode, headroomPoints: 1, samples: [
  sample('codex', 'fiveHour', 'correction', 2), sample('codex', 'fiveHour', 'validation', 3), sample('codex', 'fiveHour', 'closure', 0),
  sample('claude', 'fiveHour', 'validation', 6), sample('codex', 'weekly', 'validation', 0) ] });
const policy = mode => ({ ...defaultBudgetPolicy(), correction: { maxCycles: 2 }, reserveCalibration: calibration(mode) });
const snapshot = (used = 10, extra = {}) => ({ provider: 'codex', source: 'native', capturedAt: new Date(NOW).toISOString(), windows: {
  fiveHour: { usedPercent: used, resetsAt: new Date(NOW + 18000000).toISOString() },
  weekly: { usedPercent: 10, resetsAt: new Date(NOW + 604800000).toISOString() } }, ...extra });
const admit = (p, phase = 'execution', extra = {}) => admitDispatch({ policy: p, baseline: snapshot(), current: snapshot(), phase, now: NOW, ...extra });

test('legacy/default admission unchanged; recommendation alone cannot alter capacity', () => {
  const plain = defaultBudgetPolicy(), recommend = { ...plain, reserveCalibration: calibration('recommend') };
  assert.equal(reserveRecommendation(plain, 'fiveHour'), null);
  assert.equal(admit(plain).windows.fiveHour.calibration, undefined);
  assert.equal(admit(plain).windows.fiveHour.threshold, admit(recommend).windows.fiveHour.threshold);
  assert.equal(admit(recommend).windows.fiveHour.calibration.missionAttribution, 'not-inferred');
  assert.equal(admit(recommend).windows.fiveHour.calibration.humanTime, 'unknown');
});
test('provider/window phase-aware recalculation preserves floors and remaining correction rounds', () => {
  const p = policy();
  const codex = reserveRecommendation(p, 'fiveHour', { provider: 'codex', correctionsUsed: 0 });
  assert.deepEqual(codex.reserve, { correction: 6, validation: 12, closure: 3 });
  assert.deepEqual(reserveRecommendation(p, 'fiveHour', { provider: 'codex', correctionsUsed: 1 }).reserve, { correction: 3, validation: 8, closure: 3 });
  assert.deepEqual(reserveRecommendation(p, 'fiveHour', { provider: 'codex', correctionsUsed: 2 }).reserve, { correction: 2, validation: 4, closure: 3 });
  assert.equal(reserveRecommendation(p, 'fiveHour', { provider: 'claude' }).reserve.validation, 21);
  assert.equal(reserveRecommendation(p, 'weekly', { provider: 'codex' }).reserve.validation, 3);
  assert.equal(phaseCapacity(p, 'execution').windows.fiveHour.limit.reserve.validation, 21, 'provider-free preflight protects conservative maximum');
  assert.equal(admit(p).windows.fiveHour.threshold, 4);
  assert.equal(admit(p, 'correction').windows.fiveHour.threshold, 10);
  assert.equal(admit(p, 'validation').windows.fiveHour.threshold, 22);
  assert.equal(admit(p, 'closure').windows.fiveHour.threshold, 25);
  assert.deepEqual(p.windows, defaultBudgetPolicy().windows, 'no policy mutation');
});
test('dynamic reserves never expand ceilings, waive provider capacity or correction/history controls', () => {
  const p = policy(); p.windows.fiveHour.hardCeiling = 30;
  assert.equal(admit(p, 'execution', { current: snapshot(89) }).admit, false);
  assert.equal(admit(p, 'correction', { correctionsUsed: 2 }).admit, false);
  assert.equal(admit(p, 'closure', { current: snapshot(40) }).admit, false, 'hard ceiling equality remains a refusal');
  assert.equal(admit(p, 'execution', { current: snapshot(10, { capturedAt: new Date(NOW - 120001).toISOString() }) }).admit, false);
  const next = planGovernanceChange({ policy: p, changes: { windows: { fiveHour: { reserve: { validation: 15 } } } }, reason: 'Owner raised floor', now: NOW });
  const amended = { ...p, overrides: next.overrides };
  assert.equal(reserveRecommendation(amended, 'fiveHour', { provider: 'codex', correctionsUsed: 2, now: NOW }).reserve.validation, 15);
  assert.equal(p.overrides, undefined);
});
test('calibration adoption uses exact dated owner governance and malformed opt-ins fail closed', () => {
  const p = defaultBudgetPolicy();
  const plan = planGovernanceChange({ policy: p, changes: { reserveCalibration: calibration() }, reason: 'Owner selects historical sample calibration', now: NOW });
  assert.equal(plan.authorization, 'owner');
  assert.equal(plan.admission, false);
  const next = { ...p, overrides: plan.overrides };
  assert.equal(governanceAt(next, NOW - 1).reserveCalibration, undefined);
  assert.equal(governanceAt(next, NOW).reserveCalibration.mode, 'enforce');
  for (const bad of [{ ...calibration(), headroomPoints: 0 }, { ...calibration(), mode: 'auto' }, { ...calibration(), unknown: true },
    { ...calibration(), samples: [] }, { ...calibration(), samples: [{ ...calibration().samples[0], evidenceSha256: 'unverified' }] },
    { ...calibration(), samples: [{ ...calibration().samples[0], points: -1 }] }]) {
    assert.throws(() => validateBudgetPolicy({ ...p, reserveCalibration: bad }), /governance/);
  }
  assert.throws(() => resolveGovernance({ mission: { reserveCalibration: { ...calibration(), mode: 'invalid' } } }), /governance/);
});

test('fixture owner application retains original policy and exact prospective calibration authority', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'aee-reserve-calibration-')), dir = path.join(root, 'mission');
  try {
    const p = defaultBudgetPolicy();
    await begin(dir, { policy: p, baseline: snapshot(), snapshotCommand: [process.execPath, '-e', 'process.exit(1)'] }, { now: NOW });
    const original = await readFile(path.join(dir, 'decisions.jsonl'), 'utf8');
    const plan = planGovernanceChange({ policy: p, changes: { reserveCalibration: calibration() }, reason: 'Fixture owner calibration opt-in', now: NOW });
    await assert.rejects(applyGovernanceChange({ dir, plan, now: NOW }), /owner authorization/);
    await applyGovernanceChange({ dir, plan, ownerAuthorized: true, now: NOW });
    const mission = await readMission(dir);
    assert.equal(mission.policy.reserveCalibration, undefined, 'base policy retained');
    assert.equal(mission.policy.overrides.at(-1).governance.reserveCalibration.mode, 'enforce');
    assert.equal(await readFile(path.join(dir, 'decisions.jsonl'), 'utf8'), original);
    await assert.rejects(applyGovernanceChange({ dir, plan, ownerAuthorized: true, now: NOW }), /stale/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
