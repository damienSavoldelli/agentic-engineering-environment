// AEE contracts and correction decisions; no scheduling or backend execution.
const exact = (object, keys) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(key => keys.includes(key));
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0) && new Set(value).size === value.length;
const positive = value => Number.isSafeInteger(value) && value > 0;

export function validateMissionPlan(plan) {
  if (!exact(plan, ['missions', 'concurrency', 'deadlineMs', 'timeoutMs', 'correction']) || !Array.isArray(plan.missions) || !plan.missions.length ||
      (!positive(plan.concurrency) || plan.concurrency > 3) || !positive(plan.deadlineMs) || !positive(plan.timeoutMs) || plan.deadlineMs > 2147483647 || plan.timeoutMs > 2147483647) throw new Error('invalid plan settings');
  const ids = new Set();
  for (const m of plan.missions) {
    if (!exact(m, ['id', 'adapter', 'executionBackend', 'executionConfig', 'prompt', 'acceptance', 'dependsOn', 'inputs', 'outputs']) ||
        typeof m.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(m.id) || ids.has(m.id) || !['codex', 'claude'].includes(m.adapter) ||
        typeof m.prompt !== 'string' || !m.prompt.trim() || !strings(m.acceptance) || !m.acceptance.length ||
        !strings(m.dependsOn) || !strings(m.inputs) || !strings(m.outputs) || !m.outputs.length) throw new Error('invalid mission contract');
    ids.add(m.id);
  }
  const seen = new Set(), active = new Set();
  const visit = id => {
    if (active.has(id)) throw new Error('dependency cycle');
    if (seen.has(id)) return;
    const m = plan.missions.find(item => item.id === id);
    if (!m) throw new Error('unknown dependency');
    active.add(id); m.dependsOn.forEach(visit); active.delete(id); seen.add(id);
  };
  ids.forEach(visit);
  // Separate output ownership keeps journal evidence meaningful across concurrent missions.
  const outputs = plan.missions.flatMap(m => m.outputs);
  if (new Set(outputs).size !== outputs.length) throw new Error('missions must own distinct output paths');
  if (plan.correction !== undefined) {
    const c = plan.correction;
    if (!exact(c, ['deliver', 'checks', 'maxCycles']) || !ids.has(c.deliver) || !strings(c.checks) || !c.checks.length || !Number.isSafeInteger(c.maxCycles) || c.maxCycles < 0) throw new Error('invalid correction policy');
    const reaches = (id, ancestor) => plan.missions.find(m => m.id === id).dependsOn.some(dep => dep === ancestor || reaches(dep, ancestor));
    if (c.checks.some(id => !ids.has(id) || id === c.deliver || !plan.missions.find(m => m.id === id).dependsOn.includes(c.deliver))) throw new Error('checks must directly depend on deliver');
    if (c.checks.some(id => c.checks.some(peer => peer !== id && reaches(id, peer)))) throw new Error('checks must be independent');
  }
  return plan;
}

export function validateResult(result, mission) {
  if (!exact(result, ['status', 'summary', 'evidence']) || Object.keys(result).length !== 3 ||
      !['completed', 'blocked'].includes(result.status) || typeof result.summary !== 'string' || !result.summary.trim() ||
      !strings(result.evidence) || result.evidence.some(file => !mission.outputs.includes(file)) ||
      (result.status === 'completed' && (result.evidence.length !== mission.outputs.length || !result.evidence.length))) throw new Error('invalid structured result');
  return result;
}

// Decide only; the engine must persist this event before invalidating results.
export function nextCorrection(plan, done, cycles) {
  const blocked = [...done.values()].filter(r => r.result.status === 'blocked');
  const c = plan.correction;
  if (!blocked.length || !c || !blocked.every(r => c.checks.includes(r.id)) ||
      !c.checks.every(id => done.has(id)) || !(cycles < c.maxCycles)) return null;
  const invalidate = new Set([c.deliver]);
  let size;
  do { size = invalidate.size; plan.missions.forEach(m => { if (m.dependsOn.some(id => invalidate.has(id))) invalidate.add(m.id); }); } while (size !== invalidate.size);
  return { type: 'correction', cycle: ++cycles, invalidate: [...invalidate],
    feedback: c.checks.map(id => ({ id, result: done.get(id).result })) };
}
