// INT-08D ingestion reliability with synthetic inputs only: no native AIDD, collector or model call.
// These tests are not live qualification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ctx = require('../scripts/telemetry-context.cjs');
const { measure } = require('../scripts/telemetry-measure.cjs');

const CLI = path.join(__dirname, '../scripts/telemetry-context.cjs');
const from = '2026-12-27T00:00:00Z', until = '2026-12-27T12:00:00Z';
const encode = values => values.map(value => JSON.stringify(value) + '\n').join('');
const claude = (key, at, extra = {}) => ({ tool: 'claude-code', key, session_id: 'synthetic-session', at, agent: 'main',
  input: 10, output: 5, cache_read: 1, cache_write: 1, cache_write_1h: null, reasoning: null, ...extra });
const decl = { session_id: 'synthetic-session', task: 'SYNTH', ticket: null, none: false, declared_at: '2026-12-26T23:00:00Z', by: 'command' };

async function tmp() { return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'aee-reliability-'))); }
async function ledgerFixture(partition, { rollouts = {} } = {}) {
  const root = await tmp();
  const ledgerDir = path.join(root, 'ledger'), nativeBindings = path.join(root, 'bindings');
  await fs.mkdir(ledgerDir); await fs.mkdir(nativeBindings);
  await fs.writeFile(path.join(ledgerDir, '2026-12-27.jsonl'), partition);
  await fs.writeFile(path.join(nativeBindings, 'sessions.jsonl'), encode([decl]));
  const files = [];
  for (const [name, text] of Object.entries(rollouts)) { const file = path.join(root, name); await fs.writeFile(file, text); files.push(file); }
  return { root, ledgerDir, nativeBindings, rollouts: files, store: path.join(root, 'absent-store.jsonl') };
}
const meta = id => ({ type: 'session_meta', payload: { id, timestamp: '2026-12-26T00:00:00Z', cwd: '/synthetic' } });
const usage = (id, response, at = '2026-12-27T01:00:00Z') => ({ timestamp: at, type: 'token_usage_record',
  payload: { response_id: response, thread_id: id, session_id: id } });

test('an in-progress final ledger line is reported incomplete, not malformed or silently dropped', async () => {
  const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')]) + '{"tool":"claude-code","key":"b","at":"2026-12-27T02');
  const result = await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store, from, until });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.integrity.incompleteTailLines, 1);
  assert.equal(result.integrity.malformedLines, 0);
  assert.ok(result.gaps.includes('incomplete-partition-tail'));
  assert.equal(result.attribution.mission, 1, 'complete rows remain measured');
  // A complete but unterminated final row is accepted; a malformed complete line still refuses.
  const done = await ledgerFixture(JSON.stringify(claude('a', '2026-12-27T01:00:00Z')));
  assert.equal((await measure({ task: 'SYNTH', ledgerDir: done.ledgerDir, nativeBindings: done.nativeBindings, store: done.store, from, until })).integrity.incompleteTailLines, 0);
  const bad = await ledgerFixture('{"broken\n' + encode([claude('a', '2026-12-27T01:00:00Z')]));
  assert.equal((await measure({ task: 'SYNTH', ledgerDir: bad.ledgerDir, nativeBindings: bad.nativeBindings, store: bad.store, from, until })).status, 'refused');
});

test('declaration and binding stores keep failing closed on an unterminated final line', async () => {
  const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')]));
  await fs.writeFile(path.join(f.nativeBindings, 'sessions.jsonl'), encode([decl]) + '{"session_id":"x"');
  await assert.rejects(ctx.report({ ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, rollouts: [], declarations: f.store, from, until }));
});

test('rollout usage is ingested regardless of key order; legacy-only rollouts are explicit', async () => {
  const reordered = JSON.stringify({ payload: usage('t1', 'r1').payload, type: 'token_usage_record', timestamp: '2026-12-27T01:00:00Z' });
  const legacy = JSON.stringify({ timestamp: '2026-12-27T01:00:00Z', type: 'event_msg', payload: { type: 'token_count', info: null } });
  const f = await ledgerFixture('', { rollouts: {
    'rollout-t1.jsonl': JSON.stringify(meta('t1')) + '\n' + reordered + '\n',
    'rollout-t2.jsonl': JSON.stringify(meta('t2')) + '\n' + legacy + '\n',
    'rollout-t3.jsonl': JSON.stringify(meta('t3')) + '\n' + JSON.stringify(usage('t3', 'r3')) + '\n{"timestamp":"2026-12-27T0',
  } });
  const coverage = await ctx.report({ ledgerDir: f.ledgerDir, rollouts: f.rollouts, declarations: f.store, from, until, coverage: true });
  assert.equal(coverage.sourceResponses, 2);
  assert.deepEqual(coverage.incomplete, { ledgerTailLines: 0, rolloutTailLines: 1, unsupportedRolloutFormats: 1 });
  const result = await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store,
    rollouts: f.rollouts, from, until });
  assert.equal(result.status, 'incomplete');
  for (const gap of ['incomplete-rollout-tail', 'unsupported-rollout-format', 'source-responses-missing-from-ledger']) assert.ok(result.gaps.includes(gap), gap);
});

test('unsupported tools and unavailable counters are explicit, never zero consumption', async () => {
  const f = await ledgerFixture(encode([
    claude('a', '2026-12-27T01:00:00Z'), claude('b', '2026-12-27T02:00:00Z', { output: null }),
    { tool: 'synthetic-other-tool', key: 'x', at: '2026-12-27T03:00:00Z', input: 1 },
  ]));
  const result = await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store, from, until });
  assert.ok(result.gaps.includes('unsupported-tool-rows'));
  assert.deepEqual(result.unsupported, { toolRows: 1, rolloutFormats: 0 });
  const availability = result.consumption.byTool['claude-code'].availability;
  assert.equal(availability.input, 'measured');
  assert.equal(availability.output, 'partial');
  assert.equal(availability.reasoning, 'unavailable');
  assert.equal(result.consumption.byTool['claude-code'].byRole.advisor.availability.input, 'no-rows');
});

async function helperFixture() {
  const root = await tmp();
  const lib = path.join(root, 'lib'), home = path.join(root, 'codex'), worktree = path.join(root, 'work'), aidd = path.join(root, 'aidd');
  await fs.mkdir(lib); await fs.mkdir(path.join(home, 'sessions'), { recursive: true }); await fs.mkdir(worktree);
  await fs.mkdir(path.join(aidd, 'ledger'), { recursive: true }); await fs.writeFile(path.join(aidd, 'ledger', 'consents.jsonl'), '');
  for (const name of ['telemetry-dir.cjs', 'git.cjs', 'consent.cjs']) await fs.writeFile(path.join(lib, name), 'throw new Error("helper code must not run in preflight");');
  const rollout = path.join(home, 'sessions', 'rollout-synthetic-thread.jsonl');
  await fs.writeFile(rollout, JSON.stringify(meta('synthetic-thread')) + '\n');
  const env = { PATH: process.env.PATH, HOME: root, AEE_AIDD_TELEMETRY_LIB: lib, CODEX_HOME: home,
    CODEX_THREAD_ID: 'synthetic-thread', AIDD_TELEMETRY_DIR: aidd };
  return { root, lib, worktree, rollout, env, store: path.join(worktree, '.aee', 'bindings.jsonl') };
}

test('preflight diagnoses helper, identity, store and native telemetry prerequisites without running helpers', async () => {
  const f = await helperFixture();
  const ready = await ctx.preflight({ rollout: f.rollout, worktree: f.worktree, store: f.store, env: f.env });
  assert.equal(ready.state, 'ready');
  const by = Object.fromEntries(ready.checks.map(c => [c.check, c]));
  assert.equal(by.helpers.status, 'ok'); assert.equal(by.rollout.status, 'ok'); assert.equal(by.store.status, 'ok');
  assert.equal(by['native-telemetry-writes'].status, 'warn', 'native telemetry directory outside the workspace');
  const missing = await ctx.preflight({ worktree: f.worktree, store: f.store, env: { ...f.env, AEE_AIDD_TELEMETRY_LIB: path.join(f.root, 'none'), CODEX_THREAD_ID: 'other' } });
  assert.equal(missing.state, 'unavailable');
  assert.equal(missing.checks.find(c => c.check === 'helpers').reason, 'helper-directory-missing');
  const mismatch = await ctx.preflight({ rollout: f.rollout, store: f.store, env: { ...f.env, CODEX_THREAD_ID: 'other' } });
  assert.equal(mismatch.checks.find(c => c.check === 'rollout').reason, 'thread-identity-mismatch');
  const cli = spawnSync(process.execPath, [CLI, 'preflight', '--store', f.store], { env: { ...f.env, AEE_AIDD_TELEMETRY_LIB: 'relative' }, encoding: 'utf8' });
  assert.equal(cli.status, 4);
  assert.equal(JSON.parse(cli.stdout).checks[0].reason, 'helper-directory-not-configured');
  await assert.rejects(fs.stat(path.join(f.worktree, '.aee')), { code: 'ENOENT' }, 'preflight writes nothing');
});

test('missing helpers make declare a typed unavailable result (exit 4), never another execution path', async () => {
  const f = await helperFixture();
  await fs.rm(path.join(f.lib, 'consent.cjs'));
  assert.throws(() => ctx.helperDirectory(f.env), error => error.code === 'TELEMETRY_HELPERS' && error.reason === 'helper-file-missing');
  const cli = spawnSync(process.execPath, [CLI, 'declare', '--rollout', f.rollout, '--task', 'SYNTH', '--worktree', f.worktree, '--store', f.store],
    { env: f.env, encoding: 'utf8' });
  assert.equal(cli.status, 4);
  assert.deepEqual(JSON.parse(cli.stdout), { state: 'unavailable', reason: 'helpers-unavailable', detail: 'helper-file-missing' });
  await assert.rejects(fs.stat(f.store), { code: 'ENOENT' });
});

test('an unreadable helper file is a typed permission result, not ready', async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const f = await helperFixture();
  await fs.chmod(path.join(f.lib, 'consent.cjs'), 0o000);
  try {
    assert.throws(() => ctx.helperDirectory(f.env), error => error.code === 'TELEMETRY_PERMISSION' && /readable/.test(error.message));
    const result = await ctx.preflight({ store: f.store, env: f.env });
    assert.equal(result.state, 'unavailable');
    assert.equal(result.checks.find(c => c.check === 'helpers').reason, 'permission-denied');
  } finally { await fs.chmod(path.join(f.lib, 'consent.cjs'), 0o600); }
});

test('entirely unavailable usage counters are incomplete, never fully measured', async () => {
  const nulls = { input: null, output: null, cache_read: null, cache_write: null };
  const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z', nulls)]));
  const result = await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store, from, until });
  assert.equal(result.status, 'incomplete');
  assert.ok(result.gaps.includes('unavailable-counters'));
  assert.deepEqual(result.consumption.counterGaps, { rowsWithoutCounters: 1, whollyUnavailable: ['claude-code.input', 'claude-code.output'] });
  const partial = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z'), claude('b', '2026-12-27T02:00:00Z', { output: null })]));
  const ok = await measure({ task: 'SYNTH', ledgerDir: partial.ledgerDir, nativeBindings: partial.nativeBindings, store: partial.store, from, until });
  assert.ok(!ok.gaps.includes('unavailable-counters'), 'partly available counters stay an availability signal');
});

test('rows and coverage come from one read; a partition changed after the scan is incomplete', async () => {
  const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')]));
  const original = ctx.report;
  let calls = 0;
  ctx.report = async options => {
    calls++;
    await fs.appendFile(path.join(f.ledgerDir, '2026-12-27.jsonl'), encode([claude('late', '2026-12-27T03:00:00Z')]));
    return original(options);
  };
  try {
    const result = await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store, from, until });
    assert.equal(calls, 1, 'single attribution read');
    assert.equal(result.status, 'incomplete');
    assert.ok(result.gaps.includes('inputs-changed-during-measurement'));
  } finally { ctx.report = original; }
});

// Runs one measurement while `mutate` changes inputs during the single attribution read.
async function measureWhile(f, mutate, extra = {}) {
  const original = ctx.report;
  ctx.report = async options => { await mutate(); return original(options); };
  try {
    return await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store,
      rollouts: f.rollouts, from, until, ...extra });
  } finally { ctx.report = original; }
}

test('a native session declaration added during the attribution read makes the measurement incomplete', async () => {
  // Validator reproduction: an undeclared session becomes declared between fingerprint and read.
  const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z'), claude('b', '2026-12-27T02:00:00Z', { session_id: 's2' })]));
  const result = await measureWhile(f, () => fs.appendFile(path.join(f.nativeBindings, 'sessions.jsonl'),
    encode([{ ...decl, session_id: 's2' }])));
  assert.equal(result.status, 'incomplete');
  assert.ok(result.gaps.includes('inputs-changed-during-measurement'));
  assert.deepEqual(result.inputConsistency, { state: 'changed', changed: { 'native-bindings': 1 }, unverifiable: {} });
});

test('declaration store, rollout and quota inputs are revalidated: added, changed, removed or replaced', async () => {
  const rollout = JSON.stringify(meta('t1')) + '\n';
  const quota = { provider: 'claude', source: 'manual', capturedAt: '2026-12-27T01:00:00Z',
    windows: { fiveHour: { usedPercent: 1, resetsAt: '2026-12-27T05:00:00Z' } } };
  const cases = [
    ['store', f => fs.writeFile(f.store, '')],
    ['rollout', f => fs.appendFile(f.rollouts[0], JSON.stringify(usage('t1', 'late')) + '\n')],
    ['quota-snapshot', async (f, q) => { await fs.rm(q); await fs.writeFile(q, JSON.stringify({ ...quota, windows: { fiveHour: { usedPercent: 2, resetsAt: '2026-12-27T05:00:00Z' } } })); }],
  ];
  for (const [label, mutate] of cases) {
    const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')]), { rollouts: { 'rollout-t1.jsonl': rollout } });
    const q = path.join(f.root, 'quota.json'); await fs.writeFile(q, JSON.stringify(quota));
    const result = await measureWhile(f, () => mutate(f, q), { quotaSnapshots: [q] });
    assert.equal(result.status, 'incomplete', label);
    assert.deepEqual(result.inputConsistency.changed, { [label]: 1 }, label);
  }
  const removed = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')]));
  await fs.writeFile(removed.store, '');
  const gone = await measureWhile(removed, () => fs.rm(removed.store));
  assert.deepEqual(gone.inputConsistency.changed, { store: 1 }, 'a removed input is a change');
  const stable = await measureWhile(await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')])), async () => {});
  assert.equal(stable.inputConsistency.state, 'stable');
});

test('an input that becomes unreadable after the attribution read is unverifiable, hence incomplete', async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const f = await ledgerFixture(encode([claude('a', '2026-12-27T01:00:00Z')]));
  const bindings = path.join(f.nativeBindings, 'sessions.jsonl');
  const original = ctx.report;
  ctx.report = async options => { const value = await original(options); await fs.chmod(bindings, 0o000); return value; };
  try {
    const result = await measure({ task: 'SYNTH', ledgerDir: f.ledgerDir, nativeBindings: f.nativeBindings, store: f.store, from, until });
    assert.equal(result.status, 'incomplete');
    assert.ok(result.gaps.includes('inputs-unverifiable'));
    assert.deepEqual(result.inputConsistency.unverifiable, { 'native-bindings': 1 });
  } finally { ctx.report = original; await fs.chmod(bindings, 0o600); }
});

test('duplicates compare by JSON meaning: key order is ignored, values and array order still conflict', async () => {
  const base = claude('a', '2026-12-27T01:00:00Z', { extra: { list: [1, { x: 1, y: 2 }], nested: { p: 1, q: { r: 1, s: 2 } } } });
  const reordered = Object.fromEntries(Object.entries(base).reverse());
  reordered.extra = { nested: { q: { s: 2, r: 1 }, p: 1 }, list: [1, { y: 2, x: 1 }] };
  const same = await ledgerFixture(encode([base, reordered]));
  const rows = await ctx.report({ ledgerDir: same.ledgerDir, rollouts: [], declarations: same.store, from, until });
  assert.equal(rows.length, 1);
  for (const extra of [{ nested: { p: 2, q: { r: 1, s: 2 } } }, { list: [{ x: 1, y: 2 }, 1] }]) {
    const f = await ledgerFixture(encode([base, { ...reordered, extra: { ...reordered.extra, ...extra } }]));
    await assert.rejects(ctx.report({ ledgerDir: f.ledgerDir, rollouts: [], declarations: f.store, from, until }), /Conflicting ledger duplicates/);
  }
  const m = meta('t1'), reorderedMeta = { payload: { cwd: '/synthetic', timestamp: m.payload.timestamp, id: 't1' }, type: m.type };
  const r = await ledgerFixture('', { rollouts: { 'rollout-a-t1.jsonl': JSON.stringify(m) + '\n', 'rollout-b-t1.jsonl': JSON.stringify(reorderedMeta) + '\n' } });
  const coverage = await ctx.report({ ledgerDir: r.ledgerDir, rollouts: r.rollouts, declarations: r.store, from, until, coverage: true });
  assert.equal(coverage.sourceResponses, 0);
});
