// Prospective technical-evidence continuity; fingerprints are integrity, not authentication.
import { createHash } from 'node:crypto';
import { canonical } from './evidence-provenance.mjs';
import { validateManifest, planVerification } from './verification-plan.mjs';
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const commit = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
const mission = v => typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(v);
const kinds = new Set(['test', 'check', 'structural']);
const fields = new Set(['id', 'kind', 'activity', 'covers', 'result', 'inputs', 'watch', 'environment', 'scope', 'candidate', 'recordedAt', 'durationMs', 'expiresAt']);
function manifestData(value) {
  validateManifest(value);
  if (!commit(value.candidate)) throw new Error('source candidate must be a full commit');
  return value;
}
function receiptData(value) {
  if (!value || value.kind !== 'aee.evidence.handoff' || value.version !== 1 || !value.source || !value.target || !mission(value.source.mission) || !mission(value.target.mission) || !commit(value.source.candidate) || !commit(value.target.candidate)) throw new Error('invalid evidence handoff');
  const exact = (object, keys) => object && Object.keys(object).sort().join() === [...keys].sort().join();
  if (!exact(value, ['kind','version','createdAt','source','target','lineage','parentFingerprint','reason','evidence','fingerprint']) || !exact(value.source, ['mission','originMission','candidate','manifestSha256','attribution']) || !exact(value.target, ['mission','candidate'])) throw new Error('unknown handoff payload');
  if (!mission(value.source.originMission) || !/^[a-f0-9]{64}$/.test(value.source.manifestSha256 ?? '') || value.source.attribution !== 'caller-declared; not native attestation' || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 500 || !Number.isFinite(Date.parse(value.createdAt))) throw new Error('invalid handoff metadata');
  if (!Array.isArray(value.evidence) || !value.evidence.length || value.evidence.length > 100) throw new Error('invalid technical handoff payload');
  const invalidItem = e => !e || !kinds.has(e.kind) || Object.keys(e).some(k => !fields.has(k)) || !(e.inputs?.length || e.watch);
  if (value.evidence.some(invalidItem) || new Set(value.evidence.map(e => e.id)).size !== value.evidence.length) throw new Error('invalid technical handoff payload');
  const { fingerprint, ...body } = value;
  if (fingerprint !== digest(body)) throw new Error('handoff fingerprint mismatch');
  if (!Array.isArray(value.lineage) || value.lineage.length > 100 || new Set(value.lineage).size !== value.lineage.length || value.lineage.some(v => !mission(v)) || value.lineage[0] !== value.source.originMission || value.lineage.at(-2) !== value.source.mission || value.lineage.at(-1) !== value.target.mission) throw new Error('invalid or circular handoff lineage');
  if (value.parentFingerprint === null && (value.lineage.length !== 2 || value.source.originMission !== value.source.mission)) throw new Error('unbound handoff lineage');
  if (value.parentFingerprint !== null && !/^[a-f0-9]{64}$/.test(value.parentFingerprint ?? '')) throw new Error('invalid predecessor fingerprint');
  return value;
}
/** Caller declares the mission association; no native verdict or authorization is imported. */
export function createEvidenceHandoff({ sourceMission, targetMission, targetCandidate, sourceManifest, evidenceIds, previous = null, reason, now = Date.now() }) {
  const source = manifestData(sourceManifest);
  if (!mission(sourceMission) || !mission(targetMission) || sourceMission === targetMission || !commit(targetCandidate) || !Number.isFinite(now) || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('explicit distinct mission/candidate/reason required');
  if (!Array.isArray(evidenceIds) || !evidenceIds.length || evidenceIds.length > 100 || new Set(evidenceIds).size !== evidenceIds.length) throw new Error('distinct technical evidence ids required');
  const evidence = evidenceIds.map(id => {
    const e = source.evidence.find(e => e.id === id);
    if (!e || !kinds.has(e.kind) || Object.keys(e).some(k => !fields.has(k))) throw new Error('handoff accepts only understood technical evidence, never review/acceptance records');
    if (!(e.inputs?.length || e.watch)) throw new Error('handoff evidence must bind inputs or a watched scope');
    return structuredClone(e);
  });
  let lineage = [sourceMission], parentFingerprint = null;
  if (previous !== null) {
    receiptData(previous);
    if (previous.target.mission !== sourceMission || previous.target.candidate !== source.candidate) throw new Error('previous handoff does not bind source');
    lineage = [...previous.lineage]; parentFingerprint = previous.fingerprint;
  }
  if (lineage.length >= 100) throw new Error('handoff lineage exceeds limit');
  if (lineage.includes(targetMission)) throw new Error('circular evidence handoff');
  lineage.push(targetMission);
  const body = { kind: 'aee.evidence.handoff', version: 1, createdAt: new Date(now).toISOString(),
    source: { mission: sourceMission, originMission: lineage[0], candidate: source.candidate, manifestSha256: digest(source), attribution: 'caller-declared; not native attestation' },
    target: { mission: targetMission, candidate: targetCandidate }, lineage, parentFingerprint,
    reason: reason.trim(), evidence };
  return { ...body, fingerprint: digest(body) };
}
/** observations are resolved afresh by the existing G3 readers; absence stays unknown. */
export function verifyEvidenceHandoff(handoff, { sourceManifest, targetMission, targetCandidate, observations, previous = null, ancestors = [], currentRisks = [] } = {}) {
  try {
    const h = receiptData(handoff), source = manifestData(sourceManifest);
    if (!observations || !(observations.files instanceof Map) || !(observations.changes instanceof Map) || !observations.environment || !Number.isFinite(observations.now)) throw new Error('fresh input/watch/environment observations and clock required');
    if (h.target.mission !== targetMission || h.target.candidate !== targetCandidate) throw new Error('handoff target mismatch');
    if (source.candidate !== h.source.candidate || digest(source) !== h.source.manifestSha256) throw new Error('handoff source manifest changed');
    if (!Array.isArray(ancestors) || ancestors.length > 99) throw new Error('bounded ancestor receipts required');
    const witnesses = new Map();
    for (const receipt of [...(previous ? [previous] : []), ...ancestors]) {
      receiptData(receipt);
      witnesses.set(receipt.fingerprint, receipt);
    }
    let cursor = h; const seen = new Set([h.fingerprint]);
    while (cursor.parentFingerprint !== null) {
      const parent = witnesses.get(cursor.parentFingerprint);
      if (!parent || seen.has(parent.fingerprint)) throw new Error('previous handoff unavailable, changed or circular');
      if (parent.target.mission !== cursor.source.mission || parent.target.candidate !== cursor.source.candidate || canonical(cursor.lineage) !== canonical([...parent.lineage, cursor.target.mission])) throw new Error('predecessor does not bind source and lineage');
      seen.add(parent.fingerprint); cursor = parent;
    }
    for (const e of h.evidence) {
      const original = source.evidence.find(v => v.id === e.id);
      if (!original || !kinds.has(e.kind) || canonical(original) !== canonical(e)) throw new Error('handoff technical evidence changed');
    }
    if (!Array.isArray(currentRisks)) throw new Error('current risks must be an array');
    const risks = new Map();
    for (const risk of [...(source.risks ?? []), ...currentRisks]) {
      if (!risk || typeof risk.id !== 'string') throw new Error('invalid current risk');
      if (risks.has(risk.id) && canonical(risks.get(risk.id)) !== canonical(risk)) throw new Error('conflicting source/current risk');
      risks.set(risk.id, structuredClone(risk));
    }
    const manifest = { kind: source.kind, version: source.version, candidate: targetCandidate,
      criteria: source.criteria.filter(c => h.evidence.some(e => (e.covers ?? []).includes(c.id))),
      evidence: structuredClone(h.evidence), risks: [...risks.values()] };
    const plan = planVerification(manifest, observations ?? {}, { gateView: true });
    return { status: 'verified', fingerprint: h.fingerprint, source: h.source, target: h.target, plan,
      admission: false, qualificationTransferred: false, limitations: ['Mission association is caller-declared.', 'Native admissions and independent gates are never inherited.', 'Current inputs/environment/watch applicability are resolved by G3, not by this receipt.'] };
  } catch (error) { return { status: 'refused', reason: error.message, admission: false, qualificationTransferred: false }; }
}
