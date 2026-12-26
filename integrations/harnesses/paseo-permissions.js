// Optional denial-only binding to the pinned 0.22.4 agent handle interface.
// It neither activates execution nor calls/replaces verifySubscription.
export function paseoPermissionBinding({ client, binding, decider, timeoutMs = 1000 }) {
  const keys = ['missionId', 'executionId', 'agentId', 'provider', 'providerSessionId', 'workspaceId', 'cwd'];
  if (!binding || Object.keys(binding).length !== keys.length ||
      !keys.every(key => typeof binding[key] === 'string' && binding[key].length) || binding.provider !== 'codex' ||
      typeof decider?.decide !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) throw new Error('invalid Paseo permission binding');
  const expected = Object.freeze({ ...binding });
  const attempted = new Set();
  return async ({ request, authorization, signal } = {}) => {
    let timer, abort, halted = false;
    const stopped = new Promise((_, reject) => {
      abort = () => { halted = true; reject(new Error('stopped')); };
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(abort, timeoutMs);
    });
    const wait = task => Promise.race([Promise.resolve().then(() => {
      if (halted || signal?.aborted) throw new Error('stopped');
      return task();
    }), stopped]);
    try {
      request = Object.freeze(structuredClone(request));
      if (!request || request.missionId !== expected.missionId || request.executionId !== expected.executionId ||
          typeof request.requestId !== 'string' || attempted.has(request.requestId)) throw new Error();
      const agent = client.agents.ref(expected.agentId);
      const inspect = async () => {
        if (client.getConnectionState().status !== 'connected' || agent.id !== expected.agentId) throw new Error();
        await wait(() => agent.refresh());
        const state = agent.current();
        if (!state || state.id !== expected.agentId || state.provider !== expected.provider || state.cwd !== expected.cwd ||
            state.workspaceId !== expected.workspaceId || state.runtimeInfo?.provider !== expected.provider ||
            state.runtimeInfo?.sessionId !== expected.providerSessionId || state.archivedAt || state.lastError ||
            !Array.isArray(state.pendingPermissions)) throw new Error();
        const pending = state.pendingPermissions.filter(item => item.id === request.requestId);
        if (pending.length !== 1 || pending[0].provider !== expected.provider || pending[0].kind !== 'tool') throw new Error();
        return JSON.stringify(pending[0]);
      };
      const before = await inspect();
      // A native pending approval is not native permission. Do not let an AEE
      // allow masquerade as approval of sandbox escalation or persistent grants.
      const decision = decider.decide({ request, authorization, native: 'approval-required' });
      if (decision.decision !== 'deny') return Object.freeze({ ...decision, response: 'not-sent' });
      if (attempted.has(request.requestId)) throw new Error();
      attempted.add(request.requestId); // Reserve before any await or RPC; no retry.
      if (await inspect() !== before) throw new Error();
      await wait(() => agent.respondToPermission({ requestId: request.requestId,
        response: { behavior: 'deny' } }));
      return Object.freeze({ ...decision, response: 'deny-submitted' });
    } catch {
      // SDK messages can contain private payloads. Timeout/disconnect is not proof
      // of remote refusal or cancellation, and never authorizes an automatic retry.
      throw new Error('Paseo permission binding failed; response outcome may be unknown; reconcile before retry');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  };
}
