// Protected data view for the existing runner. No provider or executable uses this as its cwd.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { captureRegularFile } from './isolated-workspace.js';
import { readGeneration, readGenerationFile } from './generation-store.js';
import { realPathOf } from './trusted-exec.js';

export const projectGenerationKey = async root => createHash('sha256').update(await realPathOf(root)).digest('hex');

export async function prepareArtifactView({ root, plan, journalDir, repo, gitPath, env, signal, timeoutMs }) {
  const projectKey = await projectGenerationKey(root);
  const generation = await readGeneration({ repo, gitPath, env, projectKey, signal, timeoutMs });
  const parent = path.join(journalDir, 'views');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const artifactRoot = await mkdtemp(path.join(parent, 'run-'));
  const names = [...new Set(plan.missions.flatMap(m => [...m.inputs, ...m.outputs]))];
  for (const file of names) {
    let bytes, mode = 0o600;
    if (generation?.files.some(row => row.path === file)) {
      bytes = await readGenerationFile({ repo, oid: generation.oid, path: file, gitPath, env, projectKey, signal, timeoutMs });
    } else {
      try { const captured = await captureRegularFile(root, file); bytes = captured.bytes; mode = captured.mode; }
      catch (error) { if (error.code !== 'ENOENT') throw error; continue; }
    }
    await mkdir(path.dirname(path.join(artifactRoot, file)), { recursive: true, mode: 0o700 });
    await writeFile(path.join(artifactRoot, file), bytes, { flag: 'wx', mode });
  }
  return { artifactRoot, generation: generation?.oid ?? null, projectKey };
}
