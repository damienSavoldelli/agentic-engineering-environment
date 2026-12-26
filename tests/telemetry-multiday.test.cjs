const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = path.resolve(__dirname, '../scripts/telemetry-context.cjs');
const from = '2026-12-24T10:00:00Z', until = '2026-12-28T00:00:00Z';
const encode = rows => rows.map(row => JSON.stringify(row) + '\n').join('');
const row = (key, at, extra = {}) => ({ tool: 'codex', key, at, session_id: 'synthetic-root',
  input: 10, cache_read: 0, cache_write: null, output: 3, reasoning: null, ...extra });
const first = row('start', from);
const middle = row('middle', '2026-12-26T12:00:00Z');
const last = row('last', '2026-12-27T23:59:59.999Z');
const partitions = () => ({
  '2026-12-24.jsonl': encode([row('before', '2026-12-24T09:59:59.999Z'), first]),
  '2026-12-25.jsonl': '',
  '2026-12-26.jsonl': encode([middle, first]),
  '2026-12-27.jsonl': encode([last, row('end', until)]),
});

async function fixture(fn, files = partitions(), events = []) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aee-multiday-'));
  try {
    const ledgerDir = path.join(root, 'daily');
    await fs.mkdir(ledgerDir);
    for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(ledgerDir, name), content);
    const ledger = path.join(root, 'single.jsonl');
    await fs.writeFile(ledger, Object.values(files).join(''));
    const rollout = path.join(root, 'synthetic-root.jsonl');
    await fs.writeFile(rollout, encode([{ type: 'session_meta', payload: {
      id: 'synthetic-root', timestamp: from, source: 'cli', cwd: '/synthetic/project',
    } }, ...events]));
    const store = path.join(root, 'bindings.jsonl');
    await fs.writeFile(store, '');
    async function snapshot(directory) {
      const entries = {};
      for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        entries[entry.name] = entry.isDirectory() ? await snapshot(path.join(directory, entry.name))
          : (await fs.readFile(path.join(directory, entry.name))).toString('hex');
      }
      return entries;
    }
    const before = await snapshot(root);
    const run = (command, { input = ['--ledger-dir', ledgerDir], start = from, end = until } = {}) => {
      const result = spawnSync(process.execPath, [cli, command, ...input, '--rollout', rollout,
        '--store', store, '--from', start, '--until', end], { encoding: 'utf8' });
      assert.ifError(result.error);
      return result;
    };
    try { await fn({ run, ledgerDir, ledger }); }
    finally { assert.deepEqual(await snapshot(root), before, 'all supplied bytes and directory entries remain unchanged'); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

function success(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim() ? result.stdout.trim().split('\n').map(line => JSON.parse(line)) : [];
}
function failure(result, message) {
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, message);
  assert.equal(result.stdout, '', 'failures emit no partial report');
}

test('both CLIs span four UTC dates, include start, exclude end and deduplicate across partitions', async () => {
  await fixture(async ({ run, ledger }) => {
    const rows = success(run('report'));
    assert.deepEqual(rows.map(value => value.key), ['start', 'middle', 'last']);
    assert.equal(rows[0].cache_read, 0);
    assert.equal(rows[0].cache_write, null);
    assert.deepEqual(rows[0].attribution, { state: 'unknown', reason: 'missing-rollout-evidence' });
    const [coverage] = success(run('coverage'));
    assert.equal(coverage.ledgerResponses, 3);
    assert.deepEqual(coverage.attribution, { declared: 0, unknown: 3, ambiguous: 0 });
    assert.equal(coverage.counters.cache_read.valid, 3);
    assert.equal(coverage.counters.cache_write.unavailable, 3);
    assert.equal(coverage.collectionCompleteness, 'unqualified');
    for (const command of ['report', 'coverage']) {
      assert.equal(run(command).stdout, run(command, { input: ['--ledger', ledger] }).stdout);
    }
  });
});

test('non-midnight end requires its UTC date, and missing first, middle or last partitions name that date', async () => {
  for (const date of ['2026-12-24', '2026-12-25', '2026-12-27']) {
    const files = partitions();
    delete files[`${date}.jsonl`];
    await fixture(async ({ run }) => {
      for (const command of ['report', 'coverage']) failure(run(command), new RegExp(`Missing.*${date}`));
    }, files);
  }
  await fixture(async ({ run }) => {
    for (const command of ['report', 'coverage']) {
      failure(run(command, { end: '2026-12-28T00:00:00.001Z' }), /Missing.*2026-12-28/);
    }
  });
});

test('empty partition is valid and unrelated partitions are not read', async () => {
  await fixture(async ({ run }) => {
    assert.deepEqual(success(run('report', { start: '2026-12-25T00:00:00Z', end: '2026-12-26T00:00:00Z' })), []);
    const [coverage] = success(run('coverage', { start: '2026-12-25T00:00:00Z', end: '2026-12-26T00:00:00Z' }));
    assert.equal(coverage.ledgerResponses, 0);
    assert.equal(coverage.collectionCompleteness, 'unqualified');
  }, { '2026-12-24.jsonl': 'invalid JSON', '2026-12-25.jsonl': '', '2026-12-26.jsonl': 'invalid JSON' });
});

test('both CLIs require exactly one input mode and a valid nonempty UTC interval', async () => {
  await fixture(async ({ run, ledgerDir, ledger }) => {
    for (const command of ['report', 'coverage']) {
      failure(run(command, { input: [] }), /Exactly one/);
      failure(run(command, { input: ['--ledger', ledger, '--ledger-dir', ledgerDir] }), /Exactly one/);
      failure(run(command, { input: ['--ledger-dir', ledgerDir, '--ledger-dir', ledgerDir] }), /Duplicate/);
      failure(run(command, { start: until }), /interval/);
      failure(run(command, { start: 'invalid' }), /UTC timestamp/);
    }
  });
});

test('conflicting duplicate keys across partitions fail closed for both CLIs', async () => {
  await fixture(async ({ run }) => {
    for (const command of ['report', 'coverage']) failure(run(command), /Conflicting ledger duplicates/);
  }, { ...partitions(), '2026-12-27.jsonl': encode([{ ...first, input: 11 }]) });
});

test('tool identity remains part of the deduplication key', async () => {
  await fixture(async ({ run }) => {
    const rows = success(run('report'));
    assert.equal(rows.length, 2);
    assert.equal(rows[1].attribution.state, 'native');
    const [coverage] = success(run('coverage'));
    assert.equal(coverage.ledgerResponses, 1);
    assert.equal(coverage.nonCodexRows, 1);
  }, { '2026-12-24.jsonl': encode([first]), '2026-12-25.jsonl': '',
    '2026-12-26.jsonl': encode([{ ...first, tool: 'other' }]), '2026-12-27.jsonl': '' });
});

test('source identity conflicts remain ambiguous in directory mode', async () => {
  const usage = { type: 'token_usage_record', timestamp: from,
    payload: { response_id: first.key, thread_id: 'synthetic-root', session_id: 'synthetic-root' } };
  await fixture(async ({ run }) => {
    const rows = success(run('report'));
    assert.equal(rows[0].attribution.state, 'ambiguous');
    const [coverage] = success(run('coverage'));
    assert.equal(coverage.conflictingSourceResponses, 1);
    assert.equal(coverage.attribution.ambiguous, 1);
  }, partitions(), [usage, { ...usage, payload: { ...usage.payload, thread_id: 'synthetic-conflict' } }]);
});

test('malformed supplied rows fail without changing inputs', async () => {
  await fixture(async ({ run }) => {
    for (const command of ['report', 'coverage']) failure(run(command), /JSON/);
  }, { ...partitions(), '2026-12-27.jsonl': '{invalid}\n' });
});
