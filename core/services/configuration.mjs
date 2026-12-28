// @ts-check
// INT-09C.6D2 configuration services: `config set` apply, `config diff`, the snapshot
// inventory and single-key rollback. No second writer: every configuration change goes
// through `integration.writeConfiguration` (rc.1 `update --config` under the AEE lock,
// rc.1 history snapshot kept). Only explicitly requested keys are persisted; CLI or
// environment overrides are never written. Retention stays in `.aee/retention.json`.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { CONFIG_KEYS, DEFAULT_CONFIG, inspectInstallation, sha256 } from './installation.mjs';
import { kitSkew, writeConfiguration } from './integration.mjs';
import { planConfigChange, resolveConfiguration } from './project.mjs';
import { listSnapshots } from './recovery.mjs';

const HISTORY_ID = /^snapshot-[A-Za-z0-9_]+$/;

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** @param {string} code @param {string} message */
const refused = (code, message) => ({ status: 'refused', errors: [diag(code, message)] });

/** @param {unknown} directory */
function projectBase(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) return null;
  try {
    const stat = lstatSync(directory);
    return stat.isSymbolicLink() || !stat.isDirectory() ? null : resolve(directory);
  } catch { return null; }
}

/**
 * Plans an explicit configuration change (keys and values as given). The current
 * installed kit must match this distribution: rc.1 `update` would otherwise also refresh
 * resources, which is a separate operation (`project update`).
 * @param {{ directory: string, changes: Record<string, unknown> }} input
 */
export function planConfigSet({ directory, changes }) {
  const base = projectBase(directory);
  if (!base) return refused('directory-invalid', 'An explicit absolute, non-symlinked project directory is required');
  if (lstatSync(join(base, '.aee', 'global-scope.json'), { throwIfNoEntry: false })) return refused('global-sidecar', 'This is a global harness sidecar; project commands do not modify it');
  const installation = inspectInstallation(join(base, '.aee'));
  if (installation.status === 'installed') {
    const skew = kitSkew(installation);
    if (skew) return refused('version-skew', skew);
  }
  const plan = planConfigChange({ directory: base, changes });
  if (plan.status === 'refused') return plan;
  return { ...plan, gate: 'confirmation', precondition: sha256(JSON.stringify([plan.precondition, plan.after])) };
}

/**
 * Applies a planned configuration change through the shared rc.1 writer.
 * @param {{ directory: string, changes: Record<string, unknown>, expected: string, confirmed?: boolean,
 *   exec?: { python?: string, timeoutMs?: number, signal?: AbortSignal, onSpawn?: (child: any) => void } }} input
 */
export async function applyConfigSet(input) {
  const plan = planConfigSet(input);
  if (plan.status !== 'ready') return plan;
  if (input.expected !== plan.precondition) return { ...plan, ...refused('stale-plan', 'Configuration changed since the plan; re-plan') };
  if (input.confirmed !== true) return { ...plan, ...refused('confirmation-required', 'Configuration changes require confirmation') };
  const base = /** @type {string} */ (projectBase(input.directory));
  const written = await writeConfiguration(base, /** @type {Record<string, unknown>} */ (/** @type {any} */ (plan).after), 'config-set',
    () => (planConfigSet(input).precondition === plan.precondition ? null : refused('stale-plan', 'Configuration changed since the plan; re-plan')), input.exec ?? {});
  return written ? { ...plan, ...written } : { ...plan, status: 'applied' };
}

/**
 * Read-only comparison of the project configuration with the defaults, per key, with
 * the effective value and its source. Values are AEE enums and booleans (no secrets).
 * @param {{ directory: string }} input
 */
export function diffConfiguration({ directory }) {
  const resolved = resolveConfiguration({ directory });
  if (!resolved.effective) return { status: 'invalid', errors: resolved.errors };
  const project = /** @type {any} */ (resolved.scopes.project).config;
  const keys = CONFIG_KEYS.filter(k => k !== 'schemaVersion');
  const entries = keys.map(key => {
    const def = key === 'dependencies' ? 'none' : DEFAULT_CONFIG[/** @type {keyof typeof DEFAULT_CONFIG} */ (key)];
    const proj = project && Object.hasOwn(project, key) ? project[key] : null;
    const eff = /** @type {any} */ (resolved.effective)[key];
    return { key, default: def, project: proj, effective: eff.value, source: eff.source, differs: JSON.stringify(eff.value) !== JSON.stringify(def) };
  });
  const retention = /** @type {any} */ (listSnapshots({ directory })).retention ?? null;
  return { status: resolved.status === 'drifted' ? 'drifted' : 'ok', differences: entries.filter(e => e.differs), entries,
    retention: retention ? { key: 'retention.keep', default: 5, value: retention.keep, source: retention.configured ? 'retention.json' : 'default', differs: retention.keep !== 5 } : null,
    errors: [] };
}

/** Hash integrity versus configuration compatibility of a snapshot. @param {any} snapshot */
function integrityOf(snapshot) {
  if (snapshot.drifted.length) return 'failed';
  if (snapshot.status === 'invalid') return snapshot.errors.every(e => /^config-/.test(e.code)) ? 'incompatible' : 'failed';
  return 'verified';
}

/**
 * rc.1 lifecycle history snapshots (`.aee/history/snapshot-*`), read-only. They are
 * owned by scripts/aee.py and are never pinned or pruned here.
 * @param {string} home
 */
function lifecycleHistory(home) {
  const dir = join(home, 'history');
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return [];
  let previous = null;
  try { previous = readFileSync(join(home, 'previous'), 'utf8').trim(); } catch { previous = null; }
  return readdirSync(dir).filter(n => HISTORY_ID.test(n)).map(id => {
    const snapshot = inspectInstallation(join(dir, id));
    const createdAt = lstatSync(join(dir, id)).mtime.toISOString();
    return { id, createdAt, previous: id === previous, version: snapshot.version, state: snapshot.status, integrity: integrityOf(snapshot), hasConfig: !!snapshot.config };
  }).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
}

/**
 * Snapshot inventory: C transaction journals (pinnable, prunable under retention) and
 * rc.1 lifecycle history (read-only). Read-only.
 * @param {{ directory: string }} input
 */
export function listConfigSnapshots({ directory }) {
  const base = projectBase(directory);
  if (!base) return refused('directory-invalid', 'An explicit absolute, non-symlinked project directory is required');
  const transactions = listSnapshots({ directory: base });
  if (/** @type {any} */ (transactions).status === 'refused') return transactions;
  return { status: /** @type {any} */ (transactions).status, transactions: /** @type {any} */ (transactions).snapshots, retention: /** @type {any} */ (transactions).retention,
    lock: /** @type {any} */ (transactions).lock, interrupted: /** @type {any} */ (transactions).interrupted, lifecycleHistory: lifecycleHistory(join(base, '.aee')),
    errors: /** @type {any} */ (transactions).errors };
}

/**
 * Plans a single-key rollback from an rc.1 history snapshot: the key's value is read
 * from the snapshot's integrity-verified configuration and planned as an ordinary
 * change on the current configuration, so every other key stays as it is and the
 * resulting configuration is validated before any write.
 * @param {{ directory: string, key: string, to: string }} input
 */
export function planKeyRollback({ directory, key, to }) {
  const base = projectBase(directory);
  if (!base) return refused('directory-invalid', 'An explicit absolute, non-symlinked project directory is required');
  if (key === 'retention.keep') return refused('key-not-versioned', 'retention.keep is not part of lifecycle snapshots; set it with config set');
  if (!CONFIG_KEYS.includes(key) || key === 'schemaVersion') return refused('config-key', `Unsupported configuration key: ${key}`);
  if (typeof to !== 'string' || !HISTORY_ID.test(to)) return refused('snapshot-id-invalid', 'Single-key rollback takes an rc.1 lifecycle snapshot identifier (snapshot-…)');
  const snapshot = inspectInstallation(join(base, '.aee', 'history', to));
  if (snapshot.status === 'absent') return refused('snapshot-missing', 'No such lifecycle snapshot');
  const integrity = integrityOf(snapshot);
  if (integrity === 'failed') return refused('snapshot-modified', 'Lifecycle snapshot failed its integrity check');
  if (integrity === 'incompatible') return refused('snapshot-incompatible', 'Lifecycle snapshot configuration is not valid for this version; not restored');
  if (!snapshot.config) return refused('key-absent', 'The snapshot holds no configuration (uninstalled state)');
  const value = Object.hasOwn(snapshot.config, key) ? snapshot.config[key] : key === 'dependencies' ? 'none' : undefined;
  if (value === undefined) return refused('key-absent', `The snapshot does not define ${key}`);
  const plan = planConfigSet({ directory: base, changes: { [key]: value } });
  return { ...plan, rollback: { key, from: to, value, snapshotVersion: snapshot.version } };
}

/**
 * Applies a single-key rollback through the shared configuration writer.
 * @param {{ directory: string, key: string, to: string, expected: string, confirmed?: boolean, exec?: any }} input
 */
export async function applyKeyRollback(input) {
  const plan = planKeyRollback(input);
  if (plan.status !== 'ready') return plan;
  const applied = await applyConfigSet({ directory: input.directory, changes: { [input.key]: /** @type {any} */ (plan).rollback.value },
    expected: input.expected, confirmed: input.confirmed, exec: input.exec });
  return { ...applied, rollback: /** @type {any} */ (plan).rollback };
}
