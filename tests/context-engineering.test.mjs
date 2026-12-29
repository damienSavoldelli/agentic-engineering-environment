import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inventoryContext, contextMetadata, buildRoleContext, buildContextHandoff, verifyContextHandoff, measureRoleContext, retrieveContext, CONTEXT_ROLES } from '../core/services/context.mjs';
import { snapshot } from '../core/mission-evidence.mjs';

const source = (id, path, extra = {}) => ({ id, path, authority: 'mission', scope: 'G.1', applicability: 'current mission',
  roles: CONTEXT_ROLES, kind: 'instruction', origin: 'owner', ...extra });
function fixture(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'aee-context-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = { 'rules.md': 'Preserve approvals and owner-selected models.\n', 'copy.md': 'Preserve approvals and owner-selected models.\n',
    'spec.md': 'Inventory explicit inputs. Preserve mandatory authority.\n', 'code.mjs': 'export const value = 1;\n',
    'executor.md': 'Implement only owned scope.\n', 'explorer.md': 'Locate scoped sources; change nothing.\n',
    'reason.md': 'AUTHOR_PRIVATE_REASONING', 'verdict.md': 'PEER_PRIVATE_VERDICT', 'decision.md': 'AUTHOR_DECISION', 'finding.md': 'REVIEWER_OWN_FINDING' };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(directory, file), text);
  const sources = [source('rules', 'rules.md', { authority: 'project', scope: 'project' }),
    source('copy', 'copy.md', { authority: 'project', scope: 'project' }),
    source('distinct-authority', 'copy.md'), source('spec', 'spec.md', { kind: 'specification' }),
    source('code', 'code.mjs', { kind: 'input', origin: 'author' }),
    source('executor', 'executor.md', { kind: 'role', roles: ['Executor'] }),
    source('explorer', 'explorer.md', { kind: 'role', roles: ['Explorer'] }),
    source('reason', 'reason.md', { kind: 'author-reasoning', origin: 'author' }),
    source('verdict', 'verdict.md', { kind: 'peer-verdict', origin: 'Validator' }),
    source('decision', 'decision.md', { kind: 'decision', origin: 'author' }),
    source('own-finding', 'finding.md', { kind: 'finding', origin: 'Reviewer' })];
  return { directory, sources };
}
const packetOf = (inventory, role = 'Executor', loaded = []) => buildRoleContext({ inventory, role, session: 'fixture-session', loaded });

test('explicit inventory deterministic; retains duplicate metadata and unique file accounting', async t => {
  const f = fixture(t), a = await inventoryContext(f), b = await inventoryContext(f);
  assert.deepEqual(a, b);
  assert.equal(a.entries.length, f.sources.length);
  assert.deepEqual(a.duplicates[0].ids, ['rules', 'copy', 'distinct-authority']);
  assert.equal(a.duplicates[0].sameSemantics, false);
  assert(a.uniqueFileBytes < a.selectedBytes);
  assert(!JSON.stringify(contextMetadata(a)).includes('AUTHOR_PRIVATE_REASONING'));
  writeFileSync(join(f.directory, 'unselected.md'), 'Do not discover me');
  assert.deepEqual(await inventoryContext(f), a);
  writeFileSync(join(f.directory, 'spec.md'), 'Changed acceptance');
  assert.notEqual((await inventoryContext(f)).fingerprint, a.fingerprint);
});

test('deduplicate only exact semantics; differing authority, scope, applicability and roles remain', async t => {
  const f = fixture(t);
  f.sources.push(source('other-scope', 'rules.md', { authority: 'project', scope: 'other' }),
    source('other-applicability', 'rules.md', { authority: 'project', scope: 'project', applicability: 'other phase' }),
    source('other-roles', 'rules.md', { authority: 'project', scope: 'project', roles: ['Executor'] }));
  const packet = packetOf(await inventoryContext(f));
  const body = id => packet.entries.find(e => e.id === id).body;
  assert.equal(body('rules'), body('copy'));
  for (const id of ['distinct-authority', 'other-scope', 'other-applicability', 'other-roles']) assert.notEqual(body('rules'), body(id));
  assert.equal(packet.entries.filter(e => e.path === 'rules.md').length, 4);
});

test('all five roles preserve mandatory context, have self-contained instruction fallback and bounded retrieval', async t => {
  const f = fixture(t), inventory = await inventoryContext(f);
  for (const role of CONTEXT_ROLES) {
    const packet = packetOf(inventory, role);
    for (const id of ['rules', 'copy', 'distinct-authority', 'spec']) assert.equal(packet.entries.find(e => e.id === id).representation, 'inline');
    assert.equal(packet.entries.some(e => e.id === 'executor'), role === 'Executor');
    assert.equal(packet.entries.some(e => e.id === 'explorer'), role === 'Explorer');
    assert(packet.retrieval.some(e => e.path === 'code.mjs'));
    if (['Validator', 'Reviewer'].includes(role)) {
      assert(!packet.entries.some(e => ['reason', 'verdict', 'decision'].includes(e.id)));
      assert(!JSON.stringify(packet).includes('reason.md'));
      assert.equal(packet.entries.some(e => e.id === 'own-finding'), role === 'Reviewer');
    }
  }
});

test('configured paths, stale hash, foreign session or unsupported proof never establish native loading', async t => {
  const inventory = await inventoryContext(fixture(t)), e = inventory.entries[0];
  for (const patch of [{ via: 'configured' }, { session: 'old-session' }, { sha256: '0'.repeat(64) }]) {
    const packet = packetOf(inventory, 'Executor', [{ id: e.id, sha256: e.sha256, session: 'fixture-session', via: 'native-harness', ...patch }]);
    assert.equal(packet.entries[0].representation, 'inline');
  }
  const packet = packetOf(inventory, 'Executor', [{ id: e.id, sha256: e.sha256, session: 'fixture-session', via: 'native-harness' }]);
  assert.equal(packet.entries[0].representation, 'native-loaded');
  assert.equal(packet.entries[1].representation, 'inline', 'a proof does not cover a different instruction identity');
});

test('bounded continuity reuses mission contract; rejects drift, stale, future or tampered handoffs', async t => {
  const f = fixture(t), inventory = await inventoryContext(f), packet = packetOf(inventory);
  const args = { packet, mission: { id: 'execute', prompt: 'Implement G.1', acceptance: ['Mandatory information retained'], outputs: ['code.mjs'] },
    candidate: { id: 'candidate-1', evidence: await snapshot(f.directory, ['code.mjs']) }, remainingWork: ['Finish targeted checks'],
    decisions: ['decision'], stoppingConditions: ['Acceptance met', 'Admission refused'], createdAt: '2026-12-28T00:00:00Z', expiresAt: '2026-12-28T01:00:00Z' };
  const handoff = buildContextHandoff(args);
  assert.equal(handoff.envelope.contract, 'aee-mission/3');
  assert(!JSON.stringify(handoff).includes('AUTHOR_DECISION'));
  const verify = (h = handoff, now = '2026-12-28T00:30:00Z') => verifyContextHandoff({ directory: f.directory, packet, handoff: h, now });
  assert(await verify());
  assert.equal(await verify(handoff, args.expiresAt), false);
  assert.equal(await verify(handoff, '2026-12-27T23:59:59Z'), false);
  assert.equal(await verify({ ...handoff, remainingWork: ['tampered'] }), false);
  writeFileSync(join(f.directory, 'code.mjs'), 'changed');
  assert.equal(await verify(), false);
  assert.throws(() => buildContextHandoff({ ...args, remainingWork: ['x'.repeat(17000)] }), /16 KiB/);
  assert.throws(() => buildContextHandoff({ ...args, packet: packetOf(inventory, 'Reviewer') }), /outside role context/);
});

test('fail closed for unsafe paths, symlinks, invalid encoding, markers, empty/ambiguous inputs and oversize sources', async t => {
  const f = fixture(t);
  for (const patch of [{ path: '../outside' }, { path: '/absolute' }, { path: './rules.md' }, { authority: 'global' }, { roles: ['Unknown'] }]) {
    await assert.rejects(inventoryContext({ ...f, sources: [source('bad', 'rules.md', patch)] }));
  }
  await assert.rejects(inventoryContext({ ...f, sources: [] }));
  await assert.rejects(inventoryContext({ ...f, sources: [f.sources[0], f.sources[0]] }), /duplicate context id/);
  symlinkSync(join(f.directory, 'rules.md'), join(f.directory, 'link.md'));
  await assert.rejects(inventoryContext({ ...f, sources: [source('link', 'link.md')] }), /Symlink/);
  mkdirSync(join(f.directory, 'dir'));
  await assert.rejects(inventoryContext({ ...f, sources: [source('dir', 'dir')] }), /regular file/);
  writeFileSync(join(f.directory, 'bad.md'), Buffer.from([255]));
  await assert.rejects(inventoryContext({ ...f, sources: [source('bad', 'bad.md')] }), /encoded data/);
  writeFileSync(join(f.directory, 'bad.md'), '<!-- aee:begin broken -->');
  await assert.rejects(inventoryContext({ ...f, sources: [source('bad', 'bad.md')] }), /managed instruction/);
  writeFileSync(join(f.directory, 'bad.md'), 'x'.repeat(256 * 1024 + 1));
  await assert.rejects(inventoryContext({ ...f, sources: [source('bad', 'bad.md')] }), /bounded regular file/);
});

test('measurement keeps references/retrieval apart from actual removal; tiny fixtures may grow', async t => {
  const inventory = await inventoryContext(fixture(t)), packet = packetOf(inventory), report = measureRoleContext({ inventory, packet });
  assert.equal(report.redundantInlineBytesRemoved, inventory.entries[0].sizeBytes);
  assert.equal(report.retrieval.files, packet.retrieval.length);
  assert.equal(report.inlineContentBytes + report.loadedContentBytes + report.referenceContentBytes + report.redundantInlineBytesRemoved, report.selectedContentBytes);
  assert.equal(report.tokens, 'not measured');
  assert.equal(report.subscriptionSavings, 'not inferred');
  assert.throws(() => measureRoleContext({ inventory, packet: { ...packet, entries: [] } }), /equivalent selection/);
});

test('retrieval checks role membership and content freshness; mandatory UTF-8 BOM bytes survive', async t => {
  const f = fixture(t);
  writeFileSync(join(f.directory, 'rules.md'), '\ufeffPreserve mandatory security.\n');
  const inventory = await inventoryContext(f), packet = packetOf(inventory, 'Validator');
  assert(packet.bodies.some(b => b.content.startsWith('\ufeff')));
  const retrieved = await retrieveContext({ directory: f.directory, packet, ids: ['code'] });
  assert.equal(retrieved[0].content, 'export const value = 1;\n');
  await assert.rejects(retrieveContext({ directory: f.directory, packet, ids: ['reason'] }), /outside role packet/);
  await assert.rejects(retrieveContext({ directory: f.directory, packet, ids: ['rules'] }), /outside role packet/);
  writeFileSync(join(f.directory, 'code.mjs'), 'changed');
  await assert.rejects(retrieveContext({ directory: f.directory, packet, ids: ['code'] }), /content changed/);
});

test('native-loaded packets cannot cross sessions without rebuilding mandatory fallback', async t => {
  const f = fixture(t), inventory = await inventoryContext(f), e = inventory.entries[0];
  const packet = packetOf(inventory, 'Validator', [{ id: e.id, sha256: e.sha256, session: 'fixture-session', via: 'native-harness' }]);
  const handoff = buildContextHandoff({ packet, mission: { id: 'check', prompt: 'Validate candidate', acceptance: ['Check scope'], outputs: [] },
    candidate: { id: 'candidate', evidence: await snapshot(f.directory, ['code.mjs']) }, remainingWork: ['Inspect candidate'],
    stoppingConditions: ['Verdict recorded'], createdAt: '2026-12-28T00:00:00Z', expiresAt: '2026-12-28T01:00:00Z' });
  const args = { directory: f.directory, packet, handoff, now: '2026-12-28T00:30:00Z' };
  assert.equal(await verifyContextHandoff(args), false);
  assert.equal(await verifyContextHandoff({ ...args, session: 'different-session' }), false);
  assert.equal(await verifyContextHandoff({ ...args, session: 'fixture-session' }), true);
});

test('representative measurements are deterministic, show actual redundancy and report overhead without claimed savings', async () => {
  const { runContextFixtures } = await import('../scripts/measure-context.mjs');
  const a = await runContextFixtures(), b = await runContextFixtures();
  assert.deepEqual(a, b);
  assert.equal(a.rows.length, 30);
  const redundant = a.rows.filter(r => r.fixture === 'representative-repeated-instructions' && r.loading === 'fallback');
  assert(redundant.every(r => r.redundantInlineBytesRemoved > 0 && r.transmittedReductionBytes > 0));
  assert(a.rows.filter(r => r.fixture === 'minimal-no-duplicate' && r.loading === 'fallback').every(r => r.transmittedReductionBytes < 0));
  for (const row of a.rows) {
    assert.equal(row.afterIncludingRetrievalBytes, row.afterTransmittedBytes + row.retrievalTransmittedBytes);
    assert.equal(row.tokens, 'not measured');
    assert.equal(row.telemetry, 'not activated');
  }
});
