import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runMission } from './lifecycle.js';
import { inspectSession, waitForSession, recoverSession, reconcileExecution } from './session.js';

// Budget file: { policy, baseline?, closure?, snapshotCommand: [absolute executable, ...args] }.
// The owner-selected command prints one normalized snapshot; no quota access is built in.
async function loadBudget(file) {
  const { snapshotCommand, ...budget } = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(snapshotCommand) || !snapshotCommand.length || !snapshotCommand.every(a => typeof a === 'string') || !snapshotCommand[0].startsWith('/')) {
    throw new Error('budget snapshotCommand must be an argument array with an absolute executable');
  }
  return { ...budget, snapshot: async ({ signal }) =>
    JSON.parse((await promisify(execFile)(snapshotCommand[0], snapshotCommand.slice(1), { signal, timeout: 30000, maxBuffer: 1 << 20 })).stdout) };
}

const controller = new AbortController();
const interrupt = () => controller.abort(new Error('interrupted'));
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
try {
  const args = process.argv.slice(2);
  const usage = 'usage: node src/cli.js <plan.json> [--budget <budget.json>] [--require-gates] [--recover-abandoned] | status | wait [--timeout-ms <n>] | recover [--stopped-confirmed] | reconcile <plan.json> --mission <id> (--failed [--owner-attested] | --journaled | --result <result.json> | --generation <oid>) (current working directory)';
  // Session commands operate on the existing private journal; none dispatches work.
  if (args[0] === 'status' && args.length === 1) {
    console.log(JSON.stringify(await inspectSession(), null, 2));
  } else if (args[0] === 'wait' && (args.length === 1 || (args.length === 3 && args[1] === '--timeout-ms' && /^[1-9]\d*$/.test(args[2])))) {
    const result = await waitForSession({ signal: controller.signal, ...(args[2] ? { timeoutMs: Number(args[2]) } : {}) });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.waited === 'timeout' ? 3 : result.state === 'closed' ? 0 : 1;
  } else if (args[0] === 'recover' && (args.length === 1 || (args.length === 2 && args[1] === '--stopped-confirmed'))) {
    const result = await recoverSession({ stoppedConfirmed: args.length === 2 });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.recovered ? 0 : 1;
  } else if (args[0] === 'reconcile') {
    const valid = args[2] === '--mission' && typeof args[3] === 'string' &&
      ((args.length === 5 && ['--failed', '--journaled'].includes(args[4])) || (args.length === 6 && args[4] === '--failed' && args[5] === '--owner-attested') ||
       (args.length === 6 && ['--result', '--generation'].includes(args[4])));
    if (!valid) throw new Error(usage);
    const plan = JSON.parse(await readFile(args[1], 'utf8'));
    const outcome = { '--failed': 'failed', '--journaled': 'journaled', '--result': 'succeeded', '--generation': 'published' }[args[4]];
    const result = outcome === 'published'
      ? await (await import('../../../services/session/index.mjs')).reconcile({ cwd: process.cwd(), planFile: args[1], missionId: args[3], outcome, generation: args[5] })
      : await reconcileExecution({ plan, missionId: args[3], outcome, ownerAttested: args[5] === '--owner-attested',
        ...(outcome === 'succeeded' ? { result: JSON.parse(await readFile(args[5], 'utf8')) } : {}) });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.reconciled ? 0 : 1;
  } else {
    // One launch runs the integrated lifecycle: session admission, runner, closure, final status.
    const flags = ['--require-gates', '--recover-abandoned'];
    const options = args.slice(1);
    const rest = options.filter(arg => !flags.includes(arg));
    if (!args.length || ['status', 'wait', 'recover', 'reconcile'].includes(args[0]) || flags.some(flag => options.filter(arg => arg === flag).length > 1) ||
        !(rest.length === 0 || (rest.length === 2 && rest[0] === '--budget'))) throw new Error(usage);
    const plan = JSON.parse(await readFile(args[0], 'utf8'));
    const report = await runMission(plan, { signal: controller.signal, requireGates: options.includes('--require-gates'),
      recoverAbandoned: options.includes('--recover-abandoned'), ...(rest[1] ? { budget: await loadBudget(rest[1]) } : {}) });
    console.log(JSON.stringify(report, null, 2));
    // Concise human summary on stderr keeps stdout machine-readable.
    if (report.closure?.summary) process.stderr.write(await readFile(report.closure.summary, 'utf8'));
    const final = report.status === 'refused' ? report.admission : report;
    process.stderr.write(`Session: ${final.session.state}; next: ${final.session.next}${report.status === 'refused' ? ` (refused before dispatch: ${report.admission.reason})` : ''}\n`);
    process.exitCode = report.status === 'completed' && report.closure?.status === 'closed' ? 0 : report.status === 'interrupted' ? 130 : 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
