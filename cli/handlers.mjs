// @ts-check
// Trusted handler table: the only code the dispatcher can invoke.
// Keys are registry handler references; values are static imports, never paths from user input.
// INT-09C/INT-09D add entries here (and flip the registry entry to "implemented") when a service lands.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { helpModel, renderHelp } from './help.mjs';
import { fail, ok } from './result.mjs';

const VERSION_FILE = fileURLToPath(new URL('../VERSION', import.meta.url));

/**
 * @typedef {{ arguments: Record<string, any>, options: Record<string, any>, passthrough: string[] }} Request
 * @typedef {{ command: string, cwd: string, root: {path: string, real: string|null, exists: boolean}|null, dryRun: boolean,
 *   gate: {class: string, satisfiedBy: 'yes'|'prompt'|'dry-run'|null}|null, output: {json: boolean, quiet: boolean, verbosity: number,
 *   debug: boolean, color: boolean, interactive: boolean}, timeoutMs: number|null, signal: AbortSignal,
 *   log: (level: number, message: string) => void, registry: any }} Context
 * @typedef {{ run: (request: Request, context: Context) => Promise<any>|any, render?: (data: any) => string }} Handler
 */

/** @type {Record<string, Handler>} */
export const HANDLERS = Object.freeze({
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
