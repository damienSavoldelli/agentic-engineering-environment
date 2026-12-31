// INT-09D0: registry, parser, dispatcher, gates, envelope and compatibility with synthetic fixtures.
// No provider, LLM, network or owner configuration is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegistryError, completionModel, loadRegistry, validateRegistry } from '../cli/registry.mjs';
import { parseArgv, parseDuration, suggest } from '../cli/parse.mjs';
import { effectiveGate, runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { CliError, EXIT, envelope, exitCodeFor, fail, ok, redactText } from '../cli/result.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = JSON.parse(readFileSync(path.join(ROOT, 'cli/registry.json'), 'utf8'));
const REGISTRY = loadRegistry({ handlers: HANDLERS });
const clone = () => structuredClone(RAW);
const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-d0-')));

// Synthetic registry: one command per gate class, all "implemented" with spy handlers.
function fixture() {
  const raw = clone();
  raw.domains.demo = { summary: 'Synthetic', stability: 'stable' };
  const base = { owner: 'D0', availability: 'implemented', stability: 'stable', provider: false };
  raw.commands.push(
    { ...base, path: ['demo', 'show'], summary: 'Read', effect: 'read', handler: 'demo.show', options: ['harness'] },
    { ...base, path: ['demo', 'apply'], summary: 'Confirm', effect: 'write', gate: 'confirmation', handler: 'demo.apply', options: ['dry-run', 'yes'] },
    { ...base, path: ['demo', 'register'], summary: 'Consent', effect: 'write', gate: 'consent', handler: 'demo.register',
      options: ['dry-run', 'yes', 'harness', { ref: 'scope', values: ['global', 'project', 'local'] }, 'root'], target: { require: ['harness', 'scope'], rootWhen: { scope: ['global'] } } },
    { ...base, path: ['demo', 'override'], summary: 'Authorization', effect: 'write', gate: 'authorization', handler: 'demo.override', options: ['dry-run'] },
    { ...base, path: ['demo', 'enable'], summary: 'Rules', effect: 'write', gate: 'confirmation', handler: 'demo.enable',
      arguments: [{ name: 'name', summary: 'n', required: true, values: ['paseo', 'rtk'] }], options: ['dry-run', 'yes'],
      gateRules: [{ when: { name: ['paseo'] }, gate: 'refused', reason: 'fail-closed' }] },
    { ...base, path: ['demo', 'later'], summary: 'Planned', effect: 'read', handler: 'demo.later', availability: 'planned' },
  );
  const calls = [];
  const spy = name => ({ run: (request, context) => { calls.push({ name, request, context }); return ok({ kind: `demo.${name}`, version: 1, token: 'secret-value' }); } });
  const handlers = { ...HANDLERS, 'demo.show': spy('show'), 'demo.apply': spy('apply'), 'demo.register': spy('register'), 'demo.override': spy('override'), 'demo.enable': spy('enable') };
  return { registry: validateRegistry(raw, { handlers }), handlers, calls };
}

async function run(argv, { registry, handlers, env = {}, tty = false, confirm, cwd, signal } = {}) {
  let stdout = '', stderr = '';
  const prompts = [];
  const code = await runCli(argv, {
    registry: registry ?? REGISTRY, handlers: handlers ?? HANDLERS, env, cwd: cwd ?? ROOT, signal,
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: tty, stderrIsTTY: tty,
      confirm: async q => { prompts.push(q); return confirm ?? false; } },
  });
  return { code, stdout, stderr, prompts };
}

const oneJson = out => { const lines = out.trim().split('\n'); assert.equal(lines.length, 1, out); return JSON.parse(lines[0]); };

test('shipped registry is valid, deterministic and fully classified', () => {
  assert.deepEqual(loadRegistry({ handlers: HANDLERS }).commands.map(c => c.id), REGISTRY.commands.map(c => c.id));
  const domains = ['project', 'harness', 'mission', 'workflow', 'session', 'agent', 'rules', 'permissions', 'quota', 'budget', 'evidence', 'telemetry', 'integration', 'config', 'governance'];
  assert.deepEqual(Object.keys(REGISTRY.domains).sort(), domains.sort());
  for (const id of ['status', 'doctor', 'help', 'version', 'completion', 'harness.hook.register', 'agent.profile.remove', 'quota.statusline.enable', 'mission.hook', 'quota.capture', 'quota.statusline-hook'])
    assert.ok(REGISTRY.index.has(id), id);
  for (const c of REGISTRY.commands) {
    assert.ok(['read', 'write'].includes(c.effect), c.id);
    if (c.effect === 'write') assert.ok(['none', 'confirmation', 'consent', 'authorization', 'refused'].includes(c.gate), c.id);
  }
  const gate = id => REGISTRY.index.get(id).gate;
  assert.equal(gate('mission.override'), 'authorization');
  for (const id of ['quota.statusline.enable', 'quota.statusline.disable', 'quota.statusline.decline', 'harness.install', 'harness.hook.register', 'agent.profile.register', 'harness.adopt', 'harness.unadopt']) assert.equal(gate(id), 'consent', id);
  assert.equal(effectiveGate(REGISTRY.index.get('integration.enable'), { name: 'paseo' }).gate, 'refused');
  assert.equal(effectiveGate(REGISTRY.index.get('rules.restore'), { scope: 'global' }).gate, 'consent');
  // --experimental exists only on integration enable; implemented handlers are exactly the D and INT-09C.6B sets.
  assert.deepEqual(REGISTRY.commands.filter(c => c.optionSpecs.has('experimental')).map(c => c.id), ['integration.enable']);
  assert.deepEqual(REGISTRY.commands.filter(c => c.availability === 'implemented').map(c => c.id).sort(), ['agent.list', 'agent.profile.list', 'agent.profile.register', 'agent.profile.remove', 'agent.profile.show', 'agent.show', 'agent.validate', 'budget.check', 'budget.show', 'budget.validate', 'completion', 'config.diff', 'config.get', 'config.rollback', 'config.set', 'config.show', 'config.snapshots.list', 'config.snapshots.pin', 'config.snapshots.prune', 'config.snapshots.unpin', 'config.validate', 'doctor', 'evidence.list', 'evidence.plan', 'evidence.provenance', 'evidence.show', 'evidence.verify', 'governance.apply', 'governance.config', 'governance.plan', 'governance.policy', 'harness.adopt', 'harness.hook.list', 'harness.hook.register', 'harness.hook.remove', 'harness.hook.show', 'harness.install', 'harness.list', 'harness.remove', 'harness.rollback', 'harness.status', 'harness.unadopt', 'harness.update', 'harness.validate', 'help', 'integration.disable', 'integration.enable', 'integration.list', 'integration.prepare', 'integration.status', 'mission.admit', 'mission.begin', 'mission.close', 'mission.freeze', 'mission.gate', 'mission.override', 'mission.renew', 'mission.status', 'permissions.check', 'permissions.diff', 'permissions.explain', 'permissions.show', 'project.init', 'project.recover', 'project.remove', 'project.rollback', 'project.status', 'project.update', 'project.validate', 'quota.account.disable', 'quota.account.enable', 'quota.account.release', 'quota.account.status', 'quota.account.verify', 'quota.read', 'quota.record', 'quota.status', 'quota.statusline.configure', 'quota.statusline.decline', 'quota.statusline.disable', 'quota.statusline.enable', 'quota.statusline.preview', 'quota.statusline.status', 'rules.audit', 'rules.backup', 'rules.diff', 'rules.list', 'rules.propose', 'rules.restore', 'rules.show', 'rules.validate', 'session.reconcile', 'session.recover', 'session.status', 'session.wait', 'status', 'telemetry.declare', 'telemetry.report', 'telemetry.status', 'version', 'workflow.export', 'workflow.generations', 'workflow.maintain', 'workflow.plan', 'workflow.publish', 'workflow.quarantine.inspect', 'workflow.quarantine.rebind', 'workflow.release', 'workflow.run', 'workflow.show', 'workflow.validate']);
  const model = completionModel(REGISTRY);
  assert.ok(model.commands.every(c => !['mission', 'quota'].includes(c.path[0]) || !['hook', 'capture', 'statusline-hook'].includes(c.path.at(-1))));
});

test('registry validation rejects malformed definitions', () => {
  const cases = {
    duplicate: r => r.commands.push(structuredClone(r.commands[0])),
    'alias collision': r => { r.commands[0].aliases = [['project', 'status']]; },
    'group collision': r => r.commands.push({ ...structuredClone(r.commands.find(c => c.path.join('.') === 'quota.status')), path: ['quota', 'statusline'], handler: 'x.y' }),
    'unknown key': r => { r.commands[0].shell = 'rm -rf'; },
    'handler path': r => { r.commands[0].handler = '../evil.mjs'; },
    'unknown gate': r => { r.commands.find(c => c.effect === 'write').gate = 'maybe'; },
    'missing gate': r => { delete r.commands.find(c => c.effect === 'write').gate; },
    'read with yes': r => { r.commands.find(c => c.path.join('.') === 'project.status').options = ['yes']; },
    'read verb write': r => { Object.assign(r.commands.find(c => c.path.join('.') === 'project.status'), { effect: 'write', gate: 'none', options: ['dry-run'] }); },
    'read verb provider': r => { r.commands.find(c => c.path.join('.') === 'project.status').provider = true; },
    'consent without root': r => { delete r.commands.find(c => c.path.join('.') === 'harness.install').target; },
    'yes without gate': r => { r.commands.find(c => c.path.join('.') === 'mission.begin').options.push('yes'); },
    'write without dry-run': r => { r.commands.find(c => c.path.join('.') === 'project.update').options = ['yes', 'config']; },
    'experimental elsewhere': r => { r.commands.find(c => c.path.join('.') === 'integration.disable').options.push('experimental'); },
    'timeout elsewhere': r => { r.commands.find(c => c.path.join('.') === 'project.status').options = ['timeout']; },
    'global redeclared': r => { r.options.json = { summary: 'x', type: 'boolean' }; },
    'unsupported option': r => { r.commands[0].options = ['nonexistent']; },
    'required after optional': r => { r.commands.find(c => c.path.join('.') === 'config.set').arguments[0].required = false; },
    'unknown domain': r => { r.commands[5].path = ['nodomain', 'x']; },
    'bad schema': r => { r.schema = 'aee.cli.registry/v2'; },
    'weakening gate rule': r => { r.commands.find(c => c.path.join('.') === 'mission.override').gateRules = [{ when: { phase: ['execution'] }, gate: 'none', reason: 'x' }]; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const raw = clone();
    mutate(raw);
    assert.throws(() => validateRegistry(raw, { handlers: HANDLERS }), RegistryError, name);
  }
  const planned = clone();
  assert.throws(() => validateRegistry(planned, { handlers: { ...HANDLERS, 'harness.doctor': { run() {} } } }), /planned but a handler/);
  const missing = clone();
  missing.commands.find(c => c.handler === 'harness.doctor').availability = 'implemented';
  assert.throws(() => validateRegistry(missing, { handlers: HANDLERS }), /without a trusted handler/);
});

test('parsing: options, verbosity, conflicts, abbreviations and conditions', () => {
  const p = argv => parseArgv(argv, REGISTRY);
  const usage = (argv, re) => assert.throws(() => p(argv), e => e instanceof CliError && e.code === 'usage' && (!re || re.test(e.message)), argv.join(' '));
  let r = p(['-vv', 'harness', 'install', 'codex', '--root=/x', '-y', '--json', '-C', 'dir', '--dry-run']);
  assert.deepEqual([r.command.id, r.args.harness, r.options.root, r.options.yes, r.options['dry-run'], r.globals.verbose, r.globals.json, r.globals.directory],
    ['harness.install', 'codex', '/x', true, true, 2, true, 'dir']);
  assert.equal(p(['-v', '--verbose', '-v', 'status']).globals.verbose, 3);
  assert.equal(p(['--debug', 'status']).globals.verbose, 3);
  usage(['-vvv', '-v', 'status'], /limited/);
  usage(['-q', '-v', 'status'], /conflicts/);
  usage(['project', 'status', '--dir', 'x'], /unknown option/);
  usage(['project', 'init', '--dry'], /unknown option/); // no prefix abbreviation
  usage(['--direct', 'x', 'status']);
  usage(['-vq', 'status'], /cannot be combined/);
  usage(['project', 'status', '-V'], /root only/);
  usage(['session', 'wait', '--timeout', '5s', '--timeout-ms', '10'], /conflicts/);
  assert.equal(p(['session', 'wait', '--timeout-ms', '250']).options.timeout, 250);
  assert.equal(p(['session', 'wait', '--timeout', '5s', '--timeout', '5s']).options.timeout, 5000);
  assert.deepEqual([parseDuration('250ms'), parseDuration('30s'), parseDuration('5m'), parseDuration('7')], [250, 30000, 300000, 7000]);
  usage(['session', 'wait', '--timeout', '0'], /duration/);
  usage(['session', 'wait', '--timeout', '1h'], /duration/);
  usage(['harness', 'install', 'cursor', '--root', '/x'], /must be one of/);
  usage(['harness', 'install'], /missing argument/);
  usage(['config', 'get', 'a', 'b'], /unexpected argument/);
  usage(['project', 'status', '--', 'x'], /no arguments after --/);
  assert.deepEqual(p(['quota', 'read', '--harness', 'codex', '--', 'codex', '--flag']).passthrough, ['codex', '--flag']);
  usage(['quota', 'statusline', 'configure', '--json'], /interactive-only/);
  usage(['integration', 'enable', 'effect'], /--experimental is required/);
  usage(['integration', 'enable', 'rtk', '--experimental'], /not permitted/);
  assert.equal(p(['integration', 'enable', 'effect', '--experimental']).options.experimental, true);
  assert.equal(p(['quota', 'statusline', 'enable', '--claude-dir', '/c', '--harness', 'claude-code']).options.root, '/c');
  usage(['quota', 'statusline', 'enable', '--harness', 'codex'], /must be one of/);
  usage(['harness', 'status', 'codex', '--root', '/a', '--root', '/b'], /conflicts/);
  assert.deepEqual(p(['harness', 'doctor', '--harness', 'codex', '--harness', 'codex', '--harness', 'claude-code']).options.harness, ['codex', 'claude-code']);
  usage(['doctor', '--node', 'node'], /absolute/);
  usage(['projct', 'status'], /unknown command/);
  assert.deepEqual(suggest('projct', ['project', 'harness']), ['project']);
  usage(['install'], /legacy form/);
  usage(['quota', 'statusline'], /missing action/);
  assert.equal(p(['quota', 'statusline', '-h']).kind, 'help');
  assert.equal(p([]).kind, 'root');
});

test('help is contextual, truthful and never invokes handlers', async () => {
  const root = await run(['-h']);
  assert.equal(root.code, 0);
  assert.match(root.stdout, /Domains:/);
  assert.match(root.stdout, /completion\s+Print a shell completion script/);
  assert.doesNotMatch(root.stdout, /completion\s+.*unavailable: planned/);
  assert.doesNotMatch(root.stdout, /statusline-hook|capture/);
  const domain = await run(['quota', '-h']);
  assert.match(domain.stdout, /statusline\s+\d+ actions/);
  assert.doesNotMatch(domain.stdout, /statusline-hook/);
  const action = await run(['help', 'quota', 'statusline', 'enable']);
  assert.match(action.stdout, /gate: consent/);
  assert.match(action.stdout, /--root, --claude-dir/);
  assert.match((await run(['help', 'mission', 'hook'])).stdout, /unavailable \(planned, INT-09C\)/);
  const json = oneJson((await run(['integration', 'enable', '-h', '--json'])).stdout);
  assert.equal(json.data.level, 'action');
  assert.deepEqual(json.data.gateRules, [{ when: { name: ['paseo'] }, gate: 'refused', reason: 'Paseo is disabled and fail-closed' }]);
  // -h short-circuits before availability, gates and handlers (even with otherwise invalid input).
  const { registry, handlers, calls } = fixture();
  assert.equal((await run(['demo', 'override', '-h', '--yes'], { registry, handlers, tty: true, confirm: true })).code, 0);
  assert.equal(calls.length, 0);
});

test('dispatch: availability, gates, consent targets, root and dry-run', async () => {
  const f = fixture();
  const go = (argv, extra = {}) => run(argv, { registry: f.registry, handlers: f.handlers, ...extra });
  let r = await go(['demo', 'later']);
  assert.equal(r.code, EXIT.unavailable);
  r = await go(['demo', 'show', '--harness', 'codex']);
  assert.equal(r.code, 0);
  const call = f.calls.at(-1);
  assert.ok(Object.isFrozen(call.request) && Object.isFrozen(call.context));
  assert.equal(call.context.gate, null);
  for (const key of ['model', 'effort', 'reasoningEffort', 'permissions']) assert.ok(!(key in call.context) && !(key in call.context.output));
  f.calls.length = 0;
  // Authorization: never satisfiable (--yes, TTY prompt, environment, dry-run).
  for (const extra of [{}, { tty: true, confirm: true }, { env: { AEE_YES: '1' } }]) {
    r = await go(['demo', 'override', ...(extra.tty ? [] : ['--dry-run'])], extra);
    assert.equal(r.code, EXIT.refused);
    assert.equal(r.prompts.length, 0);
  }
  assert.equal((await go(['demo', 'override', '--yes'])).code, EXIT.usage); // --yes not declared there
  assert.equal((await go(['demo', 'enable', 'paseo', '--yes'])).code, EXIT.refused);
  assert.equal((await go(['demo', 'enable', 'paseo', '--dry-run'])).code, EXIT.refused);
  assert.equal(f.calls.length, 0);
  // Confirmation: non-interactive without --yes refuses; environment never satisfies a gate.
  assert.equal((await go(['demo', 'apply'], { env: { AEE_YES: '1' } })).code, EXIT.refused);
  assert.equal((await go(['demo', 'apply'], { tty: true, confirm: true, env: { AEE_NON_INTERACTIVE: '1' } })).code, EXIT.refused);
  assert.equal((await go(['demo', 'apply', '--non-interactive'], { tty: true, confirm: true })).code, EXIT.refused);
  r = await go(['demo', 'apply'], { tty: true, confirm: false });
  assert.equal(r.code, EXIT.refused);
  assert.equal(r.prompts.length, 1);
  assert.equal(f.calls.length, 0);
  assert.equal((await go(['demo', 'apply'], { tty: true, confirm: true })).code, 0);
  assert.equal(f.calls.at(-1).context.gate.satisfiedBy, 'prompt');
  assert.equal((await go(['demo', 'apply', '--yes'])).code, 0);
  assert.equal(f.calls.at(-1).context.gate.satisfiedBy, 'yes');
  assert.equal((await go(['demo', 'apply', '--dry-run'])).code, 0);
  assert.equal(f.calls.at(-1).context.dryRun, true);
  assert.equal(f.calls.at(-1).context.gate.satisfiedBy, 'dry-run');
  // Consent: explicit harness and scope; --root for global scope; root validated.
  f.calls.length = 0;
  assert.equal((await go(['demo', 'register', '--yes', '--scope', 'project'])).code, EXIT.usage);
  assert.equal((await go(['demo', 'register', '--yes', '--harness', 'codex'])).code, EXIT.usage);
  assert.equal((await go(['demo', 'register', '--yes', '--harness', 'codex', '--harness', 'claude-code', '--scope', 'project'])).code, EXIT.usage);
  assert.equal((await go(['demo', 'register', '--yes', '--harness', 'codex', '--scope', 'global'])).code, EXIT.usage);
  assert.equal((await go(['demo', 'register', '--yes', '--harness', 'codex', '--scope', 'global', '--root', 'relative'])).code, EXIT.usage);
  const dir = temp();
  try {
    mkdirSync(path.join(dir, 'real'));
    symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
    assert.equal((await go(['demo', 'register', '--yes', '--harness', 'codex', '--scope', 'global', '--root', path.join(dir, 'link')])).code, EXIT.refused);
    assert.equal(f.calls.length, 0);
    assert.equal((await go(['demo', 'register', '--harness', 'codex', '--scope', 'global', '--root', path.join(dir, 'real')])).code, EXIT.refused);
    // Consent is never satisfied by a bare TTY prompt (contract §3.2).
    r = await go(['demo', 'register', '--harness', 'codex', '--scope', 'global', '--root', path.join(dir, 'real')], { tty: true, confirm: true });
    assert.equal(r.code, EXIT.refused);
    assert.equal(r.prompts.length, 0);
    r = await go(['demo', 'register', '--yes', '--harness', 'codex', '--scope', 'global', '--root', path.join(dir, 'real')]);
    assert.equal(r.code, 0);
    assert.deepEqual(f.calls.at(-1).context.root, { path: path.join(dir, 'real'), real: path.join(dir, 'real'), exists: true });
    assert.equal((await go(['demo', 'register', '--yes', '--harness', 'codex', '--scope', 'project'])).code, 0);
    // -C resolves without chdir; a missing directory is a missing prerequisite.
    assert.equal((await go(['-C', 'real', 'demo', 'show'], { cwd: dir })).code, 0);
    assert.equal(f.calls.at(-1).context.cwd, path.join(dir, 'real'));
    assert.equal((await go(['-C', 'missing', 'demo', 'show'], { cwd: dir })).code, EXIT.unavailable);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('results: JSON envelope purity, stream separation, typed errors and redaction', async () => {
  const f = fixture();
  const go = (argv, handlers = f.handlers) => run(argv, { registry: f.registry, handlers });
  let r = await go(['--json', 'demo', 'show']);
  let env = oneJson(r.stdout);
  assert.deepEqual(Object.keys(env), ['schema', 'command', 'ok', 'exitCode', 'data', 'warnings', 'next', 'error']);
  assert.deepEqual([env.schema, env.command, env.ok, env.exitCode, env.data.token], ['aee.cli/v1', 'demo.show', true, 0, '[redacted]']);
  for (const argv of [['--json', 'nope'], ['--json', 'demo', 'show', '--bogus'], ['--json', 'demo', 'later'], ['demo', 'override', '--json', '--dry-run'], ['--json', '-q', 'demo', 'apply']]) {
    r = await go(argv);
    env = oneJson(r.stdout);
    assert.equal(env.ok, false);
    assert.equal(env.exitCode, r.code);
    assert.equal(env.data, null);
    assert.ok(env.error.code && env.error.message);
    if (!argv.includes('-q')) assert.match(r.stderr, /aee: /);
    else assert.equal(r.stderr, '');
  }
  // Envelope names the resolved command on post-resolution usage errors; unknown options win over "command required".
  assert.equal(oneJson((await go(['--json', 'demo', 'show', '--bogus'])).stdout).command, 'demo.show');
  assert.match(oneJson((await go(['--json', '--bogus'])).stdout).error.message, /unknown option --bogus/);
  // Redaction masks credential strings only, never measurements or status objects.
  const masked = envelope('x', ok({ kind: 'k', version: 1, inputTokens: 1200, maxTokens: 5000, authorization: { status: 'missing' }, apiKey: 'sk-1', accessToken: 'abc', token: null }));
  assert.deepEqual(masked.data, { kind: 'k', version: 1, inputTokens: 1200, maxTokens: 5000, authorization: { status: 'missing' }, apiKey: '[redacted]', accessToken: '[redacted]', token: null });
  assert.equal(redactText('failed: token=abc123 Authorization: Bearer xyzabcdef'), 'failed: token=[redacted] Authorization: Bearer [redacted]');
  const handlers = (fn) => ({ ...f.handlers, 'demo.show': { run: fn } });
  const code = async fn => (await go(['demo', 'show'], handlers(fn))).code;
  assert.equal(await code(() => { throw new CliError('conflict', 'drift'); }), EXIT.conflict);
  assert.equal(await code(() => { throw new CliError('refused', 'registration refused'); }), EXIT.refused);
  assert.equal(await code(() => fail('unavailable', 'missing runtime')), EXIT.unavailable);
  assert.equal(await code(() => { throw new Error('boom'); }), EXIT.failed);
  assert.equal(await code(() => ({ ok: true, data: { noKind: true }, warnings: [], next: [] })), EXIT.failed);
  assert.equal(await code(() => 'not a result'), EXIT.failed);
  r = await go(['demo', 'show'], handlers(() => ok({ kind: 'k', version: 1, used: null }, { warnings: ['careful'], next: [{ command: 'aee x', reason: 'y' }] })));
  assert.deepEqual(JSON.parse(r.stdout), { kind: 'k', version: 1, used: null });
  assert.match(r.stderr, /warning: careful/);
  r = await go(['-q', 'demo', 'show'], handlers(() => ok({ kind: 'k', version: 1 }, { warnings: ['careful'] })));
  assert.equal(r.stderr, '');
  // Diagnostics written by a handler go to stderr only, respecting verbosity.
  r = await go(['--json', '-v', 'demo', 'show'], handlers((_, c) => { c.log(1, 'step'); c.log(3, 'argv'); return ok({ kind: 'k', version: 1 }); }));
  assert.equal(oneJson(r.stdout).ok, true);
  assert.match(r.stderr, /step/);
  assert.doesNotMatch(r.stderr, /argv/);
});

test('exit-code mapping, interruption and deadline', async () => {
  assert.deepEqual(['usage', 'refused', 'conflict', 'unavailable', 'failed'].map(code => exitCodeFor({ code })), [2, 3, 4, 5, 1]);
  assert.equal(exitCodeFor({ code: 'interrupted', details: { reason: 'signal', signal: 'SIGINT' } }), 130);
  assert.equal(exitCodeFor({ code: 'interrupted', details: { reason: 'signal', signal: 'SIGTERM' } }), 143);
  assert.equal(exitCodeFor({ code: 'interrupted', details: { reason: 'deadline' } }), 3);
  assert.equal(exitCodeFor({ code: 'interrupted', details: {} }), 1);
  assert.equal(envelope('x', fail('interrupted', 'deadline', { reason: 'deadline' })).exitCode, 3);
  const f = fixture();
  const controller = new AbortController();
  const handlers = { ...f.handlers, 'demo.show': { run: (_, c) => new Promise((_, reject) => { c.signal.addEventListener('abort', () => reject(new Error('aborted'))); controller.abort({ signal: 'SIGTERM' }); }) } };
  const r = await run(['--json', 'demo', 'show'], { registry: f.registry, handlers, signal: controller.signal });
  assert.equal(r.code, 143);
  assert.equal(oneJson(r.stdout).error.code, 'interrupted');
});

test('entry points: canonical routing, legacy preservation and no writes on help/version', () => {
  const dir = temp();
  try {
    const node = (args, opts = {}) => spawnSync(process.execPath, [path.join(ROOT, 'cli/aee.mjs'), ...args], { cwd: dir, encoding: 'utf8', ...opts });
    const py = (args) => spawnSync('python3', [path.join(ROOT, 'aee'), ...args], { cwd: dir, encoding: 'utf8' });
    for (const args of [['-h'], ['-V'], ['--version', '--json'], ['help', 'project'], ['project', 'init', '-h'], ['--json', 'workflow', 'run', 'plan.json']]) {
      const r = node(args);
      assert.ok([0, 5].includes(r.status), `${args} ${r.stderr}`);
      if (args.includes('--json')) oneJson(r.stdout);
    }
    let r = py(['--json', 'workflow', 'run', 'plan.json']);
    assert.equal(r.status, 5);
    assert.equal(oneJson(r.stdout).command, 'workflow.run');
    assert.equal(py(['-V']).stdout.trim(), readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim());
    // Legacy forms stay on the facade with their own output and exit codes.
    r = py(['status']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^ERROR: AEE is not installed/);
    assert.match(py(['-h']).stdout, /prefer-manual/);
    assert.equal(py(['--json', 'status']).status, 2); // legacy argparse usage error, unchanged
    assert.equal(py([]).status, 2);
    assert.match(py(['help', 'quota']).stdout, /^aee quota /);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy option inventory matches the existing parsers', () => {
  const read = f => readFileSync(path.join(ROOT, f), 'utf8');
  const flags = text => [...new Set(text.match(/--[a-z][a-z0-9-]*/g))].sort();
  const facade = read('scripts/aee.py').match(/parser\.add_argument\('--[^']+'/g).map(s => s.slice(21, -1));
  assert.deepEqual([...facade, '--help', '-h'].sort(), RAW.legacyOptions.facade);
  assert.deepEqual(flags(read('orchestration/native/mission.mjs').match(/const USAGE = `[^`]+`/)[0]), RAW.legacyOptions.mission);
  assert.deepEqual(flags(read('orchestration/programmatic/src/cli.js').match(/const usage = '[^']+'/)[0]), RAW.legacyOptions.runner);
  assert.deepEqual(flags(read('scripts/quota-snapshot.mjs').match(/const USAGE = '[^']+'/)[0]), RAW.legacyOptions.quota);
});

test('CLI modules import only Node built-ins and local files (no provider or dynamic loading)', () => {
  for (const file of readdirSync(path.join(ROOT, 'cli')).filter(f => f.endsWith('.mjs'))) {
    const text = readFileSync(path.join(ROOT, 'cli', file), 'utf8');
    for (const [, spec] of text.matchAll(/^import .* from '([^']+)';$/gm)) assert.ok(spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../services/'), `${file}: ${spec}`);
    assert.doesNotMatch(text, /\bimport\(|child_process|\beval\(|new Function|node:http|node:net|fetch\(/, file);
  }
});
