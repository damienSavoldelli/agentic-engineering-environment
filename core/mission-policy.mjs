// AEE contracts and correction decisions; no scheduling or backend execution.
const exact = (object, keys) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(key => keys.includes(key));
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0) && new Set(value).size === value.length;
const positive = value => Number.isSafeInteger(value) && value > 0;

export function validateMissionPlan(plan) {
  if (!exact(plan, ['missions', 'concurrency', 'deadlineMs', 'timeoutMs', 'correction', 'verificationPlan']) || !Array.isArray(plan.missions) || !plan.missions.length ||
      (!positive(plan.concurrency) || plan.concurrency > 3) || !positive(plan.deadlineMs) || !positive(plan.timeoutMs) || plan.deadlineMs > 2147483647 || plan.timeoutMs > 2147483647) throw new Error('invalid plan settings');
  const ids = new Set();
  for (const m of plan.missions) {
    if (!exact(m, ['id', 'adapter', 'executionBackend', 'executionConfig', 'prompt', 'acceptance', 'dependsOn', 'inputs', 'outputs', 'context']) ||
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
  // INT-09G.6.1: a G.1 context binding {packet, handoff} ({path, sha256} each) is verified by the runner at every
  // consumption; both files are declared inputs and no mission may write them.
  const ref = r => exact(r, ['path', 'sha256']) && Object.keys(r).length === 2 && typeof r.path === 'string' && r.path.length > 0 && /^[a-f0-9]{64}$/.test(r.sha256 ?? '');
  for (const m of plan.missions.filter(m => m.context !== undefined)) {
    const c = m.context;
    if (!exact(c, ['packet', 'handoff']) || !ref(c.packet) || !ref(c.handoff) || c.packet.path === c.handoff.path ||
        !m.inputs.includes(c.packet.path) || !m.inputs.includes(c.handoff.path) || outputs.includes(c.packet.path) || outputs.includes(c.handoff.path)) throw new Error('invalid context binding');
  }
  // INT-09G.6: one gate-view verification plan (INT-09G.3) for the independent checks only. Each check
  // declares it as an input, so the runner's single dispatch fingerprint binds it; it never replaces a check.
  if (plan.verificationPlan !== undefined) {
    const v = plan.verificationPlan;
    if (plan.correction === undefined || !exact(v, ['path', 'sha256']) || Object.keys(v).length !== 2 || typeof v.path !== 'string' || !v.path ||
        !/^[a-f0-9]{64}$/.test(v.sha256 ?? '') || plan.correction.checks.some(id => !plan.missions.find(m => m.id === id).inputs.includes(v.path)) ||
        plan.missions.some(m => !plan.correction.checks.includes(m.id) && m.outputs.includes(v.path))) throw new Error('invalid verification plan reference');
  }
  return plan;
}

// Precise, content-free violations: field names and indexes only, never provider text.
// Equivalent to the strict contract only for missions validated by validateMissionPlan.
export function resultViolations(result, mission) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return [`result is ${Array.isArray(result) ? 'an array' : result === null ? 'null' : typeof result}, expected an object`];
  const violations = [];
  for (const key of Object.keys(result)) if (!['status', 'summary', 'evidence'].includes(key)) violations.push(`unexpected property (${Object.keys(result).indexOf(key)})`);
  for (const key of ['status', 'summary', 'evidence']) if (!Object.hasOwn(result, key)) violations.push(`missing ${key}`);
  if (Object.hasOwn(result, 'status') && !['completed', 'blocked'].includes(result.status)) violations.push('status must be completed or blocked');
  if (Object.hasOwn(result, 'summary') && (typeof result.summary !== 'string' || !result.summary.trim())) violations.push('summary must be a non-empty string');
  if (Object.hasOwn(result, 'evidence')) {
    if (!Array.isArray(result.evidence)) violations.push('evidence must be an array');
    else {
      result.evidence.forEach((file, i) => {
        if (typeof file !== 'string' || !file) violations.push(`evidence[${i}] must be a non-empty string`);
        else if (result.evidence.indexOf(file) !== i) violations.push(`evidence[${i}] duplicates an earlier entry`);
        else if (!mission.outputs.includes(file)) violations.push(`evidence[${i}] is not a declared output`);
      });
      if (result.status === 'completed') {
        const missing = mission.outputs.filter(file => !result.evidence.includes(file)).length;
        if (missing) violations.push(`completed evidence omits ${missing} declared output(s)`);
      }
    }
  }
  return violations;
}

export function validateResult(result, mission) {
  const violations = resultViolations(result, mission);
  if (violations.length) throw Object.assign(new Error(`invalid structured result: ${violations.join('; ')}`), { code: 'AEE_INVALID_RESULT', violations });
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
