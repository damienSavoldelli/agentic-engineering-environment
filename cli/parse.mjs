// @ts-check
// Registry-driven argv parsing for canonical forms: aee [globals] <domain> <action> [args] [options] [-- passthrough].
// Exact option matching only (no prefix abbreviation). Legacy forms keep their own parsers.
import path from 'node:path';
import { GLOBAL_OPTIONS, visibleChildren } from './registry.mjs';
import { CliError } from './result.mjs';

/** Levenshtein distance, bounded use only (suggestions). */
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** Up to three candidates within edit distance 2 (contract §4.4). */
export function suggest(input, candidates) {
  return [...new Set(candidates)].map(c => [c, distance(input, c)]).filter(([, d]) => d <= 2)
    .sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0])).slice(0, 3).map(([c]) => c);
}

/** Duration: 250ms | 30s | 5m | bare number = seconds. Returns milliseconds. */
export function parseDuration(text) {
  const m = /^([1-9]\d{0,8})(ms|s|m)?$/.exec(text);
  if (!m) throw new CliError('usage', `invalid duration ${JSON.stringify(text)}; use 250ms, 30s, 5m or seconds`);
  const n = Number(m[1]);
  return m[2] === 'ms' ? n : m[2] === 'm' ? n * 60000 : n * 1000;
}

const usage = (message, details = {}) => new CliError('usage', message, details);

function convert(spec, raw, flag) {
  switch (spec.type) {
    case 'boolean': return true;
    case 'enum':
      if (!spec.values.includes(raw)) throw usage(`${flag} must be one of ${spec.values.join(', ')}`, { suggestions: suggest(raw, spec.values) });
      return raw;
    case 'integer':
      if (!/^[1-9]\d{0,8}$/.test(raw)) throw usage(`${flag} requires a positive integer`);
      return Number(raw);
    case 'duration': return parseDuration(raw);
    case 'milliseconds':
      if (!/^[1-9]\d{0,9}$/.test(raw)) throw usage(`${flag} requires a positive integer`);
      return Number(raw);
    case 'path':
      if (!raw) throw usage(`${flag} requires a path`);
      if (spec.absolute && !path.isAbsolute(raw)) throw usage(`${flag} must be an absolute path`);
      return raw;
    case 'identifier':
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(raw ?? '')) throw usage(`${flag} requires one exact resource identifier`);
      return raw;
    default:
      if (!raw) throw usage(`${flag} requires a value`);
      return raw;
  }
}

/** Arity of every option name/alias the registry declares (types are registry-wide). */
function arityTable(registry) {
  const table = new Map();
  for (const [name, o] of Object.entries(registry.options)) table.set(name, o.type !== 'boolean');
  for (const c of registry.commands) for (const o of c.optionSpecs.values()) for (const a of o.aliases ?? []) table.set(a, o.type !== 'boolean');
  return table;
}

function matches(when, values) {
  return Object.entries(when).every(([k, allowed]) => values[k] !== undefined && [].concat(values[k]).some(v => allowed.includes(v)));
}

/**
 * Parse argv against the registry.
 * @returns {{kind: 'help'|'version'|'root'|'command', path: string[], command: any, globals: any, args: Record<string, any>, options: Record<string, any>, passthrough: string[]}}
 */
export function parseArgv(argv, registry) {
  const split = argv.indexOf('--');
  const before = split === -1 ? argv : argv.slice(0, split);
  const passthrough = split === -1 ? [] : argv.slice(split + 1);
  const globals = { help: false, version: false, verbose: 0, quiet: false, json: false, noColor: false, nonInteractive: false, debug: false, directory: null };
  const setDirectory = value => {
    if (!value) throw usage('-C/--directory requires a directory');
    if (globals.directory !== null && globals.directory !== value) throw usage('-C/--directory given twice with different values');
    globals.directory = value;
  };
  const arity = arityTable(registry);
  const positionals = [];
  const raw = []; // contextual options: {name, flag, value}
  for (let i = 0; i < before.length; i++) {
    const tok = before[i];
    if (tok === '-' || !tok.startsWith('-')) { positionals.push(tok); continue; }
    if (/^-v{1,3}$/.test(tok)) { globals.verbose += tok.length - 1; continue; }
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      const name = tok.slice(2, eq === -1 ? undefined : eq);
      const inline = eq === -1 ? undefined : tok.slice(eq + 1);
      const g = GLOBAL_OPTIONS[name];
      if (g) {
        if (g.type === 'path') { setDirectory(inline ?? before[++i]); continue; }
        if (inline !== undefined) throw usage(`--${name} does not take a value`);
        if (name === 'verbose') globals.verbose++;
        else if (name === 'no-color') globals.noColor = true;
        else if (name === 'non-interactive') globals.nonInteractive = true;
        else globals[name] = true;
        continue;
      }
      const takes = arity.get(name);
      let value = inline;
      if (takes && value === undefined) {
        if (i + 1 >= before.length) throw usage(`--${name} requires a value`);
        value = before[++i];
      }
      raw.push({ name, flag: `--${name}`, value, known: takes !== undefined });
      continue;
    }
    // Short options: exactly one letter (no bundling except -vv/-vvv, no attached values).
    if (tok.length !== 2) throw usage(`unsupported option ${tok}; short options cannot be combined`);
    const letter = tok[1];
    const gname = Object.keys(GLOBAL_OPTIONS).find(n => GLOBAL_OPTIONS[n].short === letter);
    if (gname === 'directory') { setDirectory(before[++i]); continue; }
    if (gname === 'verbose') { globals.verbose++; continue; }
    if (gname) { globals[gname] = true; continue; }
    const cname = Object.keys(registry.options).find(n => registry.options[n].short === letter);
    if (!cname) throw usage(`unknown option ${tok}`);
    let value;
    if (registry.options[cname].type !== 'boolean') {
      if (i + 1 >= before.length) throw usage(`${tok} requires a value`);
      value = before[++i];
    }
    raw.push({ name: cname, flag: tok, value, known: true });
  }
  if (globals.verbose > 3) throw usage('verbosity is limited to -vvv');
  if (globals.quiet && (globals.verbose || globals.debug)) throw usage('-q/--quiet conflicts with -v/--verbose and --debug');
  if (globals.debug) globals.verbose = 3;

  // Resolve the command path (longest registered path or alias).
  const resolved = resolvePath(positionals, registry);
  if (globals.version) {
    if (positionals.length || raw.length || passthrough.length) throw usage('-V/--version is accepted at the root only');
    return { kind: 'version', path: [], command: registry.index.get('version'), globals, args: {}, options: {}, passthrough: [] };
  }
  if (globals.help) {
    if (resolved.error && !resolved.partial) throw resolved.error;
    return { kind: 'help', path: resolved.partial ?? resolved.command?.path ?? [], command: resolved.command ?? null, globals, args: {}, options: {}, passthrough: [] };
  }
  const stray = raw.find(r => !r.known);
  if (!positionals.length) {
    if (stray) throw usage(`unknown option ${stray.flag}`, { suggestions: suggest(stray.name, [...arityTable(registry).keys(), ...Object.keys(GLOBAL_OPTIONS)]).map(n => `--${n}`) });
    if (raw.length || passthrough.length) throw usage('a command is required before contextual options');
    return { kind: 'root', path: [], command: null, globals, args: {}, options: {}, passthrough: [] };
  }
  if (resolved.error && stray) throw usage(`unknown option ${stray.flag}`, { suggestions: suggest(stray.name, [...arityTable(registry).keys(), ...Object.keys(GLOBAL_OPTIONS)]).map(n => `--${n}`) });
  if (resolved.error) throw resolved.error;
  try {
    return finish(resolved, positionals, raw, globals, passthrough);
  } catch (error) {
    if (error instanceof CliError) error.commandId = resolved.command.id;
    throw error;
  }
}

function finish(resolved, positionals, raw, globals, passthrough) {
  const command = resolved.command;
  const operands = positionals.slice(resolved.consumed);

  // Options: exact names or declared aliases only.
  const byName = new Map();
  for (const spec of command.optionSpecs.values()) for (const n of [spec.name, ...(spec.aliases ?? [])]) byName.set(n, spec);
  const options = {};
  const seen = {};
  for (const r of raw) {
    const spec = byName.get(r.name);
    if (!spec) {
      const names = [...byName.keys(), ...Object.keys(GLOBAL_OPTIONS)];
      const s = suggest(r.name, names).map(n => `--${n}`);
      throw usage(`unknown option ${r.flag} for aee ${command.path.join(' ')}`, { suggestions: s });
    }
    if (spec.type === 'boolean' && r.value !== undefined) throw usage(`${r.flag} does not take a value`);
    const value = convert(spec, r.value, r.flag);
    const dest = spec.dest ?? spec.name;
    if (spec.repeatable) { (options[dest] ??= []).push(value); continue; }
    if (Object.hasOwn(seen, dest) && seen[dest] !== value) throw usage(`${r.flag} conflicts with an earlier value for --${dest}`);
    seen[dest] = value;
    options[dest] = value;
  }
  for (const key of Object.keys(options)) if (Array.isArray(options[key])) options[key] = [...new Set(options[key])];

  // Arguments
  const args = {};
  const defs = command.arguments;
  let k = 0;
  for (const def of defs) {
    if (def.variadic) {
      const rest = operands.slice(k);
      if (def.max !== undefined && rest.length > def.max) throw usage(`too many ${def.name} values (max ${def.max})`);
      if (def.required && !rest.length) throw usage(`missing argument <${def.name}>`);
      for (const v of rest) checkValue(def, v);
      args[def.name] = rest;
      k = operands.length;
      continue;
    }
    if (k >= operands.length) {
      if (def.required) throw usage(`missing argument <${def.name}> for aee ${command.path.join(' ')}`);
      continue;
    }
    checkValue(def, operands[k]);
    args[def.name] = operands[k++];
  }
  if (k < operands.length) throw usage(`unexpected argument ${JSON.stringify(operands[k])} for aee ${command.path.join(' ')}`);

  // Conditional options (e.g. --experimental only and always for `integration enable effect`).
  const values = { ...args, ...options };
  for (const spec of command.optionSpecs.values()) {
    const present = options[spec.dest ?? spec.name] !== undefined;
    if (present && spec.when && !matches(spec.when, values)) throw usage(`--${spec.name} is not permitted for these arguments`);
    if (!present && (spec.required || (spec.requiredWhen && matches(spec.requiredWhen, values)))) throw usage(`--${spec.name} is required for these arguments`);
  }
  if (passthrough.length && !command.passthrough) throw usage(`aee ${command.path.join(' ')} accepts no arguments after --`);
  if (globals.json && command.interactiveOnly) throw usage(`--json conflicts with the interactive-only aee ${command.path.join(' ')}`);
  return { kind: 'command', path: command.path, command, globals, args, options, passthrough };
}

function checkValue(def, v) {
  if (def.type === 'identifier') convert(def, v, `<${def.name}>`);
  if (def.values && !def.values.includes(v)) throw usage(`<${def.name}> must be one of ${def.values.join(', ')}`, { suggestions: suggest(v, def.values) });
}

function resolvePath(positionals, registry) {
  for (let n = Math.min(3, positionals.length); n >= 1; n--) {
    const command = registry.index.get(positionals.slice(0, n).join('.'));
    if (command) return { command, consumed: n };
  }
  const [first, second] = positionals;
  if (first === undefined) return { error: null };
  const legacy = registry.legacy.find(l => l.command === first);
  if (!Object.hasOwn(registry.domains, first)) {
    if (legacy) return { error: usage(`${first} is a legacy form handled by the compatibility facade (python3 aee ${first}); canonical form: ${legacy.canonical}`, { legacy: first, canonical: legacy.canonical }) };
    const top = [...Object.keys(registry.domains), ...visibleChildren(registry, []).map(c => c.token)];
    return { error: usage(`unknown command ${JSON.stringify(first)}`, { suggestions: suggest(first, top) }) };
  }
  if (second === undefined || !registry.groups.has(`${first}.${second}`)) {
    const children = visibleChildren(registry, [first]).map(c => c.token);
    const message = second === undefined ? `missing action for ${first}; actions: ${children.join(', ')}` : `unknown action ${JSON.stringify(second)} for ${first}`;
    return { error: usage(message, { suggestions: second === undefined ? [] : suggest(second, children) }), partial: [first] };
  }
  const children = visibleChildren(registry, [first, second]).map(c => c.token);
  const third = positionals[2];
  const message = third === undefined ? `missing action for ${first} ${second}; actions: ${children.join(', ')}` : `unknown action ${JSON.stringify(third)} for ${first} ${second}`;
  return { error: usage(message, { suggestions: third === undefined ? [] : suggest(third, children) }), partial: [first, second] };
}
