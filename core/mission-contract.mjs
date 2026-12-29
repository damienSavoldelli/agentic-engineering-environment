// Deterministic compact runner mission envelope. Pure: no I/O, scheduling or backend calls.
// Each fact appears once: inputs as fingerprints, the candidate once by evidence only, peers by reference.
export const CONTRACT_VERSION = 'aee-mission/3';
export const RUNNER_INSTRUCTIONS = 'Perform this mission using the existing native configuration and any methodology explicitly required by the mission. Do not spawn or delegate additional agent sessions. Do not select or change model or reasoning effort. Do not bypass approvals or change permissions. No remote operations, publication, push, paid API, or fallback. Never add AI co-author trailers or AI attribution to commits or pull requests; preserve the configured Git identity. Return only the specified structured result. Evidence lists declared output paths verbatim, nothing else: no hashes, commands, checks or notes. Completed requires all declared output files. Report blocked if acceptance cannot be met.';
// Native Codex/Claude adapters pass the schema through --output-schema / --json-schema.
export const NATIVE_SCHEMA_REFERENCE = 'enforced by the native harness output schema';

const verdict = ({ id, result }) => ({ id, status: result.status, summary: result.summary });

/**
 * @param mission       validated mission contract
 * @param inputEvidence [{ path, sha256 }] for mission.inputs, in declared order
 * @param dependencies  [{ id, result, evidence }] in mission.dependsOn order
 * @param candidateId   deliver id when this mission is an independent check
 * @param correctionFeedback [{ id, result }] check verdicts for the deliver mission
 * @param resultSchema  embedded only when the backend cannot enforce it natively
 * @param verificationPlan { path, sha256 } gate-view verification plan (INT-09G.3), check missions only:
 *   a reference to required/reusable evidence, never peer verdicts; it does not replace the check itself
 */
export function buildMissionEnvelope({ mission, inputEvidence, dependencies = [], candidateId, correctionFeedback = [], resultSchema, verificationPlan }) {
  const candidate = candidateId === undefined ? undefined : dependencies.find(d => d.id === candidateId);
  if (candidateId !== undefined && !candidate) throw new Error('check mission must depend on its candidate');
  if (verificationPlan !== undefined && (candidateId === undefined || !verificationPlan || Object.keys(verificationPlan).length !== 2 ||
      typeof verificationPlan.path !== 'string' || !verificationPlan.path.trim() || !/^[a-f0-9]{64}$/.test(verificationPlan.sha256 ?? ''))) throw new Error('verificationPlan must be { path, sha256 } on a check mission');
  // inputs/dependsOn are carried by inputEvidence/dependencyResults; harness fields stay out of the prompt.
  return {
    contract: CONTRACT_VERSION,
    mission: { id: mission.id, prompt: mission.prompt, acceptance: mission.acceptance, outputs: mission.outputs },
    inputEvidence,
    ...(candidate ? { candidateEvidence: candidate.evidence } : {}),
    ...(verificationPlan ? { verificationPlan } : {}),
    // Evidence paths equal result.evidence (journal invariant), so only fingerprints are sent.
    // A check sees the candidate by evidence only: the author's summary is self-report, not proof.
    dependencyResults: dependencies.map(d => d.id === candidateId
      ? { id: d.id, status: d.result.status, evidence: 'candidateEvidence' }
      : { ...verdict(d), evidence: d.evidence }),
    ...(correctionFeedback.length ? { correctionFeedback: correctionFeedback.map(f => ({ ...verdict(f), evidence: f.result.evidence })) } : {}),
    instructions: RUNNER_INSTRUCTIONS,
    resultSchema: resultSchema ?? NATIVE_SCHEMA_REFERENCE,
  };
}
