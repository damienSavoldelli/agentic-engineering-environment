// @ts-check
// Shared CLI adapters only. C owns planning, state comparison, journals and apply.
import { CliError, fail, ok } from './result.mjs';
import { enforceGate } from './run.mjs';

const NATIVE = Object.freeze({ ownership: 'native', require: ['harness', 'scope'], rootWhen: { scope: ['global'] } });
const confirmed = context => ['yes', 'prompt'].includes(context.gate?.satisfiedBy);
const conflictCodes = new Set(['stale-plan', 'drifted', 'snapshot-modified', 'journal-invalid', 'metadata-invalid']);

/** Preserve service evidence and distinguish conflict from refusal; unknown outcomes fail closed. */
function response(kind, result, success) {
  const data = { ...result, kind, version: 1 };
  if (success.includes(result?.status)) return ok(data);
  const code = result?.status === 'failed' ? 'failed' : result?.errors?.some(e => conflictCodes.has(e.code)) ? 'conflict' : 'refused';
  return fail(code, 'Resource operation did not complete; inspect the retained plan and journal evidence', {}, [], [], data);
}

/**
 * Gate a C-owned transaction plan before apply (recovery or transaction rollback).
 * The inspected C interface supports native Claude Code project files only. A wider
 * native scope requires a C service contract, never ambient-root inference here.
 * Returns apply flags, not a transferable authorization token. Call on every plan.
 * @param {any} request @param {any} context @param {any} plan
 */
export async function authorizeResourcePlan(request, context, plan) {
  if (plan?.status !== 'ready' || !['confirmation', 'consent'].includes(plan.gate) || !/^[a-f0-9]{64}$/.test(plan.precondition ?? '')) {
    throw new CliError('refused', 'Incomplete or uncertain resource plan; apply is blocked');
  }
  const o = request.options;
  if (o.key !== undefined && (plan.gate === 'consent' || o.harness !== undefined || o.scope !== undefined)) {
    throw new CliError('usage', '--key selects AEE configuration and cannot be combined with native resource selection');
  }
  if (o.expected !== undefined && o.expected !== plan.precondition) throw new CliError('conflict', 'Expected state does not match the current resource plan');
  if (o.root !== undefined) throw new CliError('refused', 'The C transaction service supports project resources only; external roots and legacy global sidecars are not inferred');
  if (plan.gate === 'consent') {
    // Re-evaluate the stronger gate after planning, even if the initial dispatcher
    // gate was confirmation. A prompt or transaction ID cannot supply native consent.
    const command = context.registry.index.get(context.command);
    await enforceGate({ ...command, gate: 'consent', gateRules: [], target: NATIVE },
      { args: request.arguments, options: o }, {}, false);
    if (o.harness?.length !== 1 || o.harness[0] !== 'claude-code' || o.scope !== 'project') {
      throw new CliError('refused', 'This C service requires consent for claude-code project resources');
    }
  } else if (o.harness !== undefined || o.scope !== undefined) {
    throw new CliError('conflict', 'Native selection does not match the AEE-owned resource plan');
  }
  if (context.dryRun) return Object.freeze({ expected: plan.precondition, confirmed: false });
  if (!confirmed(context)) throw new CliError('refused', 'Resource mutation requires confirmation');
  return Object.freeze({ expected: plan.precondition, confirmed: true,
    ...(plan.gate === 'consent' ? { consent: Object.freeze({ harness: o.harness[0], scope: o.scope }) } : {}) });
}

/**
 * Bind the shared grammar to the existing C service without duplicating recovery.
 * C.6D3 statically supplies planRecovery/applyRecovery from core/services/recovery.mjs.
 * @param {{planRecovery: Function, applyRecovery: Function}} service
 */
export function createRecoveryHandler(service) {
  return {
    run: async (request, context) => {
      const { transaction, action } = request.options;
      const input = { directory: context.cwd, transaction };
      const plan = await service.planRecovery(input);
      if (plan?.status !== 'ready') return response('aee.project.recover', { ...plan, dryRun: context.dryRun },
        plan?.transaction === transaction && ['recovered-reverted', 'recovered-accepted'].includes(plan?.state) ? ['unchanged'] : []);
      if (plan.transaction !== transaction || !['applying', 'recovery-required'].includes(plan.state) ||
          !Array.isArray(plan.files) || !Array.isArray(plan.outcomes) || !plan.outcomes.includes(action) || !['revert', 'accept'].includes(action)) {
        return fail('refused', 'Recovery action or transaction does not match the current plan');
      }
      const flags = await authorizeResourcePlan(request, context, plan);
      if (context.dryRun) return response('aee.project.recover', { ...plan, action, dryRun: true }, ['ready']);
      // The C service re-plans and compares expected state before journaled mutation.
      return response('aee.project.recover', await service.applyRecovery({ ...input, outcome: action, ...flags }), ['recovered', 'unchanged']);
    },
    render: data => `${JSON.stringify(data, null, 2)}\n`,
  };
}

/**
 * Translate only an exact, current unpin gate into the C setPin input. Dry-run
 * callers receive no mutation consent and must use C's read-only snapshot listing.
 * @param {any} request @param {any} context
 */
export function snapshotUnpinInput(request, context) {
  const target = context.gate?.target;
  const id = request.arguments.id;
  if (context.command !== 'config.snapshots.unpin' || target?.command !== context.command || target.directory !== context.cwd || target.ownership !== 'aee' ||
      target.scope !== 'project' || target.resource?.kind !== 'snapshot' || target.resource.id !== id) {
    throw new CliError('refused', 'Snapshot consent does not identify this exact protected resource');
  }
  if (context.dryRun) return Object.freeze({ directory: context.cwd, transaction: id, pinned: false });
  if (context.gate.class !== 'consent' || context.gate.satisfiedBy !== 'yes') throw new CliError('refused', 'Snapshot unpin requires exact resource consent');
  return Object.freeze({ directory: context.cwd, transaction: id, pinned: false,
    consent: Object.freeze({ scope: 'project', resource: Object.freeze({ kind: 'snapshot', id }) }) });
}
