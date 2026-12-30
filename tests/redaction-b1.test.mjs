// INT-09Z-B1 (Z-06, Z-10): secret redaction in diagnostics. Deterministic fixtures, no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { redactDiagnostic, boundedTail, stderrCollector } from '../scripts/quota-snapshot.mjs';
import { redactText, envelope, ok, redact } from '../cli/result.mjs';
import { planGovernanceChange } from '../core/services/governance.mjs';
import { defaultBudgetPolicy } from '../core/budget-gate.mjs';

const SECRET = 'S3cr3tValue_9f8e7d6c5b4a';
const SCRIPT = new URL('../scripts/quota-snapshot.mjs', import.meta.url).pathname;

test('only the typed successful governance-plan owner enum survives machine-readable redaction', () => {
  const plan = planGovernanceChange({ policy: defaultBudgetPolicy(), changes: { deadline: null }, reason: `Authorization: Bearer ${SECRET}` });
  const visible = envelope('governance.plan', ok(plan));
  assert.equal(visible.data.authorization, 'owner');
  assert.doesNotMatch(JSON.stringify(visible), new RegExp(SECRET));
  assert.equal(redact({ authorization: 'owner' }).authorization, '[redacted]');
  assert.match(redactText('Authorization: "owner"'), /\[redacted\]/);
  assert.equal(envelope('other.plan', ok(plan)).data.authorization, '[redacted]');
  for (const data of [{ ...plan, authorization: SECRET }, { ...plan, kind: 'http.headers' },
    { ...plan, headers: { authorization: `Bearer ${SECRET}` } }]) {
    const masked = envelope('governance.plan', ok(data));
    assert.equal(masked.data.authorization, '[redacted]');
    assert.doesNotMatch(JSON.stringify(masked), new RegExp(SECRET));
  }
  const nested = envelope('governance.plan', ok({ response: plan, authorization: 'owner' }));
  assert.equal(nested.data.response.authorization, '[redacted]');
  assert.equal(nested.data.authorization, '[redacted]');
});
const noFragment = (out, secret, label) => {
  for (let i = 0; i + 6 <= secret.length; i++) assert.ok(!out.includes(secret.slice(i, i + 6)), `${label}: fragment ${secret.slice(i, i + 6)} in ${out}`);
};

test('Z-06 diagnostics: authorization (any case, quoted, Digest), MySQL attached and labelled passwords are masked', () => {
  const cases = [
    `Authorization: Basic dXNlcjpwYXNzd29yZA==`, `authorization:basic ${SECRET}`, `AUTHORIZATION: BEARER ${SECRET}`, `Authorization = '${SECRET}'`,
    `Authorization: Digest username="u", realm="r", response="${SECRET}"`, `Digest username="u", response="${SECRET}"`,
    `Proxy-Authorization: Negotiate ${SECRET}`, `Authorization: ${SECRET}`, `basic ${SECRET}`,
    `mysql -u root -p${SECRET} db`, `mysqldump -p'a b ${SECRET}' db`, `password="aa bb ${SECRET}"`, `pwd: ${SECRET}`, `api_key=${SECRET}`,
  ];
  for (const input of cases) {
    const out = redactDiagnostic(input, '/Users/someone');
    noFragment(out, SECRET, input);
    assert.doesNotMatch(out, /dXNlcjpwYXNzd29yZA/, input);
    assert.match(out, /\[redacted\]/, input);
  }
  assert.equal(redactDiagnostic('Authorization: Basic dXNlcjpwYXNzd29yZA== refused'), 'Authorization: Basic [redacted] refused');
  for (const prose of ['docker run -p8080:80 image', 'cc -pthread x.c', 'find . -print', 'password reset required', 'authorization: required']) {
    assert.equal(redactDiagnostic(prose, '/nonexistent'), prose, prose);
  }
});

test('Z-10: the bounded tail keeps whole lines only; redaction runs before the final cut', () => {
  assert.equal(boundedTail('abc\ndef', 5), 'def');
  assert.equal(boundedTail('abcdef', 3), '');
  assert.equal(redactDiagnostic('x'.repeat(20000)), '[truncated]');
  // A secret near the end of a long single line is redacted before the 240-character cut.
  const out = redactDiagnostic(`${'w '.repeat(500)}password=${SECRET} end`);
  assert.ok(out.length <= 241);
  noFragment(out, SECRET, 'final cut');
});

test('Z-06 CLI text: authorization any case, Digest parameters, MySQL attached passwords; prose untouched; linear', () => {
  for (const input of [`authorization:basic ${SECRET}`, `AUTHORIZATION: BEARER ${SECRET}`, `Authorization = '${SECRET}'`, `Authorization: Basic ${SECRET}`,
    `Authorization: Digest username="u", response="${SECRET}"`, `ran mysql -u root -p${SECRET} shop`, `mariadb-dump -p"a b ${SECRET}" db`]) {
    const out = redactText(input);
    noFragment(out, SECRET, input);
    assert.match(out, /\[redacted\]/, input);
  }
  assert.equal(redactText(`Authorization: Basic ${SECRET}`), 'Authorization: Basic [redacted]');
  for (const prose of ['use the -p flag to set a password', 'docker run -p8080:80 image', 'find . -print', 'Basic setup completed', 'Token counters: 12', 'authorization: required']) {
    assert.equal(redactText(prose), prose, prose);
  }
  const long = 'mysql '.repeat(80000);
  const started = process.hrtime.bigint();
  redactText(long);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1500, 'bounded MySQL window stays linear on a 480 KB line');
});

async function fakeCodex(dir, name, stderrText) {
  const bin = path.join(dir, name);
  await writeFile(path.join(dir, `${name}.txt`), stderrText);
  await writeFile(bin, `#!${process.execPath}\nprocess.stderr.write(require('node:fs').readFileSync(${JSON.stringify(path.join(dir, `${name}.txt`))}, 'utf8'));\nprocess.exitCode = 3;\n`);
  await chmod(bin, 0o755);
  const result = await promisify(execFile)(process.execPath, [SCRIPT, 'codex', '--codex-bin', bin]).then(() => null, error => error);
  assert.ok(result, 'acquisition fails');
  return `${result.stdout}${result.stderr}`;
}

test('Z-10 acquisition end to end: a cut anywhere in or before a labelled secret leaks nothing; final chunk drained', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-b1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secret = 'Q7xk2Lm9Pq4Rt8Vw3Yz6';
  const header = `Authorization: Bearer ${secret}\n`;
  for (const offset of [1, 5, 10, 15, 22, 30, 40]) {     // characters of the header beyond the 16384-character bound
    const fill = 16384 + offset - header.length;
    const message = await fakeCodex(dir, `codex${offset}`, header + 'z\n'.repeat(Math.floor(fill / 2)) + (fill % 2 ? 'z' : ''));
    noFragment(message, secret, `offset ${offset}`);
  }
  // A chunk that ends inside an over-long line: the next chunk is not taken as a whole line (real path).
  const chunked = path.join(dir, 'codexchunk');
  await writeFile(chunked, `#!${process.execPath}
process.stderr.write('x'.repeat(17000) + ' Authorization: Bearer ');
setTimeout(() => { process.stderr.write(${JSON.stringify(`${secret} tail\n`)}); process.exitCode = 3; }, 100);\n`);
  await chmod(chunked, 0o755);
  const chunkedResult = await promisify(execFile)(process.execPath, [SCRIPT, 'codex', '--codex-bin', chunked]).then(() => null, error => error);
  const chunkedMessage = `${chunkedResult.stdout}${chunkedResult.stderr}`;
  noFragment(chunkedMessage, secret, 'chunked');
  assert.match(chunkedMessage, /\[truncated\]/);
  const message = await fakeCodex(dir, 'codexfinal', `${'x'.repeat(3000)} final-marker password=${SECRET}\n`);
  assert.match(message, /final-marker/);
  noFragment(message, SECRET, 'final chunk');
});

test('B1 correction 2: scheme with quoted value, MySQL -p after long arguments, --password VALUE, env names, cookies', () => {
  const longArgs = `mysql ${'--opt=value '.repeat(40)}-p${SECRET} db`;
  for (const input of [`Authorization: Bearer "${SECRET}"`, longArgs, `tool --password ${SECRET}`, `PGPASSWORD=${SECRET} psql`, `MYSQL_PWD='${SECRET}'`, `Cookie: sid=${SECRET}; theme=dark`]) {
    noFragment(redactDiagnostic(input, '/nonexistent'), SECRET, `diagnostic ${input}`);
  }
  for (const input of [`Authorization: Bearer "${SECRET}"`, `authorization: basic '${SECRET}'`, longArgs]) noFragment(redactText(input), SECRET, `cli ${input}`);
  assert.equal(redactText(`Authorization: Bearer "${SECRET}" ok`), 'Authorization: Bearer "[redacted]" ok');
  for (const prose of ['Token counters: 12', 'the secret is out']) assert.equal(redactDiagnostic(prose, '/nonexistent'), prose, prose);
});

test('Z-10 collector: a line longer than the bound is discarded across chunks until its newline', () => {
  const c = stderrCollector(100);
  c.push(`${'x'.repeat(150)} Authorization: Bearer `);
  c.push(`${SECRET} tail\nnext line\n`);
  assert.equal(c.text, '[truncated]\nnext line\n');
  const d = stderrCollector(100);
  d.push('short\n');
  assert.equal(d.text, 'short\n');
});


test('Z06 command boundaries preserve another tool short flags while hiding quoted MySQL passwords', () => {
  for (const redact of [redactDiagnostic, redactText]) {
    for (const separator of ['; ', ' | ', ' && ', ' || ']) {
      const text = `mysql -p"a;b|c&d" db${separator}tool -port=8123`;
      const out = redact(text);
      assert.doesNotMatch(out, /a;b|c&d/);
      assert.match(out, /tool -port=8123/);
      assert.match(out, /mysql -p\[redacted\]/);
    }
  }
});

test('Z06 acquisition closes an inherited stdout pipe after the app-server leader exits', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aee-z06-pipe-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'codex-orphan');
  await writeFile(bin, `#!${process.execPath}
const {spawn}=require('node:child_process');
const child=spawn(process.execPath,['-e','setTimeout(()=>{},8000)'],{stdio:['ignore',1,'ignore']});
child.unref();process.stderr.write('leader-exited\\n');process.exit(3);
`);
  await chmod(bin, 0o700);
  const started = Date.now();
  const result = await promisify(execFile)(process.execPath, [SCRIPT, 'codex', '--codex-bin', bin], { timeout: 3000 }).then(() => null, error => error);
  assert.equal(result.code, 1, 'acquisition fails promptly, rather than external timeout');
  assert.match(result.stderr, /leader-exited/);
  assert.ok(Date.now() - started < 2500, 'orphan stdout does not retain acquisition');
});


test('Z06 correction: quoted and escaped short-password words never leak suffixes', () => {
  const words = [String.raw`-p"part\"tail-secret"`, String.raw`-ppart\;tail-secret`, String.raw`-ppart\|tail-secret`, String.raw`-ppart\&tail-secret`, String.raw`-p'part;tail-secret'`, String.raw`"-ppart tail-secret"`, String.raw`-p"part\\tail-secret"`, String.raw`-p"unterminated tail-secret`];
  for (const redact of [redactDiagnostic, redactText]) for (const word of words) {
    const out = redact(`mysql ${word} db; tool -port=8123`);
    assert.doesNotMatch(out, /tail-secret|part/);
    assert.match(out, /mysql -p\[redacted\]/);
    if (!word.includes('unterminated')) assert.match(out, /tool -port=8123/);
  }
});
