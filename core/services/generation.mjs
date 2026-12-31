// Owner-facing access to the Git artifact store; never applies changes to a checkout.
import path from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { canonical } from '../evidence-provenance.mjs';
import { captureRegularFile } from '../../integrations/harnesses/isolated-workspace.js';
import { readGeneration, publishGeneration, exportGeneration, maintainGeneration } from '../../integrations/harnesses/generation-store.js';
import { prepareArtifactView, projectGenerationKey } from '../../integrations/harnesses/generation-runtime.js';
import { quarantineRoot, quarantineStatus, quarantineClear, resolveTrustedGit, trustSet, trustedEnv, writableRoots, untrustedLocation } from '../../integrations/harnesses/trusted-exec.js';
const failure = error => ({ status: 'refused', errors: [{ code: 'generation-refused', message: String(error.message).slice(0, 300) }] });
const isolatedRoot = () => process.env.AEE_ISOLATION_DIR ?? path.join(homedir(), '.local', 'share', 'aee-workspaces');
async function context(cwd) {
  const stateDir = quarantineRoot();
  if (!stateDir) throw new Error('an absolute AEE_STATE_DIR is required');
  const projectKey = await projectGenerationKey(cwd, { stateDir }), roots = await writableRoots(cwd);
  const env = await trustedEnv(roots), gitPath = await resolveTrustedGit({ roots, env });
  const repo = path.join(stateDir, 'generations', `${projectKey}.git`);
  if (await untrustedLocation(repo, roots)) throw new Error('generation store must remain outside sandbox-writable roots');
  return { repo, projectKey, gitPath, env, stateDir, roots };
}
export async function inspectGeneration({ cwd }) {
  try {
    const c = await context(cwd), generation = await readGeneration(c), pending = await quarantineStatus(c.stateDir, cwd);
    return { status: generation ? 'published' : 'empty', generation: generation?.oid ?? null,
      files: generation?.files ?? [], pending: pending ? { status: pending.status, receipt: pending.receiptDir ?? null, reason: pending.reason ?? null } : null };
  } catch (error) { return failure(error); }
}
// Trusted session-service reader, never a provider call or an owner attestation substitute.
export async function publishedExecutionEvidence({ cwd, directory, plan, mission, start, generation }) {
  if (typeof generation !== 'string' || !/^[a-f0-9]{40}$/.test(generation)) throw new Error('an explicit published generation identifier is required');
  const c = await context(cwd), g = await readGeneration({ ...c, oid: generation, sandboxRoots: c.roots });
  if (!g || g.manifest.receipt.executionKey !== start.key ||
      g.manifest.receipt.mission !== createHash('sha256').update(canonical(mission)).digest('hex')) throw new Error('published generation does not bind this execution and mission');
  const expectedEvidence = mission.outputs.map(file => {
    const item = g.files.find(f => f.path === file);
    if (!item) throw new Error('published generation omits a declared output');
    return { path: file, sha256: item.sha256 };
  });
  const view = await prepareArtifactView({ root: cwd, plan, journalDir: directory, repo: c.repo, gitPath: c.gitPath, env: c.env, stateDir: c.stateDir });
  return { artifactRoot: view.artifactRoot, expectedEvidence,
    result: { status: 'completed', summary: 'Recovered verified published outputs', evidence: [...mission.outputs] },
    publication: { oid: g.oid, manifestSha256: g.manifestSha256, receiptSha256: g.manifest.receipt.manifestSha256, projectKey: c.projectKey },
    verifyUnchanged: async () => {
      await readGeneration({ ...c, oid: generation, sandboxRoots: c.roots });
      if ((await readGeneration(c))?.oid !== view.generation) throw new Error('published generation changed during reconciliation');
    } };
}
export async function exportProjectGeneration({ cwd, generation, outputFile, dryRun = false }) {
  try {
    if (!path.isAbsolute(outputFile ?? '')) throw new Error('an explicit absolute new patch path is required');
    const c = await context(cwd);
    const result = await exportGeneration({ ...c, oid: generation, outputFile, dryRun, sandboxRoots: await writableRoots(isolatedRoot()) });
    return { status: dryRun ? 'would-export' : 'exported', ...result, outputFile,
      ownerNext: ['git apply --stat PATCH', 'git apply --check --index PATCH', 'git apply --index PATCH'],
      limitations: ['Export does not apply or execute changes. Stop concurrent checkout edits before owner-controlled application; Git apply is not atomic generation publication.'] };
  } catch (error) { return failure(error); }
}
export async function publishProjectReceipt({ cwd, receiptDir, authorizationFile, ownerAttested, dryRun = false }) {
  try {
    if (ownerAttested !== true) throw new Error('explicit owner attestation required for deferred publication');
    if (!path.isAbsolute(receiptDir ?? '')) throw new Error('an absolute protected receipt directory is required');
    const c = await context(cwd), sandboxRoots = await writableRoots(isolatedRoot());
    if (await untrustedLocation(receiptDir, sandboxRoots)) throw new Error('receipt is sandbox-writable');
    const captured = await captureRegularFile(receiptDir, 'manifest.json');
    const manifest = JSON.parse(captured.bytes.toString('utf8'));
    const receipt = { receiptDir, manifest, manifestSha256: captured.sha256 };
    const current = await quarantineStatus(c.stateDir, cwd);
    if (current && current.receiptDir !== receiptDir) throw new Error('another receipt owns the workspace quarantine');
    const published = await publishGeneration({ ...c, receipt, expectedOid: manifest.parentGeneration, authorizationFile, sandboxRoots, dryRun });
    if (dryRun) return { status: 'would-publish', parent: published.parent, files: published.files, receiptSha256: receipt.manifestSha256, executionAuthorized: false };
    if (current && !await quarantineClear(c.stateDir, cwd, { event: 'published', owner: true, run: current.run,
      binding: { kind: 'isolated-generation', projectKey: c.projectKey, generation: published.oid, receiptSha256: receipt.manifestSha256, trustSet: await trustSet(cwd) } })) throw new Error('published generation retained but quarantine ownership changed');
    return { status: 'published', generation: published.oid, receiptSha256: receipt.manifestSha256, executionAuthorized: false };
  } catch (error) { return failure(error); }
}

export async function maintainProjectGeneration({ cwd, ownerAttested, writersStopped, dryRun = false, planSha256 }) {
  try {
    const c = await context(cwd);
    const result = await maintainGeneration({ ...c, sandboxRoots: [...c.roots, ...await writableRoots(isolatedRoot())], ownerAttested, writersStopped, dryRun, planSha256 });
    return { status: dryRun ? 'would-maintain' : 'maintained', ...result };
  } catch (error) { return failure(error); }
}
