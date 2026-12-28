// @ts-check
// Deferred signal handling for the synchronous facade entries (INT-09E.3.2-R1).
/**
 * Deferred signal handling for one synchronous transaction. `arm()` installs SIGINT/SIGTERM listeners (from then
 * on a signal waits for the transaction); `settle(code)` yields to the event loop (one timer turn) so a pending signal is
 * observed, then returns 130/143 with a stderr note when one arrived, else `code`.
 * @param {{ now?: boolean }} [options] arm immediately (non-interactive commands)
 */
export function deferSignals({ now = true } = {}) {
  let received = null;
  let armed = false;
  const arm = () => {
    if (armed) return;
    armed = true;
    process.on('SIGINT', () => { received ??= 'SIGINT'; });
    process.on('SIGTERM', () => { received ??= 'SIGTERM'; });
  };
  if (now) arm();
  const settle = async code => {
    // A timer turn (not setImmediate) lets the loop poll the signal watcher, so a pending signal is observed.
    await new Promise(resolve => setTimeout(resolve, 10));
    if (!received) return code;
    process.stderr.write(`aee: ${received} received; it was deferred until the operation completed (result above); inspect status before retrying\n`);
    return received === 'SIGINT' ? 130 : 143;
  };
  return { arm, settle };
}

