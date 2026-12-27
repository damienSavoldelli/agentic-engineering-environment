// INT-09D3: evidence discovery, integrity, applicability and selective requalification over synthetic
// records and a synthetic Git repository. Nothing is executed beyond read-only git queries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';
import { HANDLERS } from '../cli/handlers.mjs';
import { canonical } from '../core/evidence-provenance.mjs';
import { begin, close } from '../orchestration/native/mission.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = text => createHash('sha256').update(text).digest('hex');
const oneJson = out => { const lines = out.trim().split('\n'); assert.equal(lines.length, 1, out); return JSON.parse(lines[0]); };
const REGISTRY = loadRegistry({ handlers: HANDLERS });

async function aee(argv, cwd) {
  let stdout = '', stderr = '';
  const code = await runCli(argv, { registry: REGISTRY, handlers: HANDLERS, env: {}, cwd,
    io: { stdout: s => { stdout += s; }, stderr: s => { stderr += s; }, stdinIsTTY: false, stderrIsTTY: false } });
  return { code, stdout, stderr };
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=synthetic', '-c', 'user.email=synthetic@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();

// Synthetic repository: two tracked sources, an unrelated file and curated provenance records.
function repo() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'aee-d3-')));
  git(dir, 'init', '-q');
  const A0 = 'export const a = 0;\n', A1 = 'export const a = 1;\n', B0 = 'export const b = 0;\n';
  writeFileSync(path.join(dir, 'a.js'), A1);
  writeFileSync(path.join(dir, 'b.js'), 'export const b = 1;\n');
  writeFileSync(path.join(dir, 'unrelated.txt'), 'x\n');
  writeFileSync(path.join(dir, '.gitignore'), '.aee/\n'); // as in real repositories: private mission state ignored
  mkdirSync(path.join(dir, 'qualification'));
  const rec = (name, value) => writeFileSync(path.join(dir, 'qualification', `${name}-provenance.json`), JSON.stringify(value));
  rec('old', { mission: 'OLD', baseline: 'b0', scope: 'first version of a', targets: [{ path: 'a.js', sha256: sha(A0) }] });
  rec('cur', { mission: 'CUR', baseline: 'b1', scope: 'current a; synthetic token=SYNTH-SECRET-VALUE', targets: [{ path: 'a.js', previousSha256: sha(A0), sha256: sha(A1) }] });
  rec('bee', { mission: 'BEE', baseline: 'b1', scope: 'b at an older version', targets: [{ path: 'b.js', sha256: sha(B0) }] });
  rec('gone', { mission: 'GONE', baseline: 'b1', scope: 'missing target', targets: [{ path: 'deleted.js', sha256: sha('x') }] });
  rec('bad', { mission: 'BAD', targets: [{ path: '../escape.js', sha256: sha('x') }] });
  writeFileSync(path.join(dir, 'qualification', 'cur.md'), '# report body that must never be loaded into output\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'c1');
  return { dir, c1: git(dir, 'rev-parse', 'HEAD'), A1 };
}

// Closed mission record with a fingerprint computed exactly as the native lifecycle does.
function missionRecord(dir, name, { candidate, status = 'closed', gates, bindingCommit = candidate, journalOnly = [] }) {
  const m = path.join(dir, '.aee', 'missions', name);
  mkdirSync(m, { recursive: true });
  writeFileSync(path.join(m, 'mission.json'), JSON.stringify({ version: 1, task: name.toUpperCase() }));
  writeFileSync(path.join(m, 'candidates.jsonl'), gates.map(g => g.candidate).filter((c, i, a) => a.indexOf(c) === i)
    .map(c => JSON.stringify({ type: 'candidate', candidate: c, structural: { status: 'pass' }, circular: [], exclude: [`.aee/missions/${name}`], provenance: { binding: { kind: 'commit', commit: c === candidate ? bindingCommit : c } } })).join('\n') + '\n');
  writeFileSync(path.join(m, 'gates.jsonl'), [...gates, ...journalOnly].map(g => JSON.stringify({ type: 'gate', ...g })).join('\n') + '\n');
  const body = { version: 1, task: name.toUpperCase(), status, reasons: [], candidate, gates: gates.filter(g => g.candidate === candidate).map(({ role, verdict }) => ({ role, verdict })), budget: { correctionsUsed: 1 } };
  writeFileSync(path.join(m, 'closure.json'), JSON.stringify({ ...body, fingerprint: sha(canonical(body)), closedAt: new Date().toISOString(), next: 'stop' }));
  return m;
}

function tree(dir) {
  const out = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.name === '.git') continue; const p = path.join(d, e.name); out.push(`${p}:${statSync(p).mtimeMs}`); if (e.isDirectory()) walk(p); } };
  walk(dir);
  return out.sort();
}

test('D3.1 discovery and inspection: identity, origin, scope and references without report bodies', async () => {
  const { dir } = repo();
  try {
    const list = oneJson((await aee(['--json', 'evidence', 'list'], dir)).stdout).data.records;
    assert.deepEqual(list.map(r => r.id), ['bad', 'bee', 'cur', 'gone', 'old']);
    assert.equal(list.find(r => r.id === 'bad').state, 'malformed');
    const show = oneJson((await aee(['--json', 'evidence', 'show', 'cur'], dir)).stdout);
    assert.deepEqual([show.data.mission, show.data.baseline, show.data.targets, show.data.report.path, show.data.report.state], ['CUR', 'b1', ['a.js'], 'qualification/cur.md', 'present']);
    assert.doesNotMatch(JSON.stringify(show), /report body|SYNTH-SECRET-VALUE/); // no report body; redaction applies
    assert.equal((await aee(['evidence', 'show', '../etc'], dir)).code, 2);
    assert.equal((await aee(['evidence', 'show', 'mission:../x'], dir)).code, 2);
    assert.equal((await aee(['evidence', 'show', 'nope'], dir)).code, 5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3.2/D3.3 representative scenario: unaffected evidence reused, affected evidence requalified', async () => {
  const { dir } = repo();
  try {
    const before = tree(dir);
    let v = oneJson((await aee(['--json', 'evidence', 'verify'], dir)).stdout).data;
    const app = id => v.records.find(r => r.id === id).applicability;
    assert.deepEqual([app('cur'), app('old'), app('bee'), app('gone'), app('bad')], ['applicable', 'superseded', 'invalidated', 'missing-target', 'unknown']);
    assert.equal(v.records.find(r => r.id === 'old').targets[0].supersededBy, 'cur'); // chain preserved, not rewritten
    assert.deepEqual(v.requalification.reusable, ['cur']);
    assert.deepEqual(v.requalification.affected, [{ id: 'bee', paths: ['b.js'] }]);
    assert.equal(v.mandatory.length, 2); // reuse never replaces mandatory gates
    assert.deepEqual(tree(dir), before); // read-only
    // An unrelated change does not invalidate; a relevant change does.
    writeFileSync(path.join(dir, 'unrelated.txt'), 'changed\n');
    v = oneJson((await aee(['--json', 'evidence', 'verify', 'cur'], dir)).stdout).data;
    assert.equal(v.records[0].applicability, 'applicable');
    writeFileSync(path.join(dir, 'a.js'), 'export const a = 2;\n');
    v = oneJson((await aee(['--json', 'evidence', 'verify'], dir)).stdout).data;
    assert.deepEqual(v.requalification.affected.map(a => a.id).sort(), ['bee', 'cur']);
    assert.deepEqual(v.requalification.reusable, []);
    // A symlinked target is not followed: applicability unknown.
    rmSync(path.join(dir, 'a.js'));
    symlinkSync(path.join(dir, 'b.js'), path.join(dir, 'a.js'));
    v = oneJson((await aee(['--json', 'evidence', 'verify', 'cur'], dir)).stdout).data;
    assert.equal(v.records[0].applicability, 'unknown');
    const human = await aee(['evidence', 'verify'], dir);
    assert.match(human.stdout, /^reusable: 0 .*affected: 1 .*unresolved: 3/); // a.js not followed: cur and old unknown
    assert.match(human.stdout, /mandatory: Independent Validator and Reviewer/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3.2/D3.4 mission evidence: fingerprint, candidate identity, historical verdicts and integrity failure', async () => {
  const { dir, c1 } = repo();
  try {
    missionRecord(dir, 'm1', { candidate: c1, gates: [{ role: 'reviewer', verdict: 'blocked', candidate: 'c0-original' }, { role: 'validator', verdict: 'pass', candidate: c1 }, { role: 'reviewer', verdict: 'pass', candidate: c1 }] });
    let r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:m1'], dir)).stdout).data.records[0];
    assert.deepEqual([r.integrity.closure, r.integrity.binding, r.applicability], ['established', 'commit', 'applicable']);
    assert.deepEqual(r.gates.map(g => g.scope), ['superseded-candidate', 'final-candidate', 'final-candidate']); // history kept
    const show = oneJson((await aee(['--json', 'evidence', 'show', 'mission:m1'], dir)).stdout).data;
    assert.deepEqual(show.relationships, { crossMission: 'not recorded (GOV-03 deferred)' });
    // Same content under a new commit identity → content-identical; a relevant change → requalify with the delta.
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'identity only');
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:m1'], dir)).stdout).data.records[0];
    assert.equal(r.applicability, 'content-identical');
    writeFileSync(path.join(dir, 'b.js'), 'export const b = 9;\n');
    git(dir, 'commit', '-qam', 'c2');
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:m1'], dir)).stdout).data.records[0];
    assert.deepEqual([r.applicability, r.delta.paths], ['requalify', ['b.js']]);
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:m1', '--candidate', c1], dir)).stdout).data.records[0];
    assert.equal(r.applicability, 'applicable'); // explicit candidate identity
    // Blocked mission: historical only. Non-commit candidate: unknown. Tampered closure: conflict (exit 4).
    missionRecord(dir, 'm2', { candidate: c1, status: 'blocked', gates: [{ role: 'reviewer', verdict: 'blocked', candidate: c1 }] });
    missionRecord(dir, 'm3', { candidate: 'not-a-commit', gates: [{ role: 'validator', verdict: 'pass', candidate: 'not-a-commit' }] });
    const all = oneJson((await aee(['--json', 'evidence', 'verify'], dir)).stdout).data;
    assert.ok(all.requalification.historicalOnly.includes('mission:m2'));
    assert.ok(all.requalification.unresolved.includes('mission:m3'));
    const closureFile = path.join(dir, '.aee', 'missions', 'm1', 'closure.json');
    const tampered = JSON.parse(readFileSync(closureFile, 'utf8'));
    tampered.status = 'closed'; tampered.gates = [{ role: 'reviewer', verdict: 'pass' }, { role: 'validator', verdict: 'pass' }, { role: 'x', verdict: 'pass' }];
    writeFileSync(closureFile, JSON.stringify(tampered));
    const bad = await aee(['--json', 'evidence', 'verify', 'mission:m1'], dir);
    assert.equal(bad.code, 4);
    assert.equal(oneJson(bad.stdout).data.records[0].integrity.closure, 'mismatch');
    const prov = oneJson((await aee(['--json', 'evidence', 'provenance', 'mission:m2'], dir)).stdout).data;
    assert.equal(prov.chain[0].role, 'original');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3 correction: symbolic candidates, attested verdicts, ids, candidate refs and working tree', async () => {
  const { dir, c1 } = repo();
  try {
    // Closure recorded the symbolic name HEAD; the freeze bound commit c1. A later commit must not reuse it.
    missionRecord(dir, 'sym', { candidate: 'HEAD', bindingCommit: c1, gates: [{ role: 'validator', verdict: 'pass', candidate: 'HEAD' }, { role: 'reviewer', verdict: 'pass', candidate: 'HEAD' }] });
    let r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:sym'], dir)).stdout).data.records[0];
    assert.deepEqual([r.applicability, r.closure.commit, r.workingTree.state], ['applicable', c1, 'clean']); // HEAD still at c1
    writeFileSync(path.join(dir, 'b.js'), 'export const b = 5;\n');
    git(dir, 'commit', '-qam', 'c2');
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:sym'], dir)).stdout).data.records[0];
    assert.deepEqual([r.applicability, r.delta.from, r.recordedName.drift], ['requalify', c1, true]);
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:sym', '--candidate', c1], dir)).stdout).data.records[0];
    assert.equal(r.applicability, 'applicable'); // the gated commit itself
    writeFileSync(path.join(dir, 'b.js'), 'dirty\n');
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:sym'], dir)).stdout).data.records[0];
    assert.equal(r.workingTree.state, 'dirty');
    // A journal row not attested by the fingerprinted closure makes applicability unknown.
    const c2 = git(dir, 'rev-parse', 'HEAD');
    missionRecord(dir, 'appended', { candidate: c2, gates: [{ role: 'validator', verdict: 'pass', candidate: c2 }], journalOnly: [{ role: 'reviewer', verdict: 'fail', candidate: c2 }] });
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:appended', '--candidate', c2], dir)).stdout).data.records[0];
    assert.deepEqual([r.applicability, r.gateRecordDisagreement, r.verdicts], ['unknown', true, [{ role: 'validator', verdict: 'pass' }]]);
    // Invalid id → 2; hostile candidate ref → 2; symlinked mission directory reported, not followed.
    assert.equal((await aee(['--json', 'evidence', 'verify', '../x'], dir)).code, 2);
    assert.equal((await aee(['--json', 'evidence', 'verify', 'mission:sym', '--candidate', '--output=/tmp/x'], dir)).code, 2);
    symlinkSync(path.join(dir, '.aee', 'missions', 'sym'), path.join(dir, '.aee', 'missions', 'link'));
    const list = oneJson((await aee(['--json', 'evidence', 'list'], dir)).stdout).data.records;
    assert.equal(list.find(x => x.id === 'mission:link').state, 'symlink');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3-R1 working tree coverage: commit-only evidence never reported as reusable; fsmonitor never run', async t => {
  const { dir, c1 } = repo();
  try {
    missionRecord(dir, 'wt', { candidate: c1, gates: [{ role: 'validator', verdict: 'pass', candidate: c1 }, { role: 'reviewer', verdict: 'pass', candidate: c1 }] });
    const check = async () => {
      const all = oneJson((await aee(['--json', 'evidence', 'verify'], dir)).stdout).data;
      return { r: all.records.find(x => x.id === 'mission:wt'), q: all.requalification, cur: all.records.find(x => x.id === 'cur').applicability };
    };
    let { r, q, cur } = await check();
    assert.deepEqual([r.applicability, r.workingTree.state, q.reusable.includes('mission:wt'), cur], ['applicable', 'clean', true, 'applicable']);
    // Unstaged change to an unrelated tracked file: commit-only; curated content semantics unchanged.
    writeFileSync(path.join(dir, 'unrelated.txt'), 'edited\n');
    ({ r, q, cur } = await check());
    assert.deepEqual([r.applicability, r.workingTree.unstaged, r.workingTree.staged, q.reusable.includes('mission:wt'), q.commitOnly, cur],
      ['applicable-commit-only', true, false, false, ['mission:wt'], 'applicable']);
    const human = await aee(['evidence', 'verify'], dir);
    assert.match(human.stdout, /commit-only: 1 /);
    assert.match(human.stdout, /commit-only mission:wt: working tree changes not covered \(unstaged\)/);
    // Staged only.
    git(dir, 'add', 'unrelated.txt');
    ({ r } = await check());
    assert.deepEqual([r.applicability, r.workingTree.staged, r.workingTree.unstaged], ['applicable-commit-only', true, false]);
    git(dir, 'reset', '-q', 'HEAD', 'unrelated.txt');
    git(dir, 'checkout', '-q', '--', 'unrelated.txt');
    // Untracked file only.
    writeFileSync(path.join(dir, 'new.txt'), 'n\n');
    ({ r } = await check());
    assert.deepEqual([r.applicability, r.workingTree.untracked, r.workingTree.staged, r.workingTree.unstaged], ['applicable-commit-only', true, false, false]);
    rmSync(path.join(dir, 'new.txt'));
    ({ r } = await check());
    assert.equal(r.applicability, 'applicable');
    // Explicit commit candidate: commit-only question does not arise (no working tree inspected).
    writeFileSync(path.join(dir, 'new.txt'), 'n\n');
    r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:wt', '--candidate', c1], dir)).stdout).data.records[0];
    assert.deepEqual([r.applicability, r.workingTree], ['applicable', undefined]);
    rmSync(path.join(dir, 'new.txt'));
    // Inconclusive inspection (unreadable index) is unknown, never clean.
    const index = path.join(dir, '.git', 'index');
    const saved = readFileSync(index);
    writeFileSync(index, 'not an index');
    try {
      ({ r, q } = await check());
      assert.deepEqual([r.applicability, r.workingTree.state, q.reusable.includes('mission:wt')], ['applicable-commit-only', 'unknown', false]);
      assert.match((await aee(['evidence', 'verify'], dir)).stdout, /commit-only mission:wt: working tree state unknown/);
    } finally { writeFileSync(index, saved); }
    // A configured fsmonitor command (harmless synthetic script writing a marker) is never executed by inspection.
    const marker = path.join(dir, '..', `${path.basename(dir)}-fsmonitor-ran`);
    const hook = path.join(dir, '.git', 'fsmonitor-synthetic.sh');
    writeFileSync(hook, `#!/bin/sh\necho ran > ${JSON.stringify(marker)}\nexit 1\n`, { mode: 0o755 });
    git(dir, 'config', 'core.fsmonitor', hook);
    try {
      writeFileSync(path.join(dir, 'unrelated.txt'), 'edited again\n');
      await check();
      await aee(['--json', 'evidence', 'verify', 'mission:wt'], dir);
      await aee(['--json', 'evidence', 'list'], dir);
      assert.ok(!existsSync(marker), 'fsmonitor command executed during evidence inspection');
      // Control: the same fixture is executed by an ordinary git invocation without the override.
      try { execFileSync('git', ['diff-files', '--quiet'], { cwd: dir, stdio: 'ignore' }); } catch {}
      if (existsSync(marker)) t.diagnostic('control: plain git ran the synthetic fsmonitor; inspection did not');
      else t.diagnostic('control: this git version did not invoke fsmonitor for diff-files; absence check still holds');
    } finally {
      rmSync(marker, { force: true });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3.4 native closure parity and provenance chains', async () => {
  const { dir } = repo();
  try {
    // A real closure produced by the native lifecycle verifies with the shared canonical form.
    const reader = path.join(dir, 'reader.mjs');
    const snap = path.join(dir, 'snap.json');
    writeFileSync(reader, "import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[2], 'utf8'));\n");
    const now = Date.now();
    writeFileSync(snap, JSON.stringify({ provider: 'claude', source: 'native', capturedAt: new Date(now).toISOString(), windows: { fiveHour: { usedPercent: 10, resetsAt: new Date(now + 3600000).toISOString() } } }));
    const policy = { deadline: new Date(now + 3600000).toISOString(), timeReserveMs: { correction: 0, validation: 0, closure: 0 }, maxSnapshotAgeMs: 600000, correction: { maxCycles: 1 },
      windows: { fiveHour: { ceiling: 10, reserve: { correction: 2, validation: 2, closure: 1 } } } };
    const mdir = path.join(dir, '.aee', 'missions', 'native');
    await begin(mdir, { policy, snapshotCommand: [process.execPath, reader, snap] }, { task: 'NATIVE', now });
    await close(mdir, { candidate: 'c1', snapshot: null, now });
    const r = oneJson((await aee(['--json', 'evidence', 'verify', 'mission:native'], dir)).stdout).data.records[0];
    assert.equal(r.integrity.closure, 'established');
    assert.equal(r.applicability, 'not-applicable'); // not closed successfully: historical only
    const chain = oneJson((await aee(['--json', 'evidence', 'provenance', 'cur'], dir)).stdout).data.chains[0];
    assert.deepEqual(chain.chain.map(l => [l.record, l.current]), [['old', false], ['cur', true]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3 boundaries: read-only service, only git queries, registry availability', () => {
  const text = readFileSync(path.join(ROOT, 'services/evidence/index.mjs'), 'utf8');
  assert.doesNotMatch(text, /\b(writeFile|appendFile|mkdir|unlink|rename|rm|spawn|fetch)\(|(?<!\.)\bexec\(|node:http|node:net|process\.(stdout|stderr|exit)/);
  assert.deepEqual([...text.matchAll(/run\('([^']+)'/g)].map(m => m[1]), ['git']);
  for (const id of ['evidence.list', 'evidence.show', 'evidence.verify', 'evidence.provenance']) assert.equal(REGISTRY.index.get(id).availability, 'implemented');
  assert.equal(REGISTRY.index.get('evidence.verify').effect, 'read');
});
