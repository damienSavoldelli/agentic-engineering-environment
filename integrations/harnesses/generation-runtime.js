// Protected data view for the existing runner. No provider or executable uses this as its cwd.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { captureRegularFile } from './isolated-workspace.js';
import { readCurrentGenerationFiles } from './generation-store.js';
import { workspaceIdentityKey } from './trusted-exec.js';

export const projectGenerationKey = (root, options) => workspaceIdentityKey(root, options);

export async function prepareArtifactView({ root, plan, journalDir, repo, gitPath, env, signal, timeoutMs, stateDir }) {
  const projectKey = await projectGenerationKey(root, { stateDir });
  const names = [...new Set(plan.missions.flatMap(m => [...m.inputs, ...m.outputs]))];
  const { generation, files } = await readCurrentGenerationFiles({ repo, paths: names, gitPath, env, projectKey, signal, timeoutMs });
  const parent = path.join(journalDir, 'views');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const artifactRoot = await mkdtemp(path.join(parent, 'run-'));
  for (const file of names) {
    let bytes, mode = 0o600;
    if (files.has(file)) {
      bytes = files.get(file);
    } else {
      try { const captured = await captureRegularFile(root, file); bytes = captured.bytes; mode = captured.mode; }
      catch (error) { if (error.code !== 'ENOENT') throw error; continue; }
    }
    await mkdir(path.dirname(path.join(artifactRoot, file)), { recursive: true, mode: 0o700 });
    await writeFile(path.join(artifactRoot, file), bytes, { flag: 'wx', mode });
  }
  return { artifactRoot, generation: generation?.oid ?? null, projectKey };
}
