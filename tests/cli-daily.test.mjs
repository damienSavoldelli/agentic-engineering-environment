// INT-09C.6B canonical CLI wiring for project, harness, config, rules, integration,
// quota and budget. Drives runCli in-process with the shipped registry and trusted
// handlers against isolated fixtures; no provider, owner configuration or network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { applyPrune, listSnapshots, planPrune } from '../core/services/recovery.mjs';
import { createTempRoot } from './temp-root.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { root: BASE, cleanup } = createTempRoot('aee-int09c6b-');
after(cleanup);
let counter = 0;
const fresh = () => { const p = join(BASE, `p${counter++}`); mkdirSync(p, { mode: 0o700 }); return p; };
const HOME = fresh();
const CLAUDE = join(HOME, '.claude');
mkdirSync(join(CLAUDE, 'aee-quota'), { recursive: true, mode: 0o700 });
const handlers = createHandlers({ home: HOME, env: {} });
const registry = loadRegistry({ handlers });
const lifecycle = (...args) => execFileSync('python3', [join(ROOT, 'scripts/aee.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const installed = () => { const p = fresh(); lifecycle('install', '--project', p); return p; };
const write = (dir, rel, data, mode) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), data, mode ? { mode } : undefined); };
const iso = ms => new Date(ms).toISOString();

async function cli(argv, { cwd, tty = false, timeoutGraceMs = 100, json = true } = {}) {
  let stdout = '', stderr = '';
  const code = await runCli([...(json ? ['--json'] : []), ...argv], { registry, handlers, env: {}, cwd, graceMs: timeoutGraceMs, killMs: 500,
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: tty, stderrIsTTY: tty } });
  if (!json) return { code, stdout, stderr };
  const lines = stdout.trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `one envelope expected: ${stdout} ${stderr}`);
  return { code, envelope: JSON.parse(lines[0]), stderr };
}
function tree(dir) {
  const out = {};
  const walk = (p, rel) => {
    const s = lstatSync(p);
    out[rel] = [s.isDirectory() ? 'd' : s.isSymbolicLink() ? 'l' : 'f', s.mode, s.mtimeMs, s.isFile() ? createHash('sha256').update(readFileSync(p)).digest('hex') : ''];
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), rel + '/' + n);
  };
  walk(dir, '.');
  return JSON.stringify(out);
}

test('read-only commands return envelopes and change nothing (C6B-01, C6B-04, C6B-05)', async () => {
  const p = installed();
  write(p, 'CLAUDE.md', 'Use missions.\n');
  const before = tree(BASE);
  for (const argv of [['project', 'status'], ['project', 'validate'], ['harness', 'list'], ['harness', 'hook', 'list'], ['rules', 'list'], ['rules', 'validate'],
    ['rules', 'audit'], ['config', 'show'], ['config', 'get', 'mode'], ['config', 'get', 'retention.keep'], ['config', 'validate'], ['integration', 'list'],
    ['integration', 'status'], ['quota', 'status'], ['project', 'init', '--dry-run'], ['config', 'set', 'rtk', 'true', '--dry-run'], ['rules', 'backup', '--dry-run', '--scope', 'project']]) {
    const r = await cli(argv, { cwd: p });
    assert.equal(r.code, 0, `${argv.join(' ')}: ${JSON.stringify(r.envelope.error)}`);
    assert.equal(r.envelope.ok, true);
  }
  assert.equal(tree(BASE), before, 'read-only and dry-run commands wrote nothing');
  assert.equal((await cli(['config', 'get', 'retention.keep'], { cwd: p })).envelope.data.value, 5);
});

test('state refusals keep their exit classes (C6B-04, C6B-07)', async () => {
  const empty = fresh();
  assert.equal((await cli(['project', 'validate'], { cwd: empty })).code, 5, 'absent installation is unavailable');
  const drifted = installed();
  write(drifted, '.aee/kit/README.md', 'edited');
  const v = await cli(['project', 'validate'], { cwd: drifted });
  assert.deepEqual([v.code, v.envelope.error.details.code], [4, 'managed-drift']);
  const unmanaged = fresh();
  write(unmanaged, '.aee/notes.txt', 'user');
  assert.equal((await cli(['project', 'init', '--yes'], { cwd: unmanaged })).code, 4, 'collision with an unmanaged .aee');
  assert.equal(readFileSync(join(unmanaged, '.aee/notes.txt'), 'utf8'), 'user');
  assert.equal((await cli(['config', 'get', 'model'], { cwd: drifted })).code, 2, 'unknown key is a usage error');
});

test('project init and integrations mutate only with confirmation, through tracked async children (C6B-01, C6B-06, C6B-11)', async () => {
  const p = fresh();
  const noYes = await cli(['project', 'init'], { cwd: p });
  assert.equal(noYes.code, 3, 'confirmation required without --yes in non-interactive mode');
  assert.equal(existsSync(join(p, '.aee')), false);
  assert.equal((await cli(['project', 'init', '--config', 'x.json', '--yes'], { cwd: p })).code, 5, 'unsupported option points to legacy');
  const init = await cli(['project', 'init', '--yes'], { cwd: p });
  assert.deepEqual([init.code, init.envelope.data.status], [0, 'registered']);
  assert.equal((await cli(['project', 'init', '--yes'], { cwd: p })).envelope.data.status, 'unchanged');
  assert.match(lifecycle('status', '--project', p), /"changed": \[\]/, 'legacy form still works on the same project');
  assert.equal((await cli(['integration', 'enable', 'paseo', '--yes'], { cwd: p })).code, 3, 'Paseo refused fail-closed');
  assert.equal((await cli(['integration', 'enable', 'effect', '--yes'], { cwd: p })).code, 2, 'Effect requires --experimental');
  const effect = await cli(['integration', 'enable', 'effect', '--experimental', '--yes'], { cwd: p });
  assert.deepEqual([effect.code, effect.envelope.data.status, effect.envelope.data.activation], [0, 'applied', 'unknown']);
  assert.equal(JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8')).dependencies, 'effect');
  const rollback = await cli(['project', 'rollback', '--yes'], { cwd: p });
  assert.equal(rollback.code, 0);
  assert.equal(JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8')).dependencies, undefined);
});

test('hook registration keeps consent, scope and ownership boundaries (C6B-06, C6B-07)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  write(p, '.claude/settings.local.json', JSON.stringify({ env: { KEEP: '1' } }));
  assert.equal((await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project'], { cwd: p })).code, 3, 'consent requires --yes');
  assert.equal((await cli(['harness', 'hook', 'register', 'mission-admission', '--yes'], { cwd: p })).code, 2, 'consent requires an explicit target');
  const dry = await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--dry-run'], { cwd: p });
  assert.deepEqual([dry.code, dry.envelope.data.status, dry.envelope.data.native[0].event], [0, 'ready', 'PreToolUse']);
  const done = await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.deepEqual([done.code, done.envelope.data.status, done.envelope.data.activation], [0, 'applied', 'unknown']);
  assert.equal(JSON.parse(readFileSync(join(p, '.claude/settings.local.json'), 'utf8')).env.KEEP, '1');
  assert.equal((await cli(['harness', 'hook', 'show', 'mission-admission'], { cwd: p })).envelope.data.entry.status, 'owned');
  assert.equal((await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'codex', '--scope', 'project', '--yes'], { cwd: p })).code, 3, 'Codex unsupported');
  assert.equal((await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'global', '--root', CLAUDE, '--yes'], { cwd: p })).code, 3, 'global scope unsupported');
  const q = installed();
  write(q, 'orchestration/native/mission.mjs', '// stub\n');
  write(q, '.claude/settings.local.json', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: 'node x/orchestration/native/mission.mjs hook --dir y' }] }] } }));
  const collision = await cli(['harness', 'hook', 'register', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: q });
  assert.deepEqual([collision.code, collision.envelope.error.details.code], [4, 'collision']);
  const removed = await cli(['harness', 'hook', 'remove', 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  assert.equal(removed.envelope.data.status, 'applied');
});

test('rules show is redacted; restore follows the confirmed-plan contract (C6B-07, C6B-08)', async () => {
  const p = installed();
  write(p, 'CLAUDE.md', 'Rules.\napi_key=sk-testsecretvalue1234567890abcd\n');
  const shown = await cli(['rules', 'show', 'claude-code:project:CLAUDE.md'], { cwd: p });
  assert.equal(shown.code, 0);
  assert.doesNotMatch(JSON.stringify(shown.envelope), /sk-testsecretvalue1234567890abcd/, 'D1 redaction applies to rule content');
  const backup = await cli(['rules', 'backup', '--scope', 'project'], { cwd: p });
  const snapshot = backup.envelope.data.snapshot;
  write(p, 'CLAUDE.md', 'Changed by user.\n');
  assert.equal((await cli(['rules', 'restore', snapshot, '--scope', 'project'], { cwd: p })).code, 3, 'confirmation required');
  const dry = await cli(['rules', 'restore', snapshot, '--dry-run', '--scope', 'project'], { cwd: p });
  assert.equal(dry.envelope.data.actions.find(a => a.path === 'CLAUDE.md').action, 'overwrite');
  assert.equal((await cli(['rules', 'restore', snapshot, '--yes', '--scope', 'project'], { cwd: p })).envelope.data.status, 'restored');
  assert.match(readFileSync(join(p, 'CLAUDE.md'), 'utf8'), /^Rules\./);
  assert.equal((await cli(['rules', 'restore', '../x', '--yes', '--scope', 'project'], { cwd: p })).code, 4, 'invalid snapshot is an integrity refusal');
});

test('config set: retention through aee config; other keys applied (C6B-10, C6D2-01)', async () => {
  const p = installed();
  assert.equal((await cli(['config', 'set', 'retention.keep', '3'], { cwd: p })).code, 3);
  const set = await cli(['config', 'set', 'retention.keep', '3', '--yes'], { cwd: p });
  assert.deepEqual([set.code, set.envelope.data.status], [0, 'updated']);
  assert.deepEqual((await cli(['config', 'get', 'retention.keep'], { cwd: p })).envelope.data, { kind: 'aee.config.get', version: 1, key: 'retention.keep', value: 3, source: 'retention.json' });
  assert.equal((await cli(['config', 'set', 'retention.keep', '0', '--yes'], { cwd: p })).code, 2);
  assert.equal((await cli(['config', 'set', 'retention.keep', '0', '--dry-run'], { cwd: p })).code, 2, 'dry run validates the same range');
  assert.equal((await cli(['rules', 'backup', '--scope', 'local'], { cwd: p })).code, 2, 'local is covered by project snapshots');
  // INT-09C.6D2: other keys are applied through the rc.1 configuration writer.
  const other = await cli(['config', 'set', 'rtk', 'true', '--yes'], { cwd: p });
  assert.deepEqual([other.code, other.envelope.data.status], [0, 'applied']);
  assert.equal(JSON.parse(readFileSync(join(p, '.aee/config.json'), 'utf8')).rtk, true);
});

test('prune precondition is enforced at the service layer (C6B-10)', async () => {
  const p = installed();
  write(p, 'orchestration/native/mission.mjs', '// stub\n');
  for (const op of ['register', 'remove', 'register', 'remove']) {
    await cli(['harness', 'hook', op, 'mission-admission', '--harness', 'claude-code', '--scope', 'project', '--yes'], { cwd: p });
  }
  await cli(['config', 'set', 'retention.keep', '1', '--yes'], { cwd: p });
  const ids = listSnapshots({ directory: p }).snapshots.map(s => s.id);
  const journal = join(p, `.aee/transactions/${ids.at(-1)}/journal.json`);
  const j = JSON.parse(readFileSync(journal, 'utf8'));
  writeFileSync(journal, JSON.stringify({ ...j, state: 'rolled-back' }));
  const plan = planPrune({ directory: p });
  assert.equal(applyPrune({ directory: p, expected: plan.precondition, confirmed: true }).errors[0].code, 'apply-not-recorded');
  writeFileSync(journal, JSON.stringify(j));
  const plan2 = planPrune({ directory: p });
  assert.equal(applyPrune({ directory: p, expected: plan2.precondition, confirmed: true }).status, 'pruned');
});

function fakeCodex({ hang = false } = {}) {
  const file = join(fresh(), 'codex');
  const reset = Math.floor(Date.now() / 1000) + 3600;
  writeFileSync(file, `#!${process.execPath}
${hang ? 'setInterval(() => {}, 1000);' : ''}
let buffer = '';
process.stdin.on('data', chunk => { buffer += chunk; let i;
  while ((i = buffer.indexOf('\\n')) >= 0) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); const m = JSON.parse(line);
    if (${hang}) continue;
    if (m.id === 1) process.stdout.write(JSON.stringify({ id: 1, result: {} }) + '\\n');
    if (m.id === 2) process.stdout.write(JSON.stringify({ id: 2, result: { rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: ${reset} } } } }) + '\\n'); } });
`);
  chmodSync(file, 0o700);
  return file;
}

test('quota and budget: observations, unavailability, refusals and tracked provider reads (C6B-04, C6B-11, C6B-12)', async () => {
  const p = fresh();
  assert.equal((await cli(['quota', 'read'], { cwd: p })).code, 5, 'no capture yet: unavailable, not an input error');
  const snap = { provider: 'claude', source: 'native', capturedAt: iso(Date.now() - 5000), windows: { fiveHour: { usedPercent: 40, resetsAt: iso(Date.now() + 3600e3) } } };
  write(CLAUDE, 'aee-quota/claude.json', JSON.stringify(snap), 0o600);
  const read = await cli(['quota', 'read'], { cwd: p });
  assert.deepEqual([read.code, read.envelope.data.status, read.envelope.data.windows.fiveHour.usedPercent], [0, 'fresh', 40]);
  assert.match(read.envelope.data.measures.estimates, /never converted/);
  const store = join(fresh(), 'store.json');
  writeFileSync(store, JSON.stringify(snap), { mode: 0o600 });
  assert.equal((await cli(['quota', 'read', '--store', store], { cwd: p })).envelope.data.status, 'fresh');
  const codex = await cli(['quota', 'read', '--harness', 'codex', '--codex-bin', fakeCodex()], { cwd: p });
  assert.deepEqual([codex.code, codex.envelope.data.providerContact, codex.envelope.data.windows.fiveHour.usedPercent], [0, true, 12]);
  assert.equal((await cli(['quota', 'read', '--harness', 'codex'], { cwd: p })).code, 2);
  const slow = await cli(['quota', 'read', '--harness', 'codex', '--codex-bin', fakeCodex({ hang: true }), '--timeout', '400ms'], { cwd: p });
  assert.equal(slow.code, 3, 'deadline interrupts the tracked acquisition');
  assert.equal(slow.envelope.error.code, 'interrupted');
  assert.equal(slow.envelope.error.details.reason, 'deadline');
  assert.ok(['confirmed', 'unresolved'].includes(slow.envelope.error.details.cancellation.termination));
  const manual = join(fresh(), 'm.json');
  writeFileSync(manual, JSON.stringify({ provider: 'codex', capturedAt: iso(Date.now() - 1000), windows: { weekly: { remainingPercent: 70, resetsAt: iso(Date.now() + 86400e3) } } }));
  assert.equal((await cli(['quota', 'record', '--file', manual], { cwd: p })).envelope.data.source, 'manual');
  const budget = join(fresh(), 'budget.json');
  writeFileSync(budget, JSON.stringify({ policy: { deadline: iso(Date.now() + 600e3), maxSnapshotAgeMs: 300000, snapshotSources: ['native'],
    timeReserveMs: { correction: 1000, validation: 1000, closure: 1000 }, correction: { maxCycles: 1 },
    windows: { fiveHour: { ceiling: 20, reserve: { correction: 2, validation: 2, closure: 1 } } } },
    snapshotCommand: [process.execPath, join(ROOT, 'scripts/quota-snapshot.mjs'), 'claude', '--store', store], baseline: { ...snap, windows: { fiveHour: { ...snap.windows.fiveHour, usedPercent: 10 } } } }));
  assert.equal((await cli(['budget', 'validate', '--budget', budget], { cwd: p })).code, 0);
  assert.equal((await cli(['budget', 'show', '--budget', budget], { cwd: p })).envelope.data.snapshotCommand.kind, 'claude');
  const check = await cli(['budget', 'check', '--budget', budget, '--phase', 'execution'], { cwd: p });
  assert.equal(check.code, 3, 'mandatory refusal: consumption above the ceiling');
  assert.ok(check.envelope.error.details.reasons.some(r => /budget exhausted/.test(r)));
});

test('status line: legacy service reused; consent, target and TTY contract (C6B-09)', async () => {
  const p = fresh();
  const root = join(fresh(), 'claude');
  mkdirSync(root);
  const status = await cli(['quota', 'statusline', 'status', '--harness', 'claude-code', '--root', root], { cwd: p });
  assert.deepEqual([status.code, status.envelope.data.result.statusLine], [0, 'absent']);
  assert.equal((await cli(['quota', 'statusline', 'enable', '--harness', 'claude-code', '--root', root], { cwd: p })).code, 3, 'consent requires --yes');
  const dry = await cli(['quota', 'statusline', 'enable', '--harness', 'claude-code', '--root', root, '--dry-run'], { cwd: p });
  assert.equal(dry.code, 0);
  assert.equal(existsSync(join(root, 'settings.json')), false, 'dry run writes nothing');
  const enabled = await cli(['quota', 'statusline', 'enable', '--harness', 'claude-code', '--root', root, '--yes'], { cwd: p });
  assert.equal(enabled.code, 0, JSON.stringify(enabled.envelope.error));
  assert.ok(JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')).statusLine);
  assert.equal((await cli(['quota', 'statusline', 'disable', '--harness', 'claude-code', '--root', root, '--yes'], { cwd: p })).code, 0);
  assert.equal((await cli(['quota', 'statusline', 'configure', '--harness', 'claude-code', '--root', root, '--yes'], { cwd: p })).code, 2, 'interactive-only: usage error under --json');
  const noTty = await cli(['quota', 'statusline', 'configure', '--harness', 'claude-code', '--root', root, '--yes'], { cwd: p, json: false });
  assert.equal(noTty.code, 3, 'never opens the menu without an interactive terminal');
  assert.match(noTty.stderr, /interactive terminal/);
  const rootBefore = tree(root);
  const dryConfigure = await cli(['quota', 'statusline', 'configure', '--harness', 'claude-code', '--root', root, '--dry-run'], { cwd: p, tty: true, json: false });
  assert.equal(dryConfigure.code, 0, `dry run reports status without opening the menu: ${dryConfigure.stderr}`);
  assert.equal(JSON.parse(dryConfigure.stdout).dryRun, true);
  assert.equal(tree(root), rootBefore, 'configure dry run wrote nothing');
});

test('adapters never enable process-group tracking or map trusted inputs (C6B-11, C6B-12)', () => {
  const source = readFileSync(join(ROOT, 'services/adoption/index.mjs'), 'utf8');
  assert.doesNotMatch(source, /group\s*:\s*true/);
  assert.doesNotMatch(source, /\b(adapters|activity|sdkRoot|ownerAuthorized)\s*:/);
  assert.match(source, /context\.track\(child\)/);
});
