// Business decisions only. No filesystem access, execution, persistence or SDK.
const scopeKeys = ['missionId', 'executionId', 'requestId', 'operation', 'resource'];
const operations = new Set(['file.read', 'file.write']);
const fields = (value, keys) => value && [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
  Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
  });
const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,255}$/.test(value);
const time = value => Number.isSafeInteger(value) && value >= 0;
function scope(value) {
  if (!fields(value, scopeKeys) || !['missionId', 'executionId', 'requestId'].every(key => id(value[key])) ||
      !operations.has(value.operation) || typeof value.resource !== 'string' || value.resource.length > 1024 ||
      !value.resource.split('/').every(part => part && !['.', '..'].includes(part) && /^[a-zA-Z0-9_.-]+$/.test(part))) throw new Error('invalid permission scope');
  return Object.freeze(Object.fromEntries(scopeKeys.map(key => [key, value[key]])));
}
const matches = (a, b) => scopeKeys.every(key => a[key] === b[key]);

export function createPermissionDecider({ now = Date.now } = {}) {
  if (typeof now !== 'function') throw new Error('invalid permission clock');
  const authorizations = new WeakMap(), denials = [], consumedRequests = new Set();
  let sequence = 0, lastTime = -1, closed = false;
  const clock = () => {
    try {
      const current = now();
      if (closed || !time(current) || current < lastTime) { closed = true; return null; }
      lastTime = current;
      return current;
    } catch { closed = true; return null; }
  };
  const record = (decision, reason) => Object.freeze({ sequence: ++sequence, decision, reason });
  return Object.freeze({
    // Host-only issuance after explicit owner/business authorization. Never expose
    // this function to prompts, plans, SDK metadata or tool input.
    issueAuthorization(spec) {
      try {
        if (!fields(spec, ['effect', 'scope', 'notBefore', 'expiresAt']) ||
            !['allow', 'deny'].includes(spec.effect) || !time(spec.notBefore) || !time(spec.expiresAt) ||
            spec.expiresAt <= spec.notBefore || clock() === null) throw new Error();
        const entry = { effect: spec.effect, scope: scope(spec.scope), notBefore: spec.notBefore,
          expiresAt: spec.expiresAt, used: false };
        const capability = Object.freeze(Object.create(null));
        authorizations.set(capability, entry);
        if (entry.effect === 'deny') denials.push(entry);
        return capability;
      } catch { throw new Error('invalid permission authorization'); }
    },
    decide(input = {}) {
      try {
        if (!fields(input, ['request', 'native', ...(Object.hasOwn(input, 'authorization') ? ['authorization'] : [])])) return record('deny', 'invalid-request');
        const { request, authorization, native } = input;
        if (!fields(request, [...scopeKeys, 'expiresAt']) || !time(request.expiresAt)) return record('deny', 'invalid-request');
        const target = scope(Object.fromEntries(scopeKeys.map(key => [key, request[key]])));
        const current = clock();
        if (current === null) return record('deny', 'clock-untrusted');
        if (current >= request.expiresAt) return record('deny', 'request-expired');
        if (consumedRequests.has(target.requestId)) return record('deny', 'request-replayed');
        if (!['permitted', 'denied', 'approval-required'].includes(native)) return record('deny', 'native-unverified');
        if (native === 'denied') {
          consumedRequests.add(target.requestId);
          return record('deny', 'native-restriction');
        }
        if (denials.some(entry => matches(entry.scope, target) && current >= entry.notBefore && current < entry.expiresAt)) {
          consumedRequests.add(target.requestId);
          return record('deny', 'explicit-denial');
        }
        if (authorization === undefined) return record('require-owner', 'authorization-missing');
        const entry = authorizations.get(authorization);
        if (!entry) return record('deny', 'authorization-untrusted');
        if (!matches(entry.scope, target)) return record('deny', 'authorization-out-of-scope');
        if (entry.used) return record('deny', 'authorization-replayed');
        if (current < entry.notBefore || current >= entry.expiresAt) return record('deny', 'authorization-expired');
        if (entry.effect !== 'allow') return record('deny', 'explicit-denial');
        if (native === 'approval-required') return record('require-owner', 'native-approval-required');
        // Synchronous reservation precedes return; execution success is irrelevant
        // to consumption. No retry/refund or serialized authorization import.
        entry.used = true;
        consumedRequests.add(target.requestId);
        return record('allow', 'scoped-authorization');
      } catch { return record('deny', 'invalid-request'); }
    },
  });
}
