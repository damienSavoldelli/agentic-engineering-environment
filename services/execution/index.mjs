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

/**
 * Bounded termination of explicitly tracked child processes. Termination is confirmed only by an
 * observed `exit` event (or an already-recorded exit status); otherwise the child is `unresolved`.
 *
 * Process-group ownership (`track(child, { group: true })`, child spawned with `detached: true`):
 * - `owned`: the leader has not been reaped (Node has not observed its exit), so its pid — the PGID —
 *   cannot be reallocated by the OS. Group signals are sent only in this state.
 * - Exit checkpoint: when the leader's exit is observed, the group is probed once, synchronously.
 *   ESRCH → `gone` (permanently invalidated). Members still present and a termination already
 *   requested for this owned group → one SIGKILL to the group in the same synchronous step, then
 *   `released`. Members present without a termination request → `released` without any signal
 *   (descendants are never killed merely because their leader exited).
 * - After the checkpoint no destructive group signal is ever sent again: PGID existence alone is not
 *   proof of ownership. Later probes (signal 0) only observe disappearance; a group still present
 *   is reported `unresolved`.
 * Residual OS race: between the kernel reaping the leader and the synchronous checkpoint, if the group
 * emptied at that instant, its PGID could in theory be reallocated to a new group leader before the
 * probe; the window is one event-loop callback and applies only during an active termination.
 * @param {{ graceMs?: number, killMs?: number, signalProcess?: (pid: number, signal: string|number) => void }} [options]
 *   `signalProcess` defaults to process.kill (injectable for deterministic tests).
 */
export function createSupervisor({ graceMs = 2000, killMs = 2000, signalProcess = (pid, signal) => process.kill(pid, signal) } = {}) {
  /** @type {Map<any, { group: boolean, ownership: 'owned'|'gone'|'released'|null, terminationRequested: boolean, exit: Promise<void>, onExit: (() => void)|null }>} */
  const tracked = new Map();
  let terminating = null;
  const validPid = child => Number.isSafeInteger(child.pid) && child.pid > 0;
  const groupGone = child => {
    try { signalProcess(-child.pid, 0); return false; } catch (error) { return error?.code === 'ESRCH'; }
  };
  // Destructive signals: a group only while owned; otherwise the leader itself, only while not reaped.
  const send = (child, entry, signal) => {
    if (exited(child)) return;
    try {
      if (entry.group) { if (entry.ownership === 'owned' && validPid(child)) signalProcess(-child.pid, signal); }
      else child.kill(signal);
    } catch { /* already gone or not permitted: confirmation still requires an exit event */ }
  };
  const checkpoint = (child, entry) => {
    if (!entry.group || entry.ownership !== 'owned') return;
    if (!validPid(child) || groupGone(child)) { entry.ownership = validPid(child) ? 'gone' : 'released'; return; }
    if (entry.terminationRequested) { try { signalProcess(-child.pid, 'SIGKILL'); } catch { /* reported by later probes */ } }
    entry.ownership = 'released';
  };
  const wait = (entry, ms) => new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), ms);
    entry.exit.then(() => { clearTimeout(timer); resolve(true); });
  });
  // Observation only (signal 0): confirmed when the group no longer exists within the bound.
  const groupSettled = async (child, entry) => {
    if (entry.ownership === 'gone') return true;
    if (!validPid(child)) return false;
    const until = Date.now() + killMs;
    for (;;) {
      if (groupGone(child)) { entry.ownership = 'gone'; return true; }
      if (Date.now() >= until) return false;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  return {
    /** Track a ChildProcess. `group` covers its process group (spawned with detached: true). */
    track(child, { group = false } = {}) {
      if (tracked.has(child)) return child;
      const entry = { group, ownership: group ? 'owned' : null, terminationRequested: false, exit: Promise.resolve(), onExit: null };
      if (exited(child)) {
        // Leader already reaped: ownership was never established by this supervisor.
        if (group) entry.ownership = validPid(child) && groupGone(child) ? 'gone' : 'released';
      } else {
        entry.exit = new Promise(resolve => { entry.onExit = () => { checkpoint(child, entry); resolve(); }; child.once('exit', entry.onExit); });
      }
      tracked.set(child, entry);
      return child;
    },
    get size() { return tracked.size; },
    /** Descendant coverage: tracked entries, group-mode entries and groups observed empty (INT-09D2.1). */
    coverage() {
      const entries = [...tracked.values()];
      return { tracked: entries.length, groups: entries.filter(e => e.group).length, groupsGone: entries.filter(e => e.group && e.ownership === 'gone').length };
    },
    /** Ownership state of a tracked group (diagnostics and tests). */
    ownership(child) { return tracked.get(child)?.ownership ?? null; },
    /**
     * SIGTERM, bounded wait, then SIGKILL and a bounded wait. `force` skips the grace period (second signal).
     * Idempotent: concurrent calls share one procedure; a forced call escalates a running one.
     * @returns {Promise<{ tracked: number, confirmed: number, unresolved: number }>}
     */
    terminate({ force = false } = {}) {
      for (const e of tracked.values()) e.terminationRequested = true;
      if (force) for (const [child, e] of tracked) send(child, e, 'SIGKILL');
      if (terminating) return terminating;
      terminating = (async () => {
        const entries = [...tracked.entries()];
        let confirmed = 0;
        await Promise.all(entries.map(async ([child, e]) => {
          let leader = exited(child);
          if (!leader) {
            send(child, e, force ? 'SIGKILL' : 'SIGTERM');
            leader = await wait(e, force ? killMs : graceMs);
            if (!leader) { send(child, e, 'SIGKILL'); leader = await wait(e, killMs); }
          }
          if (leader && (!e.group || await groupSettled(child, e))) confirmed++;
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
