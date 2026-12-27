// Harness mechanics remain outside the programmatic coordination boundary.
import { nativeAdapter } from '../../../integrations/harnesses/native-adapters.js';
import { paseoAdapter, validatePaseoConfig } from '../../../integrations/harnesses/paseo-adapter.js';
export { nativeAdapter, processRun, resultSchema, missionResultSchema } from '../../../integrations/harnesses/native-adapters.js';

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
export const executionBackend = mission => own(mission, 'executionBackend') ? mission.executionBackend : 'native';
export function validateExecution(mission) {
  const backend = executionBackend(mission);
  if (!['native', 'paseo'].includes(backend)) throw new Error('invalid execution backend');
  if (backend === 'paseo') validatePaseoConfig(mission.executionConfig);
  else if (own(mission, 'executionConfig')) throw new Error('native execution does not accept Paseo configuration');
}

export function resolveAdapter(mission, { adapters = {}, paseo = {}, validate } = {}) {
  validateExecution(mission);
  if (!adapters || typeof adapters !== 'object' || Array.isArray(adapters)) throw new Error('invalid adapter injection');
  const backend = executionBackend(mission);
  // Historical codex/claude fixtures apply only to native execution. Paseo has
  // its own explicit injection slot and can never fall through to a native CLI.
  const key = backend === 'native' ? mission.adapter : 'paseo';
  if (own(adapters, key)) {
    if (typeof adapters[key] !== 'function') throw new Error(`invalid injected adapter: ${key}`);
    return adapters[key];
  }
  return backend === 'native' ? nativeAdapter(mission.adapter) : paseoAdapter(mission.executionConfig, { ...paseo, validate });
}
