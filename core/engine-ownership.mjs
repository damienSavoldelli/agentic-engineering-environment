import { open, readFile, access } from 'node:fs/promises';
import path from 'node:path';

// Call only while holding the shared orchestration directory lock. Legacy
// journals belong to the programmatic engine. Never migrate ownership implicitly.
export async function claimEngine(directory, engine) {
  if (!['programmatic', 'effect'].includes(engine)) throw new Error('invalid orchestration engine');
  const file = path.join(directory, 'engine.json');
  try {
    const stored = JSON.parse(await readFile(file, 'utf8'));
    if (JSON.stringify(stored) !== JSON.stringify({ engine })) throw new Error('orchestration engine ownership mismatch');
    return;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (engine !== 'programmatic') {
    try { await access(path.join(directory, 'journal.jsonl')); }
    catch (error) { if (error.code === 'ENOENT') return write(); throw error; }
    throw new Error('legacy journal belongs to programmatic orchestration engine');
  }
  return write();
  async function write() {
    const handle = await open(file, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({ engine })); await handle.sync(); }
    finally { await handle.close(); }
    const dir = await open(directory, 'r');
    try { await dir.sync(); } finally { await dir.close(); }
  }
}
