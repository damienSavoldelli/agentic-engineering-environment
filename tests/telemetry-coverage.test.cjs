// New INT-07 window reconciliation checks; no native helpers or existing lab campaign.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { report } = require('../scripts/telemetry-context.cjs');
const from = '2026-12-26T10:00:00Z', until = '2026-12-26T11:00:00Z';
const row = { tool: 'codex', key: 'synthetic-response', session_id: 'synthetic-root', at: from,
  input: 10, cache_read: 20, cache_write: 0, output: 3, reasoning: null };
const meta = { type: 'session_meta', payload: { id: 'synthetic-root', timestamp: from,
  cwd: '/private/synthetic-project', source: 'cli' } };
const usage = { type: 'token_usage_record', timestamp: from, payload: {
  response_id: row.key, thread_id: row.session_id, session_id: row.session_id } };
async function fixture(fn, rows = [row], events = [meta, usage]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aee-coverage-'));
  try {
    const ledger = path.join(root, 'ledger.jsonl'), rollout = path.join(root, 'synthetic-root.jsonl');
    const encode = values => values.map(value => JSON.stringify(value) + '\n').join('');
    await fs.writeFile(ledger, encode(rows));
    await fs.writeFile(rollout, encode(events));
    const options = { ledger, rollouts: [rollout], declarations: path.join(root, 'absent.jsonl'), from, until };
    await fn(options);
    assert.equal(await fs.readFile(ledger, 'utf8'), encode(rows));
    assert.equal(await fs.readFile(rollout, 'utf8'), encode(events));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('coverage preserves unknown attribution, null and measured zero without private identities', async () => {
  await fixture(async options => {
    const result = await report({ ...options, coverage: true });
    assert.equal(result.sourceResponses, 1);
    assert.equal(result.ledgerResponses, 1);
    assert.equal(result.sourceWithoutLedger, 0);
    assert.deepEqual(result.attribution, { declared: 0, unknown: 1, ambiguous: 0 });
    assert.equal(result.counters.cache_write.valid, 1);
    assert.equal(result.counters.reasoning.unavailable, 1);
    assert.equal(result.collectionCompleteness, 'unqualified');
    assert.ok(!JSON.stringify(result).includes('synthetic-'));
    assert.ok(!JSON.stringify(result).includes('/private/'));
    assert.equal((await report(options))[0].key, row.key);
  });
});
test('source evidence without ledger rows is visible, rather than measured zero', async () => {
  await fixture(async options => {
    const result = await report({ ...options, coverage: true });
    assert.equal(result.sourceWithoutLedger, 1);
    assert.equal(result.ledgerResponses, 0);
  }, []);
});
test('half-open UTC boundaries and identical duplicates are deterministic', async () => {
  const endRow = { ...row, key: 'synthetic-end', at: until };
  const endEvent = { ...usage, timestamp: until, payload: { ...usage.payload, response_id: endRow.key } };
  await fixture(async options => {
    const a = await report({ ...options, coverage: true });
    const b = await report({ ...options, rollouts: [...options.rollouts, ...options.rollouts], coverage: true });
    assert.deepEqual(a, b);
    assert.equal(a.sourceResponses, 1);
    assert.equal(a.ledgerResponses, 1);
    await assert.rejects(report({ ...options, from: until, coverage: true }), /interval/);
  }, [row, endRow, row], [meta, usage, endEvent, usage]);
});
test('missing source, invalid counters and identity disagreement stay visible', async () => {
  await fixture(async options => {
    const result = await report({ ...options, coverage: true });
    assert.equal(result.ledgerWithoutSource, 1);
    assert.equal(result.attribution.ambiguous, 1);
    assert.equal(result.counters.input.invalid, 1);
  }, [{ ...row, session_id: 'synthetic-conflict', input: -1 }, { ...row, key: 'synthetic-extra' }]);
});
test('conflicting source evidence is explicit; conflicting ledger duplicates fail closed', async () => {
  await fixture(async options => {
    const result = await report({ ...options, coverage: true });
    assert.equal(result.conflictingSourceResponses, 1);
    assert.equal(result.attribution.ambiguous, 1);
  }, [row], [meta, usage, { ...usage, payload: { ...usage.payload, thread_id: 'synthetic-other' } }]);
  await fixture(async options => {
    await assert.rejects(report({ ...options, coverage: true }), /Conflicting ledger/);
  }, [row, { ...row, input: 11 }]);
});
