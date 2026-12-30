#!/usr/bin/env node
// INT-09Z-Z33b: technical evidence bound to a frozen commit candidate, for the gate-view verification plan
// (INT-09G.3 `planVerification`). It records the author's full-suite run (kind test, candidate scope, observable
// environment, duration, the run log hashed as an input) and the mandatory structural check (never reusable).
// It reuses technical evidence only: gate verdicts are never recorded or reused, and both gates stay mandatory.
// Usage: node scripts/freeze-evidence.mjs --candidate SHA --suite-log FILE --suite-exit CODE --duration-ms N --out DIR
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { MANIFEST_KIND, MANIFEST_VERSION, planVerification } from '../core/verification-plan.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
// Top-level areas whose change after the freeze invalidates the suite evidence (any tracked source, tests or docs).
export const WATCHED = Object.freeze(['cli/', 'core/', 'orchestration/', 'services/', 'integrations/', 'scripts/', 'tests/', 'docs/', 'agents/', 'distribution/']);

/** Pure manifest construction (no I/O). */
export function freezeManifest({ candidate, suite, environment, root = '.' }) {
  void root;
  const passed = suite.exitCode === 0 && /^# fail 0$/m.test(suite.log) && /^# pass [1-9]\d*$/m.test(suite.log);
  return {
    kind: MANIFEST_KIND, version: MANIFEST_VERSION, candidate,
    criteria: [{ id: 'no-regression', class: 'mandatory' }],
    evidence: [
      { id: 'full-suite', kind: 'test', activity: 'full test suite (node --test tests/*.test.mjs, isolated AEE_STATE_DIR)', covers: ['no-regression'],
        result: passed ? 'pass' : 'fail', scope: 'candidate', candidate, environment, durationMs: suite.durationMs,
        inputs: [{ path: suite.logPath, sha256: sha(suite.log) }], watch: { since: candidate, paths: [...WATCHED] } },
      { id: 'structural', kind: 'structural', activity: 'python3 scripts/check-applicable.py', covers: ['no-regression'], result: 'pass',
        scope: 'candidate', candidate, watch: { since: candidate, paths: [...WATCHED] } },
    ],
    executed: [{ activity: 'full test suite (node --test tests/*.test.mjs, isolated AEE_STATE_DIR)', result: passed ? 'pass' : 'fail', durationMs: suite.durationMs }],
  };
}

/** Observations resolved from the repository (paths, change set since the candidate, environment). */
export function observe({ root, manifest, now = Date.now() }) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const files = new Map();
  for (const e of manifest.evidence) for (const i of e.inputs ?? []) {
    const file = path.join(root, i.path);
    files.set(i.path, existsSync(file) ? sha(readFileSync(file)) : 'missing');
  }
  const changes = new Map();
  for (const since of new Set(manifest.evidence.map(e => e.watch?.since).filter(Boolean))) {
    try {
      const changed = new Set(git('diff', '--name-only', since).split('\n').filter(Boolean));
      for (const f of git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean)) changed.add(f);
      const present = git('ls-files').split('\n').filter(Boolean);
      const concealed = git('ls-files', '-v').split('\n').filter(l => /^[a-zS]/.test(l)).map(l => l.slice(2));
      changes.set(since, { changed: [...changed], present, concealed });
    } catch { changes.set(since, 'unknown'); }
  }
  return { files, changes, environment: { node: process.version, platform: process.platform, arch: process.arch }, now };
}

function main(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1];
  for (const k of ['candidate', 'suite-log', 'suite-exit', 'duration-ms', 'out']) if (o[k] === undefined) throw new Error(`missing --${k}`);
  if (!/^[0-9a-f]{40}$/.test(o.candidate)) throw new Error('--candidate must be a full commit id');
  const root = process.cwd();
  const logPath = path.relative(root, path.resolve(o['suite-log']));
  if (logPath.startsWith('..') || path.isAbsolute(logPath)) throw new Error('--suite-log must be inside the repository (for example under .aee/)');
  const environment = { node: process.version, platform: process.platform, arch: process.arch };
  const manifest = freezeManifest({ candidate: o.candidate, environment,
    suite: { log: readFileSync(o['suite-log'], 'utf8'), logPath, exitCode: Number(o['suite-exit']), durationMs: Number(o['duration-ms']) } });
  const plan = planVerification(manifest, observe({ root, manifest }), { gateView: true });
  mkdirSync(o.out, { recursive: true });
  const write = (name, value) => { const text = `${JSON.stringify(value, null, 2)}\n`; writeFileSync(path.join(o.out, name), text, { mode: 0o600 }); return sha(text); };
  const result = { manifest: { path: path.join(o.out, 'freeze-evidence-manifest.json'), sha256: write('freeze-evidence-manifest.json', manifest) },
    plan: { path: path.join(o.out, 'verification-plan.json'), sha256: write('verification-plan.json', plan) },
    required: plan.activities.required.map(r => r.activity), avoided: plan.activities.avoided.map(a => a.activity) };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

const invoked = (() => { try { return path.resolve(process.argv[1] ?? '') === new URL(import.meta.url).pathname; } catch { return false; } })();
if (invoked) try { main(process.argv.slice(2)); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 2; }
