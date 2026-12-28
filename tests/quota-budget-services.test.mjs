// INT-09C.4 quota, budget and admission service checks. Synthetic Claude stores, a fake
// Codex app-server and native mission files in an isolated temporary root; no provider,
// network, owner configuration or telemetry ledger is touched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { admit, begin } from '../orchestration/native/mission.mjs';
import { applyHarnessChange, planHarnessChange } from '../core/services/harness.mjs';
import { HOOK_ID } from '../core/services/project.mjs';
import { admissionMode, checkBudget, showBudget, validateBudget } from '../core/services/budget.mjs';
import { quotaStatus, readClaudeQuota, readCodexQuota, validateManualObservation } from '../core/services/quota.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c4-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const NOW = Date.parse('2026-12-27T12:00:00Z');
const iso = ms => new Date(ms).toISOString();
const SECRET_SESSION = 'session-key-should-never-appear';

function tree(dir) {
  const out = {};
  const walk = (path, rel) => {
    const s = lstatSync(path);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : ''];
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
const snapshot = (capturedAt, five = 40, weekly = 20) => ({ provider: 'claude', source: 'native', capturedAt: iso(capturedAt),
  windows: { fiveHour: { usedPercent: five, resetsAt: iso(NOW + 3600e3) }, weekly: { usedPercent: weekly, resetsAt: iso(NOW + 3 * 86400e3) } } });
function claudeDir(value, { mode = 0o600, activity = true } = {}) {
  const dir = fresh();
  mkdirSync(join(dir, 'aee-quota'), { mode: 0o700 });
  if (value !== undefined) writeFileSync(join(dir, 'aee-quota/claude.json'), typeof value === 'string' ? value : JSON.stringify(value), { mode });
  if (activity) writeFileSync(join(dir, 'aee-quota/claude.json.activity'), JSON.stringify({ schemaVersion: 2, sessions: { [SECRET_SESSION]: 1 },
    changedAt: iso(NOW - 60e3), responseAt: null, lastObservation: 'changed' }), { mode: 0o600 });
  return dir;
}
const policy = (extra = {}) => ({ deadline: iso(NOW + 3600e3), maxSnapshotAgeMs: 300000, snapshotSources: ['native'],
  timeReserveMs: { correction: 60000, validation: 60000, closure: 60000 }, correction: { maxCycles: 1 },
  windows: { fiveHour: { ceiling: 20, reserve: { correction: 2, validation: 2, closure: 1 } } }, ...extra });
function budgetFile(store, extra = {}, budgetExtra = {}) {
  const file = join(fresh(), 'budget.json');
  writeFileSync(file, JSON.stringify({ policy: policy(extra), snapshotCommand: [process.execPath, join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', store], ...budgetExtra }));
  return file;
}

test('Claude capture states are distinguished with provenance and freshness, read-only (C4-02, C4-03, C4-10, C4-12)', () => {
  const freshDir = claudeDir(snapshot(NOW - 30e3));
  const r = readOnly(() => readClaudeQuota({ claudeDir: freshDir, now: NOW }));
  assert.equal(r.status, 'fresh');
  assert.equal(r.source, 'native');
  assert.equal(r.ageSeconds, 30);
  assert.equal(r.providerContact, false);
  assert.deepEqual(r.windows.fiveHour, { usedPercent: 40, resetsAt: iso(NOW + 3600e3), window: 'current' });
  assert.deepEqual([r.provenance.changedAt, r.provenance.lastObservation], [iso(NOW - 60e3), 'changed']);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(SECRET_SESSION), 'session correlation keys never exposed');
  assert.match(r.measures.cumulativeTokens, /not measured/);
  assert.equal(readClaudeQuota({ claudeDir: claudeDir(snapshot(NOW - 600e3)), now: NOW }).status, 'stale');
  assert.equal(readClaudeQuota({ claudeDir: claudeDir(undefined), now: NOW }).status, 'missing');
  assert.equal(readClaudeQuota({ claudeDir: claudeDir('{bad'), now: NOW }).status, 'invalid');
  assert.equal(readClaudeQuota({ claudeDir: claudeDir({ provider: 'claude', source: 'manual' }), now: NOW }).status, 'invalid');
  assert.equal(readClaudeQuota({ claudeDir: claudeDir(snapshot(NOW + 60e3)), now: NOW }).errors[0].code, 'capture-future');
  assert.equal(readClaudeQuota({ claudeDir: claudeDir(snapshot(NOW - 30e3), { mode: 0o644 }), now: NOW }).status, 'unavailable');
  const linked = fresh();
  mkdirSync(join(linked, 'aee-quota'));
  symlinkSync(join(freshDir, 'aee-quota/claude.json'), join(linked, 'aee-quota/claude.json'));
  assert.equal(readClaudeQuota({ claudeDir: linked, now: NOW }).status, 'unavailable');
  assert.equal(readClaudeQuota({ claudeDir: 'relative', now: NOW }).status, 'invalid');
  const old = claudeDir({ ...snapshot(NOW - 30e3), windows: { fiveHour: { usedPercent: 10, resetsAt: iso(NOW - 1000) } } });
  assert.equal(readClaudeQuota({ claudeDir: old, now: NOW }).windows.fiveHour.window, 'reset-passed');
});

test('the service reads exactly what the qualified acquisition command reads (C4-01, C4-04)', () => {
  const dir = claudeDir(snapshot(Date.now() - 5e3, 33, 12));
  const viaScript = JSON.parse(execFileSync(process.execPath, [join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', join(dir, 'aee-quota/claude.json')], { encoding: 'utf8' }));
  const viaService = readClaudeQuota({ claudeDir: dir });
  assert.equal(viaService.capturedAt, viaScript.capturedAt, 'capture time never re-dated');
  assert.deepEqual(Object.fromEntries(Object.entries(viaService.windows).map(([n, w]) => [n, { usedPercent: w.usedPercent, resetsAt: w.resetsAt }])), viaScript.windows);
});

test('status never contacts a provider; Codex is reported as not observed (C4-10, C4-11)', () => {
  const dir = claudeDir(snapshot(NOW - 30e3));
  const status = readOnly(() => quotaStatus({ claudeDir: dir, now: NOW }));
  const codex = status.harnesses.find(h => h.harness === 'codex');
  assert.deepEqual([codex.status, codex.providerContact], ['not-observed', false]);
  assert.ok(status.harnesses.every(h => h.providerContact === false));
  assert.equal(quotaStatus({}).harnesses[0].status, 'not-configured');
});

test('manual observations stay labelled manual and are validated (C4-02, C4-04)', () => {
  const ok = validateManualObservation({ now: NOW, value: { provider: 'codex', capturedAt: iso(NOW - 120e3), windows: { weekly: { remainingPercent: 70, resetsAt: iso(NOW + 86400e3) } } } });
  assert.deepEqual([ok.status, ok.source, ok.windows.weekly.usedPercent, ok.ageSeconds], ['valid', 'manual', 30, 120]);
  assert.equal(validateManualObservation({ now: NOW, value: { ...snapshot(NOW - 1e3) } }).status, 'invalid', 'cannot claim native');
  assert.equal(validateManualObservation({ now: NOW, value: { provider: 'claude', capturedAt: iso(NOW + 1e3), windows: { fiveHour: { usedPercent: 5, resetsAt: iso(NOW + 9e6) } } } }).errors[0].code, 'manual-time');
});

function fakeCodex(result, { error = false } = {}) {
  const file = join(fresh(), 'codex');
  writeFileSync(file, `#!${process.execPath}
let buffer = '';
process.stdin.on('data', chunk => { buffer += chunk; let i;
  while ((i = buffer.indexOf('\\n')) >= 0) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); const m = JSON.parse(line);
    if (m.id === 1) process.stdout.write(JSON.stringify({ id: 1, result: {} }) + '\\n');
    if (m.id === 2) process.stdout.write(JSON.stringify(${error} ? { id: 2, error: { message: 'not signed in' } } : { id: 2, result: ${JSON.stringify(result)} }) + '\\n'); } });
`);
  chmodSync(file, 0o700);
  return file;
}

test('explicit Codex read reuses the app-server acquisition and fails closed (C4-01, C4-02, C4-11)', async () => {
  const reset = Math.floor(Date.now() / 1000) + 3600;
  const ok = await readCodexQuota({ codexBin: fakeCodex({ rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: reset } } }) });
  assert.deepEqual([ok.status, ok.providerContact, ok.windows.fiveHour.usedPercent, ok.limitReached], ['fresh', true, 12, false]);
  const reached = await readCodexQuota({ codexBin: fakeCodex({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: reset }, rateLimitReachedType: 'primary' } }) });
  assert.equal(reached.limitReached, true);
  const refused = await readCodexQuota({ codexBin: fakeCodex(null, { error: true }) });
  assert.deepEqual([refused.status, refused.errors[0].code], ['unavailable', 'codex-unavailable']);
  const odd = await readCodexQuota({ codexBin: fakeCodex({ rateLimits: { primary: { usedPercent: 5, windowDurationMins: 60, resetsAt: reset } } }) });
  assert.equal(odd.status, 'unavailable', 'unsupported window durations are not converted');
  assert.equal((await readCodexQuota({ codexBin: 'codex' })).status, 'invalid');
});

test('budget validate and show reuse the existing policy rules without echoing paths (C4-05, C4-12)', () => {
  const store = join(claudeDir(snapshot(NOW - 30e3)), 'aee-quota/claude.json');
  const file = budgetFile(store);
  assert.equal(readOnly(() => validateBudget({ file })).status, 'valid');
  const shown = readOnly(() => showBudget({ file, now: NOW }));
  assert.deepEqual(shown.snapshotCommand, { configured: true, kind: 'claude', providerContact: false });
  assert.equal(shown.windows.fiveHour.ceiling, 20);
  assert.doesNotMatch(JSON.stringify(shown), new RegExp(BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no paths echoed');
  const bad = budgetFile(store, { windows: { fiveHour: { ceiling: 3, reserve: { correction: 2, validation: 2, closure: 1 } } } });
  assert.equal(validateBudget({ file: bad }).status, 'invalid');
  assert.equal(validateBudget({ file: 'relative.json' }).errors[0].code, 'path-invalid');
});

test('dry admission follows the budget gate, records nothing and cannot bypass refusals (C4-05, C4-06, C4-07, C4-10)', async () => {
  const dir = claudeDir(snapshot(NOW - 30e3, 40));
  const file = budgetFile(join(dir, 'aee-quota/claude.json'), {}, { baseline: snapshot(NOW - 600e3, 30) });
  const ok = readOnly(() => checkBudget({ phase: 'execution', budgetFile: file, claudeDir: dir, now: NOW }));
  assert.deepEqual([ok.status, ok.recorded, ok.decision.windows.fiveHour.consumed], ['admissible', false, 10]);
  assert.match(ok.note, /mandatory/);
  // Stale capture: the gate refuses; the check does not refresh it.
  const staleDir = claudeDir(snapshot(NOW - 400e3, 31));
  const stale = checkBudget({ phase: 'execution', budgetFile: file, claudeDir: staleDir, now: NOW });
  assert.equal(stale.status, 'refused');
  assert.ok(stale.decision.reasons.includes('stale snapshot'));
  // Reached limit and provider capacity refuse even with a raised owner ceiling; extra inputs are ignored.
  const raised = budgetFile(join(dir, 'aee-quota/claude.json'), { overrides: [{ at: iso(NOW - 1e3), window: 'fiveHour', ceiling: 90, reason: 'owner raised' }] }, { baseline: snapshot(NOW - 600e3, 30) });
  const reached = checkBudget({ phase: 'execution', budgetFile: raised, current: { ...snapshot(NOW - 10e3, 35), limitReached: true }, now: NOW, force: true, yes: true });
  assert.equal(reached.status, 'refused');
  assert.ok(reached.decision.reasons.some(r => /usage limit reached/.test(r)));
  const capacity = checkBudget({ phase: 'execution', budgetFile: raised, current: snapshot(NOW - 10e3, 99), now: NOW });
  assert.ok(capacity.decision.reasons.some(r => /provider capacity exhausted/.test(r)));
  // Unaccepted source.
  const manual = checkBudget({ phase: 'execution', budgetFile: file, current: { ...snapshot(NOW - 10e3, 35), source: 'manual' }, now: NOW });
  assert.ok(manual.decision.reasons.some(r => /source manual not accepted/.test(r)));
  // Missing measurement refuses rather than assuming capacity.
  const none = checkBudget({ phase: 'execution', budgetFile: budgetFile(join(dir, 'x.json')), claudeDir: claudeDir(undefined), now: NOW });
  assert.equal(none.status, 'refused');
  assert.equal(checkBudget({ phase: 'deploy', budgetFile: file, now: NOW }).status, 'invalid');
  assert.equal(checkBudget({ phase: 'execution', budgetFile: file, missionDir: dir, now: NOW }).errors[0].code, 'source-ambiguous');
  // Mission state: recorded correction decisions count against the allowance.
  const missionDir = join(fresh(), 'mission');
  const budget = JSON.parse(readFileSync(file, 'utf8'));
  await begin(missionDir, budget, { gates: ['validator'], now: NOW - 500e3 });
  await admit(missionDir, 'correction', { snapshot: snapshot(NOW - 100e3, 32), now: NOW - 90e3 });
  const second = readOnly(() => checkBudget({ phase: 'correction', missionDir, current: snapshot(NOW - 10e3, 33), now: NOW }));
  assert.ok(second.decision.reasons.includes('correction allowance exhausted'));
  assert.equal(readFileSync(join(missionDir, 'decisions.jsonl'), 'utf8').trim().split('\n').length, 1, 'dry check records nothing');
});

test('advisory and hook-configured admission are distinct; activation is never inferred (C4-06)', () => {
  const p = fresh();
  execFileSync('python3', [join(ROOT, 'scripts/aee.py'), 'install', '--project', p], { stdio: 'ignore' });
  assert.deepEqual([admissionMode({ directory: p }).mode, admissionMode({ directory: p }).activation], ['advisory', 'unknown']);
  mkdirSync(join(p, 'orchestration/native'), { recursive: true });
  writeFileSync(join(p, 'orchestration/native/mission.mjs'), '// stub\n');
  const input = { directory: p, harness: 'claude-code', scope: 'project', operation: 'register', ids: [HOOK_ID] };
  assert.equal(applyHarnessChange({ ...input, expected: planHarnessChange(input).precondition, consent: { harness: 'claude-code', scope: 'project' } }).status, 'applied');
  const mode = readOnly(() => admissionMode({ directory: p }));
  assert.deepEqual([mode.mode, mode.activation, mode.hook.owned], ['hook-configured', 'unknown', true]);
  assert.match(mode.scope, /subagent launches only/);
  assert.match(mode.codex, /advisory/);
});

test('correction regressions: enforcement unknown, strict mission records, structured results, no leaks (C4-02, C4-06, C4-07, C4-12)', async () => {
  // A hook that may still fire is never reported as advisory.
  const p = fresh();
  execFileSync('python3', [join(ROOT, 'scripts/aee.py'), 'install', '--project', p], { stdio: 'ignore' });
  mkdirSync(join(p, '.claude'));
  const hook = { hooks: { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook --dir "$CLAUDE_PROJECT_DIR"/.aee/native/current' }] }] } };
  writeFileSync(join(p, '.claude/settings.json'), JSON.stringify(hook));
  const shared = readOnly(() => admissionMode({ directory: p }));
  assert.equal(shared.mode, 'unknown');
  assert.ok(shared.errors.some(e => e.code === 'hook-in-shared-settings'));
  const q = fresh();
  execFileSync('python3', [join(ROOT, 'scripts/aee.py'), 'install', '--project', q], { stdio: 'ignore' });
  mkdirSync(join(q, '.claude'));
  writeFileSync(join(q, '.claude/settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [hook.hooks.PreToolUse[0], hook.hooks.PreToolUse[0]] } }));
  assert.equal(admissionMode({ directory: q }).mode, 'unknown', 'duplicate hooks are not advisory');
  // Mission records are read with the same strictness as mission admit.
  const store = join(claudeDir(snapshot(NOW - 30e3)), 'aee-quota/claude.json');
  const budget = JSON.parse(readFileSync(budgetFile(store, {}, { baseline: snapshot(NOW - 600e3, 30) }), 'utf8'));
  const missionDir = join(fresh(), 'mission');
  await begin(missionDir, budget, { gates: ['validator'], now: NOW - 500e3 });
  writeFileSync(join(missionDir, 'decisions.jsonl'), '{"decision":{"admit":true,"phase":"correction"}}');
  assert.equal(checkBudget({ phase: 'correction', missionDir, current: snapshot(NOW - 10e3, 33), now: NOW }).errors[0].code, 'decisions-invalid');
  await assert.rejects(admit(missionDir, 'correction', { snapshot: snapshot(NOW - 10e3, 33), now: NOW }), /truncated/);
  // An unreadable decisions.jsonl fails closed with a structured refusal, without path or raw error.
  writeFileSync(join(missionDir, 'decisions.jsonl'), '{"decision":{"admit":true,"phase":"correction"}}\n');
  chmodSync(join(missionDir, 'decisions.jsonl'), 0o000);
  let unreadable;
  assert.doesNotThrow(() => { unreadable = checkBudget({ phase: 'correction', missionDir, current: snapshot(NOW - 10e3, 33), now: NOW }); });
  chmodSync(join(missionDir, 'decisions.jsonl'), 0o600);
  assert.deepEqual([unreadable.status, unreadable.errors[0].code], ['invalid', 'mission-unsafe']);
  assert.doesNotMatch(JSON.stringify(unreadable), /EACCES|permission denied|\/|decisions\.jsonl'/i);
  // Malformed mission state returns a structured result instead of throwing.
  const bad = join(fresh(), 'm');
  mkdirSync(bad, { mode: 0o700 });
  writeFileSync(join(bad, 'mission.json'), 'null', { mode: 0o600 });
  assert.equal(checkBudget({ phase: 'execution', missionDir: bad, now: NOW }).errors[0].code, 'mission-invalid');
  writeFileSync(join(bad, 'mission.json'), JSON.stringify({ baseline: snapshot(NOW - 1e3) }), { mode: 0o600 });
  assert.equal(checkBudget({ phase: 'execution', missionDir: bad, claudeDir: claudeDir(snapshot(NOW - 1e3)), now: NOW }).errors[0].code, 'mission-invalid');
  // Without a mission or supplied baseline, the current reading is the labelled baseline.
  const noBaseline = checkBudget({ phase: 'execution', budgetFile: budgetFile(store), claudeDir: dirname(dirname(store)), now: NOW });
  assert.deepEqual([noBaseline.status, noBaseline.decision.windows.fiveHour.consumed], ['admissible', 0]);
  assert.match(noBaseline.baselineOrigin, /consumption since baseline is zero/);
  // Unknown snapshot commands do not claim absence of provider contact.
  const other = join(fresh(), 'budget.json');
  writeFileSync(other, JSON.stringify({ policy: policy(), snapshotCommand: [process.execPath, '/opt/custom/reader.mjs'] }));
  assert.equal(showBudget({ file: other, now: NOW }).snapshotCommand.providerContact, null);
  // Freshness boundary in milliseconds, as the acquisition script.
  assert.equal(readClaudeQuota({ claudeDir: claudeDir(snapshot(NOW - 300500)), maxAgeSeconds: 300, now: NOW }).status, 'stale');
  // Codex errors never echo argv or paths; invalid inputs do not claim provider contact.
  const leaky = join(fresh(), 'codex');
  writeFileSync(leaky, `#!${process.execPath}\nprocess.stderr.write('failure at /private/secret/path\\n'); process.exit(3);\n`);
  chmodSync(leaky, 0o700);
  const failed = await readCodexQuota({ codexBin: leaky });
  assert.equal(failed.status, 'unavailable');
  assert.doesNotMatch(JSON.stringify(failed), /\/private\/secret|quota-snapshot\.mjs|--codex-bin/);
  const slow = join(fresh(), 'codex');
  writeFileSync(slow, `#!${process.execPath}\nsetTimeout(() => {}, 60000);\n`);
  chmodSync(slow, 0o700);
  const timedOut = await readCodexQuota({ codexBin: slow, timeoutMs: 300 });
  assert.equal(timedOut.errors[0].message, 'codex acquisition timed out');
  assert.equal((await readCodexQuota({ codexBin: 'codex' })).providerContact, false);
  assert.equal((await readCodexQuota({ codexBin: leaky, timeoutMs: 0 })).errors[0].code, 'timeout-invalid');
});

test('no model, effort or telemetry coupling in quota and budget services (C4-08, C4-09)', () => {
  for (const name of ['quota.mjs', 'budget.mjs']) {
    const source = readFileSync(join(ROOT, 'core/services', name), 'utf8');
    assert.doesNotMatch(source, /\bmodel\b|reasoning|effort|telemetry-|aidd|writeFile|appendFile|mkdir|rename|unlink/i, name);
  }
});
