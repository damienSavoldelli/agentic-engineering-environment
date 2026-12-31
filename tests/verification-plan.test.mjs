// INT-09G.3: deterministic evidence applicability, selective invalidation, conservative fallback,
// mandatory-control preservation and acceptance/stopping decisions over a synthetic Git repository.
// Nothing is executed beyond read-only git queries; no agent, network or provider contact.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { acceptanceDecision, classifyEvidence, planVerification, requiredObservations, validateManifest } from '../core/verification-plan.mjs';
import { plan } from '../services/evidence/index.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const REGISTRY = loadRegistry({ handlers: HANDLERS });
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=synthetic', '-c', 'user.email=synthetic@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
const ENV = { node: process.versions.node, platform: process.platform, arch: process.arch };
const NOW = Date.parse('2026-12-28T12:00:00Z');

async function aee(argv, cwd) {
  let stdout = '', stderr = '';
  const code = await runCli(argv, { registry: REGISTRY, handlers: HANDLERS, env: {}, cwd,
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: false, stderrIsTTY: false } });
  return { code, stdout, stderr };
}

// Repository at qualification time (c0), then a change to lib/b.js and a new untracked lib/new.js.
function repo(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-g3-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  mkdirSync(path.join(dir, 'lib'));
  mkdirSync(path.join(dir, 'docs'));
  const files = { 'lib/a.js': 'export const a = 1;\n', 'lib/b.js': 'export const b = 1;\n', 'docs/guide.md': '# Guide\n', '.gitignore': '.aee/\n' };
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'c0');
  const c0 = git(dir, 'rev-parse', 'HEAD');
  writeFileSync(path.join(dir, 'lib/b.js'), 'export const b = 2;\n');
  writeFileSync(path.join(dir, 'lib/new.js'), 'export const n = 0;\n');
  return { dir, c0, files };
}

function manifest({ c0, files }, extra = {}) {
  const pin = p => ({ path: p, sha256: sha(files[p]) });
  return {
    kind: 'aee.verification.manifest', version: 1, candidate: 'cand-2',
    criteria: [{ id: 'AC-A', class: 'mandatory' }, { id: 'AC-B', class: 'mandatory' }, { id: 'AC-DOC', class: 'optional' }, { id: 'AC-NEW', class: 'mandatory' }],
    evidence: [
      { id: 'unit-a', kind: 'test', activity: 'node --test a', covers: ['AC-A'], result: 'pass', inputs: [pin('lib/a.js')], environment: { node: ENV.node }, durationMs: 1200 },
      { id: 'unit-b', kind: 'test', activity: 'node --test b', covers: ['AC-B'], result: 'pass', inputs: [pin('lib/b.js')] },
      { id: 'docs', kind: 'check', covers: ['AC-DOC'], result: 'pass', watch: { since: c0, paths: ['docs/'] } },
      { id: 'lib-scope', kind: 'test', covers: ['AC-A'], result: 'pass', watch: { since: c0, paths: ['lib/a.js'] } },
      { id: 'structural', kind: 'structural', covers: [], result: 'pass', inputs: [pin('lib/a.js')] },
      { id: 'validator-prev', kind: 'gate', covers: [], result: 'fail', inputs: [pin('lib/a.js')] },
    ],
    ...extra,
  };
}

test('reuse, selective invalidation and missing criteria are deterministic (service over Git)', async t => {
  const r = repo(t);
  const m = manifest(r);
  const before = git(r.dir, 'status', '--porcelain');
  const a = await plan(r.dir, m, { now: NOW });
  assert.deepEqual(a, await plan(r.dir, structuredClone(m), { now: NOW }), 'identical inputs give identical plans');
  const status = Object.fromEntries(a.evidence.map(e => [e.id, e.status]));
  assert.deepEqual(status, { 'unit-a': 'reusable', 'unit-b': 'affected', docs: 'reusable', 'lib-scope': 'reusable', structural: 'mandatory', 'validator-prev': 'mandatory' });
  assert.match(a.evidence.find(e => e.id === 'unit-b').affected.join(), /input changed: lib\/b\.js/);
  assert.deepEqual(Object.fromEntries(a.criteria.map(c => [c.id, c.state])), { 'AC-A': 'reusable', 'AC-B': 'requires-verification', 'AC-DOC': 'reusable', 'AC-NEW': 'missing' });
  // Mandatory controls stay required even when their own inputs are unchanged.
  assert.deepEqual(a.activities.required.map(x => x.activity).sort(), ['establish:AC-NEW', 'node --test b', 'structural', 'validator-prev']);
  assert.deepEqual(a.activities.avoided.map(x => x.activity).sort(), ['docs', 'lib-scope', 'node --test a']);
  assert.match(a.activities.required.find(x => x.activity === 'structural').reasons[0], /mandatory control/);
  // A peer gate verdict is never echoed.
  assert(!JSON.stringify(a.evidence.find(e => e.id === 'validator-prev')).includes('fail'));
  assert.deepEqual({ ...a.measurement, note: undefined }, { available: 6, mandatory: 2, reused: 3, invalidated: 1, unknown: 0, missingCriteria: 1, requiredActivities: 4, avoidedActivities: 3,
    actualDurationMs: null, executedWithoutDuration: 0, note: undefined });
  assert.equal(git(r.dir, 'status', '--porcelain'), before, 'read-only: nothing written');
});

test('dependency scopes catch committed, unstaged and untracked changes; an unresolvable baseline is unknown', async t => {
  const r = repo(t);
  const m = manifest(r, { evidence: [
    { id: 'lib', kind: 'test', covers: ['AC-A'], result: 'pass', watch: { since: r.c0, paths: ['lib'] } },
    { id: 'new-only', kind: 'test', covers: ['AC-B'], result: 'pass', watch: { since: r.c0, paths: ['lib/new.js'] } },
    { id: 'ghost', kind: 'test', covers: ['AC-DOC'], result: 'pass', watch: { since: 'f'.repeat(40), paths: ['docs/'] } },
  ] });
  const a = await plan(r.dir, m, { now: NOW });
  const by = id => a.evidence.find(e => e.id === id);
  assert.equal(by('lib').status, 'affected');
  assert.match(by('lib').affected[0], /lib\/b\.js, lib\/new\.js/);
  assert.equal(by('new-only').status, 'affected', 'untracked dependency counts');
  assert.equal(by('ghost').status, 'unknown');
  assert.match(a.activities.required.find(x => x.activity === 'ghost').reasons[0], /^conservative: change set since ffffffffffff unavailable/);
  git(r.dir, 'add', '-A');
  git(r.dir, 'commit', '-qm', 'c1');
  assert.equal((await plan(r.dir, m, { now: NOW })).evidence.find(e => e.id === 'lib').status, 'affected', 'committed changes still count');
});

test('conservative fallback: unknown never becomes reusable', t => {
  const ctx = { candidate: 'c', files: new Map([['x', sha('x')], ['link', 'unknown']]), changes: new Map(), environment: ENV, now: NOW, risks: [] };
  const base = { id: 'e', kind: 'test', covers: ['AC'], result: 'pass' };
  const cases = [
    [{ ...base }, /no applicability declared/],
    [{ ...base, inputs: [{ path: 'link', sha256: sha('x') }] }, /input unreadable: link/],
    [{ ...base, inputs: [{ path: 'x', sha256: sha('x') }], environment: { python: '3.12' } }, /environment python not observable/],
    [{ ...base, inputs: [{ path: '../escape', sha256: sha('x') }] }, /malformed: invalid inputs/],
    [{ ...base, kind: 'llm-opinion', inputs: [{ path: 'x', sha256: sha('x') }] }, /malformed: invalid kind/],
  ];
  for (const [item, reason] of cases) {
    const c = classifyEvidence(item, ctx);
    assert.equal(c.status, 'unknown', JSON.stringify(item));
    assert.match(c.unknown.join(';'), reason);
  }
  // Evidence for an undeclared criterion is not matched to acceptance.
  const p = planVerification({ kind: 'aee.verification.manifest', version: 1, criteria: [{ id: 'AC', class: 'mandatory' }],
    evidence: [{ ...base, covers: ['AC', 'OTHER'], inputs: [{ path: 'x', sha256: sha('x') }] }] }, ctx);
  assert.equal(p.evidence[0].status, 'unknown');
  assert.equal(p.criteria[0].state, 'requires-verification');
});

test('explicit invalidation rules: result, expiry, environment, candidate binding and identified risks', () => {
  const ctx = { candidate: 'cand-2', files: new Map([['lib/a.js', sha('a')], ['lib/gone.js', 'missing']]), changes: new Map(), environment: ENV, now: NOW,
    risks: [{ id: 'R1', reason: 'parser rewrite', paths: ['lib/'] }, { id: 'R2', reason: 'flaky', evidence: ['flaky'] }] };
  const ok = { kind: 'test', covers: ['AC'], result: 'pass', inputs: [{ path: 'lib/a.js', sha256: sha('a') }] };
  const expect = (item, reason, risks = []) => {
    const c = classifyEvidence(item, { ...ctx, risks });
    assert.equal(c.status, 'affected', JSON.stringify(item));
    assert.match(c.affected.join(';'), reason);
  };
  expect({ ...ok, id: 'f', result: 'fail' }, /recorded result fail/);
  expect({ ...ok, id: 'x', expiresAt: '2026-12-27T00:00:00Z' }, /validity expired/);
  expect({ ...ok, id: 'n', environment: { node: '0.0.1' } }, /environment node differs/);
  expect({ ...ok, id: 'c', scope: 'candidate', candidate: 'cand-1' }, /bound to another candidate/);
  expect({ ...ok, id: 'r' }, /identified risk R1: parser rewrite/, ctx.risks);
  expect({ ...ok, id: 'flaky' }, /identified risk R2/, ctx.risks);
  expect({ ...ok, id: 'm', inputs: [{ path: 'lib/gone.js', sha256: sha('a') }] }, /input missing/, []);
  assert.equal(classifyEvidence({ ...ok, id: 'still', scope: 'candidate', candidate: 'cand-2', expiresAt: '2027-01-01T00:00:00Z' }, { ...ctx, risks: [] }).status, 'reusable');
});

test('planned versus executed verification; durations only from supplied executions', async t => {
  const r = repo(t);
  const a = await plan(r.dir, manifest(r, { executed: [{ activity: 'node --test b', result: 'pass', durationMs: 900 }, { activity: 'structural', result: 'pass' }, { activity: 'extra', result: 'pass', durationMs: 100 }] }), { now: NOW });
  assert.deepEqual(a.execution.pending.sort(), ['establish:AC-NEW', 'validator-prev']);
  assert.deepEqual(a.execution.executed.map(x => [x.activity, x.planned]), [['node --test b', true], ['structural', true], ['extra', false]]);
  assert.equal(a.measurement.actualDurationMs, 1000);
  assert.equal(a.measurement.executedWithoutDuration, 1);
  assert.match(a.measurement.note, /not measured savings/);
});

test('acceptance: stop when mandatory criteria and gates pass; non-blocking items never loop', () => {
  const criteria = [{ id: 'AC-1', class: 'mandatory' }, { id: 'AC-2', class: 'optional' }];
  const gates = [{ role: 'validator', verdict: 'pass', candidate: 'c2' }, { role: 'reviewer', verdict: 'pass', candidate: 'c2' }];
  const owner = { by: 'owner', reference: 'owner decision 2026-12-28' };
  const d = (x = {}) => acceptanceDecision({ criteria, candidate: 'c2', verdicts: { 'AC-1': 'pass' }, gates, correction: { used: 0, max: 1 }, ...x });
  const accepted = d({ findings: [{ id: 'O1', class: 'observation' }, { id: 'I1', class: 'improvement' }, { id: 'L1', class: 'accepted-limitation', criterion: 'AC-2', acceptance: owner }] });
  assert.equal(accepted.decision, 'accept');
  assert.deepEqual(accepted.nonBlocking, { observations: ['O1'], acceptedLimitations: [{ id: 'L1', reference: owner.reference }], improvements: ['I1'] });
  assert.match(accepted.next, /improvements are optional/);
  assert.equal(d({ verdicts: { 'AC-1': 'pass', 'AC-2': 'unknown' } }).decision, 'accept', 'optional criteria do not block');
  // Fail closed.
  assert.equal(d({ findings: [{ id: 'L2', class: 'accepted-limitation' }] }).decision, 'correct');
  assert.equal(d({ findings: [{ id: 'L3', class: 'accepted-limitation', category: 'security', acceptance: owner }] }).blocking[0].reason.includes('cannot waive'), true);
  assert.equal(d({ findings: [{ id: 'L4', class: 'accepted-limitation', criterion: 'AC-1', acceptance: owner }] }).decision, 'correct');
  assert.equal(d({ findings: [{ id: 'U', class: 'nice-to-have' }] }).blocking[0].reason, 'unclassified finding treated as blocking');
  assert.equal(d({ verdicts: {} }).unmetCriteria[0].verdict, 'unknown');
  assert.equal(d({ findings: [{ id: 'B', class: 'blocking' }], correction: { used: 1, max: 1 } }).decision, 'blocked', 'no endless correction loop');
  assert.equal(d({ gates: [gates[0]] }).decision, 'awaiting-gates');
  assert.equal(d({ gates: [gates[0], { ...gates[1], candidate: 'c1' }] }).decision, 'awaiting-gates', 'verdicts on another candidate are ignored');
  assert.equal(d({ gates: [gates[0], { ...gates[1], verdict: 'blocked' }] }).decision, 'correct');
  // Correction-cycle regressions: a refusal decides at once, both gates are always required, no candidate matches nothing.
  assert.equal(d({ gates: [{ ...gates[1], verdict: 'blocked' }] }).decision, 'correct', 'refusal is not hidden behind awaiting-gates');
  assert.equal(d({ gates: [], requiredGates: [] }).decision, 'awaiting-gates', 'requiredGates cannot drop validator/reviewer');
  assert.deepEqual(d({ requiredGates: ['security'] }).gates.map(g => g.role), ['validator', 'reviewer', 'security']);
  assert.equal(d({ candidate: undefined, gates: gates.map(({ candidate, ...g }) => g) }).decision, 'awaiting-gates');
  assert.throws(() => validateManifest({ kind: 'aee.verification.manifest', version: 1, criteria: [{ id: 'A', class: 'mandatory' }], evidence: [], acceptance: { findings: 'x' } }), /acceptance/);
});

test('CLI: evidence plan, gate view without peer verdicts, fail-closed usage errors', async t => {
  const r = repo(t);
  const file = path.join(r.dir, '.aee', 'manifest.json');
  mkdirSync(path.dirname(file));
  const acceptance = { verdicts: { 'AC-A': 'pass' }, gates: [{ role: 'validator', verdict: 'pass', candidate: 'cand-2' }], findings: [{ id: 'F', class: 'blocking', summary: 'principal finding text' }], correction: { used: 0, max: 1 } };
  writeFileSync(file, JSON.stringify(manifest(r, { acceptance })));
  const bytes = readFileSync(file);
  const full = await aee(['evidence', 'plan', '--file', file, '--json'], r.dir);
  assert.equal(full.code, 0, full.stderr);
  const data = JSON.parse(full.stdout).data;
  assert.equal(data.kind, 'aee.verification.plan');
  assert.equal(data.acceptance.decision, 'correct');
  const gate = await aee(['evidence', 'plan', '--file', file, '--gate-view', '--json'], r.dir);
  assert.equal(gate.code, 0, gate.stderr);
  assert(!gate.stdout.includes('principal finding text') && !('acceptance' in JSON.parse(gate.stdout).data));
  assert.equal(JSON.parse(gate.stdout).data.gateView, true);
  const human = await aee(['evidence', 'plan', '--file', file], r.dir);
  assert.match(human.stdout, /reused: 3 {2}invalidated: 1/);
  assert.match(human.stdout, /avoided \(planned\): 3/);
  assert.deepEqual(readFileSync(file), bytes, 'manifest preserved');
  assert.equal((await aee(['evidence', 'plan', '--json'], r.dir)).code, 2);
  writeFileSync(file, JSON.stringify({ kind: 'aee.verification.manifest', version: 2, criteria: [], evidence: [] }));
  assert.equal((await aee(['evidence', 'plan', '--file', file, '--json'], r.dir)).code, 2);
  symlinkSync(file, path.join(r.dir, 'link.json'));
  assert.equal((await aee(['evidence', 'plan', '--file', 'link.json', '--json'], r.dir)).code, 2, 'symbolic link refused');
});

test('correction regressions: subdirectory root and non-ASCII names never hide a change', async t => {
  const r = repo(t);
  mkdirSync(path.join(r.dir, 'sub', 'src'), { recursive: true });
  writeFileSync(path.join(r.dir, 'sub', 'src', 'a.txt'), '0\n');
  writeFileSync(path.join(r.dir, 'sub', '\u00e9.txt'), '0\n');
  writeFileSync(path.join(r.dir, ' lead.txt'), '0\n');
  git(r.dir, 'add', '-A');
  git(r.dir, 'commit', '-qm', 'c1');
  const c1 = git(r.dir, 'rev-parse', 'HEAD');
  writeFileSync(path.join(r.dir, 'sub', 'src', 'a.txt'), '1\n');
  writeFileSync(path.join(r.dir, 'sub', '\u00e9.txt'), '1\n');
  writeFileSync(path.join(r.dir, ' lead.txt'), '1\n');
  const watch = (id, paths) => ({ id, kind: 'test', covers: [], result: 'pass', watch: { since: c1, paths } });
  const m = { kind: 'aee.verification.manifest', version: 1, criteria: [], evidence: [watch('src', ['src']), watch('accent', ['\u00e9.txt'])] };
  const sub = await plan(path.join(r.dir, 'sub'), m, { now: NOW });
  assert.deepEqual(sub.evidence.map(e => e.status), ['affected', 'affected'], 'paths are relative to the root it runs from');
  const top = await plan(r.dir, { ...m, evidence: [watch('lead', [' lead.txt']), watch('nested', ['sub/\u00e9.txt'])] }, { now: NOW });
  assert.deepEqual(top.evidence.map(e => e.status), ['affected', 'affected'], 'names are neither quoted nor trimmed');
});

test('correction regression: the gate view carries no recorded verdict or result', () => {
  const ctx = { files: new Map([['x', sha('x')]]), changes: new Map(), environment: ENV, now: NOW };
  const m = { kind: 'aee.verification.manifest', version: 1, criteria: [{ id: 'AC', class: 'mandatory' }], evidence: [
    { id: 'prev-review', kind: 'review', covers: ['AC'], result: 'fail', inputs: [{ path: 'x', sha256: sha('x') }] },
    { id: 'reviewer', kind: 'gate', activity: 'independent Reviewer', covers: [], result: 'blocked', inputs: [{ path: 'x', sha256: sha('x') }] }],
    executed: [{ activity: 'independent Reviewer', result: 'blocked', durationMs: 5 }] };
  const gate = JSON.stringify(planVerification(m, ctx, { gateView: true }));
  for (const leak of ['fail', 'blocked']) assert(!gate.includes(leak), leak);
  assert.match(gate, /review evidence is not reused in a gate view/);
  // Status must not reveal the prior review outcome either: pass and fail look identical in the gate view.
  const statusOf = result => planVerification({ ...m, evidence: [{ ...m.evidence[0], result }], executed: [] }, ctx, { gateView: true });
  const strip = p => JSON.stringify({ e: p.evidence.map(({ status, affected }) => ({ status, affected })), c: p.criteria, a: p.activities });
  assert.equal(strip(statusOf('pass')), strip(statusOf('fail')));
  assert.equal(statusOf('pass').evidence[0].status, 'affected');
  const full = planVerification(m, ctx);
  assert.equal(full.execution.executed[0].result, 'blocked');
  assert.equal(full.measurement.mandatory, 1);
  assert.equal(full.measurement.reused, 0, 'a mandatory control is never counted as reused');
});

test('successor regression: non-canonical scopes are malformed (unknown), never silently reusable', () => {
  const ctx = { files: new Map([['src/a.js', sha('a')]]), changes: new Map([['a'.repeat(40), { changed: ['src/a.js', 'lib/b.js'], present: ['src/a.js', 'lib/b.js', 'docs/x.md'], concealed: [] }]]), environment: ENV, now: NOW, risks: [] };
  const item = paths => ({ id: 'w', kind: 'test', covers: [], result: 'pass', watch: { since: 'a'.repeat(40), paths } });
  for (const bad of ['.', './src', 'src//', 'src\\', 'src/*', 'src/a?.js', '[s]rc', '/src', 'src/./a.js', 'src/../lib'])
    assert.equal(classifyEvidence(item([bad]), ctx).status, 'unknown', bad);
  for (const good of ['src', 'src/', 'src/a.js']) assert.equal(classifyEvidence(item([good]), ctx).status, 'affected', good);
  assert.equal(classifyEvidence(item(['docs/']), ctx).status, 'reusable');
  assert.throws(() => validateManifest({ kind: 'aee.verification.manifest', version: 1, criteria: [], evidence: [], risks: [{ id: 'R', reason: 'x', paths: ['./src'] }] }), /risks/);
});

test('successor regression: a later pass never replaces a refusal; unassessed criteria are awaited', () => {
  const criteria = [{ id: 'AC-1', class: 'mandatory' }];
  const pass = role => ({ role, verdict: 'pass', candidate: 'c' });
  const d = x => acceptanceDecision({ criteria, candidate: 'c', correction: { used: 0, max: 1 }, ...x });
  assert.equal(d({ verdicts: { 'AC-1': 'pass' }, gates: [{ ...pass('validator'), verdict: 'blocked' }, pass('validator'), pass('reviewer')] }).decision, 'correct');
  assert.equal(d({}).decision, 'awaiting-gates', 'no gate yet: not a correction');
  assert.equal(d({ verdicts: { 'AC-1': 'fail' } }).decision, 'correct', 'an explicit failure is a defect at once');
  assert.equal(d({ gates: [pass('validator'), pass('reviewer')] }).decision, 'correct', 'gates done, criterion still unassessed: unmet');
});

// INT-09G.3.6 hardening regressions.
test('G.3.6: a watched path that exists neither at since nor now is unknown, never reusable', async t => {
  const r = repo(t);
  const watch = (id, paths) => ({ id, kind: 'test', covers: [], result: 'pass', watch: { since: r.c0, paths } });
  const m = { kind: 'aee.verification.manifest', version: 1, criteria: [], evidence: [
    watch('typo', ['Lib/']), watch('file-as-dir', ['lib/a.js/']), watch('gone', ['nowhere/x.js']), watch('ok', ['docs/']), watch('new-file', ['lib/new.js'])] };
  const a = await plan(r.dir, m, { now: NOW });
  const by = Object.fromEntries(a.evidence.map(e => [e.id, e]));
  for (const id of ['typo', 'file-as-dir', 'gone']) {
    assert.equal(by[id].status, 'unknown', id);
    assert.match(by[id].unknown.join(), /watch scope matches no path/);
  }
  assert.equal(by.ok.status, 'reusable', 'existing unchanged scope stays reusable');
  assert.equal(by['new-file'].status, 'affected', 'a path created after since exists now');
  rmSync(path.join(r.dir, 'docs', 'guide.md'));
  assert.equal((await plan(r.dir, m, { now: NOW })).evidence.find(e => e.id === 'ok').status, 'affected', 'a deleted path existed at since: changed, not missing');
});

test('G.3.6: skip-worktree and assume-unchanged flags under a watched scope give unknown', async t => {
  const r = repo(t);
  const m = { kind: 'aee.verification.manifest', version: 1, criteria: [], evidence: [
    { id: 'a', kind: 'test', covers: [], result: 'pass', watch: { since: r.c0, paths: ['lib/a.js'] } },
    { id: 'docs', kind: 'test', covers: [], result: 'pass', watch: { since: r.c0, paths: ['docs/'] } }] };
  for (const flag of ['--assume-unchanged', '--skip-worktree']) {
    git(r.dir, 'update-index', flag, 'lib/a.js');
    writeFileSync(path.join(r.dir, 'lib/a.js'), `export const a = '${flag}';\n`);
    const a = await plan(r.dir, m, { now: NOW });
    assert.equal(a.evidence[0].status, 'unknown', flag);
    assert.match(a.evidence[0].unknown.join(), /index flags may conceal changes: lib\/a\.js/);
    assert.equal(a.evidence[1].status, 'reusable', 'unrelated scopes are not affected by the flag');
    git(r.dir, 'update-index', flag.replace('--', '--no-'), 'lib/a.js');
    assert.equal((await plan(r.dir, m, { now: NOW })).evidence[0].status, 'affected', 'flag cleared: the change is visible');
    writeFileSync(path.join(r.dir, 'lib/a.js'), r.files['lib/a.js']);
  }
});

test('G.3.6: only a validated full commit id reaches Git as since', () => {
  const base = { kind: 'aee.verification.manifest', version: 1, criteria: [], evidence: [] };
  const item = since => ({ id: `w${since.length}`, kind: 'test', covers: [], result: 'pass', watch: { since, paths: ['src'] } });
  const bad = ['HEAD~1', '--output=/tmp/x', '-p', 'main', 'a'.repeat(39), `${'a'.repeat(40)} --all`, 'A'.repeat(40)];
  const obs = requiredObservations({ ...base, evidence: [...bad.map(item), item('b'.repeat(40))] });
  assert.deepEqual(obs.since, ['b'.repeat(40)]);
  const ctx = { files: new Map(), changes: new Map(), environment: ENV, now: NOW, risks: [] };
  for (const since of bad) assert.match(classifyEvidence(item(since), ctx).unknown.join(), /malformed: invalid watch/, since);
});

test('G.3.6: mandatory activities never appear reusable or avoidable', () => {
  const ctx = { files: new Map([['x', sha('x')]]), changes: new Map(), environment: ENV, now: NOW, risks: [] };
  const pin = [{ path: 'x', sha256: sha('x') }];
  const p = planVerification({ kind: 'aee.verification.manifest', version: 1, criteria: [], evidence: ['structural', 'security', 'gate'].map(kind =>
    ({ id: kind, kind, activity: kind, covers: [], result: 'pass', inputs: pin })) }, ctx);
  assert.deepEqual(p.evidence.map(e => [e.status, e.applicability]), [['mandatory', 'reusable'], ['mandatory', 'reusable'], ['mandatory', 'reusable']]);
  assert.deepEqual(p.activities.avoided, []);
  assert.deepEqual(p.activities.required.map(a => a.activity), ['gate', 'security', 'structural']);
  assert.equal(p.measurement.reused, 0);
  assert.equal(p.measurement.mandatory, 3);
});


test('G3 input hashing binds binary bytes and refuses symbolic-link parents', async t => {
  const r = repo(t);
  const file = 'lib/binary.bin';
  const first = Buffer.from([0xff, 0x00, 0xfe]);
  writeFileSync(path.join(r.dir, file), first);
  const m = manifest(r, { evidence: [{ id: 'binary', kind: 'test', covers: ['AC-A'], result: 'pass', inputs: [{ path: file, sha256: sha(first) }] }] });
  assert.equal((await plan(r.dir, m)).evidence[0].status, 'reusable');
  writeFileSync(path.join(r.dir, file), Buffer.from([0xfe, 0x00, 0xff]));
  assert.equal((await plan(r.dir, m)).evidence[0].status, 'affected', 'different invalid UTF-8 bytes must not hash alike');
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-g3-outside-')));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(path.join(outside, 'proof.bin'), first);
  symlinkSync(outside, path.join(r.dir, 'linked-parent'));
  m.evidence[0].inputs[0].path = 'linked-parent/proof.bin';
  assert.equal((await plan(r.dir, m)).evidence[0].status, 'unknown', 'parent symlinks never authorize external input reuse');
});


test('G3 raw reader completes short reads and refuses input drift before reuse', async t => {
  const r = repo(t), file = path.join(r.dir, 'proof.bin'), bytes = Buffer.from([255, 0, 254, 1]);
  writeFileSync(file, bytes);
  const m = manifest(r, { evidence: [{ id: 'proof', kind: 'test', covers: ['AC-A'], result: 'pass', inputs: [{ path: 'proof.bin', sha256: sha(bytes) }] }] });
  const probe = await open(file, 'r'), proto = Object.getPrototypeOf(probe), original = proto.read;
  await probe.close();
  let calls = 0;
  t.mock.method(proto, 'read', function(buffer, offset, length, position) {
    calls++;
    return original.call(this, buffer, offset, Math.min(1, length), position);
  });
  assert.equal((await plan(r.dir, m)).evidence[0].status, 'reusable');
  assert.ok(calls >= bytes.length + 1);
  t.mock.restoreAll();
  let mutated = false;
  t.mock.method(proto, 'read', async function(...args) {
    const result = await original.apply(this, args);
    if (!mutated) { mutated = true; writeFileSync(file, Buffer.from([255, 0, 254, 2])); }
    return result;
  });
  assert.equal((await plan(r.dir, m)).evidence[0].status, 'unknown');
});
