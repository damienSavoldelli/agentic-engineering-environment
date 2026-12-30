// @ts-check
// Deterministic verification planning and acceptance (INT-09G.3). Pure: no I/O, clock or subprocess.
// The caller resolves file hashes, change sets and the environment; this module only classifies.
// Unknown never becomes reusable, mandatory controls are never satisfied by reuse, history is not rewritten.
export const MANIFEST_KIND = 'aee.verification.manifest';
export const MANIFEST_VERSION = 1;
// Evidence kinds whose activity is always required on the new candidate.
export const MANDATORY_KINDS = Object.freeze(['structural', 'security', 'gate']);
const KINDS = ['test', 'check', 'review', 'other', ...MANDATORY_KINDS];
export const OBSERVABLE_ENVIRONMENT = Object.freeze(['node', 'platform', 'arch']);
export const FINDING_CLASSES = Object.freeze(['blocking', 'observation', 'accepted-limitation', 'improvement']);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const SHA = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40,64}$/;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// Canonical Git form only (one optional trailing '/' for a directory scope). Anything else ('.', './x',
// 'x//', backslashes, globs) could never match Git's paths, so it is malformed → unknown, never reusable.
const safePath = p => typeof p === 'string' && p.length > 0 && p.length <= 512 && !/[\\*?[\]]/.test(p) &&
  p.replace(/\/$/, '').split('/').every(s => s !== '' && s !== '.' && s !== '..');
const strings = (v, test) => Array.isArray(v) && v.every(test);
const time = v => typeof v === 'string' ? Date.parse(v) : NaN;

/** Shape problems of one evidence item; an invalid item is classified unknown, never dropped. */
function itemProblems(e) {
  const p = [];
  if (!ID.test(e.id ?? '')) p.push('invalid id');
  if (!KINDS.includes(e.kind)) p.push('invalid kind');
  if (e.activity !== undefined && (typeof e.activity !== 'string' || !e.activity || e.activity.length > 256)) p.push('invalid activity');
  if (!strings(e.covers ?? [], c => ID.test(c))) p.push('invalid covers');
  if (!['pass', 'fail', 'blocked'].includes(e.result)) p.push('invalid result');
  if (e.inputs !== undefined && !strings(e.inputs, i => isObject(i) && safePath(i.path) && SHA.test(i.sha256 ?? ''))) p.push('invalid inputs');
  if (e.watch !== undefined && !(isObject(e.watch) && COMMIT.test(e.watch.since ?? '') && strings(e.watch.paths, safePath) && e.watch.paths.length && (e.watch.all === undefined || typeof e.watch.all === 'boolean'))) p.push('invalid watch');
  if (e.environment !== undefined && !(isObject(e.environment) && Object.values(e.environment).every(v => typeof v === 'string'))) p.push('invalid environment');
  if (e.scope !== undefined && !['content', 'candidate'].includes(e.scope)) p.push('invalid scope');
  if (e.scope === 'candidate' && typeof e.candidate !== 'string') p.push('candidate scope requires candidate');
  if (e.expiresAt !== undefined && !Number.isFinite(time(e.expiresAt))) p.push('invalid expiresAt');
  if (e.durationMs !== undefined && !(Number.isSafeInteger(e.durationMs) && e.durationMs >= 0)) p.push('invalid durationMs');
  return p;
}

/** Validates the manifest envelope; item-level problems are reported per item, not thrown. */
export function validateManifest(m) {
  if (!isObject(m) || m.kind !== MANIFEST_KIND || m.version !== MANIFEST_VERSION) throw new Error(`manifest must be ${MANIFEST_KIND} version ${MANIFEST_VERSION}`);
  if (!Array.isArray(m.criteria) || !m.criteria.every(c => isObject(c) && ID.test(c.id ?? '') && ['mandatory', 'optional'].includes(c.class))) throw new Error('criteria must be [{id, class: mandatory|optional}]');
  if (new Set(m.criteria.map(c => c.id)).size !== m.criteria.length) throw new Error('duplicate criterion id');
  if (!Array.isArray(m.evidence) || !m.evidence.every(isObject)) throw new Error('evidence must be an array of objects');
  const ids = m.evidence.map(e => e.id);
  if (new Set(ids).size !== ids.length) throw new Error('duplicate evidence id');
  if (m.risks !== undefined && !(Array.isArray(m.risks) && m.risks.every(r => isObject(r) && ID.test(r.id ?? '') && typeof r.reason === 'string' &&
      ['evidence', 'criteria'].every(k => r[k] === undefined || strings(r[k], x => ID.test(x))) && (r.paths === undefined || strings(r.paths, safePath))))) throw new Error('risks must be [{id, reason, evidence?, criteria?, paths?}]');
  if (m.executed !== undefined && !(Array.isArray(m.executed) && m.executed.every(x => isObject(x) && typeof x.activity === 'string' && ['pass', 'fail', 'blocked'].includes(x.result) &&
      (x.durationMs === undefined || (Number.isSafeInteger(x.durationMs) && x.durationMs >= 0))))) throw new Error('executed must be [{activity, result, durationMs?}]');
  if (m.candidate !== undefined && typeof m.candidate !== 'string') throw new Error('candidate must be a string');
  const a = m.acceptance;
  if (a !== undefined && !(isObject(a) && (a.verdicts === undefined || (isObject(a.verdicts) && Object.values(a.verdicts).every(v => typeof v === 'string'))) &&
      ['findings', 'gates'].every(k => a[k] === undefined || (Array.isArray(a[k]) && a[k].every(isObject))) &&
      (a.gates ?? []).every(g => typeof g.role === 'string' && typeof g.verdict === 'string' && typeof g.candidate === 'string') &&
      (a.requiredGates === undefined || strings(a.requiredGates, g => typeof g === 'string')) &&
      (a.correction === undefined || (isObject(a.correction) && Number.isSafeInteger(a.correction.used) && Number.isSafeInteger(a.correction.max))))) throw new Error('acceptance must be {verdicts?, findings?, gates?, requiredGates?, correction?}');
  return m;
}

/** File paths and change-set baselines the caller must resolve before classification. */
export function requiredObservations(m) {
  const paths = new Set(), since = new Set();
  for (const e of m.evidence) {
    if (Array.isArray(e.inputs)) for (const i of e.inputs) if (isObject(i) && safePath(i.path)) paths.add(i.path);
    // Only a full commit id ever reaches Git; anything else leaves the item unknown (no observation).
    if (isObject(e.watch) && COMMIT.test(e.watch.since ?? '')) since.add(e.watch.since);
  }
  return { paths: [...paths].sort(), since: [...since].sort() };
}

const underScope = (file, scope) => file === scope || (scope.endsWith('/') ? file.startsWith(scope) : file.startsWith(`${scope}/`));

/**
 * Classifies one item: `reusable` (every declared applicability condition holds), `affected` (a
 * relevant change, failed result, expiry, other candidate or identified risk), `unknown` (applicability
 * cannot be established). A definitive change outranks unknown: both require verification.
 * @param {any} e evidence item
 * @param {{ candidate?: string, files: Map<string, string>, changes: Map<string, string[]|'unknown'>, environment: Record<string,string>, now: number, risks: any[] }} ctx
 *   files: path → sha256 | 'missing' | 'unknown'; changes: since → changed paths | 'unknown'
 */
export function classifyEvidence(e, ctx) {
  const problems = itemProblems(e);
  const mandatory = MANDATORY_KINDS.includes(e.kind);
  if (problems.length) return { id: String(e.id ?? ''), status: 'unknown', mandatory, affected: [], unknown: problems.map(p => `malformed: ${p}`) };
  const affected = [], unknown = [];
  // A gate verdict is never echoed (peer independence); gates are always required anyway.
  // Gate view: review evidence is never reused, so its status cannot reveal a prior review's outcome.
  if (ctx.gateView && e.kind === 'review') affected.push('review evidence is not reused in a gate view');
  else if (e.result !== 'pass' && e.kind !== 'gate') affected.push(ctx.gateView ? 'recorded result not reusable' : `recorded result ${e.result}`);
  if (!e.inputs?.length && !e.watch) unknown.push('no applicability declared (inputs or watch)');
  for (const i of e.inputs ?? []) {
    const cur = ctx.files.get(i.path) ?? 'unknown';
    if (cur === 'unknown') unknown.push(`input unreadable: ${i.path}`);
    else if (cur === 'missing') affected.push(`input missing: ${i.path}`);
    else if (cur !== i.sha256) affected.push(`input changed: ${i.path}`);
  }
  if (e.watch) {
    // { changed, present, concealed }: changed paths since the commit, paths existing then or now, and paths
    // whose index flags (assume-unchanged, skip-worktree) can hide working-tree changes. Anything else → unknown.
    const obs = ctx.changes.get(e.watch.since);
    const valid = isObject(obs) && ['changed', 'present', 'concealed'].every(k => Array.isArray(obs[k]));
    if (!valid) unknown.push(`change set since ${e.watch.since.slice(0, 12)} unavailable`);
    else {
      const list = (files, head) => `${head}: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` (+${files.length - 5})` : ''}`;
      const missing = e.watch.paths.filter(s => !obs.present.some(f => underScope(f, s)));
      if (missing.length) unknown.push(list(missing, 'watch scope matches no path'));
      const concealed = obs.concealed.filter(f => e.watch.all === true || e.watch.paths.some(s => underScope(f, s)));
      if (concealed.length) unknown.push(list(concealed, 'index flags may conceal changes'));
      const hits = obs.changed.filter(f => e.watch.all === true || e.watch.paths.some(s => underScope(f, s)));
      if (hits.length) affected.push(list(hits, 'dependency changed'));
    }
  }
  for (const [key, value] of Object.entries(e.environment ?? {}).sort()) {
    if (!OBSERVABLE_ENVIRONMENT.includes(key) || typeof ctx.environment[key] !== 'string') unknown.push(`environment ${key} not observable`);
    else if (ctx.environment[key] !== value) affected.push(`environment ${key} differs`);
  }
  if (e.expiresAt !== undefined && time(e.expiresAt) <= ctx.now) affected.push('validity expired');
  if (e.scope === 'candidate' && e.candidate !== ctx.candidate) affected.push('bound to another candidate');
  const watched = [...(e.inputs ?? []).map(i => i.path), ...(e.watch?.paths ?? [])];
  for (const r of ctx.risks) {
    if (r.evidence?.includes(e.id) || r.criteria?.some(c => e.covers?.includes(c)) || r.paths?.some(p => watched.some(w => underScope(p, w) || underScope(w, p)))) affected.push(`identified risk ${r.id}: ${r.reason}`);
  }
  const applicability = affected.length ? 'affected' : unknown.length ? 'unknown' : 'reusable';
  // A mandatory control is never presented as reusable or avoidable; its applicability stays informative.
  const status = mandatory ? 'mandatory' : applicability;
  return { id: e.id, kind: e.kind, activity: e.activity ?? e.id, covers: e.covers ?? [], status, ...(mandatory ? { applicability } : {}), mandatory, affected, unknown,
    ...(e.durationMs !== undefined ? { recordedDurationMs: e.durationMs } : {}) };
}

/**
 * Verification plan: classified evidence, per-criterion state, required and avoided activities,
 * planned versus executed activities and deterministic counts. Gate verdicts are never echoed.
 */
export function planVerification(manifest, observed, { gateView = false } = {}) {
  const m = validateManifest(manifest);
  const ctx = { candidate: m.candidate, files: observed.files, changes: observed.changes, environment: observed.environment, now: observed.now, risks: m.risks ?? [], gateView };
  const declared = new Set(m.criteria.map(c => c.id));
  const evidence = m.evidence.map(e => {
    const c = classifyEvidence(e, ctx);
    const undeclared = (c.covers ?? []).filter(x => !declared.has(x));
    // Evidence for an undeclared criterion cannot be matched to acceptance: never silently reusable.
    return undeclared.length && c.status === 'reusable' ? { ...c, status: 'unknown', unknown: [...c.unknown, `covers undeclared criteria: ${undeclared.join(', ')}`] } : c;
  });
  const criteria = m.criteria.map(c => {
    const covering = evidence.filter(e => e.covers?.includes(c.id) && !e.mandatory);
    const state = !covering.length ? 'missing' : covering.every(e => e.status === 'reusable') ? 'reusable' : 'requires-verification';
    return { id: c.id, class: c.class, state, evidence: covering.map(e => e.id) };
  });
  const byActivity = new Map();
  for (const e of evidence) byActivity.set(e.activity ?? e.id, [...(byActivity.get(e.activity ?? e.id) ?? []), e]);
  const required = [], avoided = [];
  for (const [activity, items] of [...byActivity].sort(([a], [b]) => a.localeCompare(b))) {
    const reasons = [...new Set(items.flatMap(e => [...(e.mandatory ? ['mandatory control: never satisfied by reuse'] : []), ...e.affected,
      ...e.unknown.map(u => `conservative: ${u}`)]))];
    const evidenceIds = items.map(e => e.id);
    if (reasons.length) required.push({ activity, evidence: evidenceIds, reasons });
    else avoided.push({ activity, evidence: evidenceIds, reason: 'all covered evidence reusable' });
  }
  for (const c of criteria.filter(c => c.state === 'missing')) required.push({ activity: `establish:${c.id}`, evidence: [], reasons: [`no evidence covers ${c.class} criterion ${c.id}`] });
  const executed = m.executed ?? [];
  const ran = new Set(executed.map(x => x.activity));
  const durations = executed.filter(x => x.durationMs !== undefined);
  // Mandatory controls are always required, so they are counted separately, never as reused.
  const count = s => evidence.filter(e => e.status === s && !e.mandatory).length;
  return {
    kind: 'aee.verification.plan', version: 1, candidate: m.candidate ?? null,
    evidence, criteria, activities: { required, avoided },
    execution: {
      planned: required.map(a => a.activity),
      // Gate view: no recorded result at all, so a finished peer gate or review cannot leak through `executed`.
      executed: executed.map(({ activity, result, durationMs }) => ({ activity, ...(gateView ? {} : { result }), ...(durationMs !== undefined ? { durationMs } : {}), planned: required.some(a => a.activity === activity) })),
      pending: required.filter(a => !ran.has(a.activity)).map(a => a.activity),
    },
    measurement: {
      available: evidence.length, mandatory: evidence.filter(e => e.mandatory).length, reused: count('reusable'), invalidated: count('affected'), unknown: count('unknown'),
      missingCriteria: criteria.filter(c => c.state === 'missing').length,
      requiredActivities: required.length, avoidedActivities: avoided.length,
      actualDurationMs: durations.length ? durations.reduce((s, x) => s + x.durationMs, 0) : null,
      executedWithoutDuration: executed.length - durations.length,
      note: 'Counts are deterministic; avoided activities are planned, not measured savings. Durations are reported only for supplied executions.',
    },
  };
}

/**
 * Acceptance and stopping decision (principal only, after both independent gates). Observations and
 * improvements never block or trigger correction; an owner-accepted limitation needs an explicit
 * reference and cannot waive a mandatory criterion or a security finding.
 * @param {{ criteria: {id:string,class:string}[], verdicts?: Record<string,string>, findings?: any[], gates?: {role:string,verdict:string,candidate:string}[],
 *   requiredGates?: string[], candidate?: string, correction?: {used:number,max:number} }} input
 */
export function acceptanceDecision({ criteria, verdicts = {}, findings = [], gates = [], requiredGates = [], candidate, correction = { used: 0, max: 0 } }) {
  const mandatory = new Set(criteria.filter(c => c.class === 'mandatory').map(c => c.id));
  const unmet = [...mandatory].filter(id => verdicts[id] !== 'pass').map(id => ({ id, verdict: verdicts[id] ?? 'unknown' }));
  const blocking = [], observations = [], limitations = [], improvements = [];
  for (const f of findings) {
    const id = String(f?.id ?? '');
    if (!isObject(f) || !FINDING_CLASSES.includes(f.class)) { blocking.push({ id, reason: 'unclassified finding treated as blocking' }); continue; }
    if (f.class === 'blocking') blocking.push({ id, reason: f.summary ?? 'blocking defect' });
    else if (f.class === 'observation') observations.push(id);
    else if (f.class === 'improvement') improvements.push(id);
    else if (!(isObject(f.acceptance) && f.acceptance.by === 'owner' && typeof f.acceptance.reference === 'string' && f.acceptance.reference)) blocking.push({ id, reason: 'limitation not explicitly owner-accepted' });
    else if (f.category === 'security' || mandatory.has(f.criterion)) blocking.push({ id, reason: 'an owner-accepted limitation cannot waive a mandatory criterion or security finding' });
    else limitations.push({ id, reference: f.acceptance.reference });
  }
  // Validator and Reviewer are always required; a manifest may only add gates. No candidate → no verdict matches.
  const gateState = [...new Set(['validator', 'reviewer', ...requiredGates])].map(role => {
    // Any recorded non-pass verdict on this candidate stands: a later pass cannot replace a refusal.
    const rows = typeof candidate === 'string' ? gates.filter(x => x.role === role && x.candidate === candidate) : [];
    return { role, verdict: !rows.length ? 'absent' : rows.find(x => x.verdict !== 'pass')?.verdict ?? 'pass' };
  });
  const gatesPassed = gateState.every(g => g.verdict === 'pass');
  const awaiting = gateState.some(g => g.verdict === 'absent');
  // A recorded refusal decides immediately; waiting for the other gate cannot lead to acceptance.
  const refused = gateState.some(g => g.verdict !== 'absent' && g.verdict !== 'pass');
  // Before every gate has reported, an unassessed (unknown) criterion is awaited, not a defect.
  const defects = blocking.length > 0 || refused || unmet.some(u => u.verdict !== 'unknown') || (!awaiting && unmet.length > 0);
  const decision = !defects && gatesPassed ? 'accept' : awaiting && !defects ? 'awaiting-gates'
    : correction.used < correction.max ? 'correct' : 'blocked';
  const next = { accept: 'close the mission natively; improvements are optional and not carried as mandatory work',
    'awaiting-gates': 'obtain the missing independent verdicts on the same frozen candidate',
    correct: 'admit the correction phase and fix only blocking defects and unmet mandatory criteria, then refreeze and renew both gates',
    blocked: 'stop and report: correction allowance exhausted or gates refused' }[decision];
  return { kind: 'aee.qualification.decision', version: 1, candidate: candidate ?? null, decision, next, unmetCriteria: unmet, blocking,
    nonBlocking: { observations, acceptedLimitations: limitations, improvements }, gates: gateState, correction };
}
