#!/usr/bin/env node
// INT-09Z-Z33b: technical evidence bound to a frozen commit candidate, for the gate-view verification plan
// (INT-09G.3 `planVerification`). It records the author's full-suite run (kind test, candidate scope, observable
// environment, duration, the run log hashed as an input) and the author's mandatory structural check result (kind
// structural: always required again, never reusable). It reuses technical evidence only: gate verdicts are never
// recorded or reused, and both gates stay mandatory.
// Usage: node scripts/freeze-evidence.mjs --candidate SHA --suite-log FILE --suite-exit CODE --duration-ms N
//          --check-exit CODE --out DIR
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync, constants, lstatSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_KIND, MANIFEST_VERSION, planVerification } from '../core/verification-plan.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const SUITE = 'full test suite (node --test tests/*.test.mjs, isolated AEE_STATE_DIR)';

/** Every top-level entry of the candidate tree: any change anywhere in the tracked tree invalidates the evidence. */
export function watchedPaths(root, candidate) {
  const rows = execFileSync('git', ['-c', 'core.fsmonitor=false', 'ls-tree', '-z', candidate], { cwd: root, encoding: 'utf8' });
  return rows.split('\0').filter(Boolean).map(row => {
    const tab = row.indexOf('\t'), name = row.slice(tab + 1), type = row.slice(0, tab).split(' ')[1];
    return type === 'tree' ? `${name}/` : name;
  });
}

/** Pure manifest construction (no I/O). */
export function freezeManifest({ candidate, suite, check, environment, watch }) {
  const passed = suite.exitCode === 0 && /^# fail 0$/m.test(suite.log) && /^# pass [1-9]\d*$/m.test(suite.log);
  const scope = { since: candidate, paths: [...watch], all: true };
  return {
    kind: MANIFEST_KIND, version: MANIFEST_VERSION, candidate,
    criteria: [{ id: 'no-regression', class: 'mandatory' }],
    evidence: [
      { id: 'full-suite', kind: 'test', activity: SUITE, covers: ['no-regression'], result: passed ? 'pass' : 'fail', scope: 'candidate', candidate,
        environment, durationMs: suite.durationMs, inputs: [{ path: suite.logPath, sha256: sha(suite.log) }], watch: scope },
      // The author's structural check result as recorded; mandatory, so it is always required again from the gate.
      { id: 'structural', kind: 'structural', activity: 'python3 scripts/check-applicable.py', covers: ['no-regression'],
        result: check.exitCode === 0 ? 'pass' : 'fail', scope: 'candidate', candidate, watch: scope },
    ],
    executed: [{ activity: SUITE, result: passed ? 'pass' : 'fail', durationMs: suite.durationMs }],
  };
}

// Bounded raw inputs, including ignored run logs; refuse links in every component.
// This detects observed drift, not hostile same-user filesystem races.
function evidenceInput(root, relative) {
  let fd;
  try {
    if (!relative || path.isAbsolute(relative) || path.normalize(relative) !== relative || relative === '..' || relative.startsWith('../')) return 'unknown';
    let file = root;
    for (const part of relative.split(path.sep)) {
      file = path.join(file, part);
      if (lstatSync(file).isSymbolicLink()) return 'unknown';
    }
    const before = lstatSync(file, { bigint: true }), max = 8 * 1024 * 1024;
    if (!before.isFile() || before.size > BigInt(max)) return 'unknown';
    const signature = v => `${v.dev}:${v.ino}:${v.size}:${v.mtimeNs}:${v.ctimeNs}`;
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (signature(fstatSync(fd, { bigint: true })) !== signature(before)) return 'unknown';
    const bytes = Buffer.alloc(Number(before.size) + 1); let length = 0, count;
    while (length < bytes.length && (count = readSync(fd, bytes, length, bytes.length - length, length))) length += count;
    if (length !== Number(before.size) || signature(fstatSync(fd, { bigint: true })) !== signature(before) || signature(lstatSync(file, { bigint: true })) !== signature(before)) return 'unknown';
    return bytes.subarray(0, length);
  } catch (error) { return error.code === 'ENOENT' ? 'missing' : 'unknown'; }
  finally { if (fd !== undefined) closeSync(fd); }
}

/** Observations resolved from the repository (paths, change set since the candidate, environment). */
export function observe({ root, manifest, now = Date.now() }) {
  const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8' });
  const files = new Map();
  for (const e of manifest.evidence) for (const i of e.inputs ?? []) {
    const input = evidenceInput(root, i.path);
    files.set(i.path, Buffer.isBuffer(input) ? sha(input) : input);
  }
  const changes = new Map();
  for (const since of new Set(manifest.evidence.map(e => e.watch?.since).filter(Boolean))) {
    try {
      const split = text => text.split('\0').filter(Boolean);
      const changed = new Set(split(git('diff', '--cached', '--name-only', '--no-renames', '-z', since, '--')));
      for (const f of split(git('diff', '--name-only', '--no-renames', '-z', '--'))) changed.add(f);
      for (const f of split(git('ls-files', '--others', '--exclude-standard', '-z'))) changed.add(f);
      const present = [...new Set([...split(git('ls-tree', '-r', '--name-only', '-z', since)), ...split(git('ls-files', '-z'))])];
      const concealed = split(git('ls-files', '-v', '-z')).filter(l => /^[a-zS] /.test(l)).map(l => l.slice(2));
      changes.set(since, { changed: [...changed], present, concealed });
    } catch { changes.set(since, 'unknown'); }
  }
  return { files, changes, environment: { node: process.version, platform: process.platform, arch: process.arch }, now };
}

const integer = (value, name) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
  return n;
};

export function main(argv, { cwd = process.cwd() } = {}) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1];
  for (const k of ['candidate', 'suite-log', 'suite-exit', 'duration-ms', 'check-exit', 'out']) if (o[k] === undefined) throw new Error(`missing --${k}`);
  if (!/^[0-9a-f]{40}$/.test(o.candidate)) throw new Error('--candidate must be a full commit id');
  const root = realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim());
  const logPath = path.relative(root, path.resolve(realpathSync(cwd), o['suite-log']));
  if (logPath.startsWith('..') || path.isAbsolute(logPath)) throw new Error('--suite-log must be inside the repository (for example under .aee/)');
  const suiteInput = evidenceInput(root, logPath);
  if (!Buffer.isBuffer(suiteInput)) throw new Error('--suite-log must be a bounded regular input without links');
  const environment = { node: process.version, platform: process.platform, arch: process.arch };
  const manifest = freezeManifest({ candidate: o.candidate, environment, watch: watchedPaths(root, o.candidate),
    suite: { log: suiteInput.toString('utf8'), logPath, exitCode: integer(o['suite-exit'], 'suite-exit'), durationMs: integer(o['duration-ms'], 'duration-ms') },
    check: { exitCode: integer(o['check-exit'], 'check-exit') } });
  const plan = planVerification(manifest, observe({ root, manifest }), { gateView: true });
  const out = path.resolve(cwd, o.out);
  mkdirSync(out, { recursive: true });
  const write = (name, value) => { const text = `${JSON.stringify(value, null, 2)}\n`; writeFileSync(path.join(out, name), text, { mode: 0o600 }); return sha(text); };
  return { manifest: { path: path.join(out, 'freeze-evidence-manifest.json'), sha256: write('freeze-evidence-manifest.json', manifest) },
    plan: { path: path.join(out, 'verification-plan.json'), sha256: write('verification-plan.json', plan) },
    required: plan.activities.required.map(r => r.activity), avoided: plan.activities.avoided.map(a => a.activity) };
}

const invoked = (() => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (invoked) {
  try { process.stdout.write(`${JSON.stringify(main(process.argv.slice(2)), null, 2)}\n`); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 2; }
}
