// Explicit policy files only. Owner attestation is distinct from generic --yes.
import path from 'node:path';
import { fail, ok } from '../../cli/result.mjs';
import { applyGovernanceChange, prepareGovernanceChange, readGovernanceFile, resolveGovernance, saveGovernanceConfig } from '../../core/services/governance.mjs';

export function createGovernanceHandlers() {
  const handler = run => ({ render: data => JSON.stringify(data, null, 2) + '\n', run: async (request, context) => {
    try { const result = await run(request.options, context); const data = { ...result, kind: 'aee.' + context.command, version: 1 }; return ['refused','failed'].includes(result.status) ? fail('refused', 'Governance mutation refused', {}, [], [], data) : ok(data); }
    catch (error) { return fail('refused', 'Governance request refused', { reason: String(error.message).split('\n')[0] }); }
  } });
  const file = (value, c) => { if (!value) throw new Error('explicit file required'); return path.resolve(c.cwd, value); };
  return {
    'governance.policy': handler((o, c) => resolveGovernance(Object.fromEntries(['user','project','mission'].map(k => [k+'File', o[k+'-policy'] ? file(o[k+'-policy'], c) : undefined])))),
    'governance.plan': handler((o, c) => { const { changes, reason } = readGovernanceFile(file(o.file, c)).data; return prepareGovernanceChange({ dir: file(o.dir, c), changes, reason }); }),
    'governance.apply': handler((o, c) => {
      const plan = readGovernanceFile(file(o.file, c)).data;
      if (c.dryRun) return { status: 'preview', plan, admission: false, mutated: false };
      return applyGovernanceChange({ dir: file(o.dir, c), plan, ownerAuthorized: o['owner-attested'] === true });
    }),
    'governance.config': handler((o, c) => {
      const config = readGovernanceFile(file(o.config, c)).data;
      resolveGovernance({ userFile: file(o.config, c) });
      if (c.dryRun) return { status: 'preview', config, admission: false, mutated: false };
      return saveGovernanceConfig({ base: file(o.dir, c), file: o.file, config, expected: o.expected, ownerAuthorized: o['owner-attested'] === true });
    }),
  };
}
