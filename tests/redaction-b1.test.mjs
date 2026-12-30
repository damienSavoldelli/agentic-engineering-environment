// INT-09Z-B1 (Z-06, Z-10): secret redaction in diagnostics. Deterministic fixtures, no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { redactDiagnostic } from '../scripts/quota-snapshot.mjs';
import { redactText } from '../cli/result.mjs';

const SECRET = 'S3cr3tValue_9f8e7d6c5b4a';

test('Z-06 diagnostics: authorization schemes, attached password flags and labelled passwords are masked', () => {
  const cases = [
    `Authorization: Basic dXNlcjpwYXNzd29yZA==`, `authorization="Digest username=${SECRET}"`, `Proxy-Authorization: Negotiate ${SECRET}`,
    `Authorization: Bearer ${SECRET}`, `Authorization: ${SECRET}`, `basic ${SECRET}`, `mysql -u root -p${SECRET} db`, `mysqldump -p'${SECRET}' db`,
    `password=${SECRET}`, `pwd: ${SECRET}`, `api_key=${SECRET}`,
  ];
  for (const input of cases) {
    const out = redactDiagnostic(input, '/Users/someone');
    assert.doesNotMatch(out, /S3cr3tValue|dXNlcjpwYXNzd29yZA/, input);
    assert.match(out, /\[redacted\]/, input);
  }
  assert.equal(redactDiagnostic('Authorization: Basic dXNlcjpwYXNzd29yZA== refused'), 'Authorization: Basic [redacted] refused');
});

test('Z-10 diagnostics: a secret cut by the bounded tail never survives without its label', () => {
  // The 2048-character tail starts inside the credential; its label is outside the tail.
  const fragment = 'Q7xk2Lm9Pq4Rt8Vw3Yz6Bn1Cd5Fg0Hj';           // 32 chars: below the generic 40-char rule
  const text = `Authorization: Bearer ${fragment} ${'y '.repeat(1015)}end`;
  assert.ok(text.length > 2048);
  const cut = text.length - 2048;
  assert.ok(cut > 'Authorization: Bearer '.length && cut < 'Authorization: Bearer '.length + fragment.length, 'fixture cuts inside the secret');
  const out = redactDiagnostic(text);
  assert.doesNotMatch(out, new RegExp(fragment.slice(-12)), 'no unlabelled tail of the secret');
});

test('Z-06 CLI text: MySQL-family attached passwords masked; ordinary prose and other tools untouched', () => {
  assert.equal(redactText(`ran mysql -u root -p${SECRET} shop`), 'ran mysql -u root -p[redacted] shop');
  assert.equal(redactText(`mariadb-dump -p"${SECRET}" db`), 'mariadb-dump -p[redacted] db');
  for (const prose of ['use the -p flag to set a password', 'docker run -p8080:80 image', 'Basic setup completed', 'Token counters: 12']) {
    assert.equal(redactText(prose), prose, prose);
  }
  assert.equal(redactText(`Authorization: Basic ${SECRET}`), 'Authorization: Basic [redacted]');
});

test('Z-10 acquisition: the final stderr chunk of a failing app-server reaches the redacted diagnostic', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-b1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'codex');
  await writeFile(bin, `#!${process.execPath}\nprocess.stderr.write('x'.repeat(3000) + ' final-marker password=${SECRET}\\n');\nprocess.exitCode = 3;\n`);
  await chmod(bin, 0o755);
  const script = new URL('../scripts/quota-snapshot.mjs', import.meta.url).pathname;
  const result = await promisify(execFile)(process.execPath, [script, 'codex', '--codex-bin', bin]).then(() => null, error => error);
  assert.ok(result, 'acquisition fails');
  const message = `${result.stdout}${result.stderr}`;
  assert.match(message, /final-marker/);
  assert.doesNotMatch(message, /S3cr3tValue/);
});
