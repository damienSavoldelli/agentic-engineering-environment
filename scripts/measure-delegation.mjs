#!/usr/bin/env node
// INT-09G.2 measurement: proportionate delegation versus a delegate-all comparator on the synthetic
// scenarios. Two clearly separated bases:
//   simulated   - deterministic relative units from declared sizes (core/delegation-plan.mjs);
//   stub-runner - the real programmatic orchestrator with in-process stub adapters that sleep
//                 UNIT_MS per declared unit. No model, CLI, network or quota is used, so wall time
//                 reflects orchestration and synthetic work only, never LLM execution or savings.
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { decideDelegation, compareDelegation, toRunnerPlan, SIZES, UNITS } from '../core/delegation-plan.mjs';
import { orchestrate } from '../orchestration/programmatic/src/orchestrator.js';

const UNIT_MS = 20;
const root = fileURLToPath(new URL('../', import.meta.url));
const { scenarios } = JSON.parse(await readFile(path.join(root, 'tests/fixtures/delegation/scenarios.json'), 'utf8'));
const task = ({ id, budget, concurrency, items, mandatoryControls, verificationPlan }) =>
  ({ id, budget, concurrency, items, ...(mandatoryControls ? { mandatoryControls } : {}), ...(verificationPlan ? { verificationPlan } : {}) });
const units = (t, m) => m.id.startsWith('explore-') ? UNITS.explorer : ['validator', 'reviewer'].includes(m.id) ? UNITS.gate : SIZES[t.items.find(i => i.id === m.id).size ?? 'medium'];

async function stubRun(t, strategy) {
  let plan;
  try { plan = toRunnerPlan(decideDelegation(t, { strategy }), { adapter: 'claude', deadlineMs: 60000, timeoutMs: 30000 }); }
  catch (error) { return { projected: false, reason: error.message }; }
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'aee-g2-measure-'));
  try {
    for (const file of new Set(plan.missions.flatMap(m => m.inputs))) {
      await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
      await writeFile(path.join(cwd, file), '{}\n');
    }
    let dispatches = 0, active = 0, peak = 0;
    const order = [];
    const stub = async ({ mission }) => {
      dispatches++; active++; peak = Math.max(peak, active); order.push(['start', mission.id]);
      await new Promise(r => setTimeout(r, units(t, mission) * UNIT_MS));
      for (const out of mission.outputs) {
        await mkdir(path.dirname(path.join(cwd, out)), { recursive: true });
        await writeFile(path.join(cwd, out), `stub ${mission.id}\n`);
      }
      order.push(['end', mission.id]); active--;
      return { status: 'completed', summary: 'stub', evidence: mission.outputs };
    };
    const started = performance.now();
    const report = await orchestrate(plan, { cwd, adapters: { claude: stub } });
    const wallMs = Math.round(performance.now() - started);
    const at = (kind, id) => order.findIndex(([k, i]) => k === kind && i === id);
    const dependencyCorrect = plan.missions.every(m => m.dependsOn.every(d => at('end', d) < at('start', m.id)));
    const busyMs = plan.missions.reduce((s, m) => s + units(t, m) * UNIT_MS, 0);
    return { projected: true, status: report.status, dispatches, peakConcurrency: peak, dependencyCorrect, wallMs, syntheticWorkMs: busyMs };
  } finally { await rm(cwd, { recursive: true, force: true }); }
}

const results = [];
for (const s of scenarios) {
  const t = task(s);
  results.push({ scenario: s.id, simulated: compareDelegation(t),
    stubRunner: { proportionate: await stubRun(t, 'proportionate'), naive: await stubRun(t, 'delegate-all') } });
}
process.stdout.write(`${JSON.stringify({ kind: 'aee.delegation.measurement', version: 1, unitMs: UNIT_MS, node: process.version, platform: process.platform,
  note: 'simulated = deterministic units; stub-runner = real orchestrator, synthetic adapters, no model call. No token, quota or cost saving is inferred.', results }, null, 2)}\n`);
