// @ts-check
// INT-09D4.4 canonical `telemetry report`: one read-only, mission-scoped observability view composed
// from existing authoritative sources. Mission timing, phases, gates, corrections and strategy
// provenance come from the native mission journals (missionEvidence: validated, lock-free, no write);
// account-level quota comes from the recorded closure (quotaMovement); token usage comes only from the
// existing mission measurement interface (scripts/telemetry-measure.cjs) over a supplied native ledger.
// Report is read-only. Explicit declaration below delegates solely to the existing native utility.
//
// Invariants: unavailable is never zero (`null` + an explicit status/reason); account-level quota is
// never mission attribution; provider-reported, estimated and not-computed metrics are labelled; no
// second event store or deduplication (the measurement interface owns identities and duplicates).
import { createRequire } from 'node:module';
import { digest } from '../../orchestration/native/renewal.mjs';
import { missionEvidence } from '../../orchestration/native/mission.mjs';
import { sanitize } from './workflow.mjs';
import { correctionAllowance, strictHeadroom, phaseWindowCapacity } from '../budget-gate.mjs';

const require = createRequire(import.meta.url);
const KIND = 'aee.telemetry.report';
const unavailable = reason => ({ status: 'unavailable', value: null, reason });
const ms = (a, b) => (Number.isFinite(Date.parse(a)) && Number.isFinite(Date.parse(b)) ? Date.parse(b) - Date.parse(a) : null);

/** Per-phase admissions from the decision journal (recorded order). @param {any[]} decisions */
function phases(decisions) {
  const out = {};
  for (const row of decisions) {
    const { phase, admit, at } = row.decision;
    const p = out[phase] ??= { admitted: 0, refused: 0, firstAt: at, lastAt: at };
    p[admit ? 'admitted' : 'refused'] += 1;
    p.lastAt = at;
  }
  return out;
}

/** Latest recorded decision only; no clock, acquisition, policy replay or admission. @param {any[]} decisions @param {any} policy */
function recordedBudget(decisions, policy) {
  const decision = decisions.at(-1)?.decision;
  if (!decision) return unavailable('no budget decision recorded');
  const names = new Set([...Object.keys(policy?.windows ?? {}), ...Object.keys(decision.windows ?? {})]);
  return {
    status: 'recorded', scope: 'account-level', missionAttribution: 'not-inferred',
    phase: decision.phase ?? null, admitted: decision.admit ?? null,
    recordedAt: decision.at ?? null, source: decision.source ?? null,
    observationCapturedAt: unavailable('measurement capture time is not retained in the decision record'),
    deadline: decision.deadline ?? null,
    ...(decision.governance ? { governance: decision.governance, warnings: decision.warnings ?? [] } : {}),
    windows: Object.fromEntries([...names].map(name => {
      const w = decision.windows?.[name];
      return [name, w ? {
        status: 'recorded', basis: w.basis ?? null,
        baselineUsed: w.baselineUsed ?? null, used: w.used ?? null,
        consumed: w.consumed ?? null, threshold: w.threshold ?? null,
        stopAtUsed: w.stopAtUsed ?? null, ceiling: w.ceiling ?? null,
        reserve: Object.fromEntries(['correction', 'validation', 'closure'].map(p => [p, w.reserve?.[p] ?? null])),
        headroom: strictHeadroom(w.hardThreshold === undefined ? w.threshold : w.hardThreshold, w.consumed),
        ...(w.thresholdMode ? { thresholdMode: w.thresholdMode, hardThreshold: w.hardThreshold, estimateMargin: Number.isSafeInteger(w.consumed) ? w.threshold - w.consumed : null } : {}),
        correctionAfterValidation: decision.phase === 'validation' ? (() => {
          const correction = phaseWindowCapacity({ ceiling: w.ceiling, reserve: w.reserve }, 'correction');
          return correction ? { status: 'illustration', threshold: correction.threshold,
            headroom: strictHeadroom(correction.threshold, w.consumed),
            note: 'Same historical consumption only; validation admission does not guarantee fresh correction admission.' }
            : unavailable('historical correction reserves unavailable');
        })() : unavailable('latest decision is not validation'),
      } : unavailable('window unavailable in the latest decision')];
    })),
    note: 'Historical decision only; recordedAt is decision time, not measurement freshness. This report grants no admission.',
  };
}

/** Strategy provenance per decision; decisions recorded before INT-09D4.4 stay `unknown`. @param {any[]} decisions @param {any[]} strategies */
function strategyTrace(decisions, strategies) {
  const counts = {};
  for (const row of decisions) {
    const key = row.acquisition?.strategy ?? 'unknown';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return { decisions: counts, unrecorded: decisions.filter(r => !r.acquisition).length,
    changes: strategies.map(e => ({ sequence: e.sequence, at: e.at, from: e.from, to: e.to, authorizedBy: e.authorizedBy, hash: e.hash })) };
}

/**
 * @param {{ dir: string, ledgerDir?: string, nativeBindings?: string, until?: string, from?: string, measure?: Function }} input
 */
export async function telemetryReport({ dir, ledgerDir, nativeBindings, until, from, measure }) {
  const evidence = await missionEvidence(dir);
  const { mission, decisions, gates, candidates, strategies, closure, events } = evidence;
  const closedAt = closure?.closedAt ?? null;
  const freezes = candidates.length;
  const verdicts = gates.map(g => ({ role: g.role, verdict: g.verdict, freeze: g.freeze ?? null, at: g.at }));

  let tokens;
  if (!ledgerDir) {
    tokens = { status: 'not-supplied', reason: 'no native telemetry ledger supplied; consent, ingestion and attribution are owned by native AIDD telemetry', measurement: null };
  } else {
    const end = until ?? closedAt;
    if (!end) tokens = { status: 'refused', reason: 'an open mission needs an explicit --until (no clock read)', measurement: null };
    else {
      const run = measure ?? require('../../scripts/telemetry-measure.cjs').measure;
      try {
        const m = await run({ task: mission.task, ledgerDir, nativeBindings, until: end, ...(from ? { from } : {}) });
        tokens = { status: m.status, gaps: m.gaps ?? [], scope: m.consumption?.scope ?? 'rows-attributed-to-task', measurement: m };
      } catch (error) {
        tokens = { status: 'refused', reason: sanitize(error), measurement: null };
      }
    }
  }

  const { overrides: policyOverrides = [], ...policyBase } = mission.policy;
  const policyHistory = new Set([digest(policyBase), ...policyOverrides.map((_, i) => digest({ ...policyBase, overrides: policyOverrides.slice(0, i + 1) }))]);
  const appliedAdjustments = new Set(events.filter(e => e.kind === 'governance' && policyHistory.has(e.data.after)).map(e => e.data.after));
  const correctionsUsed = decisions.filter(r => r.decision.phase === 'correction' && r.decision.admit).length;
  const data = {
    task: mission.task,
    status: closure?.status ?? 'open',
    duration: {
      execution: closedAt ? { status: 'measured', valueMs: ms(mission.startedAt, closedAt), basis: 'mission begin to recorded closure (wall clock, native journal)' }
        : unavailable('mission not closed'),
      humanSupervision: unavailable('not measured: no supervision-time instrument exists'),
    },
    phases: phases(decisions),
    budget: recordedBudget(decisions, mission.policy),
    overhead: {
      freezes, gateVerdicts: verdicts, correctionsUsed,
      // Effective allowance (owner adjustments included, INT-09Z-A1) at closure, or now for an open mission.
      correctionAllowance: mission.policy?.correction ? correctionAllowance(mission.policy, closedAt ? Date.parse(closedAt) : Date.now()) : null,
    },
    quota: closure?.quota
      ? { scope: 'account-level', missionAttribution: 'not-inferred', ...closure.quota }
      : { scope: 'account-level', missionAttribution: 'not-inferred', ...unavailable(closure ? 'closure recorded no quota movement' : 'mission not closed') },
    tokens,
    agents: tokens.measurement
      ? { status: 'from-measurement', basis: 'native ledger agent field per tool (main, subagent, advisor, unknown)', note: 'coordination is not separable; subagent identity unavailable' }
      : unavailable('requires a supplied native telemetry measurement'),
    cost: { estimatedApiCost: 'not-computed', actualBilling: 'not-available', note: 'subscription quota is not billing; no estimate is produced' },
    acquisition: strategyTrace(decisions, strategies),
    evidence: { renewals: evidence.renewals, reuse: unavailable('reused versus newly acquired evidence is not recorded in mission state') },
    lifecycle: {
      coverage: 'explicit recorded events only; actor and preparation are declared, not independently authenticated',
      nativeApprovalRequests: events.length ? { status: 'recorded-partial', count: events.filter(e => e.kind === 'intervention' && e.data.kind === 'native-approval-request').length } : unavailable('no lifecycle instrumentation supplied'),
      manualTerminalInterventions: events.length ? { status: 'recorded-partial', count: events.filter(e => e.kind === 'intervention' && e.data.kind === 'manual-terminal-intervention').length } : unavailable('no lifecycle instrumentation supplied'),
      governanceAuthorizations: events.length ? { status: 'recorded-partial', count: events.filter(e => e.kind === 'governance').length, scope: 'authorization intents only; not completed changes or admission' } : unavailable('no lifecycle instrumentation supplied'),
      ownerAdjustments: events.length ? { status: 'recorded-partial', count: appliedAdjustments.size, scope: 'distinct authorized policy fingerprints present in retained policy history' } : unavailable('no lifecycle instrumentation supplied'),
      recoveries: events.length ? { status: 'recorded-partial', count: events.filter(e => e.kind === 'recovery').length } : unavailable('no lifecycle instrumentation supplied'),
      preparation: events.some(e => e.data.preparationMs !== undefined)
        ? { status: 'declared-partial', valueMs: events.reduce((n, e) => n + (e.data.preparationMs ?? 0), 0) }
        : unavailable('preparation time not supplied'),
      priorAccounting: mission.recovery ? { status: 'sealed-source', fingerprint: mission.recovery.fingerprint,
        scope: 'earlier budget episode; excluded from current episode delta, never erased' } : unavailable('no recovery episode'),
    },
    interventions: {
      permissionRequests: unavailable('not recorded by native mission state'),
      manualInterventions: unavailable('not recorded by native mission state'),
    },
    metrics: standardMetrics({ mission, closedAt, decisions, candidates, gates, events, closure, tokens }),
    limitations: [
      'Account-level quota includes concurrent sessions and is never mission-attributed usage.',
      'Token counters come only from the native ledger via the mission measurement interface; unknown stays unknown.',
      'Read-only: no ingestion, declaration, consent change, acquisition or provider contact.',
    ],
  };
  return { kind: KIND, version: 1, data };
}

// INT-09Z-A4 (Z-14): the six standardized metrics. Each is measured from the native journals with its basis, or
// unavailable with its reason; nothing is reconstructed and unknown is never zero. Admissions, corrections,
// freezes and verdicts remain complementary indicators (overhead, phases).
const NATURES = { intervention: e => e.data.kind, governance: () => 'governance-authorization', recovery: e => e.data.kind ?? 'recovery',
  'continuity-policy': () => 'continuity-adoption', 'renewal-policy': () => 'renewal-adoption' };
function standardMetrics({ mission, closedAt, decisions, candidates, gates, events, closure, tokens }) {
  // Each verdict is stamped with the freeze it judged: the 1-based count of freeze records of that same candidate.
  const latency = gates.map(g => {
    const frozen = Number.isSafeInteger(g.freeze) && g.freeze >= 1 ? candidates.filter(c => c.candidate === g.candidate)[g.freeze - 1] : undefined;
    return frozen ? ms(frozen.at, g.at) : null;
  }).filter(v => Number.isFinite(v) && v >= 0);
  // One wait per run of consecutive refusals of a phase (first refusal to the next grant); refusals never followed
  // by a grant are reported as unresolved, not dropped.
  const waits = []; let unresolved = 0;
  const open = new Map();
  for (const row of decisions) {
    const phase = row.decision.phase;
    if (!row.decision.admit) { if (!open.has(phase)) open.set(phase, row.decision.at); continue; }
    if (open.has(phase)) { const wait = ms(open.get(phase), row.decision.at); if (Number.isFinite(wait)) waits.push(wait); open.delete(phase); }
  }
  unresolved = open.size;
  const human = events.filter(e => Object.hasOwn(NATURES, e.kind));
  const byNature = {}, byActor = {};
  for (const e of human) {
    const nature = NATURES[e.kind](e); byNature[nature] = (byNature[nature] ?? 0) + 1;
    const actor = ['owner', 'agent'].includes(e.actor) ? e.actor : 'unknown'; byActor[actor] = (byActor[actor] ?? 0) + 1;
  }
  const declared = human.filter(e => e.data.preparationMs !== undefined);
  const apiMs = tokens?.measurement?.apiDurationMs;
  // Observed account-level native API time (INT-09Z-Z33a): first to last decision carrying the activity total.
  const api = decisions.filter(r => Number.isSafeInteger(r.nativeApi?.totalMs));
  const monotonic = api.every((r, i) => i === 0 || r.nativeApi.totalMs >= api[i - 1].nativeApi.totalMs);
  const apiDelta = api.length >= 2 && monotonic ? api.at(-1).nativeApi.totalMs - api[0].nativeApi.totalMs : null;
  const checks = candidates.filter(c => Number.isSafeInteger(c.checksMs) && c.checksMs >= 0);
  return {
    standard: 'INT-09Z six metrics (duration, native API time, tools and tests, sub-agents and waits, human interventions, observed consumption)',
    missionDuration: closedAt ? { status: 'measured', valueMs: ms(mission.startedAt, closedAt), basis: 'mission begin to recorded closure (wall clock, native journal)' } : unavailable('mission not closed'),
    nativeApiTime: Number.isSafeInteger(apiMs) ? { status: 'from-measurement', valueMs: apiMs, basis: 'supplied native measurement' }
      : apiDelta !== null && apiDelta >= 0 ? { status: 'observed-account-level', valueMs: apiDelta, missionAttribution: 'not-inferred',
        basis: 'cumulative API time of all Claude sessions in the status-line activity record, first to last decision (bounded to 32 sessions; includes concurrent sessions)' }
      : unavailable(api.length >= 2 && !monotonic ? 'activity totals not monotonic (session eviction or reset): no value inferred' : 'no per-mission native API time is exposed and fewer than two decisions carry the status-line activity total'),
    toolsAndTests: checks.length ? { status: 'measured-partial', valueMs: checks.reduce((n, c) => n + c.checksMs, 0), count: checks.length,
      basis: 'mandatory freeze checks only (wall clock around the check process); other tool and test runs are not journaled' }
      : unavailable('not instrumented for these freezes: no candidate records a check duration'),
    subagentsAndWaits: {
      gates: latency.length ? { status: 'measured-partial', count: latency.length, totalMs: latency.reduce((a, b) => a + b, 0), maxMs: Math.max(...latency),
        basis: 'freeze record to each verdict record (wall clock; includes queueing and the independent gate run; parallel gates overlap)' } : unavailable('no gate verdict recorded'),
      waits: { status: 'measured', count: waits.length, totalMs: waits.reduce((a, b) => a + b, 0), unresolved,
        basis: 'first refusal of a run to the next granted admission of the same phase (native journal); unresolved = runs never followed by a grant' },
      agentDurations: unavailable('sub-agent run time is not journaled; only verdict times are recorded'),
    },
    humanInterventions: events.length ? { status: 'recorded-partial', count: human.length, byNature, byActor,
      durationMs: declared.length ? { status: 'declared-partial', valueMs: declared.reduce((n, e) => n + e.data.preparationMs, 0), count: declared.length } : unavailable('no duration declared'),
      scope: 'interventions recorded through native lifecycle commands only; actions outside them are not observable' }
      : unavailable('no lifecycle instrumentation recorded: interventions outside native commands are not observable (unknown, not zero)'),
    observedConsumption: closure?.quota ? { status: Object.values(closure.quota.windows ?? {}).every(w => Number.isFinite(w.delta)) ? 'measured' : 'partial', scope: 'account-level', missionAttribution: 'not-inferred',
      windows: Object.fromEntries(Object.entries(closure.quota.windows ?? {}).map(([n, w]) => [n, w.delta ?? null])),
      windowStatus: Object.fromEntries(Object.entries(closure.quota.windows ?? {}).map(([n, w]) => [n, Number.isFinite(w.delta) ? 'measured' : `unavailable${w.status ? ` (${w.status})` : ''}`])) }
      : { scope: 'account-level', missionAttribution: 'not-inferred', ...unavailable(closure ? 'closure recorded no quota movement' : 'mission not closed') },
  };
}

const show = m => (m?.valueMs != null ? `${Math.round(m.valueMs / 1000)}s` : `unavailable (${m?.reason ?? 'unknown'})`);
/** @param {any} m */
function metricLines(m) {
  const g = m.subagentsAndWaits.gates, w = m.subagentsAndWaits.waits, h = m.humanInterventions, c = m.observedConsumption;
  return ['six metrics (INT-09Z):',
    `  1 mission duration: ${show(m.missionDuration)}`,
    `  2 native API time: ${show(m.nativeApiTime)}`,
    `  3 tools and tests: ${show(m.toolsAndTests)}`,
    `  4 sub-agents and waits: gates ${g.count != null ? `${g.count} verdicts, ${Math.round(g.totalMs / 1000)}s total, max ${Math.round(g.maxMs / 1000)}s (freeze to verdict)` : `unavailable (${g.reason})`}; waits ${w.count} (${Math.round(w.totalMs / 1000)}s)${w.unresolved ? `, ${w.unresolved} unresolved` : ''}`,
    `  5 human interventions: ${h.count != null ? `${h.count} recorded (${Object.entries(h.byNature).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; by actor ${Object.entries(h.byActor ?? {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'})` : `unavailable (${h.reason})`}`,
    `  6 observed consumption (account-level, not mission-attributed): ${c.windows ? Object.entries(c.windows).map(([n, v]) => `${n} ${v ?? `unknown (${c.windowStatus?.[n] ?? 'unavailable'})`}`).join(', ') : `unavailable (${c.reason})`}`];
}

/** Concise human summary. @param {any} report */
export function renderTelemetryReport(report) {
  const d = report.data ?? report;
  const fmt = v => (v === null || v === undefined ? 'unknown' : String(v));
  const q = d.quota.windows ? Object.entries(d.quota.windows).map(([n, w]) => `${n} ${fmt(w.delta ?? null)}${w.status === 'measured' ? '' : ` (${w.status})`}`).join(', ') : `unavailable (${d.quota.status ?? 'unknown'}${d.quota.reason ? `: ${d.quota.reason}` : ''})`;
  const phaseLine = Object.entries(d.phases).map(([p, v]) => `${p} ${v.admitted}/${v.admitted + v.refused}`).join(', ') || 'none';
  const b = d.budget;
  const budgetLines = b?.status === 'recorded' ? [
    `budget decision (historical, account-level, not mission-attributed; grants no admission): ${fmt(b.phase)} ${b.admitted === true ? 'admitted' : b.admitted === false ? 'refused' : 'unknown'}; recorded ${fmt(b.recordedAt)}; source ${fmt(b.source)}; measurement capture time unknown`,
    ...Object.entries(b.windows).map(([name, w]) => w.status === 'recorded'
      ? `  ${name}: consumed ${fmt(w.consumed)} / phase ${w.thresholdMode === 'estimate' ? 'estimate' : 'threshold'} ${fmt(w.threshold)} pp${w.thresholdMode ? `; hard threshold ${fmt(w.hardThreshold)} pp` : ''}; ceiling ${fmt(w.ceiling)} pp; reserves correction/validation/closure ${fmt(w.reserve.correction)}/${fmt(w.reserve.validation)}/${fmt(w.reserve.closure)} pp; basis ${fmt(w.basis)}; distance to refusal ${fmt(w.headroom?.distanceToRefusal)} pp; additional whole points before refusal ${fmt(w.headroom?.additionalWholePointsBeforeRefusal)}`
      : `  ${name}: unavailable (${w.reason})`),
  ] : [`budget decision: unavailable (${b?.reason ?? 'not recorded in this report'})`];
  return [
    `${d.task}: ${d.status}`,
    `duration: ${d.duration.execution.valueMs != null ? `${Math.round(d.duration.execution.valueMs / 1000)}s` : `unknown (${d.duration.execution.reason})`}; supervision: unknown`,
    `admissions (admitted/total): ${phaseLine}`,
    ...budgetLines,
    ...(b?.phase === 'validation' ? ['correction warning: validation admission does not guarantee subsequent correction; fresh admission and protected validation/closure reserves still apply.'] : []),
    `freezes ${d.overhead.freezes}, verdicts ${d.overhead.gateVerdicts.length}, corrections ${d.overhead.correctionsUsed}/${fmt(d.overhead.correctionAllowance)}`,
    `quota (account-level, not mission-attributed): ${q}`,
    `tokens: ${d.tokens.status}${d.tokens.reason ? ` (${d.tokens.reason})` : ''}`,
    `friction (partial instrumentation): native approval requests ${fmt(d.lifecycle?.nativeApprovalRequests?.count)}; manual terminal interventions ${fmt(d.lifecycle?.manualTerminalInterventions?.count)}; preparation ${d.lifecycle?.preparation?.valueMs == null ? 'unknown' : `${d.lifecycle.preparation.valueMs}ms (declared)`}; owner adjustments ${fmt(d.lifecycle?.ownerAdjustments?.count)}`,
    `acquisition strategies: ${Object.entries(d.acquisition.decisions).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; changes ${d.acquisition.changes.length}`,
    ...(d.metrics ? metricLines(d.metrics) : []),
    '',
  ].join('\n');
}


// Status executes no installed helper code and never evaluates/grants native consent.
// A ledger's existence is not consent, ingestion, or a collection receipt.
export async function telemetryStatus({ rollout, worktree, store, env = {} } = {}) {
  const utility = require('../../scripts/telemetry-context.cjs');
  if (!store) return { status: 'unavailable', reason: 'explicit-store-required', consent: 'not-evaluated', ingestion: 'unknown', ledger: 'not-checked', activated: false };
  const result = await utility.preflight({ rollout, worktree, store, env });
  return { status: result.state, reason: result.reason, checks: result.checks,
    consent: 'not-evaluated', ingestion: 'unknown', ledger: 'not-checked', activated: false,
    limitations: [...result.limitations, 'consent ledger presence does not establish granted native consent or ingestion', 'ready is prerequisite diagnosis only; declaration requires the actual current thread and native consent'] };
}

// No discovery, installation, consent write, ingestion, parent binding or identity substitution.
// The explicitly selected owner-trusted helpers retain native consent semantics.
export async function telemetryDeclare({ rollout, worktree, store, task, env = {}, dryRun = false } = {}) {
  if (![rollout, worktree, store, task].every(v => typeof v === 'string' && v.trim())) return { status: 'unavailable', reason: 'explicit-inputs-required', recorded: false };
  const utility = require('../../scripts/telemetry-context.cjs');
  // Check helpers before touching rollout contents; never substitute a helper implementation.
  try { utility.helperDirectory(env); }
  catch (error) { return { status: 'unavailable', reason: error.reason ?? 'permission-denied', recorded: false }; }
  if (dryRun) {
    const result = await telemetryStatus({ rollout, worktree, store, env });
    return { ...result, status: result.status === 'ready' ? 'planned' : 'unavailable', dryRun: true, recorded: false, consent: 'not-evaluated' };
  }
  try {
    const result = await utility.declare({ rollout, worktree, store, task, env });
    // Never return private thread identifiers, paths, or native metadata through this surface.
    return { status: 'declared', at: result.at, recorded: true, prospective: true, ingestion: 'unknown', activated: false };
  } catch (error) {
    return { status: 'unavailable', reason: error.code === 'TELEMETRY_PERMISSION' ? 'permission-denied'
      : error.code === 'TELEMETRY_HELPERS' ? error.reason : 'native-declaration-rejected', recorded: false };
  }
}
