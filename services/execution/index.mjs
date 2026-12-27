// @ts-check
// Execution reliability primitives (INT-09D2): deadline resolution and bounded child-process termination.
// No process is spawned here; supervision acts only on child processes a handler explicitly tracks.

/**
 * Earliest applicable deadline; never extends an existing one (contract §4.6, INT-09 reservation:
 * "earlier expiry wins"). Candidates are absolute epoch milliseconds or durations from `start`.
 * @param {{ start?: number, cliTimeoutMs?: number|null, workflowDeadline?: number|null, missionTimeoutMs?: number|null, inherited?: number|null }} input
 * @returns {{ deadline: number|null, source: string|null }}
 */
export function resolveDeadline({ start = Date.now(), cliTimeoutMs = null, workflowDeadline = null, missionTimeoutMs = null, inherited = null } = {}) {
  const candidates = [
    ['inherited', inherited],
    ['cli-timeout', cliTimeoutMs == null ? null : start + cliTimeoutMs],
    ['workflow-deadline', workflowDeadline],
    ['mission-timeout', missionTimeoutMs == null ? null : start + missionTimeoutMs],
  ].filter(([, v]) => v !== null && v !== undefined);
  for (const [name, v] of candidates) if (!Number.isFinite(v)) throw new Error(`invalid deadline candidate ${name}`);
  if (!candidates.length) return { deadline: null, source: null };
  const [source, deadline] = candidates.reduce((a, b) => (b[1] < a[1] ? b : a));
  return { deadline, source };
}

/** Remaining milliseconds before a deadline (0 when expired, null when none). */
export const remaining = (deadline, now = Date.now()) => (deadline == null ? null : Math.max(0, deadline - now));

const exited = child => child.exitCode !== null || child.signalCode !== null;
// A process group is gone only when no member remains (ESRCH on a signal-0 probe of -pgid).
const groupGone = pid => {
  try { process.kill(-pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; }
};

/**
 * Bounded termination of explicitly tracked child processes. Termination is confirmed only by an
 * observed `exit` event (or an already-recorded exit status); otherwise the child is `unresolved`.
 * @param {{ graceMs?: number, killMs?: number }} [options]
 */
export function createSupervisor({ graceMs = 2000, killMs = 2000 } = {}) {
  /** @type {Map<any, { group: boolean, exit: Promise<void>, onExit: (() => void)|null }>} */
  const tracked = new Map();
  let terminating = null;
  const send = (child, signal, group) => {
    try {
      if (group && Number.isSafeInteger(child.pid) && child.pid > 0) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch { /* already gone or not permitted: confirmation still requires an exit event */ }
  };
  const wait = (entry, ms) => new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), ms);
    entry.exit.then(() => { clearTimeout(timer); resolve(true); });
  });
  return {
    /** Track a ChildProcess. `group` terminates its process group (spawned with detached: true). */
    track(child, { group = false } = {}) {
      if (tracked.has(child)) return child;
      let onExit = null;
      const exit = exited(child) ? Promise.resolve() : new Promise(resolve => { onExit = () => resolve(); child.once('exit', onExit); });
      tracked.set(child, { group, exit, onExit });
      return child;
    },
    get size() { return tracked.size; },
    /**
     * SIGTERM, bounded wait, then SIGKILL and a bounded wait. `force` skips the grace period (second signal).
     * Idempotent: concurrent calls share one procedure; a forced call escalates a running one.
     * @returns {Promise<{ tracked: number, confirmed: number, unresolved: number }>}
     */
    terminate({ force = false } = {}) {
      if (force) for (const [child, e] of tracked) if (!exited(child)) send(child, 'SIGKILL', e.group);
      if (terminating) return terminating;
      terminating = (async () => {
        const entries = [...tracked.entries()];
        let confirmed = 0;
        // Group mode: the leader's exit is not enough; surviving members are killed and the whole group
        // must be observed gone within the bound, otherwise the entry stays unresolved.
        const groupConfirmed = async child => {
          if (!Number.isSafeInteger(child.pid) || child.pid <= 0) return false;
          const until = Date.now() + killMs;
          while (!groupGone(child.pid)) {
            send(child, 'SIGKILL', true);
            if (Date.now() >= until) return groupGone(child.pid);
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          return true;
        };
        await Promise.all(entries.map(async ([child, e]) => {
          let leader = exited(child);
          if (!leader) {
            send(child, force ? 'SIGKILL' : 'SIGTERM', e.group);
            leader = await wait(e, force ? killMs : graceMs);
            if (!leader) { send(child, 'SIGKILL', e.group); leader = await wait(e, killMs); }
          }
          if (leader && (!e.group || await groupConfirmed(child))) confirmed++;
        }));
        return { tracked: entries.length, confirmed, unresolved: entries.length - confirmed };
      })();
      return terminating;
    },
    /** Release references (no listeners remain after exit promises settle). */
    dispose() {
      for (const [child, e] of tracked) if (e.onExit) child.removeListener('exit', e.onExit);
      tracked.clear();
    },
  };
}
