// Packaging/portability checks only; does not repeat the inherited lab suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { main, report, worktreeContext } = require('../../scripts/telemetry-context.cjs');

async function temporary(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aee-telemetry-portability-'));
  try { return await fn(root); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('CLI requires explicit sidecar selection before reading private data', async () => {
  await assert.rejects(main(['report', '--ledger', 'not-read.jsonl']), /explicit private sidecar/);
});

test('declaration context requires explicit trusted helper directory and loads its interface', async () => {
  assert.throws(() => worktreeContext('.', {}), /authorized absolute/);
  assert.throws(() => worktreeContext('.', { AEE_AIDD_TELEMETRY_LIB: 'relative' }), /authorized absolute/);
  await temporary(async root => {
    root = await fs.realpath(root);
    await fs.mkdir(path.join(root, '.git'));
    const helpers = path.join(root, 'helpers');
    await fs.mkdir(helpers);
    await fs.writeFile(path.join(helpers, 'telemetry-dir.cjs'), 'exports.telemetryDir = () => "unused";');
    await fs.writeFile(path.join(helpers, 'consent.cjs'),
      'exports.decideConsent = () => ({ granted: false }); exports.parseConsentLog = () => ({}); exports.identityFromStat = () => null;');
    await fs.writeFile(path.join(helpers, 'git.cjs'), `
      const root = ${JSON.stringify(root)};
      exports.git = (_cwd, args) => ({ status: 0, stdout:
        args.includes('--show-toplevel') ? root : args.includes('--absolute-git-dir') ? root + '/.git' :
        args.includes('--git-common-dir') ? '.git' : 'synthetic-revision' });
      exports.headOf = () => ({ branch: 'feat/synthetic' });
    `);
    const context = worktreeContext(root, { AEE_AIDD_TELEMETRY_LIB: helpers });
    assert.equal(context.worktree, root);
    assert.equal(context.branch, 'feat/synthetic');
    assert.equal(context.common_dir, path.join(root, '.git'));
  });
});

test('read-only report needs no native helpers and preserves supplied counters with unknown attribution', async () => {
  await temporary(async root => {
    const ledger = path.join(root, 'synthetic-ledger.jsonl');
    const row = { tool: 'codex', key: 'synthetic-response', at: '2026-12-24T10:01:00Z',
      session_id: 'synthetic-session', input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 };
    await fs.writeFile(ledger, JSON.stringify(row) + '\n');
    const before = await fs.readFile(ledger, 'utf8');
    const rows = await report({ ledger, rollouts: [], declarations: path.join(root, 'absent-sidecar.jsonl'),
      from: '2026-12-24T10:00:00Z', until: '2026-12-24T11:00:00Z' });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].attribution.state, 'unknown');
    for (const [key, value] of Object.entries(row)) assert.deepEqual(rows[0][key], value);
    assert.equal(await fs.readFile(ledger, 'utf8'), before);
  });
});
