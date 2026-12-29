#!/usr/bin/env node
// Explicit repository fixtures, not a repository scan or native context/token telemetry.
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { CONTEXT_ROLES, inventoryContext, buildRoleContext, measureRoleContext, retrieveContext } from '../core/services/context.mjs';

const directory = fileURLToPath(new URL('../', import.meta.url));
const source = (id, path, extra = {}) => ({ id, path, authority: 'project', scope: 'repository',
  applicability: 'current mission', roles: CONTEXT_ROLES, kind: 'instruction', origin: 'owner', ...extra });
const common = [source('project', 'AGENTS.md'), source('native', 'templates/missions/native.md', { authority: 'mission', scope: 'native mission' }),
  source('delegation', 'core/policies/delegation.md'), source('role-rules', 'agents/README.md'),
  ...['Executor', 'Explorer', 'Validator', 'Reviewer'].map(role => source(`role-${role}`, `agents/${role.toLowerCase()}.md`, { kind: 'role', roles: [role] })),
  source('candidate-input', 'core/mission-contract.mjs', { kind: 'input', origin: 'author' })];

export async function runContextFixtures({ timings = false } = {}) {
  const rows = [];
  for (const [fixture, sources] of [
    ['minimal-no-duplicate', [common[0]]],
    ['representative-no-duplicate', common],
    ['representative-repeated-instructions', [...common, source('project-repeat', 'AGENTS.md'),
      source('native-repeat', 'templates/missions/native.md', { authority: 'mission', scope: 'native mission' })]],
  ]) {
    const start = performance.now();
    const inventory = await inventoryContext({ directory, sources });
    const inventoryMs = performance.now() - start;
    for (const role of CONTEXT_ROLES) for (const loading of ['fallback', 'attested-loaded-fixture']) {
      const session = 'deterministic-fixture';
      const loaded = loading === 'fallback' ? [] : inventory.entries.filter(e => ['instruction', 'role'].includes(e.kind))
        .map(e => ({ id: e.id, sha256: e.sha256, session, via: 'native-harness' }));
      const preparationStart = performance.now();
      const packet = buildRoleContext({ inventory, role, session, loaded });
      const preparationMs = performance.now() - preparationStart;
      const retrievalStart = performance.now();
      const ids = packet.entries.filter(e => e.representation === 'retrieve').map(e => e.id);
      const retrieved = ids.length ? await retrieveContext({ directory, packet, ids }) : [];
      const retrievalMs = performance.now() - retrievalStart;
      const measurement = measureRoleContext({ inventory, packet });
      const retrievalTransmittedBytes = ids.length ? Buffer.byteLength(JSON.stringify(retrieved), 'utf8') : 0;
      rows.push({ fixture, loading, inventoryFingerprint: inventory.fingerprint,
        ...measurement, allSelectedContentBytes: inventory.selectedBytes,
        roleExcludedBytes: inventory.selectedBytes - measurement.selectedContentBytes,
        retrievalTransmittedBytes,
        afterIncludingRetrievalBytes: measurement.afterTransmittedBytes + retrievalTransmittedBytes,
        preparation: { selectedEntries: inventory.entries.length, distinctFiles: inventory.evidence.length,
          basis: 'one bounded content read plus one existing evidence snapshot read per distinct file; no directory traversal' },
        ...(timings ? { observedOverheadMs: { inventory: inventoryMs, packet: preparationMs, retrieval: retrievalMs } } : {}) });
    }
  }
  return { schema: 'aee-context-measurement/1', basis: 'deterministic equivalent selected UTF-8 content; serialized JSON bytes',
    fixtureStatus: 'synthetic selection of real repository instructions; attested-loaded rows simulate loading, not host observations',
    overhead: timings ? 'measured local wall time; includes scheduling/cache noise, not deterministic or native harness overhead' : 'timing not selected; use --timings for observed preparation/retrieval wall time',
    nativeMeasurement: 'not collected; existing telemetry service remains opt-in and unchanged', rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).some(a => a !== '--timings')) throw new Error('usage: node scripts/measure-context.mjs [--timings]');
  process.stdout.write(JSON.stringify(await runContextFixtures({ timings: process.argv.includes('--timings') }), null, 2) + '\n');
}
