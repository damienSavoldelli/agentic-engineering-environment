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

const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// Declared inputs the mission is also authorized to write (edit in place).
export const editedInputs = mission => mission.inputs.filter(file => mission.outputs.includes(file));
function assertInputEvidence(inputs, mission) {
  if (!Array.isArray(inputs) || inputs.length !== mission.inputs.length ||
      inputs.some((e, i) => !e || Object.keys(e).length !== 2 || e.path !== mission.inputs[i] || !fingerprint(e.sha256))) throw new Error('invalid recorded input evidence');
}

// Keep the serialized key shape stable for existing native and backend journals.
// `inputEvidence` is the recorded original input state of an execution; when supplied the key is
// recomputed from it (never from a workspace the execution may have legitimately modified).
export async function missionKey(root, mission, done, identity, inputEvidence) {
  if (inputEvidence !== undefined) assertInputEvidence(inputEvidence, mission);
  for (const id of mission.dependsOn) {
    if (!await validEvidence(root, done.get(id).evidence)) throw new Error(`dependency evidence changed: ${id}`);
  }
  return hash(JSON.stringify({ mission, ...(identity !== undefined ? { execution: identity } : {}),
    inputs: inputEvidence ?? await snapshot(root, mission.inputs), dependencies: mission.dependsOn.map(id => {
      const r = done.get(id); return { key: r.key, result: r.result, evidence: r.evidence };
    }) }));
}

// Content-free drift of the current workspace from a recorded original input state. An input may
// differ only if it is a declared output whose current content is exactly the recorded evidence.
export async function inputDrift(root, mission, inputEvidence, evidence) {
  assertInputEvidence(inputEvidence, mission);
  let current;
  try { current = await snapshot(root, mission.inputs); } catch { return ['declared input missing or unreadable']; }
  return current.flatMap((file, i) => {
    if (file.sha256 === inputEvidence[i].sha256) return [];
    const output = mission.outputs.includes(file.path) && evidence.find(e => e.path === file.path);
    return output && output.sha256 === file.sha256 ? [] : [`input[${i}] changed outside recorded output evidence`];
  });
}

export function validateEvidenceRecord(record, mission) {
  validateResult(record.result, mission);
  if (record.inputs !== undefined) assertInputEvidence(record.inputs, mission);
  if (typeof record.key !== 'string' || !Array.isArray(record.evidence) ||
      JSON.stringify(record.evidence.map(e => e.path)) !== JSON.stringify(record.result.evidence) ||
      record.evidence.some(e => !/^[a-f0-9]{64}$/.test(e.sha256))) throw new Error('invalid journal evidence');
  if (record.publication != null) {
    const p = record.publication;
    if (typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== 4 ||
        typeof p.oid !== 'string' || !/^[a-f0-9]{40}$/.test(p.oid) ||
        !fingerprint(p.manifestSha256) || !fingerprint(p.receiptSha256) || !fingerprint(p.projectKey)) throw new Error('invalid journal publication evidence');
  } else if (Object.hasOwn(record, 'publication') && mission.executionConfig?.sandbox) throw new Error('missing journal publication evidence');
  return record;
}
