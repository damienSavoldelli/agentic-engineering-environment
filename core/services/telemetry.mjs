// @ts-check
// INT-09D4.4 canonical `telemetry report`: one read-only, mission-scoped observability view composed
// from existing authoritative sources. Mission timing, phases, gates, corrections and strategy
// provenance come from the native mission journals (missionEvidence: validated, lock-free, no write);
// account-level quota comes from the recorded closure (quotaMovement); token usage comes only from the
// existing mission measurement interface (scripts/telemetry-measure.cjs) over a supplied native ledger.
// Nothing here ingests, declares, enables telemetry, acquires quota, contacts a provider or writes.
//
// Invariants: unavailable is never zero (`null` + an explicit status/reason); account-level quota is
// never mission attribution; provider-reported, estimated and not-computed metrics are labelled; no
// second event store or deduplication (the measurement interface owns identities and duplicates).
import { createRequire } from 'node:module';
import { missionEvidence } from '../../orchestration/native/mission.mjs';
import { sanitize } from './workflow.mjs';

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
    overhead: {
      freezes, gateVerdicts: verdicts, correctionsUsed,
      correctionAllowance: mission.policy?.correction?.maxCycles ?? null,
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
    limitations: [
      'Account-level quota includes concurrent sessions and is never mission-attributed usage.',
      'Token counters come only from the native ledger via the mission measurement interface; unknown stays unknown.',
      'Read-only: no ingestion, declaration, consent change, acquisition or provider contact.',
    ],
  };
  return { kind: KIND, version: 1, data };
}

/** Concise human summary. @param {any} report */
export function renderTelemetryReport(report) {
  const d = report.data ?? report;
  const fmt = v => (v === null || v === undefined ? 'unknown' : String(v));
  const q = d.quota.windows ? Object.entries(d.quota.windows).map(([n, w]) => `${n} ${fmt(w.delta ?? null)}${w.status === 'measured' ? '' : ` (${w.status})`}`).join(', ') : `unavailable (${d.quota.status ?? 'unknown'}${d.quota.reason ? `: ${d.quota.reason}` : ''})`;
  const phaseLine = Object.entries(d.phases).map(([p, v]) => `${p} ${v.admitted}/${v.admitted + v.refused}`).join(', ') || 'none';
  return [
    `${d.task}: ${d.status}`,
    `duration: ${d.duration.execution.valueMs != null ? `${Math.round(d.duration.execution.valueMs / 1000)}s` : `unknown (${d.duration.execution.reason})`}; supervision: unknown`,
    `admissions (admitted/total): ${phaseLine}`,
    `freezes ${d.overhead.freezes}, verdicts ${d.overhead.gateVerdicts.length}, corrections ${d.overhead.correctionsUsed}/${fmt(d.overhead.correctionAllowance)}`,
    `quota (account-level, not mission-attributed): ${q}`,
    `tokens: ${d.tokens.status}${d.tokens.reason ? ` (${d.tokens.reason})` : ''}`,
    `friction (partial instrumentation): native approval requests ${fmt(d.lifecycle?.nativeApprovalRequests?.count)}; manual terminal interventions ${fmt(d.lifecycle?.manualTerminalInterventions?.count)}; preparation ${d.lifecycle?.preparation?.valueMs == null ? 'unknown' : `${d.lifecycle.preparation.valueMs}ms (declared)`}`,
    `acquisition strategies: ${Object.entries(d.acquisition.decisions).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; changes ${d.acquisition.changes.length}`,
    '',
  ].join('\n');
}
