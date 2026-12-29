// @ts-check
// INT-09C.6B asynchronous child execution for services exposed through the CLI.
// Children are never detached and never spawned through a shell. The caller receives
// the ChildProcess through `onSpawn` so the CLI can register it with the INT-09D2
// supervisor (`context.track(child)`, never `{ group: true }`). Termination on
// cancellation belongs to that supervisor: this helper adds no competing kill logic;
// `timeoutMs` keeps each service's existing bound. Descendants of the child are not
// observed here; callers report them as unresolved unless their exit is established.
import { execFile } from 'node:child_process';

/**
 * @typedef {{ stdout: string, stderr: string }} ChildOutput
 * @typedef {Error & { code?: number|string, killed?: boolean, signal?: string|null, stderr?: string, stdout?: string, aborted?: boolean }} ChildError
 */

/**
 * Runs one child and resolves with its output, or rejects like `execFileSync` (error
 * carrying `stderr`, `code`, `killed`). Refuses to start when `signal` is already aborted.
 * @param {string} file @param {string[]} args
 * @param {{ timeoutMs?: number, cwd?: string, signal?: AbortSignal, onSpawn?: (child: import('node:child_process').ChildProcess) => void, maxBuffer?: number }} [options]
 * @returns {Promise<ChildOutput>}
 */
export function runChild(file, args, { timeoutMs = 60000, cwd, signal, onSpawn, maxBuffer = 1 << 22, env } = {}) {
  if (signal?.aborted) {
    const error = /** @type {ChildError} */ (new Error('cancelled before start'));
    error.aborted = true;
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: timeoutMs, cwd, maxBuffer, encoding: 'utf8', shell: false, windowsHide: true, ...(env ? { env } : {}) }, (error, stdout, stderr) => {
      if (error) {
        const failure = /** @type {ChildError} */ (error);
        failure.stdout = String(stdout ?? '');
        failure.stderr = String(stderr ?? '');
        failure.aborted = signal?.aborted === true;
        reject(failure);
      } else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
    child.stdin?.end();
    onSpawn?.(child);
  });
}

/** Remaining milliseconds until an absolute deadline, bounded by a service default. @param {number|null|undefined} deadline @param {number} fallback */
export const boundedTimeout = (deadline, fallback) => (typeof deadline === 'number' ? Math.max(1, Math.min(fallback, deadline - Date.now())) : fallback);
