import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateResult } from './mission-policy.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');

async function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || path.normalize(relative) !== relative || relative === '..' || relative.startsWith(`..${path.sep}`)) throw new Error('evidence path must be a normalized workspace-relative file');
  const resolved = await realpath(path.join(root, relative));
  if (!resolved.startsWith(root + path.sep)) throw new Error('evidence escapes workspace');
  return resolved;
}
export async function snapshot(root, files) {
  return Promise.all(files.map(async file => ({ path: file, sha256: hash(await readFile(await safeFile(root, file))) })));
}
export async function validEvidence(root, evidence) {
  try { return JSON.stringify(await snapshot(root, evidence.map(e => e.path))) === JSON.stringify(evidence); } catch { return false; }
}

// Keep the serialized key shape stable for existing native and backend journals.
export async function missionKey(root, mission, done, identity) {
  for (const id of mission.dependsOn) {
    if (!await validEvidence(root, done.get(id).evidence)) throw new Error(`dependency evidence changed: ${id}`);
  }
  return hash(JSON.stringify({ mission, ...(identity !== undefined ? { execution: identity } : {}),
    inputs: await snapshot(root, mission.inputs), dependencies: mission.dependsOn.map(id => {
      const r = done.get(id); return { key: r.key, result: r.result, evidence: r.evidence };
    }) }));
}

export function validateEvidenceRecord(record, mission) {
  validateResult(record.result, mission);
  if (typeof record.key !== 'string' || !Array.isArray(record.evidence) ||
      JSON.stringify(record.evidence.map(e => e.path)) !== JSON.stringify(record.result.evidence) ||
      record.evidence.some(e => !/^[a-f0-9]{64}$/.test(e.sha256))) throw new Error('invalid journal evidence');
  return record;
}
