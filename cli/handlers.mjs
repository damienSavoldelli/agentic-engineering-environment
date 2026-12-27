// @ts-check
// Trusted handler table: the only code the dispatcher can invoke.
// Keys are registry handler references; values are static imports, never paths from user input.
// INT-09C/INT-09D add entries here (and flip the registry entry to "implemented") when a service lands.
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { helpModel, renderHelp } from './help.mjs';
import { fail, ok } from './result.mjs';
import { executable, inspectEnvironment, inspectPins, MANAGED_SETTINGS } from '../services/diagnostics/inspect.mjs';
import * as session from '../services/session/index.mjs';
import { remaining } from '../services/execution/index.mjs';
import { doctor, permissionChecks, permissionsDiff, permissionsExplain, permissionsShow, status, summarize } from '../services/diagnostics/index.mjs';
// INT-09C.6B: daily-adoption adapters (project, harness, config, rules, integration, quota, budget).
import { createDailyHandlers } from '../services/adoption/index.mjs';
// INT-09C.6C: agent, workflow and mission adapters.
import { createOrchestrationHandlers } from '../services/orchestration/index.mjs';

const VERSION_FILE = fileURLToPath(new URL('../VERSION', import.meta.url));
const KIT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const HARNESSES = ['codex', 'claude-code'];

/**
 * @typedef {{ arguments: Record<string, any>, options: Record<string, any>, passthrough: string[] }} Request
 * @typedef {{ command: string, cwd: string, root: {path: string, real: string|null, exists: boolean}|null, dryRun: boolean,
 *   gate: {class: string, satisfiedBy: 'yes'|'prompt'|'dry-run'|null}|null, output: {json: boolean, quiet: boolean, verbosity: number,
 *   debug: boolean, color: boolean, interactive: boolean}, timeoutMs: number|null, signal: AbortSignal,
 *   log: (level: number, message: string) => void, registry: any }} Context
 * @typedef {{ run: (request: Request, context: Context) => Promise<any>|any, render?: (data: any) => string }} Handler
 */

const commandsMeta = registry => registry.commands.map(c => ({ id: c.id, effect: c.effect, provider: c.provider, gate: c.gate, gateRules: c.gateRules }));
const mark = { pass: 'ok  ', warn: 'warn', fail: 'FAIL', unknown: '??  ' };
const renderChecks = data => `${data.checks.map(c => `${mark[c.status]} ${c.id} — ${c.summary}${c.next ? `\n       next: ${c.next}` : ''}`).join('\n')}\n${Object.entries(data.summary).map(([k, v]) => `${v} ${k}`).join(', ')}\n`;

function renderStatus(data) {
  const lines = [`AEE ${data.kit ?? '(unknown version)'} — project ${data.project.directory}: sidecar ${data.project.sidecar}${data.project.version ? ` ${data.project.version}` : ''}, integrity ${data.project.integrity}`, ''];
  lines.push('capability        installed  configured registered enabled    qualified');
  for (const c of data.capabilities) {
    lines.push([c.name.padEnd(17), c.installed.value.padEnd(10), c.configured.value.padEnd(10), c.registered.value.padEnd(10), c.enabled.value.padEnd(10), c.qualified.status].join(' '));
  }
  lines.push('', 'Registered ≠ enabled ≠ qualified; "unknown" means no local evidence, never "no". Use --json for evidence.');
  return lines.join('\n') + '\n';
}

const renderJson = data => `${JSON.stringify(data, null, 2)}\n`;

/**
 * Build the trusted table. Diagnostics receive only explicit, allowlisted inputs (home, PATH and the
 * harness root variables); tests inject synthetic roots.
 * @param {{ home?: string, env?: Record<string, string|undefined>, managedPaths?: readonly string[] }} [deps]
 */
export function createHandlers(deps = {}) {
  const home = deps.home ?? os.homedir();
  const source = deps.env ?? {};
  const env = { PATH: source.PATH, CLAUDE_CONFIG_DIR: source.CLAUDE_CONFIG_DIR, CODEX_HOME: source.CODEX_HOME };
  const managedPaths = deps.managedPaths ?? MANAGED_SETTINGS;
  const evidence = (context, roots = {}) => inspectEnvironment({ cwd: context.cwd, home, env, kitRoot: KIT_ROOT, managedPaths, ...roots });
  const permissionTarget = (request, context) => {
    const harnesses = request.options.harness ?? HARNESSES;
    if (context.root && harnesses.length !== 1) return { error: fail('usage', '--root selects one harness configuration root; pass exactly one --harness') };
    const root = context.root ? (context.root.real ?? context.root.path) : null;
    return { harnesses, roots: root ? (harnesses[0] === 'codex' ? { codexRoot: root } : { claudeRoot: root }) : {} };
  };
  return Object.freeze({
    ...BUILTIN,
    ...createDailyHandlers({ home, env: { CLAUDE_CONFIG_DIR: source.CLAUDE_CONFIG_DIR } }),
    ...createOrchestrationHandlers(),
    status: {
      run: async (_request, context) => {
        const total = context.registry.commands.filter(c => c.stability !== 'hidden').length;
        const implemented = context.registry.commands.filter(c => c.stability !== 'hidden' && c.availability === 'implemented').length;
        const r = status(await evidence(context), { implemented, total });
        return ok(r.data, { next: r.next });
      },
      render: renderStatus,
    },
    doctor: {
      run: async (request, context) => {
        const ev = await evidence(context);
        const node = request.options.node;
        const sdk = request.options['sdk-root'];
        const r = doctor(ev, { commands: commandsMeta(context.registry) }, {
          node, nodeExecutable: node ? await executable(node) : undefined,
          pins: sdk ? await inspectPins(path.resolve(context.cwd, sdk)) : undefined,
        });
        return r.failed ? fail('failed', `${r.failed} doctor check(s) failed; no automatic repair was performed`, {}, [], [], r.data) : ok(r.data);
      },
      render: renderChecks,
    },
    'permissions.show': {
      run: async (request, context) => {
        const t = permissionTarget(request, context);
        if (t.error) return t.error;
        return ok(permissionsShow(await evidence(context, t.roots), { harnesses: t.harnesses, scope: request.options.scope }).data);
      },
      render: renderJson,
    },
    'permissions.check': {
      run: async (request, context) => {
        const t = permissionTarget(request, context);
        if (t.error) return t.error;
        const checks = permissionChecks(await evidence(context, t.roots), { commands: commandsMeta(context.registry) }, t.harnesses);
        const data = { kind: 'aee.permissions.check', version: 1, summary: summarize(checks), checks };
        return data.summary.fail ? fail('failed', `${data.summary.fail} permission baseline check(s) failed`, {}, [], [], data) : ok(data);
      },
      render: renderChecks,
    },
    'permissions.diff': {
      run: async (request, context) => {
        const t = permissionTarget(request, context);
        if (t.error) return t.error;
        return ok(permissionsDiff(await evidence(context, t.roots), { harnesses: t.harnesses }).data);
      },
      render: renderJson,
    },
    'session.status': {
      run: async (_request, context) => {
        const s = await session.status({ cwd: context.cwd });
        return ok({ kind: 'aee.session.status', version: 1, ...session.describe(s) }, { next: session.nextFor(s) });
      },
      render: renderJson,
    },
    'session.wait': {
      // The wait deadline is a result (exit 3), not an interruption; the dispatcher only keeps a backstop.
      ownsDeadline: true,
      run: async (_request, context) => {
        // Without --timeout the legacy default of one hour applies; an expired deadline still answers once.
        const timeoutMs = context.deadline == null ? 3600000 : Math.max(1, remaining(context.deadline));
        const s = await session.wait({ cwd: context.cwd, timeoutMs, signal: context.signal });
        const data = { kind: 'aee.session.wait', version: 1, waited: s.waited, ...session.describe(s) };
        if (s.waited === 'timeout') return fail('refused', 'session still active at the wait deadline', { reason: 'wait-deadline' }, session.nextFor(s), [], data);
        if (s.state === 'idle') return fail('failed', 'no recorded session to wait for', {}, [], [], data);
        if (s.state !== 'closed') return fail('failed', `session stopped in state ${s.state}`, {}, session.nextFor(s), [], data);
        return ok(data);
      },
      render: renderJson,
    },
    'session.recover': {
      run: async (request, context) => {
        const r = await session.recover({ cwd: context.cwd, stoppedConfirmed: request.options['stopped-confirmed'] === true, dryRun: context.dryRun });
        const { recovered, dryRun, reason, wouldRecover, wouldMarkUnknown, markedUnknown, ...s } = r;
        const data = { kind: 'aee.session.recover', version: 1, recovered, dryRun: Boolean(dryRun), ...(reason ? { reason } : {}),
          ...(wouldRecover ? { wouldRecover, wouldMarkUnknown } : {}), ...(markedUnknown !== undefined ? { markedUnknown } : {}), ...session.describe(s) };
        if (recovered || wouldRecover) return ok(data, { next: session.nextFor(s) });
        return fail('refused', `recovery refused: ${reason}`, {}, session.nextFor(s), [], data);
      },
      render: renderJson,
    },
    'session.reconcile': {
      run: async (request, context) => {
        const o = request.options;
        const chosen = [o.failed && 'failed', o.journaled && 'journaled', o.result !== undefined && 'succeeded'].filter(Boolean);
        if (chosen.length !== 1) return fail('usage', 'session reconcile requires exactly one of --failed, --journaled or --result FILE');
        if (o['owner-attested'] && chosen[0] !== 'failed') return fail('usage', '--owner-attested applies only to --failed');
        if (!o.mission) return fail('usage', 'session reconcile requires --mission ID');
        const r = await session.reconcile({ cwd: context.cwd, planFile: request.arguments.plan, missionId: o.mission, outcome: chosen[0], resultFile: o.result,
          ownerAttested: o['owner-attested'] === true, dryRun: context.dryRun });
        const data = { kind: 'aee.session.reconcile', version: 1, ...r, dryRun: Boolean(r.dryRun) };
        if (r.reconciled || r.wouldAttempt) return ok(data);
        return fail('refused', `reconciliation refused: ${r.reason}`, {}, [{ command: 'aee session status', reason: 'Review recorded evidence; nothing was changed' }], [], data);
      },
      render: renderJson,
    },
    'permissions.explain': {
      run: (request, context) => {
        const r = permissionsExplain(request.arguments.action, { commands: commandsMeta(context.registry) });
        return ok(r.data, r.unknown ? { warnings: ['No matching control category; listed categories are known'] } : {});
      },
      render: renderJson,
    },
  });
}

const BUILTIN = Object.freeze({
  help: {
    run: (request, context) => {
      const path = request.arguments.topic ?? [];
      const r = context.registry;
      const known = !path.length || r.index.has(path.join('.')) || (path.length === 1 && Object.hasOwn(r.domains, path[0])) || (path.length === 2 && r.groups.has(path.join('.')));
      if (!known) return fail('usage', `unknown help topic ${JSON.stringify(path.join(' '))}`);
      return ok(helpModel(r, r.index.get(path.join('.'))?.path ?? path));
    },
    render: renderHelp,
  },
  version: {
    run: () => ok({
      kind: 'aee.version', version: 1,
      program: { name: 'aee', version: readFileSync(VERSION_FILE, 'utf8').trim() },
      contract: 'aee.cli/v1', registry: 'aee.cli.registry/v1', resourceSchema: 1,
      runtime: { node: process.versions.node },
    }),
    render: data => `${data.program.version}\n`, // same human output as legacy `aee version`
  },
});

/** @type {Record<string, Handler>} */
export const HANDLERS = createHandlers({ env: process.env });
