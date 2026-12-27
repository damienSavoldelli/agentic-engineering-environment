// Mission measurement over synthetic native ledger partitions; inputs must remain unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { measure, INTERFACE, roleOf } = require('../scripts/telemetry-measure.cjs');

const cli = path.resolve(__dirname, '../scripts/telemetry-measure.cjs');
const encode = values => values.map(value => JSON.stringify(value) + '\n').join('');
const row = (key, at, extra = {}) => ({ tool: 'claude-code', key, session_id: 'synthetic-session', at, agent: 'main',
  cwd: '/private/synthetic', git_branch: 'synthetic-branch', model: 'synthetic-model',
  input: 10, output: 5, cache_read: 100, cache_write: 20, cache_write_1h: null, reasoning: null, ...extra });
const decl = (at, extra = {}) => ({ session_id: 'synthetic-session', task: 'SYNTHETIC-TASK', ticket: null,
  none: false, declared_at: at, by: 'command', ...extra });
const until = '2026-12-27T12:00:00Z';

const ledger = {
  '2026-12-26.jsonl': encode([
    row('before', '2026-12-26T21:00:00Z'),
    row('main-1', '2026-12-26T23:00:00Z'),
    row('sub-1', '2026-12-26T23:30:00Z', { agent: 'subagent', input: 3, output: null }),
    row('other', '2026-12-26T23:40:00Z', { session_id: 'synthetic-other' }),
    row('none', '2026-12-26T23:45:00Z', { session_id: 'synthetic-none' }),
  ]),
  '2026-12-27.jsonl': encode([
    row('main-1', '2026-12-26T23:00:00Z'), // exact duplicate across partitions
    row('adv-1', '2026-12-27T01:00:00Z', { agent: 'advisor', input: 1 }),
    row('unknown-session', '2026-12-27T02:00:00Z', { session_id: 'synthetic-undeclared' }),
    row('end', until),
  ]),
};
const sessions = [decl('2026-12-26T22:00:00Z'),
  decl('2026-12-26T22:00:00Z', { session_id: 'synthetic-other', task: 'OTHER-TASK' }),
  decl('2026-12-26T22:00:00Z', { session_id: 'synthetic-none', task: null, none: true })];

async function fixture(fn, { files = ledger, bindings = sessions, quota } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aee-measure-'));
  try {
    const ledgerDir = path.join(root, 'ledger'), nativeBindings = path.join(root, 'bindings');
    await fs.mkdir(ledgerDir); await fs.mkdir(nativeBindings);
    for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(ledgerDir, name), content);
    await fs.writeFile(path.join(nativeBindings, 'sessions.jsonl'), encode(bindings));
    const quotaSnapshots = [];
    if (quota) { const file = path.join(root, 'quota.json'); await fs.writeFile(file, JSON.stringify(quota)); quotaSnapshots.push(file); }
    const read = async () => Promise.all((await fs.readdir(root, { recursive: true })).sort().map(async name => {
      const file = path.join(root, name);
      return (await fs.stat(file)).isDirectory() ? name : [name, await fs.readFile(file, 'utf8')];
    }));
    const before = await read();
    await fn({ task: 'SYNTHETIC-TASK', ledgerDir, nativeBindings, until, quotaSnapshots, root });
    assert.deepEqual(await read(), before, 'inputs unchanged and nothing written');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('derives the window, identifies partitions and separates attributed consumption by role', async () => {
  await fixture(async options => {
    const result = await measure(options);
    assert.equal(result.interface, INTERFACE);
    assert.deepEqual(result.window, { from: '2026-12-26T22:00:00.000Z', until, source: 'first-task-declaration',
      boundaries: 'half-open-utc' });
    assert.deepEqual(result.partitions.map(p => [p.date, p.state, p.rowsInWindow]),
      [['2026-12-26', 'present', 4], ['2026-12-27', 'present', 3]]);
    assert.equal(result.integrity.exactDuplicates, 1);
    assert.equal(result.integrity.conflictingDuplicates, 0);
    assert.equal(result.integrity.rowsOutsideWindow, 2);
    assert.deepEqual({ ...result.attribution, unresolvedReasons: undefined }, { mission: 3, otherTask: 1,
      unattributed: 1, unknown: 1, ambiguous: 0, notEvaluated: 0, unresolvedReasons: undefined });
    assert.deepEqual(result.attribution.unresolvedReasons, { 'no-native-session-declaration': 1 });
    assert.equal(result.status, 'measured-with-gaps');
    assert.deepEqual(result.gaps, ['unresolved-attribution']);
    const claude = result.consumption.byTool['claude-code'];
    assert.equal(result.consumption.total.measured.input, 14);
    assert.equal(result.consumption.total.unavailable.output, 1);
    assert.equal(result.consumption.total.unavailable.cache_write_1h, 3);
    assert.deepEqual(['main', 'subagent', 'advisor', 'unknown'].map(r => claude.byRole[r].rows), [1, 1, 1, 0]);
    assert.equal(claude.sessions, 1);
    assert.equal(result.roleSeparation.coordination, 'not-separable');
    assert.equal(result.roleSeparation.subagentIdentity, 'unavailable');
    assert.equal(result.freshness.state, 'unevaluated');
    assert.equal(result.quota.missionAttribution, 'not-inferred');
    assert.equal(result.collectionCompleteness, 'unqualified');
    assert.ok(!/synthetic-(session|other|none|undeclared|branch|model)|\/private\//.test(JSON.stringify(result)),
      'no session identity, path, branch or model is emitted');
  });
});

test('is deterministic: identical inputs give byte-identical output and fingerprint', async () => {
  await fixture(async options => {
    const args = ['--task', options.task, '--ledger-dir', options.ledgerDir, '--native-bindings', options.nativeBindings,
      '--until', until];
    const [a, b] = [0, 1].map(() => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' }));
    assert.equal(a.status, 0, a.stderr);
    assert.equal(a.stdout, b.stdout);
    assert.match(JSON.parse(a.stdout).inputFingerprint, /^sha256:[0-9a-f]{64}$/);
    const explicit = await measure({ ...options, from: '2026-12-27T00:00:00Z' });
    assert.notEqual(explicit.inputFingerprint, JSON.parse(a.stdout).inputFingerprint);
    assert.equal(explicit.window.source, 'explicit');
    assert.deepEqual(explicit.partitions.map(p => p.date), ['2026-12-27']);
  });
});

test('missing partitions and stale evidence make the measurement incomplete, not zero', async () => {
  await fixture(async options => {
    const result = await measure({ ...options, until: '2026-12-28T06:00:00Z', maxLagSeconds: 3600 });
    assert.deepEqual(result.partitions.map(p => p.state), ['missing', 'present', 'missing']);
    assert.equal(result.status, 'incomplete');
    assert.deepEqual(result.gaps, ['freshness-stale', 'missing-partitions', 'unresolved-attribution']);
    assert.equal(result.freshness.lastRowAt, '2026-12-27T12:00:00.000Z');
    assert.equal(result.attribution.mission, 3, 'available partition still measured');
  }, { files: { '2026-12-27.jsonl': ledger['2026-12-27.jsonl'] } });
});

test('conflicting duplicates and malformed lines refuse consumption with structured counts', async () => {
  const files = { ...ledger, '2026-12-27.jsonl': ledger['2026-12-27.jsonl'] +
    encode([row('main-1', '2026-12-26T23:00:00Z', { input: 999 })]) + 'not json\n' };
  await fixture(async options => {
    const result = await measure(options);
    assert.equal(result.status, 'refused');
    assert.deepEqual(result.gaps, ['conflicting-duplicates', 'malformed-ledger-lines']);
    assert.equal(result.integrity.conflictingDuplicates, 1);
    assert.equal(result.integrity.malformedLines, 1);
    assert.equal(result.consumption, undefined);
  }, { files });
});

test('quota snapshots are included as account context without mission inference', async () => {
  const quota = { provider: 'claude', source: 'native', capturedAt: '2026-12-27T03:00:00.000Z',
    windows: { fiveHour: { usedPercent: 40, resetsAt: '2026-12-27T05:00:00.000Z' } } };
  await fixture(async options => {
    const result = await measure(options);
    assert.equal(result.quota.state, 'account-level-context');
    assert.equal(result.quota.missionAttribution, 'not-inferred');
    assert.deepEqual(result.quota.snapshots.map(s => [s.provider, s.position]), [['claude', 'within-window']]);
    assert.equal(JSON.stringify(result).includes('mission' + 'Quota'), false);
  }, { quota });
  await assert.rejects(fixture(async options => measure(options), { quota: { provider: 'claude' } }));
});

test('refuses undetermined windows and invalid options', async () => {
  await fixture(async options => {
    await assert.rejects(measure({ ...options, task: 'NEVER-DECLARED' }), /supply --from/);
    await assert.rejects(measure({ ...options, until: undefined }), /--until/);
    await assert.rejects(measure({ ...options, maxLagSeconds: -1 }), /max-lag/);
    const bad = spawnSync(process.execPath, [cli, '--bogus', 'x'], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0);
    assert.equal(bad.stdout, '');
  });
});

test('invalid mission counters are a gap and make the measurement incomplete', async () => {
  const files = { '2026-12-27.jsonl': encode([row('bad', '2026-12-27T01:00:00Z', { input: -5, output: '7' })]) };
  await fixture(async options => {
    const result = await measure({ ...options, from: '2026-12-27T00:00:00Z' });
    assert.equal(result.status, 'incomplete');
    assert.ok(result.gaps.includes('invalid-counters'));
    assert.deepEqual([result.consumption.total.invalid.input, result.consumption.total.invalid.output], [1, 1]);
    assert.equal(result.freshness.scope, 'mission-rows');
  }, { files });
});

test('roles come from the native ledger agent, with Codex rollout evidence as fallback', () => {
  assert.equal(roleOf({ tool: 'codex', agent: 'subagent' }), 'subagent');
  assert.equal(roleOf({ tool: 'codex', observed: { rollout: { agent: { kind: 'main' } } } }), 'main');
  assert.equal(roleOf({ tool: 'codex', observed: { rollout: { agent: { kind: 'child' } } } }), 'subagent');
  assert.equal(roleOf({ tool: 'codex', observed: { rollout: null } }), 'unknown');
  assert.equal(roleOf({ tool: 'claude-code', agent: 'coordinator' }), 'unknown');
});

test('duplicates compare by JSON meaning: reordered keys deduplicate, nested values and array order still refuse', async () => {
  const base = row('main-1', '2026-12-26T23:00:00Z', { extra: { list: [1, { x: 1, y: 2 }], nested: { p: 1, q: { r: 1, s: 2 } } } });
  const reordered = { ...Object.fromEntries(Object.entries(base).reverse()),
    extra: { nested: { q: { s: 2, r: 1 }, p: 1 }, list: [1, { y: 2, x: 1 }] } };
  const files = extra => ({ '2026-12-26.jsonl': encode([base]), '2026-12-27.jsonl': encode([{ ...reordered, ...extra }]) });
  await fixture(async options => {
    const result = await measure(options);
    assert.notEqual(result.status, 'refused');
    assert.equal(result.integrity.exactDuplicates, 1);
    assert.equal(result.integrity.conflictingDuplicates, 0);
  }, { files: files({}) });
  for (const extra of [{ nested: { p: 2, q: { r: 1, s: 2 } } }, { list: [{ x: 1, y: 2 }, 1] }]) {
    await fixture(async options => {
      const result = await measure(options);
      assert.equal(result.status, 'refused');
      assert.deepEqual(result.gaps, ['conflicting-duplicates']);
      assert.equal(result.integrity.conflictingDuplicates, 1);
    }, { files: files({ extra: { ...reordered.extra, ...extra } }) });
  }
});

test('source responses from duplicate rollouts with reordered keys are not conflicting', async () => {
  const at = '2026-12-27T01:00:00Z', thread = 'synthetic-child';
  const codex = { tool: 'codex', key: 'synthetic-response', session_id: thread, at, agent: 'subagent',
    input: 10, cache_read: 20, cache_write: 0, output: 3, reasoning: null };
  const usage = { type: 'token_usage_record', timestamp: at, payload: { response_id: codex.key, thread_id: thread, session_id: thread } };
  const meta = subagent => ({ type: 'session_meta', payload: { id: thread, timestamp: at, cwd: '/private/synthetic', source: { subagent } } });
  const rollouts = { [`rollout-a-${thread}.jsonl`]: encode([meta({ other: { name: 'review', depth: 1 } }), usage]),
    [`rollout-b-${thread}.jsonl`]: encode([meta({ other: { depth: 1, name: 'review' } }), { payload: { session_id: thread, thread_id: thread, response_id: codex.key }, timestamp: at, type: usage.type }]) };
  const conflicting = { ...rollouts, [`rollout-b-${thread}.jsonl`]: encode([meta({ other: { depth: 1, name: 'review' } }),
    { ...usage, payload: { ...usage.payload, session_id: 'synthetic-other' } }]) };
  const conflictingMeta = { ...rollouts, [`rollout-b-${thread}.jsonl`]: encode([meta({ other: { depth: 2, name: 'review' } }), usage]) };
  for (const [sources, expected] of [[rollouts, 0], [conflicting, 1], [conflictingMeta, /Conflicting rollout metadata/]]) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aee-measure-rollouts-'));
    try {
      const files = [];
      for (const [name, content] of Object.entries(sources)) {
        files.push(path.join(dir, name)); await fs.writeFile(files.at(-1), content);
      }
      await fixture(async options => {
        if (expected instanceof RegExp) return assert.rejects(measure({ ...options, rollouts: files }), expected);
        const result = await measure({ ...options, rollouts: files });
        assert.notEqual(result.status, 'refused');
        assert.equal(result.codexSourceJoin.sourceResponses, 1);
        assert.equal(result.codexSourceJoin.conflictingSourceResponses, expected);
      }, { files: { '2026-12-27.jsonl': encode([codex]) } });
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
});
