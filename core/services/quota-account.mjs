// @ts-check
// INT-09Z-Q.6 C4: canonical management of the local account registry (orchestration/native/account-registry.mjs)
// without manual JSON editing. `status` and `verify` are read-only (no directory, checkpoint or journal is written);
// `enable` writes the owner's user-level accounts configuration (0600, atomic) under explicit consent; `disable`
// removes it only when no enrolled mission holds an active entry (journals are always preserved); `release` is the
// motivated owner release for a vanished mission. Nothing here acquires quota, authorizes an admission or changes
// a reservation other than an explicit owner release.
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_LOCK_WAIT_MS, LOCK_WAIT_BOUNDS, accountDirByKey, quotasRoot, readAccountMeta, readRegistry, registryDirectory, replayRegistry, resolveAccount } from '../../orchestration/native/account-registry.mjs';
import { releaseAccountMission } from '../../orchestration/native/mission.mjs';

const PROVIDERS = ['claude', 'codex'];
const ALIAS = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const err = (code, message) => ({ status: 'refused', errors: [{ code, message }] });

async function readConfig(env) {
  const file = path.join(quotasRoot(env), 'accounts.json');
  const info = await lstat(file).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) return { file, config: null };
  if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o022)) throw new Error('unsafe accounts configuration');
  return { file, config: JSON.parse(await readFile(file, 'utf8')) };
}

async function accountView(provider, env) {
  const account = await resolveAccount(provider, { env });
  if (!account) return null;
  const dir = registryDirectory(account, env);
  const exists = await lstat(dir).then(() => true, () => false);
  const view = { provider, alias: account.alias, key: account.key, lockWaitMs: account.lockWaitMs, registry: exists ? 'present' : 'empty' };
  if (!exists) return view;
  try {
    const counters = { checkpoint: 0, replay: 0 };
    const state = await readRegistry(dir, counters);
    const missions = Object.entries(state.missions);
    return { ...view, sequence: state.sequence, checkpoint: counters.checkpoint ? 'valid' : 'rebuilt-in-memory', lastCapturedAt: state.lastCapturedAt,
      missions: { active: missions.filter(([, m]) => m.status === 'active').length, reserving: missions.filter(([, m]) => m.status === 'active' && m.claim).length,
        released: missions.filter(([, m]) => m.status === 'released').length },
      reservations: missions.filter(([, m]) => m.status === 'active' && m.claim).map(([key, m]) => ({ mission: key, mode: m.mode, lastPhase: m.lastPhase,
        claim: Object.fromEntries(Object.entries(m.claim).map(([w, c]) => [w, { protected: c.protected, envelope: c.envelope }])) })),
      note: 'Reservations are policy quantities (protected reserves and remaining envelopes), never consumption.' };
  } catch (error) { return { ...view, registry: 'invalid', error: String(error.message) }; }
}

// INT-09Z-Q.9: registries present under quotas/ whose key is not configured (a provider removed from accounts.json,
// or journals kept after disable): listed with their missions so active reservations stay visible and manageable.
async function unconfiguredRegistries(env, configuredKeys) {
  const root = quotasRoot(env), out = [];
  for (const key of (await readdir(root).catch(() => [])).filter(n => /^[a-f0-9]{64}$/.test(n) && !configuredKeys.has(n)).sort()) {
    const dir = accountDirByKey(key, env);
    // A symbolic link under quotas/ is never followed (listed as unsafe, never read).
    if (!(await lstat(dir).then(info => info.isDirectory() && !info.isSymbolicLink(), () => false))) { out.push({ key, configured: false, registry: 'unsafe', error: 'not a regular directory (symbolic link or other): not read' }); continue; }
    const meta = await readAccountMeta(dir);
    const view = { key, provider: meta?.provider ?? null, alias: meta?.alias ?? null, configured: false };
    try {
      const missions = Object.values((await readRegistry(dir)).missions);
      out.push({ ...view, missions: { active: missions.filter(m => m.status === 'active').length, reserving: missions.filter(m => m.status === 'active' && m.claim).length,
        released: missions.filter(m => m.status === 'released').length },
        next: 'manage it with quota account verify or quota account release (with --mission and --reason), giving this registry key to --registry-key.' });
    } catch (error) { out.push({ ...view, registry: 'invalid', error: String(error.message) }); }
  }
  return out;
}

/** Read-only status of activation, accounts and registries. */
export async function accountStatus({ env = process.env } = {}) {
  try {
    const { file, config } = await readConfig(env);
    const providers = PROVIDERS.filter(p => config?.accounts?.[p] !== undefined);
    const accounts = [];
    for (const provider of providers) accounts.push(await accountView(provider, env));
    const configuredKeys = new Set(accounts.filter(Boolean).map(a => a.key));
    const registries = await unconfiguredRegistries(env, configuredKeys);
    if (!config) return { status: 'ok', active: false, configuration: file, ...(registries.length ? { registries } : {}),
      next: 'aee quota account enable --provider claude --yes (explicit owner activation)' };
    // A configuration naming no provider activates nothing (Q.8 per-provider activation).
    if (!providers.length) return { status: 'ok', active: false, configuration: file, providers: [], ...(registries.length ? { registries } : {}),
      note: 'configuration present but no provider is enabled: no mission enrols', next: 'aee quota account enable --provider claude --yes, or aee quota account disable --yes' };
    return { status: 'ok', active: true, configuration: file, accounts: accounts.filter(Boolean), ...(registries.length ? { registries } : {}) };
  } catch (error) { return err('account-config-invalid', String(error.message)); }
}

/** Owner activation or alias/lock-wait update (explicit consent by the caller; dry run plans only). */
export async function accountEnable({ provider, alias = 'default', lockWaitMs, dryRun = false, env = process.env } = {}) {
  if (!PROVIDERS.includes(provider)) return err('usage', 'enable requires --provider claude|codex');
  if (!ALIAS.test(alias)) return err('usage', 'invalid alias (lowercase letters, digits, dot, dash, underscore; max 64)');
  if (lockWaitMs !== undefined && (!Number.isSafeInteger(lockWaitMs) || lockWaitMs < LOCK_WAIT_BOUNDS[0] || lockWaitMs > LOCK_WAIT_BOUNDS[1])) return err('usage', `--lock-wait-ms must be within ${LOCK_WAIT_BOUNDS.join('–')}`);
  let current;
  try { current = await readConfig(env); } catch (error) { return err('account-config-invalid', String(error.message)); }
  const next = { version: 1, accounts: { ...(current.config?.accounts ?? {}), [provider]: alias },
    ...((lockWaitMs ?? current.config?.lockWaitMs) !== undefined ? { lockWaitMs: lockWaitMs ?? current.config.lockWaitMs } : {}) };
  const unchanged = JSON.stringify(current.config) === JSON.stringify(next);
  const plan = { configuration: current.file, before: current.config, after: next, note: 'Missions already begun keep the account frozen in their record; only new missions use this configuration.' };
  if (dryRun || unchanged) return { status: unchanged ? 'unchanged' : 'ok', dryRun, ...plan };
  await mkdir(path.dirname(current.file), { recursive: true, mode: 0o700 });
  const temporary = `${current.file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await rename(temporary, current.file);
  return { status: 'updated', ...plan, lockWaitMs: next.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS };
}

/** Removes the owner configuration only when no registry of this machine has an active enrolled mission. */
export async function accountDisable({ dryRun = false, env = process.env } = {}) {
  let current;
  try { current = await readConfig(env); } catch (error) { return err('account-config-invalid', String(error.message)); }
  if (!current.config) return { status: 'unchanged', active: false };
  const root = quotasRoot(env), active = [];
  for (const name of (await readdir(root).catch(() => [])).filter(n => /^[a-f0-9]{64}$/.test(n))) {
    try { const state = await readRegistry(path.join(root, name)); if (Object.values(state.missions).some(m => m.status === 'active')) active.push(name); }
    catch { active.push(name); }
  }
  if (active.length) return err('account-reservations-active', `${active.length} account registr${active.length > 1 ? 'ies hold' : 'y holds'} active missions; close or abandon them first (journals are preserved)`);
  if (!dryRun) await unlink(current.file);
  return { status: dryRun ? 'ok' : 'updated', dryRun, configuration: current.file, note: 'Registry journals are preserved; only the activation file is removed.' };
}

/** Full deterministic replay compared with the checkpoint (read-only). */
export async function accountVerify({ provider, key, env = process.env } = {}) {
  let account;
  if (key !== undefined) {
    // INT-09Z-Q.9: verify any registry by its key, whatever the current configuration.
    if (!/^[a-f0-9]{64}$/.test(key)) return err('usage', '--registry-key must be a 64-character registry key');
    if (!(await lstat(accountDirByKey(key, env)).then(i => i.isDirectory() && !i.isSymbolicLink(), () => false))) return err('account-registry-absent', 'no account registry with this key');
    account = { key, provider: (await readAccountMeta(accountDirByKey(key, env)))?.provider ?? null };
  } else {
    if (!PROVIDERS.includes(provider)) return err('usage', 'verify requires --provider claude|codex or --registry-key KEY');
    try { account = await resolveAccount(provider, { env }); } catch (error) { return err('account-config-invalid', String(error.message)); }
    if (!account) return err('account-inactive', 'the account registry is not active for this provider; use --registry-key KEY for an unconfigured registry');
  }
  provider = account.provider ?? provider ?? null;
  const dir = key !== undefined ? accountDirByKey(key, env) : registryDirectory(account, env);
  try {
    const replayed = await replayRegistry(dir);
    const counters = { checkpoint: 0, replay: 0 };
    const current = await readRegistry(dir, counters);
    return { status: 'valid', provider, key: account.key, sequence: replayed.sequence, checkpoint: counters.checkpoint ? 'matches-journal' : replayed.sequence ? 'stale-or-absent (rebuilt on next append)' : 'empty',
      consistent: current.hash === replayed.hash && current.sequence === replayed.sequence,
      limits: 'Detects accidental corruption, gaps, unknown versions and checkpoint falsification; a complete consistent rewrite of the journal by the local user is not authenticated.' };
  } catch (error) { return { status: 'invalid', provider, key: account.key, errors: [{ code: 'account-registry-invalid', message: String(error.message) }] }; }
}

/** Motivated owner release (anomaly only). */
export async function accountRelease({ provider, key, mission, reason, missingPointer = false, dryRun = false, env = process.env } = {}) {
  if ((key === undefined ? !PROVIDERS.includes(provider) : !/^[a-f0-9]{64}$/.test(key)) || !/^[a-f0-9]{64}$/.test(mission ?? '') || typeof reason !== 'string' || !reason.trim()) {
    return err('usage', 'release requires --provider (or --registry-key KEY), --mission KEY and --reason TEXT');
  }
  if (dryRun) return { status: 'ok', dryRun, provider: provider ?? null, ...(key ? { key } : {}), mission, note: 'An active readable mission is refused; without a private pointer --missing-pointer is required.' };
  try { return { ...(await releaseAccountMission({ provider, ...(key ? { registryKey: key } : {}), missionKey: mission, reason, authorizedBy: 'owner', missingPointer, env })), status: 'updated' }; }
  catch (error) { return err('account-release-refused', String(error.message)); }
}
