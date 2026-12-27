// INT-09C.3 rollback, recovery, retention and integration service checks. Isolated
// fixtures built with the rc.1 lifecycle; no dispatcher, provider, network or owner
// configuration. Cleanup uses the validated tests/temp-root.mjs utility.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyHarnessChange, planHarnessChange } from '../core/services/harness.mjs';
import {
  applyIntegrationChange, applyProjectRollback, listIntegrations, planIntegrationChange, planProjectRollback,
} from '../core/services/integration.mjs';
import { HOOK_ID, inspectRegistrations } from '../core/services/project.mjs';
import {
  applyPrune, applyRecovery, applyRollback, listSnapshots, planPrune, planRecovery, planRollback, setPin, setRetention,
} from '../core/services/recovery.mjs';
import { applyRuleRestore, backupRules, planRuleRestore } from '../core/services/rules.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c3-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p); return p; };
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const sha = data => createHash('sha256').update(data).digest('hex');
const write = (dir, rel, data) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data); };
const read = (dir, rel) => readFileSync(join(dir, rel));
const exists = (dir, rel) => !!lstatSync(join(dir, rel), { throwIfNoEntry: false });
const EXECUTOR = 'claude-code:agent-profile:aee-executor';
const CANARY = 'CANARY-SECRET-FIXTURE-c3';
const consent = { harness: 'claude-code', scope: 'project' };
const req = (directory, operation, ids) => ({ directory, harness: 'claude-code', scope: 'project', operation, ids });
const register = (p, ids) => applyHarnessChange({ ...req(p, 'register', ids), expected: planHarnessChange(req(p, 'register', ids)).precondition, consent });
const remove = (p, ids) => applyHarnessChange({ ...req(p, 'remove', ids), expected: planHarnessChange(req(p, 'remove', ids)).precondition, consent });
const entry = (p, id) => inspectRegistrations({ directory: p }).entries.find(e => e.id === id);
const journalPath = id => `.aee/transactions/${id}/journal.json`;
const setState = (p, id, state) => { const j = JSON.parse(read(p, journalPath(id))); j.state = state; write(p, journalPath(id), JSON.stringify(j)); };

function tree(dir) {
  const out = {};
  const walk = (path, rel) => {
    const s = lstatSync(path);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? sha(readFileSync(path)) : ''];
    if (s.isDirectory()) for (const n of readdirSync(path).sort()) walk(join(path, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}
function readOnly(fn) {
  const before = tree(BASE);
  const result = fn();
  assert.equal(tree(BASE), before, 'read-only service changed the filesystem');
  return result;
}
function hookProject() {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  write(p, '.claude/settings.local.json', JSON.stringify({ env: { TOKEN: CANARY }, permissions: { deny: ['Bash(git push:*)'] } }, null, 4));
  write(p, '.claude/agents/mine.md', 'user profile');
  return p;
}

test('rollback restores the managed state exactly, with consent, once (C3-01, C3-05, C3-12)', () => {
  const p = hookProject();
  const settingsBefore = read(p, '.claude/settings.local.json');
  const done = register(p, [EXECUTOR, HOOK_ID]);
  assert.equal(done.status, 'applied');
  write(p, 'unrelated.txt', 'user work after registration');
  const plan = readOnly(() => planRollback({ directory: p, transaction: done.transaction }));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.gate, 'consent');
  assert.deepEqual(plan.files.map(f => [f.path, f.action]).sort(), [['.aee/registrations.json', 'delete'], ['.claude/agents/aee-executor.md', 'delete'], ['.claude/settings.local.json', 'restore']]);
  assert.doesNotMatch(JSON.stringify(plan), new RegExp(CANARY));
  assert.equal(applyRollback({ directory: p, transaction: done.transaction, expected: plan.precondition, confirmed: true }).errors[0].code, 'consent-required');
  const rolled = applyRollback({ directory: p, transaction: done.transaction, expected: plan.precondition, consent });
  assert.equal(rolled.status, 'rolled-back');
  assert.deepEqual(read(p, '.claude/settings.local.json'), settingsBefore, 'byte-identical native settings');
  assert.equal(exists(p, '.claude/agents/aee-executor.md'), false);
  assert.equal(read(p, '.claude/agents/mine.md').toString(), 'user profile');
  assert.equal(read(p, 'unrelated.txt').toString(), 'user work after registration');
  assert.equal(entry(p, EXECUTOR).status, 'absent', 'ownership ledger restored');
  const again = planRollback({ directory: p, transaction: done.transaction });
  assert.equal(again.status, 'unchanged');
  assert.equal(JSON.parse(read(p, journalPath(rolled.rollbackTransaction))).meta.rollbackOf, done.transaction);
  assert.match(lifecycle('status', '--project', p), /"changed": \[\]/);
});

test('stale plans, drifted targets, modified snapshots and invalid selections are refused (C3-02)', () => {
  const p = installed();
  const done = register(p, [EXECUTOR]);
  const plan = planRollback({ directory: p, transaction: done.transaction });
  write(p, '.claude/agents/aee-executor.md', 'user edit');
  assert.equal(applyRollback({ directory: p, transaction: done.transaction, expected: plan.precondition, consent }).errors[0].code, 'drifted');
  assert.equal(read(p, '.claude/agents/aee-executor.md').toString(), 'user edit', 'never overwritten');
  assert.equal(planRollback({ directory: p, transaction: '../../x' }).errors[0].code, 'transaction-invalid');
  assert.equal(planRollback({ directory: p, transaction: 'zzzzzzzz-00000000' }).errors[0].code, 'journal-missing');
  // Modified backup (snapshot) is detected.
  const q = installed();
  write(q, '.claude/agents/aee-validator.md', 'mine');
  const fp = entry(q, 'claude-code:agent-profile:aee-validator').fingerprint;
  const input = { ...req(q, 'register', ['claude-code:agent-profile:aee-validator']), replace: { 'claude-code:agent-profile:aee-validator': fp } };
  const replaced = applyHarnessChange({ ...input, expected: planHarnessChange(input).precondition, consent });
  const journal = JSON.parse(read(q, journalPath(replaced.transaction)));
  const backup = journal.files.find(f => f.path === '.claude/agents/aee-validator.md').backup;
  const fresh2 = planRollback({ directory: q, transaction: replaced.transaction });
  assert.equal(fresh2.status, 'ready');
  write(q, `.aee/transactions/${replaced.transaction}/${backup}`, 'tampered');
  assert.equal(planRollback({ directory: q, transaction: replaced.transaction }).errors[0].code, 'snapshot-modified');
  assert.equal(applyRollback({ directory: q, transaction: replaced.transaction, expected: fresh2.precondition, consent }).status, 'refused');
  assert.equal(read(q, '.claude/agents/aee-validator.md').toString().startsWith('---'), true, 'kit profile still in place');
});

test('rule restore follows the owner decision: named overwrite, backup first, refusals (C3-03)', () => {
  const p = installed();
  write(p, 'CLAUDE.md', 'original rules\n');
  const snapshot = backupRules({ directory: p }).snapshot;
  write(p, 'CLAUDE.md', 'user changed rules\n');
  write(p, 'CLAUDE.local.md', 'created after snapshot\n');
  const plan = readOnly(() => planRuleRestore({ directory: p, snapshot }));
  const action = plan.actions.find(a => a.path === 'CLAUDE.md');
  assert.deepEqual(action, { id: 'claude-code:project:CLAUDE.md', path: 'CLAUDE.md', current: sha('user changed rules\n'), snapshot: sha('original rules\n'), action: 'overwrite' });
  assert.equal(plan.actions.find(a => a.path === 'CLAUDE.local.md').action, 'kept');
  const restored = applyRuleRestore({ directory: p, snapshot, expected: plan.precondition, confirmed: true });
  assert.equal(restored.status, 'restored');
  assert.equal(read(p, 'CLAUDE.md').toString(), 'original rules\n');
  assert.equal(read(p, 'CLAUDE.local.md').toString(), 'created after snapshot\n');
  const journal = JSON.parse(read(p, journalPath(restored.transaction)));
  assert.equal(read(p, `.aee/transactions/${restored.transaction}/${journal.files[0].backup}`).toString(), 'user changed rules\n', 'current bytes backed up');
  // The overwritten user change is recoverable through rollback (confirmation: not a native harness file).
  const back = planRollback({ directory: p, transaction: restored.transaction });
  assert.equal(back.gate, 'confirmation');
  assert.equal(applyRollback({ directory: p, transaction: restored.transaction, expected: back.precondition, confirmed: true }).status, 'rolled-back');
  assert.equal(read(p, 'CLAUDE.md').toString(), 'user changed rules\n');
});

test('interrupted transactions: explicit revert/accept outcomes, refusals, idempotency (C3-04, C3-05, C3-10)', () => {
  // Crash after every target was applied: revert and accept are both offered.
  const p = installed();
  const done = register(p, [EXECUTOR]);
  setState(p, done.transaction, 'applying');
  assert.equal(register(p, ['claude-code:agent-profile:aee-reviewer']).errors[0].code, 'interrupted-transaction');
  const plan = readOnly(() => planRecovery({ directory: p, transaction: done.transaction }));
  assert.deepEqual(plan.outcomes, ['revert', 'accept']);
  assert.equal(applyRecovery({ directory: p, transaction: done.transaction, outcome: 'accept', expected: plan.precondition }).errors[0].code, 'confirmation-required');
  assert.equal(applyRecovery({ directory: p, transaction: done.transaction, outcome: 'accept', expected: plan.precondition, confirmed: true }).status, 'recovered');
  assert.equal(JSON.parse(read(p, journalPath(done.transaction))).state, 'recovered-accepted');
  assert.equal(planRecovery({ directory: p, transaction: done.transaction }).status, 'unchanged');
  assert.equal(register(p, ['claude-code:agent-profile:aee-reviewer']).status, 'applied', 'mutations unblocked');
  // Partially applied: only revert; the ledger is restored, native file already prior.
  const q = installed();
  const partial = register(q, [EXECUTOR]);
  setState(q, partial.transaction, 'recovery-required');
  rmSync(join(q, '.claude/agents/aee-executor.md'));
  const qplan = planRecovery({ directory: q, transaction: partial.transaction });
  assert.deepEqual(qplan.outcomes, ['revert']);
  assert.equal(qplan.gate, 'confirmation');
  const reverted = applyRecovery({ directory: q, transaction: partial.transaction, outcome: 'revert', expected: qplan.precondition, confirmed: true });
  assert.equal(reverted.status, 'recovered');
  assert.equal(exists(q, '.aee/registrations.json'), false);
  assert.equal(JSON.parse(read(q, journalPath(reverted.recoveryTransaction))).meta.recoveryOf, partial.transaction);
  assert.equal(applyRecovery({ directory: q, transaction: partial.transaction, outcome: 'revert', expected: qplan.precondition, confirmed: true }).status, 'unchanged');
  // A target in neither recorded state is never overwritten.
  const r = installed();
  const third = register(r, [EXECUTOR]);
  setState(r, third.transaction, 'applying');
  write(r, '.claude/agents/aee-executor.md', 'user edit');
  assert.equal(planRecovery({ directory: r, transaction: third.transaction }).errors[0].code, 'drifted');
  // A journal-less transaction is kept, blocks, and cannot be discarded by the service.
  const s = installed();
  mkdirSync(join(s, '.aee/transactions/zzzzzzzz-00000000'), { recursive: true });
  assert.equal(planRecovery({ directory: s, transaction: 'zzzzzzzz-00000000' }).errors[0].code, 'journal-missing');
  assert.equal(register(s, [EXECUTOR]).errors[0].code, 'interrupted-transaction');
  assert.ok(exists(s, '.aee/transactions/zzzzzzzz-00000000'));
  // A held lock is never broken.
  const t = installed();
  const tdone = register(t, [EXECUTOR]);
  setState(t, tdone.transaction, 'applying');
  write(t, '.aee/lock', JSON.stringify({ operation: 'other' }));
  const tplan = planRecovery({ directory: t, transaction: tdone.transaction });
  assert.equal(applyRecovery({ directory: t, transaction: tdone.transaction, outcome: 'accept', expected: tplan.precondition, confirmed: true }).errors[0].code, 'locked');
  assert.equal(readOnly(() => listSnapshots({ directory: t })).lock.operation, 'other');
  assert.ok(exists(t, '.aee/lock'));
});

test('pinning, retention and pruning are deterministic and protect evidence (C3-06, C3-07)', () => {
  const p = installed();
  const ids = [];
  for (let i = 0; i < 3; i++) { ids.push(register(p, [EXECUTOR]).transaction); ids.push(remove(p, [EXECUTOR]).transaction); }
  const listed = readOnly(() => listSnapshots({ directory: p }));
  assert.deepEqual(listed.snapshots.map(s => s.id), ids, 'oldest first, deterministic');
  assert.deepEqual(listed.retention, { keep: 5, configured: false });
  assert.equal(setRetention({ directory: p, keep: 2 }).errors[0].code, 'confirmation-required');
  assert.equal(setRetention({ directory: p, keep: 0, confirmed: true }).errors[0].code, 'retention-invalid');
  assert.equal(setRetention({ directory: p, keep: 2, confirmed: true }).status, 'updated');
  assert.equal(setRetention({ directory: p, keep: 2, confirmed: true }).status, 'unchanged');
  assert.equal(setPin({ directory: p, transaction: ids[0], pinned: true }).errors[0].code, 'confirmation-required');
  assert.equal(setPin({ directory: p, transaction: ids[0], pinned: true, confirmed: true }).status, 'pinned');
  assert.equal(setPin({ directory: p, transaction: ids[0], pinned: true, confirmed: true }).status, 'unchanged');
  assert.equal(setPin({ directory: p, transaction: 'zzzzzzzz-00000000', pinned: true, confirmed: true }).status, 'refused');
  setState(p, ids[1], 'rolled-back'); // failure evidence
  const plan = readOnly(() => planPrune({ directory: p }));
  assert.deepEqual(plan, planPrune({ directory: p }), 'deterministic plan');
  assert.deepEqual(plan.prune, [ids[2], ids[3]], 'newest two unprotected kept; pinned and evidence excluded');
  assert.equal(applyPrune({ directory: p, expected: plan.precondition }).errors[0].code, 'confirmation-required');
  assert.equal(applyPrune({ directory: p, expected: 'stale', confirmed: true }).errors[0].code, 'stale-plan');
  assert.deepEqual(applyPrune({ directory: p, expected: plan.precondition, confirmed: true }).pruned, [ids[2], ids[3]]);
  assert.deepEqual(listSnapshots({ directory: p }).snapshots.map(s => s.id), [ids[0], ids[1], ids[4], ids[5]]);
  assert.equal(planPrune({ directory: p }).status, 'unchanged');
  assert.equal(setPin({ directory: p, transaction: ids[0], pinned: false, confirmed: true }).errors[0].code, 'consent-required');
  assert.equal(setPin({ directory: p, transaction: ids[0], pinned: false, consent: { scope: 'project' } }).status, 'unpinned');
  assert.deepEqual(planPrune({ directory: p }).prune, [ids[0]]);
  // Interrupted transactions are protected and block pruning.
  assert.equal(setRetention({ directory: p, keep: 1, confirmed: true }).status, 'updated');
  setState(p, ids[4], 'applying');
  const blocked = planPrune({ directory: p });
  assert.deepEqual(blocked.prune, [ids[0]], 'incomplete transaction protected and not counted');
  assert.equal(applyPrune({ directory: p, expected: blocked.precondition, confirmed: true }).errors[0].code, 'interrupted-transaction');
  // Invalid metadata is reported, never repaired.
  write(p, '.aee/retention.json', '{"schemaVersion":1,"keep":"five"}');
  assert.equal(listSnapshots({ directory: p }).status, 'invalid');
  assert.equal(planPrune({ directory: p }).status, 'refused');
});

test('correction regressions: recovery chains, rollback of rollback, pins, kit skew (C3-02, C3-04, C3-05, C3-07, C3-08)', async () => {
  // An interrupted recovery never deadlocks with its original transaction.
  const p = installed();
  const t = register(p, [EXECUTOR]);
  setState(p, t.transaction, 'applying');
  const plan = planRecovery({ directory: p, transaction: t.transaction });
  const r = applyRecovery({ directory: p, transaction: t.transaction, outcome: 'revert', expected: plan.precondition, confirmed: true, consent });
  assert.equal(r.status, 'recovered');
  // Simulate a crash of the recovery after one file: both journals interrupted, ledger back at T's intended bytes.
  const rJournal = JSON.parse(read(p, journalPath(r.recoveryTransaction)));
  const ledger = rJournal.files.find(f => f.path === '.aee/registrations.json');
  write(p, '.aee/registrations.json', read(p, `.aee/transactions/${r.recoveryTransaction}/${ledger.backup}`));
  setState(p, r.recoveryTransaction, 'applying');
  setState(p, t.transaction, 'applying');
  const again = planRecovery({ directory: p, transaction: t.transaction });
  assert.deepEqual(again.outcomes, ['revert']);
  assert.equal(applyRecovery({ directory: p, transaction: t.transaction, outcome: 'revert', expected: again.precondition, confirmed: true }).status, 'recovered');
  const rPlan = planRecovery({ directory: p, transaction: r.recoveryTransaction });
  assert.ok(rPlan.outcomes.includes('accept'));
  assert.equal(applyRecovery({ directory: p, transaction: r.recoveryTransaction, outcome: 'accept', expected: rPlan.precondition, confirmed: true }).status, 'recovered');
  assert.equal(register(p, [EXECUTOR]).status, 'applied', 'no permanent block');
  // Unrelated interrupted transactions still block recovery writes.
  const q = installed();
  const qt = register(q, [EXECUTOR]);
  setState(q, qt.transaction, 'applying');
  rmSync(join(q, '.claude/agents/aee-executor.md'));
  mkdirSync(join(q, '.aee/transactions/zzzzzzzz-00000000'));
  const qplan = planRecovery({ directory: q, transaction: qt.transaction });
  assert.equal(applyRecovery({ directory: q, transaction: qt.transaction, outcome: 'revert', expected: qplan.precondition, confirmed: true }).errors[0].code, 'interrupted-transaction');
  // Journal-less evidence can be pinned while interrupted.
  assert.equal(setPin({ directory: q, transaction: 'zzzzzzzz-00000000', pinned: true, confirmed: true }).status, 'pinned');
  // Rolling back a rollback re-enables rolling back the original.
  const s = installed();
  const st = register(s, [EXECUTOR]);
  const rb = applyRollback({ directory: s, transaction: st.transaction, expected: planRollback({ directory: s, transaction: st.transaction }).precondition, consent });
  assert.equal(planRollback({ directory: s, transaction: st.transaction }).status, 'unchanged');
  applyRollback({ directory: s, transaction: rb.rollbackTransaction, expected: planRollback({ directory: s, transaction: rb.rollbackTransaction }).precondition, consent });
  assert.equal(entry(s, EXECUTOR).status, 'owned');
  assert.equal(planRollback({ directory: s, transaction: st.transaction }).status, 'ready');
  // Integration changes never carry a silent kit update.
  const k = installed();
  const manifest = JSON.parse(read(k, '.aee/manifest.json'));
  write(k, '.aee/kit/README.md', 'older kit');
  manifest.files['kit/README.md'] = sha('older kit');
  write(k, '.aee/manifest.json', JSON.stringify(manifest));
  const before = read(k, '.aee/config.json');
  assert.equal(planIntegrationChange({ directory: k, operation: 'enable', name: 'rtk' }).errors[0].code, 'version-skew');
  assert.equal((await applyIntegrationChange({ directory: k, operation: 'enable', name: 'rtk', expected: 'x', confirmed: true })).errors[0].code, 'version-skew');
  assert.deepEqual(read(k, '.aee/config.json'), before);
  assert.equal(read(k, '.aee/kit/README.md').toString(), 'older kit');
  assert.equal(planIntegrationChange({ directory: installed(), operation: 'enable', name: 'aidd' }).errors[0].code, 'integration-unsupported');
});

test('integrations apply explicit, restricted selections through the rc.1 lifecycle (C3-08, C3-09, C3-12)', async () => {
  const p = hookProject();
  const native = tree(join(p, '.claude'));
  const listed = readOnly(() => listIntegrations({ directory: p }));
  assert.ok(listed.integrations.every(i => i.activation === 'unknown'));
  assert.equal(listed.integrations.find(i => i.name === 'rtk').configured, false);
  assert.equal(readOnly(() => planIntegrationChange({ directory: p, operation: 'enable', name: 'paseo' })).errors[0].code, 'fail-closed');
  assert.equal(planIntegrationChange({ directory: p, operation: 'enable', name: 'effect' }).errors[0].code, 'experimental-required');
  assert.equal(planIntegrationChange({ directory: p, operation: 'enable', name: 'telemetry' }).errors[0].code, 'integration-unsupported');
  const effect = { directory: p, operation: 'enable', name: 'effect', experimental: true };
  const plan = readOnly(() => planIntegrationChange(effect));
  assert.deepEqual(plan.diff, [{ key: 'dependencies', before: null, after: 'effect' }]);
  assert.equal(plan.gate, 'confirmation');
  assert.equal((await applyIntegrationChange({ ...effect, expected: plan.precondition })).errors[0].code, 'confirmation-required');
  assert.equal((await applyIntegrationChange({ ...effect, expected: plan.precondition, confirmed: true })).status, 'applied');
  const status = listIntegrations({ directory: p }).integrations.find(i => i.name === 'effect');
  assert.deepEqual([status.configured, status.prepared, status.activation], [true, true, 'unknown'], 'configured and prepared, never observed active');
  assert.equal(planIntegrationChange(effect).status, 'unchanged');
  const rtk = { directory: p, operation: 'enable', name: 'rtk' };
  assert.equal((await applyIntegrationChange({ ...rtk, expected: planIntegrationChange(rtk).precondition, confirmed: true })).status, 'applied');
  const config = JSON.parse(read(p, '.aee/config.json'));
  assert.deepEqual([config.rtk, config.dependencies, config.telemetry, config.contextMode], [true, 'effect', false, false]);
  assert.equal(tree(join(p, '.claude')), native, 'native settings and permissions untouched');
  assert.equal(exists(p, '.aee/dependencies/node_modules'), false, 'nothing installed');
  assert.deepEqual(readdirSync(join(p, '.aee')).filter(n => n.startsWith('pending-config')), [], 'temporary config removed');
  // Configuration rollback through the rc.1 lifecycle restores the previous selection.
  const before0 = tree(BASE);
  const rollback = await planProjectRollback({ directory: p });
  assert.equal(tree(BASE), before0, 'rollback planning is read-only');
  assert.equal(rollback.gate, 'confirmation');
  assert.equal((await applyProjectRollback({ directory: p, expected: rollback.precondition })).errors[0].code, 'confirmation-required');
  assert.equal((await applyProjectRollback({ directory: p, expected: rollback.precondition, confirmed: true })).status, 'rolled-back');
  assert.equal(JSON.parse(read(p, '.aee/config.json')).rtk, false);
  assert.equal(JSON.parse(read(p, '.aee/config.json')).dependencies, 'effect');
  // A held lock refuses before the lifecycle runs.
  write(p, '.aee/lock', '{}');
  const before = read(p, '.aee/config.json');
  assert.equal((await applyIntegrationChange({ ...rtk, expected: planIntegrationChange(rtk).precondition, confirmed: true })).errors[0].code, 'locked');
  assert.deepEqual(read(p, '.aee/config.json'), before);
  rmSync(join(p, '.aee/lock'));
  // Disabling Paseo is allowed (narrows the selection); preparing it writes pins only.
  const prep = { directory: p, operation: 'prepare', name: 'both' };
  assert.equal((await applyIntegrationChange({ ...prep, expected: planIntegrationChange(prep).precondition, confirmed: true })).status, 'applied');
  const paseo = listIntegrations({ directory: p }).integrations.find(i => i.name === 'paseo');
  assert.deepEqual([paseo.configured, paseo.prepared, paseo.policy, paseo.activation], [true, true, 'refused', 'unknown']);
  const off = { directory: p, operation: 'disable', name: 'paseo' };
  assert.equal((await applyIntegrationChange({ ...off, expected: planIntegrationChange(off).precondition, confirmed: true })).status, 'applied');
  assert.equal(JSON.parse(read(p, '.aee/config.json')).dependencies, 'effect');
  assert.match(lifecycle('status', '--project', p), /"changed": \[\]/);
});
