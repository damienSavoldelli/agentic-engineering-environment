import { readFile } from 'node:fs/promises';
import { orchestrate } from './orchestrator.js';

const controller = new AbortController();
const interrupt = () => controller.abort(new Error('interrupted'));
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
try {
  if (process.argv.length !== 3) throw new Error('usage: node src/cli.js <plan.json> (runs in current working directory)');
  const plan = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const report = await orchestrate(plan, { signal: controller.signal });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.status === 'completed' ? 0 : report.status === 'interrupted' ? 130 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
