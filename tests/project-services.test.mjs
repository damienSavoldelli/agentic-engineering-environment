// INT-09C.1 project/configuration service checks. Isolated temporary fixtures built
// with the rc.1 lifecycle (scripts/aee.py); no owner configuration, CLI dispatcher,
// provider or network is involved.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, inspectInstallation, validateConfig } from '../core/services/installation.mjs';
import {
  HOOK_ID, discoverHarnessInstallations, discoverProject, inspectRegistrations, planConfigChange,
  planProjectRegistration, resolveConfiguration,
} from '../core/services/project.mjs';
import { adoptRegistrations, registerProject } from '../core/services/project-apply.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Canonical fixture root (macOS tmpdir is behind a symlink); cleanup removes only
// this exact directory after validating it is the one this suite created.
const PREFIX = 'aee-int09c1-';
const TMP = realpathSync(tmpdir());
const BASE = realpathSync(mkdtempSync(join(TMP, PREFIX)));
after(() => {
  const stat = lstatSync(BASE, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isDirectory() || dirname(BASE) !== TMP || !basename(BASE).startsWith(PREFIX) ||
      basename(BASE).length !== PREFIX.length + 6 || realpathSync(BASE) !== BASE) {
    throw new Error('Refusing to clean unexpected fixture root');
  }
  rmSync(BASE, { recursive: true });
});
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p); return p; };
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const sha = data => createHash('sha256').update(data).digest('hex');
const HOOK_COMMAND = 'node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook --dir "$CLAUDE_PROJECT_DIR"/.aee/native/current';
const hookSettings = (command = HOOK_COMMAND, extra = {}) => ({ ...extra, hooks: { PreToolUse: [
  { matcher: 'Bash', hooks: [{ type: 'command', command: 'private-guard --token REDACTED-FIXTURE' }] },
  { matcher: 'Agent|Task', hooks: [{ type: 'command', command }] }] } });
const write = (dir, rel, data) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data); };
const profile = role => readFileSync(join(ROOT, `integrations/harnesses/claude-code/profiles/${role}.md`));

/** Full tree snapshot (type, bytes hash, mode, mtime) without following links. */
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
/** Runs fn and asserts the whole fixture root is byte- and metadata-identical. */
function readOnly(fn) {
  const before = tree(BASE);
  const result = fn();
  assert.equal(tree(BASE), before, 'read-only service changed the filesystem');
  return result;
}

test('defaults and schema validation match the rc.1 Python lifecycle', () => {
  const py = JSON.parse(execFileSync('python3', ['-c', `import importlib.util,json;s=importlib.util.spec_from_file_location('a','${join(ROOT, 'scripts/aee.py')}');a=importlib.util.module_from_spec(s);s.loader.exec_module(a);print(json.dumps(a.DEFAULT))`], { encoding: 'utf8' }));
  assert.deepEqual({ ...DEFAULT_CONFIG }, py);
  const samples = [DEFAULT_CONFIG, { ...DEFAULT_CONFIG, dependencies: 'both' }, { ...DEFAULT_CONFIG, schemaVersion: true },
    { ...DEFAULT_CONFIG, schemaVersion: 2 }, { ...DEFAULT_CONFIG, mode: 'auto' }, { ...DEFAULT_CONFIG, rtk: 'yes' },
    { ...DEFAULT_CONFIG, extra: 1 }, { ...DEFAULT_CONFIG, dependencies: 'all' }, [], 'x'];
  const pyValid = JSON.parse(execFileSync('python3', ['-c', `import importlib.util,json,sys;s=importlib.util.spec_from_file_location('a','${join(ROOT, 'scripts/aee.py')}');a=importlib.util.module_from_spec(s);s.loader.exec_module(a)
r=[]
for v in json.load(sys.stdin):
  try: a.config(v); r.append(True)
  except ValueError: r.append(False)
print(json.dumps(r))`], { input: JSON.stringify(samples), encoding: 'utf8' }));
  assert.deepEqual(samples.map(v => validateConfig(v).length === 0), pyValid);
});

test('discovery of absent, rc.1 project and harness installations is read-only (C1-01, C1-02, C1-08)', () => {
  const empty = fresh();
  const project = installed();
  const root = join(BASE, 'claude-root');
  mkdirSync(root);
  lifecycle('install', '--global-harness', 'claude-code', '--global-root', root);
  const absent = readOnly(() => discoverProject({ directory: empty }));
  assert.equal(absent.status, 'ok');
  assert.equal(absent.installation.status, 'absent');
  const found = readOnly(() => discoverProject({ directory: project, harnessRoots: [{ harness: 'claude-code', root }] }));
  assert.equal(found.installation.status, 'installed');
  assert.equal(found.installation.version, readFileSync(join(ROOT, 'VERSION'), 'utf8').trim());
  assert.deepEqual(found.installation.drifted, []);
  assert.ok(found.installation.entries.every(e => e.status === 'unchanged'));
  assert.equal(found.harnesses[0].status, 'installed');
  assert.equal(found.harnesses[0].installation.config.harness, 'claude-code');
  assert.equal(found.registrations.status, 'ok');
  // Python lifecycle still accepts the installation after Node inspection.
  assert.match(lifecycle('status', '--project', project), /"changed": \[\]/);
});

test('nested projects use the explicit directory and report the enclosing installation', () => {
  const outer = installed();
  const inner = join(outer, 'sub');
  mkdirSync(inner);
  const result = readOnly(() => discoverProject({ directory: inner }));
  assert.deepEqual(result.enclosing, [outer]);
  assert.ok(result.diagnostics.some(d => d.code === 'nested-installation'));
  assert.equal(result.installation.status, 'absent');
});

test('invalid targets and incompatible installation state are reported without repair (C1-11)', () => {
  assert.equal(discoverProject({ directory: 'relative/path' }).diagnostics[0].code, 'directory-not-absolute');
  const real = fresh();
  const link = join(BASE, 'link');
  symlinkSync(real, link);
  assert.equal(readOnly(() => discoverProject({ directory: link })).diagnostics[0].code, 'directory-symlink');
  assert.equal(planProjectRegistration({ directory: link }).status, 'refused');
  const bad = installed();
  const manifest = JSON.parse(readFileSync(join(bad, '.aee/manifest.json')));
  write(bad, '.aee/manifest.json', JSON.stringify({ ...manifest, schemaVersion: 2 }));
  const r = readOnly(() => inspectInstallation(join(bad, '.aee')));
  assert.equal(r.status, 'invalid');
  assert.equal(readOnly(() => resolveConfiguration({ directory: bad })).effective, null);
  assert.equal(planProjectRegistration({ directory: bad }).status, 'refused');
  const badConfig = installed();
  write(badConfig, '.aee/config.json', JSON.stringify({ ...DEFAULT_CONFIG, mode: 'yolo' }));
  const resolved = readOnly(() => resolveConfiguration({ directory: badConfig }));
  assert.equal(resolved.status, 'invalid');
  assert.equal(resolved.effective, null, 'no fallback to defaults');
  const missingConfig = installed();
  rmSync(join(missingConfig, '.aee/config.json'));
  const missing = readOnly(() => resolveConfiguration({ directory: missingConfig }));
  assert.equal(missing.status, 'invalid');
  assert.equal(missing.effective, null, 'missing installed config is not defaulted');
  assert.ok(missing.errors.some(e => e.code === 'config-unavailable'));
  assert.equal(readOnly(() => inspectInstallation(join(missingConfig, '.aee'))).entries.find(e => e.name === 'config.json').status, 'missing');
});

test('projects below a symlinked ancestor keep rc.1 semantics (Python parity)', () => {
  const realParent = join(BASE, 'real-parent');
  mkdirSync(realParent);
  const linkParent = join(BASE, 'link-parent');
  symlinkSync(realParent, linkParent);
  const project = join(linkParent, 'proj');
  mkdirSync(project);
  lifecycle('install', '--project', project);
  write(project, '.claude/agents/aee-executor.md', profile('executor'));
  const report = readOnly(() => inspectRegistrations({ directory: project }));
  assert.equal(report.status, 'ok');
  assert.deepEqual(report.diagnostics, []);
  assert.equal(entry(report, 'claude-code:agent-profile:aee-executor').status, 'aee-unrecorded');
  const executor = entry(report, 'claude-code:agent-profile:aee-executor');
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: executor.fingerprint } }).status, 'adopted');
  const firstLedger = readFileSync(join(project, '.aee/registrations.json'));
  write(project, '.claude/agents/aee-reviewer.md', profile('reviewer'));
  const reviewer = entry(inspectRegistrations({ directory: project }), 'claude-code:agent-profile:aee-reviewer');
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: { [reviewer.id]: reviewer.fingerprint } }).status, 'adopted');
  assert.deepEqual(readFileSync(join(project, '.aee/registrations.previous.json')), firstLedger);
  assert.equal(lstatSync(join(project, '.aee/registrations.previous.json')).mode & 0o777, 0o600);
  assert.equal(entry(inspectRegistrations({ directory: project }), executor.id).status, 'owned');
  rmSync(join(project, '.aee/kit/README.md'));
  assert.equal(readOnly(() => inspectInstallation(join(project, '.aee'))).entries.find(e => e.name === 'kit/README.md').status, 'missing');
  const empty = join(linkParent, 'empty');
  mkdirSync(join(empty, '.aee'), { recursive: true });
  assert.equal(readOnly(() => inspectInstallation(join(empty, '.aee'))).status, 'unmanaged');
});

test('unmanaged .aee is a collision: registration refused even when confirmed (C1-03, C1-04)', async () => {
  const project = fresh();
  write(project, '.aee/notes.txt', 'user data');
  const before = tree(project);
  const plan = readOnly(() => planProjectRegistration({ directory: project }));
  assert.equal(plan.status, 'refused');
  assert.equal(plan.errors[0].code, 'collision-unmanaged');
  const r = await registerProject({ directory: project, expected: plan.precondition, confirmed: true });
  assert.equal(r.status, 'refused');
  assert.equal(tree(project), before);
});

test('explicit registration delegates to rc.1 lifecycle, rechecks preconditions and is idempotent (C1-09)', async () => {
  const project = fresh();
  const plan = readOnly(() => planProjectRegistration({ directory: project }));
  assert.equal(plan.status, 'ready');
  assert.equal((await registerProject({ directory: project, expected: plan.precondition })).errors[0].code, 'confirmation-required');
  assert.equal((await registerProject({ directory: project, expected: 'other', confirmed: true })).errors[0].code, 'stale-plan');
  assert.equal(lstatSync(join(project, '.aee'), { throwIfNoEntry: false }), undefined);
  assert.equal((await registerProject({ directory: project, expected: plan.precondition, confirmed: true })).status, 'registered');
  const snapshot = tree(project);
  assert.equal((await registerProject({ directory: project, expected: plan.precondition, confirmed: true })).status, 'unchanged');
  assert.equal(tree(project), snapshot);
  assert.match(lifecycle('status', '--project', project), /"changed": \[\]/);
  // Uninstalled projects (history retained) may be registered again.
  lifecycle('uninstall', '--project', project);
  assert.equal(planProjectRegistration({ directory: project }).status, 'ready');
});

test('managed-file drift refuses registration and config planning per entry (C1-06)', () => {
  const project = installed();
  write(project, '.aee/kit/README.md', 'edited');
  const r = readOnly(() => inspectInstallation(join(project, '.aee')));
  assert.deepEqual(r.drifted, ['kit/README.md']);
  assert.equal(r.entries.find(e => e.name === 'kit/README.md').status, 'modified');
  assert.equal(planProjectRegistration({ directory: project }).errors[0].code, 'managed-drift');
  assert.equal(planConfigChange({ directory: project, changes: { rtk: true } }).errors[0].code, 'managed-drift');
});

function registrationFixture() {
  const project = installed();
  write(project, '.claude/agents/aee-executor.md', profile('executor'));
  write(project, '.claude/agents/aee-validator.md', profile('validator') + '\nLocal user edit.\n');
  write(project, '.claude/agents/my-own.md', 'private profile');
  write(project, '.claude/settings.local.json', JSON.stringify(hookSettings(), null, 2));
  return project;
}
const entry = (report, id) => report.entries.find(e => e.id === id);

test('recognition of manual registrations: compatible, collision, absent, foreign (C1-03, C1-04)', () => {
  const project = registrationFixture();
  const report = readOnly(() => inspectRegistrations({ directory: project }));
  assert.equal(entry(report, 'claude-code:agent-profile:aee-executor').status, 'aee-unrecorded');
  assert.equal(entry(report, 'claude-code:agent-profile:aee-validator').status, 'collision');
  assert.equal(entry(report, 'claude-code:agent-profile:aee-reviewer').status, 'absent');
  assert.equal(entry(report, HOOK_ID).status, 'aee-unrecorded');
  assert.deepEqual(report.foreign, { agentProfiles: 1, hooks: 1 });
  assert.doesNotMatch(JSON.stringify(report), /REDACTED-FIXTURE|private profile|Local user edit/, 'no foreign content echoed (C1-13)');
});

test('adoption is explicit, all-or-nothing, never takes unrelated entries and is idempotent (C1-05, C1-09)', () => {
  const project = registrationFixture();
  const report = inspectRegistrations({ directory: project });
  const executor = entry(report, 'claude-code:agent-profile:aee-executor');
  const hook = entry(report, HOOK_ID);
  const validator = entry(report, 'claude-code:agent-profile:aee-validator');
  const settingsBefore = readFileSync(join(project, '.claude/settings.local.json'));
  const nativeBefore = tree(join(project, '.claude'));
  // Collision in the request refuses everything, even confirmed.
  const mixed = adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: executor.fingerprint, [validator.id]: validator.fingerprint } });
  assert.equal(mixed.status, 'refused');
  assert.equal(mixed.errors[0].code, 'collision');
  assert.equal(lstatSync(join(project, '.aee/registrations.json'), { throwIfNoEntry: false }), undefined);
  // Unconfirmed, stale or absent entries refuse.
  assert.equal(adoptRegistrations({ directory: project, entries: { [executor.id]: executor.fingerprint } }).errors[0].code, 'confirmation-required');
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: '0'.repeat(64) } }).errors[0].code, 'stale-plan');
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: { 'claude-code:agent-profile:aee-reviewer': '0'.repeat(64) } }).errors[0].code, 'absent');
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: {} }).errors[0].code, 'entries-required');
  // Explicit adoption of the two compatible entries only.
  const done = adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: executor.fingerprint, [hook.id]: hook.fingerprint } });
  assert.equal(done.status, 'adopted');
  const ledger = JSON.parse(readFileSync(join(project, '.aee/registrations.json'), 'utf8'));
  assert.deepEqual(Object.keys(ledger.entries), [executor.id, HOOK_ID]);
  assert.equal(lstatSync(join(project, '.aee/registrations.json')).mode & 0o777, 0o600);
  assert.deepEqual(readFileSync(join(project, '.claude/settings.local.json')), settingsBefore, 'native files untouched');
  assert.equal(tree(join(project, '.claude')), nativeBefore);
  const after = inspectRegistrations({ directory: project });
  assert.equal(entry(after, executor.id).status, 'owned');
  assert.equal(entry(after, validator.id).status, 'collision', 'unrelated entry not taken over');
  const snapshot = tree(project);
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: executor.fingerprint } }).status, 'unchanged');
  assert.equal(tree(project), snapshot);
  // The rc.1 lifecycle still works with the ledger present (C1-02, C1-14).
  assert.match(lifecycle('status', '--project', project), /"changed": \[\]/);
  lifecycle('update', '--project', project);
  assert.equal(inspectRegistrations({ directory: project }).entries.find(e => e.id === executor.id).status, 'owned');
});

test('drift is identified per managed entry, not per file (C1-06)', () => {
  const project = registrationFixture();
  const report = inspectRegistrations({ directory: project });
  const executor = entry(report, 'claude-code:agent-profile:aee-executor');
  const hook = entry(report, HOOK_ID);
  adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: executor.fingerprint, [hook.id]: hook.fingerprint } });
  // Unrelated edit in the same settings file: the hook entry stays owned.
  write(project, '.claude/settings.local.json', JSON.stringify(hookSettings(HOOK_COMMAND, { env: { UNRELATED: '1' } })));
  assert.equal(entry(readOnly(() => inspectRegistrations({ directory: project })), HOOK_ID).status, 'owned');
  write(project, '.claude/settings.local.json', JSON.stringify(hookSettings(HOOK_COMMAND.replace('current', 'other'))));
  write(project, '.claude/agents/aee-executor.md', 'changed');
  const drifted = readOnly(() => inspectRegistrations({ directory: project }));
  assert.equal(entry(drifted, HOOK_ID).status, 'drifted');
  assert.equal(entry(drifted, executor.id).status, 'drifted');
  assert.equal(adoptRegistrations({ directory: project, confirmed: true, entries: { [executor.id]: entry(drifted, executor.id).fingerprint } }).errors[0].code, 'drifted');
  rmSync(join(project, '.claude/agents/aee-executor.md'));
  assert.equal(entry(inspectRegistrations({ directory: project }), executor.id).status, 'missing');
});

test('unsafe, duplicate, shared or invalid hook registrations are not adoptable', () => {
  const unsafe = installed();
  for (const command of [HOOK_COMMAND + '; curl example.invalid', 'node /tmp/other/orchestration/native/mission.mjs hook --dir x',
    'node --require=/tmp/x.js/orchestration/native/mission.mjs hook --dir x', HOOK_COMMAND.replace('"$CLAUDE_PROJECT_DIR"/.aee/native/current', '$HOME/.ssh'),
    HOOK_COMMAND.replace('current', 'a${IFS}b'), HOOK_COMMAND.replace('current', '../../x')]) {
    write(unsafe, '.claude/settings.local.json', JSON.stringify(hookSettings(command)));
    const hook = entry(inspectRegistrations({ directory: unsafe }), HOOK_ID);
    assert.equal(hook.status, 'collision', command);
    assert.equal(hook.adoptable, false);
  }
  const dup = installed();
  const settings = hookSettings();
  settings.hooks.PreToolUse.push({ matcher: 'Agent|Task', hooks: [{ type: 'command', command: HOOK_COMMAND }] });
  write(dup, '.claude/settings.local.json', JSON.stringify(settings));
  assert.equal(entry(inspectRegistrations({ directory: dup }), HOOK_ID).status, 'duplicate');
  const shared = installed();
  write(shared, '.claude/settings.json', JSON.stringify(hookSettings()));
  const sharedReport = inspectRegistrations({ directory: shared });
  assert.ok(sharedReport.diagnostics.some(d => d.code === 'hook-in-shared-settings'));
  assert.equal(entry(sharedReport, HOOK_ID).status, 'absent');
  const broken = installed();
  write(broken, '.claude/settings.local.json', '{ not json');
  const before = readFileSync(join(broken, '.claude/settings.local.json'));
  const brokenReport = readOnly(() => inspectRegistrations({ directory: broken }));
  assert.equal(entry(brokenReport, HOOK_ID).status, 'invalid');
  assert.deepEqual(readFileSync(join(broken, '.claude/settings.local.json')), before);
  const ledger = registrationFixture();
  write(ledger, '.aee/registrations.json', '{"schemaVersion":2}');
  const ledgerReport = readOnly(() => inspectRegistrations({ directory: ledger }));
  assert.equal(ledgerReport.status, 'invalid');
  const unknown = registrationFixture();
  write(unknown, '.aee/registrations.json', JSON.stringify({ schemaVersion: 1, entries: { 'codex:agent-profile:x': { path: 'x', fingerprint: '0'.repeat(64) } } }));
  const unknownReport = readOnly(() => inspectRegistrations({ directory: unknown }));
  assert.equal(unknownReport.status, 'invalid');
  assert.ok(unknownReport.diagnostics.some(d => d.code === 'ledger-unknown-entry'));
  assert.equal(adoptRegistrations({ directory: ledger, confirmed: true, entries: { [HOOK_ID]: '0'.repeat(64) } }).status, 'refused');
  // Not-installed project: entries are recognized but nothing is adoptable.
  const bare = fresh();
  write(bare, '.claude/agents/aee-executor.md', profile('executor'));
  const bareReport = inspectRegistrations({ directory: bare });
  assert.equal(entry(bareReport, 'claude-code:agent-profile:aee-executor').adoptable, false);
  assert.equal(adoptRegistrations({ directory: bare, confirmed: true, entries: { 'claude-code:agent-profile:aee-executor': entry(bareReport, 'claude-code:agent-profile:aee-executor').fingerprint } }).errors[0].code, 'not-installed');
});

test('effective configuration carries provenance and precedence (C1-07)', () => {
  const project = installed();
  lifecycle('update', '--project', project, '--dependencies', 'effect');
  const root = join(BASE, 'codex-root');
  mkdirSync(root);
  lifecycle('install', '--global-harness', 'codex', '--global-root', root);
  const r = readOnly(() => resolveConfiguration({ directory: project, harnessRoots: [{ harness: 'codex', root }],
    overrides: [{ source: 'environment', key: 'mode', value: 'native' }, { source: 'command-line', key: 'mode', value: 'programmatic' }, { source: 'environment', key: 'rtk', value: true }] }));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.effective.mode, { value: 'programmatic', source: 'command-line', overridden: [{ source: 'environment', value: 'native' }, { source: 'project', value: 'direct' }, { source: 'default', value: 'direct' }] });
  assert.equal(r.effective.rtk.source, 'environment');
  assert.equal(r.effective.dependencies.source, 'project');
  assert.equal(r.effective.dependencies.value, 'effect');
  assert.equal(r.effective.harness.source, 'project');
  assert.equal(r.scopes.global[0].config.harness, 'codex');
  assert.equal(r.effective.harness.value, 'both', 'harness sidecar config does not feed project values');
  const empty = fresh();
  const none = readOnly(() => resolveConfiguration({ directory: empty }));
  assert.equal(none.effective.mode.source, 'default');
  assert.ok(none.warnings.some(w => w.code === 'not-installed'));
});

test('ambiguous or invalid provenance yields no effective configuration (C1-11)', () => {
  const project = installed();
  const ambiguous = resolveConfiguration({ directory: project, overrides: [{ source: 'environment', key: 'mode', value: 'native' }, { source: 'environment', key: 'mode', value: 'direct' }] });
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(ambiguous.effective, null);
  assert.equal(resolveConfiguration({ directory: project, overrides: [{ source: 'file', key: 'mode', value: 'native' }] }).status, 'invalid');
  assert.equal(resolveConfiguration({ directory: project, overrides: [{ source: 'command-line', key: 'schemaVersion', value: 2 }] }).status, 'invalid');
  assert.equal(resolveConfiguration({ directory: project, overrides: [{ source: 'command-line', key: 'telemetry', value: 'true' }] }).status, 'invalid');
  const a = join(BASE, 'ra'); const b = join(BASE, 'rb');
  const dup = discoverHarnessInstallations([{ harness: 'codex', root: a }, { harness: 'codex', root: b }]);
  assert.deepEqual(dup.map(d => d.status), ['ambiguous', 'ambiguous']);
  const mismatch = join(BASE, 'mismatch');
  mkdirSync(mismatch);
  lifecycle('install', '--global-harness', 'claude-code', '--global-root', mismatch);
  assert.equal(discoverHarnessInstallations([{ harness: 'codex', root: mismatch }])[0].errors[0].code, 'harness-mismatch');
  assert.equal(discoverHarnessInstallations([{ harness: 'cursor', root: mismatch }])[0].status, 'invalid');
});

test('configuration changes are prepared and validated deterministically without writing (C1-08, C1-11)', () => {
  const project = installed();
  const plan = readOnly(() => planConfigChange({ directory: project, changes: { rtk: true, mode: 'direct' } }));
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.diff, [{ key: 'rtk', before: false, after: true }]);
  assert.deepEqual(plan.precondition, { installation: sha(readFileSync(join(project, '.aee/manifest.json'))), config: sha(readFileSync(join(project, '.aee/config.json'))) });
  assert.deepEqual(readOnly(() => planConfigChange({ directory: project, changes: { rtk: true } })), plan.status === 'ready' ? planConfigChange({ directory: project, changes: { rtk: true } }) : null, 'deterministic');
  assert.equal(planConfigChange({ directory: project, changes: { mode: 'direct' } }).status, 'unchanged');
  assert.equal(planConfigChange({ directory: project, changes: { mode: 'auto' } }).status, 'refused');
  assert.equal(planConfigChange({ directory: project, changes: { model: 'x' } }).errors[0].code, 'config-key');
  assert.equal(planConfigChange({ directory: project, changes: {} }).errors[0].code, 'changes-empty');
  assert.equal(planConfigChange({ directory: fresh(), changes: { rtk: true } }).errors[0].code, 'not-installed');
  const unmanaged = fresh();
  write(unmanaged, '.aee/config.json', JSON.stringify(DEFAULT_CONFIG));
  assert.equal(planConfigChange({ directory: unmanaged, changes: { rtk: true } }).errors[0].code, 'unmanaged');
});

test('read-only services import no process, network or provider modules (C1-08, C1-10)', () => {
  for (const name of ['installation.mjs', 'project.mjs']) {
    const source = readFileSync(join(ROOT, 'core/services', name), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map(m => m[1]);
    assert.deepEqual(imports.filter(i => !['node:crypto', 'node:fs', 'node:path', 'node:url', './installation.mjs'].includes(i)), [], name);
    assert.doesNotMatch(source, /process\.env|homedir|child_process|writeFile|mkdir|rename|unlink/, name);
  }
});
