// INT-07 Claude Code native session attribution; synthetic fixtures only, read-only inputs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { report } = require('../scripts/telemetry-context.cjs');
const from = '2026-12-26T10:00:00Z', until = '2026-12-26T11:00:00Z';
const claude = (key, at, extra = {}) => ({ tool: 'claude-code', key, session_id: 'synthetic-session', at,
  agent: 'main', cwd: '/private/synthetic-project', git_branch: 'synthetic-branch', model: 'synthetic-model',
  input: 5, output: 7, cache_read: 100, cache_write: 20, cache_write_1h: 0, reasoning: null, ...extra });
const declaration = (at, extra = {}) => ({ session_id: 'synthetic-session', task: 'SYNTHETIC-TASK',
  ticket: null, none: false, declared_at: at, by: 'command', ...extra });
const encode = values => values.map(value => JSON.stringify(value) + '\n').join('');

async function fixture(fn, { rows, sessions = [], carries } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aee-claude-'));
  try {
    const ledger = path.join(root, 'ledger.jsonl'), bindings = path.join(root, 'bindings');
    await fs.mkdir(bindings);
    const files = { [ledger]: encode(rows), [path.join(bindings, 'sessions.jsonl')]: encode(sessions) };
    if (carries) files[path.join(bindings, 'carries.jsonl')] = encode(carries);
    for (const [file, content] of Object.entries(files)) await fs.writeFile(file, content);
    await fn({ ledger, rollouts: [], declarations: path.join(root, 'absent.jsonl'), nativeBindings: bindings,
      from, until });
    for (const [file, content] of Object.entries(files)) assert.equal(await fs.readFile(file, 'utf8'), content);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('native session declarations attribute main and shared-session subagent rows prospectively', async () => {
  const rows = [claude('before', '2026-12-26T10:00:00Z'), claude('main', '2026-12-26T10:10:00Z'),
    claude('child', '2026-12-26T10:20:00Z', { agent: 'subagent', input: 1, output: null }),
    claude('other-session', '2026-12-26T10:30:00Z', { session_id: 'synthetic-other' })];
  await fixture(async options => {
    const [before, main, child, other] = await report(options);
    assert.deepEqual(before.attribution, { state: 'unknown', reason: 'no-native-session-declaration' });
    assert.equal(main.attribution.state, 'declared');
    assert.deepEqual(main.attribution.context, { task: 'SYNTHETIC-TASK', ticket: null });
    assert.equal(child.attribution.state, 'declared');
    assert.deepEqual(child.observed.agent, { kind: 'subagent', session_id: 'synthetic-session',
      parent_session_id: 'synthetic-session', subagent_identity: 'unavailable' });
    assert.equal(other.attribution.state, 'unknown');

    const coverage = await report({ ...options, coverage: true });
    const summary = coverage.claudeCode;
    assert.deepEqual(summary.attribution, { declared: 2, unattributed: 0, unknown: 2, ambiguous: 0 });
    assert.equal(summary.rows, 4);
    assert.equal(summary.sessions, 2);
    assert.deepEqual(summary.counters.output, { valid: 3, unavailable: 1, invalid: 0 });
    assert.equal(summary.counters.reasoning.unavailable, 4);
    assert.equal(summary.measured.input, 16);
    assert.equal(summary.measured.output, 21);
    assert.deepEqual([summary.byAgent.main.rows, summary.byAgent.subagent.rows], [3, 1]);
    assert.equal(summary.byAgent.subagent.measured.cache_read, 100);
    assert.equal(coverage.nonCodexRows, 4);
    assert.equal(coverage.ledgerResponses, 0);
    assert.equal(coverage.subscriptionQuota, 'unavailable');
    assert.equal(coverage.estimatedApiCost, 'not-computed');
    assert.ok(!/synthetic-|\/private\//.test(JSON.stringify(coverage)));
  }, { rows, sessions: [declaration('2026-12-26T10:05:00Z')] });
});

test('declared none is unattributed, carries follow the source session and equal-time conflicts are ambiguous', async () => {
  const rows = [claude('none', '2026-12-26T10:10:00Z'),
    claude('carried', '2026-12-26T10:20:00Z', { session_id: 'synthetic-resumed' }),
    claude('clash', '2026-12-26T10:30:00Z', { session_id: 'synthetic-clash' })];
  await fixture(async options => {
    const [none, carried, clash] = await report(options);
    assert.equal(none.attribution.state, 'unattributed');
    assert.equal(none.attribution.reason, 'declared-none');
    assert.equal(carried.attribution.state, 'declared');
    assert.equal(carried.attribution.source, 'session-carried');
    assert.equal(carried.attribution.carried_from, 'synthetic-origin');
    assert.deepEqual(clash.attribution, { state: 'ambiguous', reason: 'conflicting-native-session-bindings' });
  }, {
    rows,
    sessions: [declaration('2026-12-26T10:00:00Z', { task: null, none: true }),
      declaration('2026-12-26T09:00:00Z', { session_id: 'synthetic-origin' }),
      declaration('2026-12-26T10:00:00Z', { session_id: 'synthetic-clash', task: 'A' }),
      declaration('2026-12-26T10:00:00Z', { session_id: 'synthetic-clash', task: 'B' })],
    carries: [{ session_id: 'synthetic-resumed', from: 'synthetic-origin', at: '2026-12-26T10:15:00Z' }],
  });
});

test('invalid native bindings fail closed; without them Claude rows stay native pass-through', async () => {
  const rows = [claude('main', '2026-12-26T10:10:00Z')];
  await fixture(async options => {
    await assert.rejects(report(options), /Invalid native session binding/);
    const [row] = await report({ ...options, nativeBindings: undefined });
    assert.deepEqual(row.attribution, { state: 'native', reason: 'non-codex-unchanged' });
    const coverage = await report({ ...options, nativeBindings: undefined, coverage: true });
    assert.equal(coverage.claudeCode.attribution, 'not-evaluated');
  }, { rows, sessions: [{ ...declaration('2026-12-26T10:00:00Z'), extra: true }] });
  await fixture(async options => {
    await assert.rejects(report(options), /Invalid native session binding/);
  }, { rows, sessions: [declaration('2026-12-26T10:00:00Z', { task: null })] });
});

test('equal-time native duplicates differing only in provenance remain declared', async () => {
  await fixture(async options => {
    const [row] = await report(options);
    assert.equal(row.attribution.state, 'declared');
    const coverage = await report({ ...options, coverage: true });
    assert.equal(coverage.claudeCode.sessions, 1);
  }, { rows: [claude('main', '2026-12-26T10:10:00Z'), claude('anon', '2026-12-26T10:20:00Z', { session_id: null })],
    sessions: [declaration('2026-12-26T10:00:00Z'), declaration('2026-12-26T10:00:00Z', { by: 'hook-intercept' })] });
});
