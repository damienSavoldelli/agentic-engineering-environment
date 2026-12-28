// INT-09C.2 harness, rules and transaction service checks. Isolated fixtures built
// with the rc.1 lifecycle; no dispatcher, provider, network or owner configuration.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyHarnessChange, listHarnesses, planHarnessChange } from '../core/services/harness.mjs';
import { adoptRegistrations } from '../core/services/project-apply.mjs';
import { HOOK_ID, inspectRegistrations } from '../core/services/project.mjs';
import {
  applyRuleRestore, auditRules, backupRules, diffRules, listRules, planRuleRestore, proposeRuleSection, showRule, validateRules,
} from '../core/services/rules.mjs';
import { runTransaction } from '../core/services/transaction.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c2-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p); return p; };
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const sha = data => createHash('sha256').update(data).digest('hex');
const write = (dir, rel, data) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data); };
const read = (dir, rel) => readFileSync(join(dir, rel));
const exists = (dir, rel) => !!lstatSync(join(dir, rel), { throwIfNoEntry: false });
const profile = role => readFileSync(join(ROOT, `integrations/harnesses/claude-code/profiles/${role}.md`));
const EXECUTOR = 'claude-code:agent-profile:aee-executor';
const VALIDATOR = 'claude-code:agent-profile:aee-validator';
const HOOK_COMMAND = 'node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook --dir "$CLAUDE_PROJECT_DIR"/.aee/native/current';
const CANARY = 'CANARY-SECRET-FIXTURE-7f3a';
const userSettings = () => ({ env: { TOKEN: CANARY }, permissions: { deny: ['Bash(git push:*)'] },
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `guard --key ${CANARY}` }] }], Stop: [{ hooks: [{ type: 'command', command: 'notify' }] }] } });
const req = (directory, operation, ids, extra = {}) => ({ directory, harness: 'claude-code', scope: 'project', operation, ids, ...extra });
const consent = { harness: 'claude-code', scope: 'project' };
const apply = (input) => applyHarnessChange({ ...input, expected: planHarnessChange(input).precondition, consent });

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
const entry = (directory, id) => inspectRegistrations({ directory }).entries.find(e => e.id === id);

test('unsupported harnesses, scopes and entries are refused without invented behaviour (C2-10)', () => {
  const p = installed();
  const codex = readOnly(() => planHarnessChange({ ...req(p, 'register', [EXECUTOR]), harness: 'codex' }));
  assert.equal(codex.status, 'refused');
  assert.ok(codex.errors.every(e => e.code === 'harness-unsupported'));
  assert.equal(planHarnessChange({ ...req(p, 'register', [EXECUTOR]), scope: 'global' }).errors[0].code, 'scope-unsupported');
  assert.equal(planHarnessChange(req(p, 'register', ['claude-code:agent-profile:other'])).errors[0].code, 'unknown-entry');
  assert.equal(planHarnessChange(req(p, 'enable', [EXECUTOR])).errors[0].code, 'operation-unsupported');
  const listed = readOnly(() => listHarnesses({ directory: p }));
  const codexInfo = listed.harnesses.find(h => h.harness === 'codex');
  assert.equal(codexInfo.supported, false);
  assert.ok(codexInfo.limitations.length >= 2);
  assert.ok(listed.harnesses.find(h => h.harness === 'claude-code').entries.every(e => e.activation === 'unknown'));
});

test('profile registration is consented, scoped, deterministic and idempotent (C2-01, C2-02, C2-05, C2-07)', () => {
  const p = installed();
  write(p, '.claude/agents/mine.md', 'user profile');
  const input = req(p, 'register', [EXECUTOR]);
  const plan = readOnly(() => planHarnessChange(input));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.gate, 'consent');
  assert.deepEqual(plan.changes, [{ path: '.claude/agents/aee-executor.md', action: 'create' }, { path: '.aee/registrations.json', action: 'create' }]);
  assert.deepEqual(readOnly(() => planHarnessChange(input)), plan, 'deterministic plan');
  assert.equal(applyHarnessChange({ ...input, expected: plan.precondition }).errors[0].code, 'consent-required');
  assert.equal(applyHarnessChange({ ...input, expected: plan.precondition, consent: { harness: 'claude-code', scope: 'global' } }).errors[0].code, 'consent-required');
  assert.equal(applyHarnessChange({ ...input, expected: 'stale', consent }).errors[0].code, 'stale-plan');
  assert.equal(exists(p, '.claude/agents/aee-executor.md'), false);
  const done = applyHarnessChange({ ...input, expected: plan.precondition, consent });
  assert.equal(done.status, 'applied');
  assert.equal(done.activation, 'unknown');
  assert.deepEqual(read(p, '.claude/agents/aee-executor.md'), profile('executor'));
  assert.equal(read(p, '.claude/agents/mine.md').toString(), 'user profile');
  assert.equal(entry(p, EXECUTOR).status, 'owned');
  const snapshot = tree(p);
  assert.equal(apply(input).status, 'unchanged');
  assert.equal(tree(p), snapshot);
  const listed = listHarnesses({ directory: p }).harnesses[0].entries.find(e => e.id === EXECUTOR);
  assert.deepEqual([listed.registered, listed.owned, listed.activation], [true, true, 'unknown']);
});

test('hook registration preserves unrelated settings and follows the documented command (C2-02, C2-07, C2-15)', () => {
  const p = installed();
  write(p, '.claude/settings.local.json', JSON.stringify(userSettings()));
  const input = req(p, 'register', [HOOK_ID]);
  assert.equal(planHarnessChange(input).errors[0].code, 'hook-target-missing');
  write(p, 'orchestration/native/mission.mjs', '// fixture stub\n');
  const plan = planHarnessChange(input);
  assert.doesNotMatch(JSON.stringify(plan), new RegExp(CANARY), 'plan exposes no settings content');
  assert.equal(apply(input).status, 'applied');
  const settings = JSON.parse(read(p, '.claude/settings.local.json'));
  const expected = userSettings();
  expected.hooks.PreToolUse.push({ matcher: 'Agent|Task', hooks: [{ type: 'command', command: HOOK_COMMAND }] });
  assert.deepEqual(settings, expected);
  assert.equal(entry(p, HOOK_ID).status, 'owned');
  const listed = JSON.stringify(listHarnesses({ directory: p }));
  assert.doesNotMatch(listed, new RegExp(CANARY));
  // Removal deletes only the AEE hook.
  assert.equal(apply(req(p, 'remove', [HOOK_ID])).status, 'applied');
  assert.deepEqual(JSON.parse(read(p, '.claude/settings.local.json')), userSettings());
  assert.equal(entry(p, HOOK_ID).status, 'absent');
  assert.equal(apply(req(p, 'remove', [HOOK_ID])).status, 'unchanged');
});

test('native policy that disables hooks is never overridden (C2-07)', () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  write(p, '.claude/settings.json', JSON.stringify({ disableAllHooks: true }));
  assert.equal(planHarnessChange(req(p, 'register', [HOOK_ID])).errors[0].code, 'hooks-disabled');
  const q = installed();
  write(q, 'orchestration/native/mission.mjs', '// stub\n');
  write(q, 'managed.json', JSON.stringify({ allowManagedHooksOnly: true }));
  assert.equal(planHarnessChange(req(q, 'register', [HOOK_ID], { managedSettings: join(q, 'managed.json') })).errors[0].code, 'managed-hooks-only');
  assert.ok(listHarnesses({ directory: q }).diagnostics.some(d => d.code === 'managed-not-inspected'));
});

test('collisions are refused by default; replacement needs the exact fingerprint and is recoverable (C2-03, C2-09)', () => {
  const p = installed();
  write(p, '.claude/agents/aee-validator.md', 'my own validator');
  const before = read(p, '.claude/agents/aee-validator.md');
  assert.equal(planHarnessChange(req(p, 'register', [VALIDATOR])).errors[0].code, 'collision');
  assert.equal(apply(req(p, 'register', [VALIDATOR])).status, 'refused');
  assert.equal(planHarnessChange(req(p, 'register', [VALIDATOR], { replace: { [VALIDATOR]: '0'.repeat(64) } })).errors[0].code, 'stale-plan');
  assert.deepEqual(read(p, '.claude/agents/aee-validator.md'), before);
  const fingerprint = entry(p, VALIDATOR).fingerprint;
  const replaced = apply(req(p, 'register', [VALIDATOR], { replace: { [VALIDATOR]: fingerprint } }));
  assert.equal(replaced.status, 'applied');
  assert.deepEqual(replaced.actions, [{ id: VALIDATOR, action: 'replace' }]);
  assert.deepEqual(read(p, '.claude/agents/aee-validator.md'), profile('validator'));
  const journal = JSON.parse(read(p, `.aee/transactions/${replaced.transaction}/journal.json`));
  assert.equal(journal.state, 'committed');
  const backup = journal.files.find(f => f.path === '.claude/agents/aee-validator.md').backup;
  assert.deepEqual(read(p, `.aee/transactions/${replaced.transaction}/${backup}`), before, 'replaced entry is recoverable');
  // Removing an unowned entry is refused.
  const q = installed();
  write(q, '.claude/agents/aee-validator.md', 'mine');
  assert.equal(planHarnessChange(req(q, 'remove', [VALIDATOR])).errors[0].code, 'not-owned');
});

test('register --adopt records ownership consistently with C.1 and drift blocks changes (C2-04)', () => {
  const p = installed();
  write(p, '.claude/agents/aee-executor.md', profile('executor'));
  const native = tree(join(p, '.claude'));
  assert.equal(planHarnessChange(req(p, 'register', [EXECUTOR])).errors[0].code, 'adopt-required');
  const adopted = apply(req(p, 'register', [EXECUTOR], { adopt: true }));
  assert.deepEqual(adopted.actions, [{ id: EXECUTOR, action: 'adopt' }]);
  assert.deepEqual(adopted.changes, [{ path: '.aee/registrations.json', action: 'create' }]);
  assert.equal(tree(join(p, '.claude')), native, 'adoption never edits native files');
  assert.equal(entry(p, EXECUTOR).status, 'owned');
  write(p, '.claude/agents/aee-executor.md', 'edited');
  assert.equal(entry(p, EXECUTOR).status, 'drifted');
  assert.equal(planHarnessChange(req(p, 'remove', [EXECUTOR])).errors[0].code, 'drifted');
  assert.equal(planHarnessChange(req(p, 'register', [EXECUTOR])).errors[0].code, 'drifted');
  rmSync(join(p, '.claude/agents/aee-executor.md'));
  assert.deepEqual(apply(req(p, 'remove', [EXECUTOR])).actions, [{ id: EXECUTOR, action: 'forget' }]);
  assert.equal(entry(p, EXECUTOR).status, 'absent');
});

test('unsafe paths and symlinks are refused without writes (C2-08)', () => {
  const p = installed();
  const outside = fresh();
  symlinkSync(outside, join(p, '.claude'));
  const before = tree(BASE);
  const plan = planHarnessChange(req(p, 'register', [EXECUTOR]));
  assert.equal(plan.status, 'refused');
  assert.equal(apply(req(p, 'register', [EXECUTOR])).status, 'refused');
  assert.equal(tree(BASE), before);
  const q = installed();
  write(q, 'orchestration/native/mission.mjs', '// stub\n');
  mkdirSync(join(q, '.claude'));
  write(outside, 'settings.json', '{}');
  symlinkSync(join(outside, 'settings.json'), join(q, '.claude/settings.local.json'));
  assert.equal(planHarnessChange(req(q, 'register', [HOOK_ID])).status, 'refused');
  assert.equal(read(outside, 'settings.json').toString(), '{}');
  const r = installed();
  assert.equal(runTransaction({ base: r, operation: 't', changes: [{ path: '../escape', expected: 'absent', next: Buffer.from('x') }] }).errors[0].code, 'unsafe-path');
  assert.equal(exists(BASE, 'escape'), false);
});

test('failed mutations are reverted, journaled and block nothing; interrupted ones block (C2-09)', () => {
  const p = installed();
  write(p, '.claude/agents/mine.md', 'keep');
  const input = req(p, 'register', [EXECUTOR]);
  const failed = applyHarnessChange({ ...input, expected: planHarnessChange(input).precondition, consent, faultAfter: 1 });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.recovered, true);
  assert.equal(exists(p, '.claude/agents/aee-executor.md'), false, 'partial write reverted');
  assert.equal(exists(p, '.aee/registrations.json'), false);
  assert.equal(JSON.parse(read(p, `.aee/transactions/${failed.transaction}/journal.json`)).state, 'rolled-back');
  assert.equal(exists(p, '.aee/lock'), false, 'lock released');
  assert.equal(apply(input).status, 'applied', 'rolled-back transactions do not block');
  // Interrupted transaction (crash while applying) and held lock refuse new mutations.
  const q = installed();
  write(q, '.aee/transactions/x-1/journal.json', JSON.stringify({ schemaVersion: 1, state: 'applying', files: [] }));
  assert.equal(apply(req(q, 'register', [EXECUTOR])).errors[0].code, 'interrupted-transaction');
  const r = installed();
  write(r, '.aee/lock', '{}');
  assert.equal(apply(req(r, 'register', [EXECUTOR])).errors[0].code, 'locked');
  assert.equal(exists(r, '.claude/agents/aee-executor.md'), false);
  assert.equal(exists(r, '.aee/lock'), true, 'a foreign lock is never broken');
  write(r, '.claude/agents/aee-executor.md', profile('executor'));
  const fp = entry(r, EXECUTOR).fingerprint;
  assert.equal(adoptRegistrations({ directory: r, confirmed: true, entries: { [EXECUTOR]: fp } }).errors[0].code, 'locked', 'adoption honours the same boundary');
});

test('C.1 reservation: symlinked registrations.previous.json returns a structured refusal (C2-11)', () => {
  const p = installed();
  write(p, '.claude/agents/aee-executor.md', profile('executor'));
  write(p, '.claude/agents/aee-reviewer.md', profile('reviewer'));
  const first = entry(p, EXECUTOR);
  assert.equal(adoptRegistrations({ directory: p, confirmed: true, entries: { [EXECUTOR]: first.fingerprint } }).status, 'adopted');
  const outside = fresh();
  write(outside, 'target.json', 'outside');
  symlinkSync(join(outside, 'target.json'), join(p, '.aee/registrations.previous.json'));
  const ledger = read(p, '.aee/registrations.json');
  const second = entry(p, 'claude-code:agent-profile:aee-reviewer');
  let result;
  assert.doesNotThrow(() => { result = adoptRegistrations({ directory: p, confirmed: true, entries: { [second.id]: second.fingerprint } }); });
  assert.equal(result.status, 'refused');
  assert.equal(result.errors[0].code, 'ledger-invalid');
  assert.equal(read(outside, 'target.json').toString(), 'outside');
  assert.deepEqual(read(p, '.aee/registrations.json'), ledger);
});

function rulesFixture() {
  const p = installed();
  write(p, 'AGENTS.md', `# Team rules\nAlways run the full test suite before merging.\nprivate note ${CANARY}\n`);
  write(p, 'CLAUDE.md', 'Read @AGENTS.md and @docs/missing.md and @../outside.md\nAlways run the full test suite before merging.\n```\n@ignored/in-code.md\n```\n');
  return p;
}

test('rules list/validate/audit are read-only and expose no content (C2-06, C2-12, C2-15)', () => {
  const p = rulesFixture();
  const listed = readOnly(() => listRules({ directory: p }));
  const claude = listed.sources.find(s => s.id === 'claude-code:project:CLAUDE.md');
  assert.deepEqual(claude.imports.map(i => [i.ref, i.status]), [['AGENTS.md', 'ok'], ['docs/missing.md', 'missing'], ['../outside.md', 'outside-scope']]);
  assert.ok(listed.sources.every(s => s.effective === 'unknown'));
  assert.equal(listed.sources.find(s => s.id === 'claude-code:local:CLAUDE.local.md').status, 'absent');
  const validation = readOnly(() => validateRules({ directory: p, sizeWarningBytes: 10 }));
  assert.equal(validation.status, 'fail');
  assert.ok(validation.results.find(r => r.id === 'claude-code:project:CLAUDE.md').errors.some(e => e.code === 'import-missing'));
  assert.ok(validation.results.find(r => r.id === 'codex:project:AGENTS.md').warnings.some(w => w.code === 'oversized'));
  const audit = readOnly(() => auditRules({ directory: p }));
  const duplicate = audit.findings.find(f => f.code === 'duplicate');
  assert.deepEqual(duplicate.locations, [{ id: 'codex:project:AGENTS.md', line: 2 }, { id: 'claude-code:project:CLAUDE.md', line: 2 }]);
  for (const value of [listed, validation, audit]) assert.doesNotMatch(JSON.stringify(value), new RegExp(CANARY));
  assert.match(showRule({ directory: p, id: 'codex:project:AGENTS.md' }).content, new RegExp(CANARY), 'explicit show only');
  write(p, 'CLAUDE.local.md', '<!-- aee:begin x -->\nunclosed\n');
  assert.ok(validateRules({ directory: p }).results.find(r => r.id === 'claude-code:local:CLAUDE.local.md').errors.some(e => e.code === 'marker-unbalanced'));
  const root = fresh();
  write(root, 'CLAUDE.md', 'global');
  assert.equal(readOnly(() => listRules({ directory: p, harnessRoots: [{ harness: 'claude-code', root }] })).sources.at(-1).scope, 'global');
});

test('rules backup, diff and confirmed restore preserve user content and refuse stale plans (C2-05, C2-06, C2-09)', () => {
  const p = rulesFixture();
  const original = read(p, 'CLAUDE.md');
  const agents = read(p, 'AGENTS.md');
  const backup = backupRules({ directory: p });
  assert.equal(backup.status, 'created');
  assert.equal(lstatSync(join(p, `.aee/rules/backups/${backup.snapshot}/manifest.json`)).mode & 0o777, 0o600);
  write(p, 'CLAUDE.md', 'changed by user');
  write(p, 'CLAUDE.local.md', 'created after snapshot');
  const diff = readOnly(() => diffRules({ directory: p, snapshot: backup.snapshot }));
  assert.deepEqual(diff.files.map(f => f.status), ['unchanged', 'changed', 'unchanged', 'created']);
  const plan = readOnly(() => planRuleRestore({ directory: p, snapshot: backup.snapshot }));
  assert.equal(plan.gate, 'confirmation');
  assert.ok(plan.actions.some(a => a.action === 'kept'));
  assert.equal(applyRuleRestore({ directory: p, snapshot: backup.snapshot, expected: plan.precondition }).errors[0].code, 'confirmation-required');
  write(p, 'CLAUDE.md', 'changed again');
  assert.equal(applyRuleRestore({ directory: p, snapshot: backup.snapshot, expected: plan.precondition, confirmed: true }).errors[0].code, 'stale-plan');
  const fresh2 = planRuleRestore({ directory: p, snapshot: backup.snapshot });
  assert.equal(applyRuleRestore({ directory: p, snapshot: backup.snapshot, expected: fresh2.precondition, confirmed: true }).status, 'restored');
  assert.deepEqual(read(p, 'CLAUDE.md'), original);
  assert.deepEqual(read(p, 'AGENTS.md'), agents);
  assert.equal(read(p, 'CLAUDE.local.md').toString(), 'created after snapshot', 'new user file kept');
  assert.equal(planRuleRestore({ directory: p, snapshot: backup.snapshot }).status, 'unchanged');
  assert.equal(planRuleRestore({ directory: p, snapshot: '../x' }).errors[0].code, 'snapshot-invalid');
  write(p, `.aee/rules/backups/${backup.snapshot}/1.blob`, 'tampered');
  assert.equal(planRuleRestore({ directory: p, snapshot: backup.snapshot }).errors[0].code, 'snapshot-invalid');
});

test('managed-section proposals never modify rule files (C2-06)', () => {
  const p = rulesFixture();
  const before = read(p, 'CLAUDE.md');
  const first = proposeRuleSection({ directory: p, id: 'claude-code:project:CLAUDE.md', section: 'aee-policy', content: 'Use AEE missions.' });
  assert.equal(first.status, 'proposed');
  assert.equal(first.action, 'insert');
  assert.deepEqual(read(p, 'CLAUDE.md'), before);
  const proposal = JSON.parse(read(p, first.proposal));
  assert.ok(proposal.proposed.startsWith(before.toString()), 'user content preserved verbatim');
  assert.match(proposal.proposed, /<!-- aee:begin aee-policy -->\nUse AEE missions.\n<!-- aee:end aee-policy -->\n$/);
  write(p, 'CLAUDE.md', proposal.proposed);
  const same = proposeRuleSection({ directory: p, id: 'claude-code:project:CLAUDE.md', section: 'aee-policy', content: 'Use AEE missions.' });
  assert.equal(same.status, 'unchanged');
  const replaced = JSON.parse(read(p, proposeRuleSection({ directory: p, id: 'claude-code:project:CLAUDE.md', section: 'aee-policy', content: 'v2' }).proposal));
  assert.equal(replaced.action, 'replace');
  assert.equal(replaced.proposed, before.toString() + '\n<!-- aee:begin aee-policy -->\nv2\n<!-- aee:end aee-policy -->\n');
  assert.equal(proposeRuleSection({ directory: p, id: 'claude-code:project:CLAUDE.md', section: 'x', content: '<!-- aee:end x -->' }).errors[0].code, 'content-invalid');
  assert.equal(proposeRuleSection({ directory: p, id: 'claude-code:project:CLAUDE.md', section: 'Bad Name', content: 'x' }).errors[0].code, 'section-invalid');
  assert.equal(proposeRuleSection({ directory: fresh(), id: 'claude-code:project:CLAUDE.md', section: 'x', content: 'x' }).errors[0].code, 'not-installed');
});

test('correction regressions: structured results, bound plans and no leaked content (C2-08, C2-09, C2-12, C2-15)', () => {
  // Imports through a file and a file-shaped parent never throw in read-only services.
  const p = installed();
  write(p, 'AGENTS.md', 'rules');
  write(p, 'CLAUDE.md', 'See @AGENTS.md/sub.md\n');
  write(p, '.claude', 'not a directory');
  const listed = readOnly(() => listRules({ directory: p }));
  assert.equal(listed.sources.find(s => s.id === 'claude-code:project:CLAUDE.md').imports[0].status, 'missing');
  assert.equal(readOnly(() => validateRules({ directory: p })).status, 'fail');
  assert.equal(readOnly(() => auditRules({ directory: p })).status, 'fail');
  const q = installed();
  write(q, 'orchestration', 'file, not a directory');
  assert.equal(readOnly(() => planHarnessChange(req(q, 'register', [HOOK_ID]))).errors[0].code, 'hook-target-missing');
  // Adoption honours an interrupted transaction.
  const r = installed();
  write(r, '.claude/agents/aee-executor.md', profile('executor'));
  write(r, '.aee/transactions/x-1/journal.json', JSON.stringify({ schemaVersion: 1, state: 'recovery-required', files: [] }));
  assert.equal(adoptRegistrations({ directory: r, confirmed: true, entries: { [EXECUTOR]: entry(r, EXECUTOR).fingerprint } }).errors[0].code, 'interrupted-transaction');
  assert.equal(exists(r, '.aee/registrations.json'), false);
  // Symlinked snapshot manifest is refused without echoing the target.
  const s = rulesFixture();
  const snap = backupRules({ directory: s }).snapshot;
  const outside = fresh();
  write(outside, 'secret.txt', CANARY);
  rmSync(join(s, `.aee/rules/backups/${snap}/manifest.json`));
  symlinkSync(join(outside, 'secret.txt'), join(s, `.aee/rules/backups/${snap}/manifest.json`));
  const refusedDiff = readOnly(() => diffRules({ directory: s, snapshot: snap }));
  assert.equal(refusedDiff.errors[0].code, 'snapshot-invalid');
  assert.doesNotMatch(JSON.stringify(refusedDiff), new RegExp(CANARY));
  // Restore confirmation binds the bytes to write: swapping the snapshot after the plan is stale.
  const t = rulesFixture();
  const tsnap = backupRules({ directory: t }).snapshot;
  write(t, 'CLAUDE.md', 'user change');
  const plan = planRuleRestore({ directory: t, snapshot: tsnap });
  const manifestPath = `.aee/rules/backups/${tsnap}/manifest.json`;
  const manifest = JSON.parse(read(t, manifestPath));
  const file = manifest.files.find(f => f.path === 'CLAUDE.md');
  write(t, `.aee/rules/backups/${tsnap}/${file.blob}`, 'SWAPPED');
  file.sha = sha('SWAPPED');
  write(t, manifestPath, JSON.stringify(manifest));
  assert.equal(applyRuleRestore({ directory: t, snapshot: tsnap, expected: plan.precondition, confirmed: true }).errors[0].code, 'stale-plan');
  assert.equal(read(t, 'CLAUDE.md').toString(), 'user change');
  // Plans describe the exact native change and carry the unknown managed policy.
  const u = installed();
  write(u, 'orchestration/native/mission.mjs', '// stub\n');
  const nplan = planHarnessChange(req(u, 'register', [EXECUTOR, HOOK_ID]));
  assert.deepEqual(nplan.native.find(n => n.id === HOOK_ID), { id: HOOK_ID, action: 'create', file: '.claude/settings.local.json', event: 'PreToolUse', matcher: 'Agent|Task', hook: { type: 'command', command: HOOK_COMMAND } });
  assert.equal(nplan.native.find(n => n.id === EXECUTOR).sha256, sha(profile('executor')));
  assert.ok(nplan.limitations.some(l => l.code === 'managed-not-inspected'));
  // Compensation removes directories the failed transaction created.
  const v = installed();
  const failedRun = apply({ ...req(v, 'register', [EXECUTOR]), faultAfter: 1 });
  assert.equal(failedRun.status, 'failed');
  assert.equal(failedRun.recovered, true);
  assert.equal(exists(v, '.claude'), false, 'created parents removed');
});

test('rc.1 lifecycle remains usable after C.2 mutations (C2-13)', () => {
  const p = rulesFixture();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  assert.equal(apply(req(p, 'register', [EXECUTOR, HOOK_ID])).status, 'applied');
  assert.equal(backupRules({ directory: p }).status, 'created');
  assert.equal(proposeRuleSection({ directory: p, id: 'codex:project:AGENTS.md', section: 'aee', content: 'x' }).status, 'proposed');
  assert.match(lifecycle('status', '--project', p), /"changed": \[\]/);
  lifecycle('update', '--project', p, '--dependencies', 'none');
  assert.equal(entry(p, EXECUTOR).status, 'owned');
  assert.equal(entry(p, HOOK_ID).status, 'owned');
});
