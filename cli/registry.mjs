// @ts-check
// Single authoritative command registry: load, strict validation and lookup.
// Pure functions; no handler import, process access or provider activity.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REGISTRY_SCHEMA = 'aee.cli.registry/v1';
export const CONTRACT = 'aee.cli/v1';
export const REGISTRY_PATH = fileURLToPath(new URL('./registry.json', import.meta.url));

/** Global options (contract §3.1); parsed by the CLI itself, never redeclared by actions. */
export const GLOBAL_OPTIONS = Object.freeze({
  help: { short: 'h', type: 'boolean' },
  version: { short: 'V', type: 'boolean' },
  verbose: { short: 'v', type: 'count' },
  quiet: { short: 'q', type: 'boolean' },
  json: { type: 'boolean' },
  'no-color': { type: 'boolean' },
  'non-interactive': { type: 'boolean' },
  debug: { type: 'boolean' },
  directory: { short: 'C', type: 'path' },
});

// Ordered weakest → strongest; gate rules may only strengthen the command's gate.
export const GATES = Object.freeze(['none', 'confirmation', 'consent', 'authorization', 'refused']);
export const EFFECTS = Object.freeze(['read', 'write']);
const STABILITY = ['stable', 'experimental', 'hidden'];
const AVAILABILITY = ['implemented', 'planned'];
const OWNERS = ['D0', 'INT-09C', 'INT-09D', 'INT-09G.4.5', 'INT-09G.3', 'INT-09G.2', 'INT-09Z'];
// Capability classification only (INT-09D2.1): never an authorization, never used to execute anything.
export const PROVIDER_CONTACT = Object.freeze(['none', 'conditional', 'required']);
/** Effective provider contact class; legacy entries derive it from the boolean `provider`. */
export const providerContactOf = c => c.providerContact ?? (c.provider ? 'required' : 'none');
const TYPES = ['boolean', 'string', 'path', 'enum', 'integer', 'duration', 'milliseconds', 'identifier'];
// Shared read-only verbs (contract §1): never write, prompt or contact a provider.
const READ_VERBS = ['list', 'show', 'status', 'validate', 'diff', 'check', 'explain', 'audit'];
// Contextual options restricted by the contract to named commands (§3.2, D0 reservations).
const RESTRICTED = {
  timeout: ['workflow.run', 'session.wait', 'quota.read', 'doctor', 'harness.doctor'],
  'timeout-ms': ['session.wait'],
  experimental: ['integration.enable'],
};
const TOKEN = /^[a-z][a-z0-9-]*$/;
const HANDLER = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){0,2}$/;

export class RegistryError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(`invalid command registry: ${problems.join('; ')}`);
    this.name = 'RegistryError';
    this.problems = problems;
  }
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keysWithin = (v, allowed) => Object.keys(v).filter(k => !allowed.includes(k));

/**
 * Validate a registry object. Returns an immutable, indexed registry or throws RegistryError.
 * @param {any} raw
 * @param {{ handlers?: Record<string, unknown> }} [opts] trusted handler table to verify references
 */
export function validateRegistry(raw, opts = {}) {
  const problems = [];
  const fail = msg => problems.push(msg);
  if (!isObject(raw)) throw new RegistryError(['registry must be an object']);
  const extra = keysWithin(raw, ['schema', 'contract', 'domains', 'options', 'commands', 'legacy', 'legacyOptions']);
  if (extra.length) fail(`unknown registry keys ${extra.join(', ')}`);
  if (raw.schema !== REGISTRY_SCHEMA) fail(`schema must be ${REGISTRY_SCHEMA}`);
  if (raw.contract !== CONTRACT) fail(`contract must be ${CONTRACT}`);
  if (!isObject(raw.domains)) fail('domains must be an object');
  if (!isObject(raw.options)) fail('options must be an object');
  if (!Array.isArray(raw.commands)) fail('commands must be an array');
  if (problems.length) throw new RegistryError(problems);

  for (const [name, d] of Object.entries(raw.domains)) {
    if (!TOKEN.test(name)) fail(`invalid domain name ${name}`);
    if (!isObject(d) || typeof d.summary !== 'string' || !STABILITY.includes(d.stability) || keysWithin(d, ['summary', 'stability']).length) fail(`invalid domain ${name}`);
  }
  for (const [name, o] of Object.entries(raw.options)) {
    if (!TOKEN.test(name)) fail(`invalid option name ${name}`);
    if (Object.hasOwn(GLOBAL_OPTIONS, name)) fail(`option ${name} redeclares a global option`);
    if (!isObject(o) || typeof o.summary !== 'string' || !TYPES.includes(o.type) ||
        keysWithin(o, ['summary', 'short', 'type', 'values', 'repeatable', 'dest', 'absolute']).length) { fail(`invalid option ${name}`); continue; }
    if (o.type === 'enum' && (!Array.isArray(o.values) || !o.values.length)) fail(`enum option ${name} requires values`);
    if (o.short !== undefined && (!/^[a-zA-Z]$/.test(o.short) || Object.values(GLOBAL_OPTIONS).some(g => g.short === o.short))) fail(`invalid short option for ${name}`);
    if (o.dest !== undefined && !Object.hasOwn(raw.options, o.dest)) fail(`option ${name} has unknown dest ${o.dest}`);
  }

  const byPath = new Map();
  const groups = new Set();
  const handlers = new Set();
  const commands = [];
  for (const [i, c] of raw.commands.entries()) {
    const where = Array.isArray(c?.path) ? c.path.join(' ') : `#${i}`;
    if (!isObject(c)) { fail(`command ${where} must be an object`); continue; }
    const unknown = keysWithin(c, ['path', 'summary', 'owner', 'availability', 'stability', 'effect', 'provider', 'gate', 'gateRules',
      'target', 'arguments', 'options', 'aliases', 'handler', 'examples', 'legacy', 'interactiveOnly', 'passthrough', 'providerContact']);
    if (unknown.length) fail(`command ${where}: unknown keys ${unknown.join(', ')}`);
    if (!Array.isArray(c.path) || c.path.length < 1 || c.path.length > 3 || !c.path.every(t => typeof t === 'string' && TOKEN.test(t))) { fail(`command ${where}: invalid path`); continue; }
    if (c.path.length > 1 && !Object.hasOwn(raw.domains, c.path[0])) fail(`command ${where}: unknown domain ${c.path[0]}`);
    if (c.path.length === 1 && Object.hasOwn(raw.domains, c.path[0])) fail(`command ${where}: collides with a domain`);
    const id = c.path.join('.');
    if (byPath.has(id)) fail(`duplicate command path ${where}`);
    byPath.set(id, c);
    if (c.path.length === 3) groups.add(c.path.slice(0, 2).join('.'));
    if (typeof c.summary !== 'string' || !c.summary) fail(`command ${where}: summary required`);
    if (!OWNERS.includes(c.owner)) fail(`command ${where}: invalid owner`);
    if (!AVAILABILITY.includes(c.availability)) fail(`command ${where}: invalid availability`);
    if (!STABILITY.includes(c.stability)) fail(`command ${where}: invalid stability`);
    if (typeof c.handler !== 'string' || !HANDLER.test(c.handler)) fail(`command ${where}: invalid handler reference`);
    else if (handlers.has(c.handler)) fail(`command ${where}: duplicate handler reference ${c.handler}`);
    else handlers.add(c.handler);
    if (opts.handlers) {
      const known = Object.hasOwn(opts.handlers, c.handler);
      if (c.availability === 'implemented' && !known) fail(`command ${where}: implemented without a trusted handler`);
      if (c.availability === 'planned' && known) fail(`command ${where}: planned but a handler is registered; mark it implemented`);
    }
    if (typeof c.provider !== 'boolean') fail(`command ${where}: provider must be boolean`);
    if (c.providerContact !== undefined && (!PROVIDER_CONTACT.includes(c.providerContact) || (c.providerContact === 'required') !== c.provider)) {
      fail(`command ${where}: providerContact must be none|conditional|required and consistent with provider (required ⇔ provider true)`);
    }
    for (const flag of ['interactiveOnly', 'passthrough']) if (c[flag] !== undefined && typeof c[flag] !== 'boolean') fail(`command ${where}: ${flag} must be boolean`);
    if (c.legacy !== undefined && typeof c.legacy !== 'string') fail(`command ${where}: legacy must be a string`);
    if (c.examples !== undefined && (!Array.isArray(c.examples) || !c.examples.every(e => typeof e === 'string' && e.startsWith('aee ')))) fail(`command ${where}: invalid examples`);

    // Arguments
    const args = c.arguments ?? [];
    if (!Array.isArray(args)) fail(`command ${where}: arguments must be an array`);
    let optionalSeen = false;
    const argNames = new Set();
    for (const [j, a] of (Array.isArray(args) ? args : []).entries()) {
      if (!isObject(a) || !TOKEN.test(a.name ?? '') || typeof a.summary !== 'string' || typeof a.required !== 'boolean' ||
          keysWithin(a, ['name', 'summary', 'required', 'values', 'type', 'variadic', 'max']).length) { fail(`command ${where}: invalid argument #${j}`); continue; }
      if (argNames.has(a.name)) fail(`command ${where}: duplicate argument ${a.name}`);
      argNames.add(a.name);
      if (a.required && optionalSeen) fail(`command ${where}: required argument after optional`);
      if (!a.required) optionalSeen = true;
      if (a.variadic && j !== args.length - 1) fail(`command ${where}: variadic argument must be last`);
      if (a.values !== undefined && (!Array.isArray(a.values) || !a.values.length)) fail(`command ${where}: invalid values for ${a.name}`);
      if (a.type !== undefined && !['string', 'path', 'identifier'].includes(a.type)) fail(`command ${where}: invalid argument type`);
    }

    // Options
    const optionSpecs = new Map();
    const names = new Set();
    for (const ref of c.options ?? []) {
      const spec = typeof ref === 'string' ? { ref } : ref;
      if (!isObject(spec) || keysWithin(spec, ['ref', 'values', 'repeatable', 'aliases', 'when', 'requiredWhen', 'required']).length || !Object.hasOwn(raw.options, spec.ref)) {
        fail(`command ${where}: unsupported option declaration ${JSON.stringify(ref)}`); continue;
      }
      if (optionSpecs.has(spec.ref)) fail(`command ${where}: duplicate option ${spec.ref}`);
      const def = raw.options[spec.ref];
      const merged = { ...def, ...spec, name: spec.ref };
      if (spec.required !== undefined && typeof spec.required !== 'boolean') fail(`command ${where}: invalid required on ${spec.ref}`);
      if (spec.values && (def.type !== 'enum' || !spec.values.every(v => def.values.includes(v)))) fail(`command ${where}: option ${spec.ref} values must narrow the definition`);
      for (const n of [spec.ref, ...(spec.aliases ?? [])]) {
        if (!TOKEN.test(n) || names.has(n) || Object.hasOwn(GLOBAL_OPTIONS, n)) fail(`command ${where}: option name collision ${n}`);
        names.add(n);
      }
      for (const key of ['when', 'requiredWhen']) {
        if (spec[key] !== undefined && !conditionValid(spec[key], args, raw.options)) fail(`command ${where}: invalid ${key} on ${spec.ref}`);
      }
      const allowed = RESTRICTED[spec.ref];
      if (allowed && !allowed.includes(id)) fail(`command ${where}: option ${spec.ref} is not permitted here by the contract`);
      optionSpecs.set(spec.ref, merged);
    }
    const shorts = [...optionSpecs.values()].map(o => o.short).filter(Boolean);
    if (new Set(shorts).size !== shorts.length) fail(`command ${where}: short option collision`);

    // Safety classification (fail closed on anything missing or ambiguous)
    if (!EFFECTS.includes(c.effect)) fail(`command ${where}: effect must be read or write`);
    const verb = c.path[c.path.length - 1];
    if (c.effect === 'read') {
      if (c.gate !== undefined || c.gateRules !== undefined || c.target !== undefined) fail(`command ${where}: read commands carry no gate or target`);
      if (optionSpecs.has('yes') || optionSpecs.has('dry-run')) fail(`command ${where}: read commands cannot declare --yes or --dry-run`);
      if (READ_VERBS.includes(verb) && providerContactOf(c) !== 'none') fail(`command ${where}: read-only verb cannot contact a provider`);
    }
    if (c.effect === 'write') {
      if (READ_VERBS.includes(verb)) fail(`command ${where}: read-only verb cannot be a write`);
      if (!GATES.includes(c.gate)) fail(`command ${where}: write requires a gate classification`);
      const rules = c.gateRules ?? [];
      if (!Array.isArray(rules)) fail(`command ${where}: gateRules must be an array`);
      for (const r of Array.isArray(rules) ? rules : []) {
        if (!isObject(r) || !GATES.includes(r.gate) || typeof r.reason !== 'string' || !conditionValid(r.when, args, raw.options, optionSpecs) ||
            keysWithin(r, ['when', 'gate', 'reason', 'target']).length) fail(`command ${where}: invalid gate rule`);
        if (r.target !== undefined) checkTarget(r.target, r.gate, where, args, optionSpecs, fail);
      }
      for (const r of Array.isArray(rules) ? rules : []) {
        if (GATES.includes(r?.gate) && GATES.includes(c.gate) && GATES.indexOf(r.gate) < GATES.indexOf(c.gate)) fail(`command ${where}: gate rule cannot weaken ${c.gate} to ${r.gate}`);
      }
      const gates = [c.gate, ...(Array.isArray(rules) ? rules.map(r => r.gate) : [])];
      const promptable = gates.some(g => g === 'confirmation' || g === 'consent');
      if (promptable !== optionSpecs.has('yes')) fail(`command ${where}: --yes must be declared exactly when a confirmation or consent gate applies`);
      if (c.stability !== 'hidden' && !optionSpecs.has('dry-run')) fail(`command ${where}: mutating commands must support --dry-run`);
      checkTarget(c.target, c.gate, where, args, optionSpecs, fail);
    }
    if (c.interactiveOnly && c.effect !== 'write') fail(`command ${where}: interactiveOnly applies to writes`);
    commands.push({ ...c, id, arguments: args, optionSpecs, aliases: c.aliases ?? [] });
  }

  // Groups cannot also be commands; aliases cannot collide with paths or each other.
  for (const g of groups) if (byPath.has(g)) fail(`path ${g.replace('.', ' ')} is both a command and a group`);
  const aliasIndex = new Map();
  for (const c of commands) {
    for (const alias of c.aliases) {
      if (!Array.isArray(alias) || !alias.length || alias.length > 3 || !alias.every(t => typeof t === 'string' && TOKEN.test(t))) { fail(`command ${c.id}: invalid alias`); continue; }
      const key = alias.join('.');
      if (byPath.has(key) || groups.has(key) || aliasIndex.has(key) || (alias.length === 1 && Object.hasOwn(raw.domains, key))) fail(`alias collision ${alias.join(' ')}`);
      aliasIndex.set(key, c);
    }
  }
  for (const d of Object.keys(raw.domains)) if (!commands.some(c => c.path[0] === d)) fail(`domain ${d} has no actions`);

  // Legacy inventory: verbatim routes and options of the existing parsers.
  if (!Array.isArray(raw.legacy) || !isObject(raw.legacyOptions)) fail('legacy and legacyOptions are required');
  else {
    const seen = new Set();
    for (const l of raw.legacy) {
      if (!isObject(l) || !TOKEN.test(l.command ?? '') || typeof l.route !== 'string' || typeof l.canonical !== 'string' ||
          !Object.hasOwn(raw.legacyOptions, l.parser) || keysWithin(l, ['command', 'route', 'canonical', 'parser']).length || seen.has(l.command)) fail(`invalid legacy entry ${l?.command}`);
      seen.add(l?.command);
    }
    for (const [p, list] of Object.entries(raw.legacyOptions)) {
      if (!Array.isArray(list) || !list.every(o => /^--?[a-z][a-z0-9-]*$/.test(o))) fail(`invalid legacy options for ${p}`);
    }
  }
  if (problems.length) throw new RegistryError(problems);

  const index = new Map(commands.map(c => [c.id, c]));
  for (const [k, c] of aliasIndex) index.set(k, c);
  return deepFreeze({ schema: raw.schema, contract: raw.contract, domains: raw.domains, options: raw.options, commands, index, groups, legacy: raw.legacy, legacyOptions: raw.legacyOptions });
}

function conditionValid(when, args, options, optionSpecs) {
  if (!isObject(when) || !Object.keys(when).length) return false;
  return Object.entries(when).every(([name, values]) => {
    if (!Array.isArray(values) || !values.length) return false;
    const a = args.find(x => x.name === name);
    if (a) return !a.values || values.every(v => a.values.includes(v));
    const o = optionSpecs?.get(name) ?? (options[name] && { ...options[name] });
    return Boolean(o) && (o.type !== 'enum' || values.every(v => (o.values ?? []).includes(v)));
  });
}

// Existing targets default to native ownership. AEE consent instead names one exact resource.
function checkTarget(target, gate, where, args, optionSpecs, fail) {
  if (target !== undefined) {
    if (!isObject(target) || keysWithin(target, ['require', 'root', 'rootWhen', 'scope', 'ownership', 'resource']).length) { fail(`command ${where}: invalid target`); return; }
    if (target.ownership !== undefined && !['aee', 'native'].includes(target.ownership)) fail(`command ${where}: invalid resource ownership`);
    if (target.require !== undefined && (!Array.isArray(target.require) || !target.require.every(r => typeof r === 'string'))) { fail(`command ${where}: invalid target.require`); return; }
    for (const r of target.require ?? []) if (!optionSpecs.has(r)) fail(`command ${where}: target requires undeclared option ${r}`);
    if ((target.root === 'required' || target.rootWhen) && !optionSpecs.has('root')) fail(`command ${where}: root rule requires --root`);
    if (target.root !== undefined && target.root !== 'required') fail(`command ${where}: target.root must be "required"`);
    if (target.rootWhen !== undefined && !conditionValid(target.rootWhen, args, {}, optionSpecs)) fail(`command ${where}: invalid rootWhen`);
    if (target.scope !== undefined && !['project', 'local', 'global'].includes(target.scope)) fail(`command ${where}: invalid fixed scope`);
    if (target.resource !== undefined) {
      const r = target.resource;
      if (!isObject(r) || keysWithin(r, ['kind', 'argument', 'option']).length || !TOKEN.test(r.kind ?? '') ||
          (typeof r.argument === 'string') === (typeof r.option === 'string') ||
          (r.argument !== undefined && !args.some(a => a.name === r.argument && a.required && a.type === 'identifier' && !a.variadic)) ||
          (r.option !== undefined && optionSpecs.get(r.option)?.type !== 'identifier')) fail(`command ${where}: invalid exact resource selector`);
    }
  }
  if (gate !== 'consent') return;
  if (target?.ownership === 'aee') {
    if (!target.resource || target.scope !== 'project' || (target.require ?? []).includes('harness') || target.root || target.rootWhen)
      fail(`command ${where}: AEE consent requires an exact project resource, without a harness or external root`);
    return;
  }
  const req = target?.require ?? [];
  const harness = req.includes('harness') || args.some(a => a.name === 'harness' && a.required);
  const scope = req.includes('scope') || typeof target?.scope === 'string';
  const root = target?.root === 'required' || req.includes('root') || Boolean(target?.rootWhen);
  if (!harness || !scope || !root) fail(`command ${where}: consent requires explicit harness, scope and root rule`);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    if (value instanceof Map) for (const v of value.values()) deepFreeze(v);
    else if (!(value instanceof Set)) for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/**
 * Duplicate object keys at any depth, as JSON paths. JSON.parse keeps only the last duplicate,
 * so a silently overwritten definition would otherwise pass validation. Input must be valid JSON.
 * @param {string} text
 * @returns {string[]}
 */
export function duplicateKeys(text) {
  const found = [];
  const stack = []; // {type: 'object'|'array', keys?: Set<string>, path: string, index?: number, expectKey?: boolean, key?: string}
  const pathOf = () => {
    const top = stack[stack.length - 1];
    return top ? (top.type === 'object' ? `${top.path}.${top.key}` : `${top.path}[${top.index}]`) : '$';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const top = stack[stack.length - 1];
    if (ch === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (top?.type === 'object' && top.expectKey) {
        const key = JSON.parse(text.slice(i, j + 1));
        if (top.keys.has(key)) found.push(`${top.path}.${key}`);
        top.keys.add(key);
        top.key = key;
        top.expectKey = false;
      }
      i = j;
    } else if (ch === '{' || ch === '[') {
      const path = pathOf();
      stack.push(ch === '{' ? { type: 'object', keys: new Set(), path, expectKey: true, key: '' } : { type: 'array', path, index: 0 });
    } else if (ch === '}' || ch === ']') {
      stack.pop();
    } else if (ch === ',' && top) {
      if (top.type === 'object') top.expectKey = true;
      else top.index++;
    }
  }
  return found;
}

/** Strict registry JSON: syntax errors and duplicate keys fail closed. @param {string} text */
export function parseRegistryText(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new RegistryError([`malformed registry JSON (${error.message})`]);
  }
  const duplicates = duplicateKeys(text);
  if (duplicates.length) throw new RegistryError(duplicates.map(p => `duplicate key ${p}`));
  return raw;
}

/** Load and validate the shipped registry. @param {{ path?: string, handlers?: Record<string, unknown> }} [opts] */
export function loadRegistry(opts = {}) {
  let text;
  try {
    text = readFileSync(opts.path ?? REGISTRY_PATH, 'utf8');
  } catch (error) {
    throw new RegistryError([`cannot read registry (${error.message})`]);
  }
  return validateRegistry(parseRegistryText(text), opts);
}

/** Non-hidden actions under a prefix (help, suggestions, completion). */
export function visibleChildren(registry, prefix) {
  const out = new Map();
  for (const c of registry.commands) {
    if (c.stability === 'hidden' || c.path.length <= prefix.length || !prefix.every((t, i) => c.path[i] === t)) continue;
    const token = c.path[prefix.length];
    const isGroup = c.path.length > prefix.length + 1;
    if (!out.has(token)) out.set(token, isGroup ? { token, group: true } : { token, command: c });
  }
  return [...out.values()].sort((a, b) => a.token.localeCompare(b.token));
}

/**
 * Static completion model generated from the registry (consumed by INT-09D completion).
 * Contains only registry enumerations; executes nothing.
 */
export function completionModel(registry) {
  return {
    schema: 'aee.cli.completion/v1',
    globalOptions: Object.entries(GLOBAL_OPTIONS).map(([name, o]) => ({ long: `--${name}`, short: o.short ? `-${o.short}` : null, takesValue: o.type === 'path' })),
    commands: registry.commands.filter(c => c.stability !== 'hidden').map(c => ({
      path: c.path,
      arguments: c.arguments.map(a => ({ name: a.name, values: a.values ?? null, type: a.type ?? 'string' })),
      options: [...c.optionSpecs.values()].map(o => ({ long: [`--${o.name}`, ...(o.aliases ?? []).map(a => `--${a}`)], short: o.short ? `-${o.short}` : null,
        takesValue: !['boolean'].includes(o.type), values: o.type === 'enum' ? o.values : null, path: o.type === 'path' })),
    })),
  };
}
