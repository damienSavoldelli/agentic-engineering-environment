// @ts-check
// Contextual help rendered only from registry metadata. Never loads handlers or services.
import { GLOBAL_OPTIONS, providerContactOf, visibleChildren } from './registry.mjs';
import { EXIT } from './result.mjs';

const GATE_TAG = { consent: 'consent required', authorization: 'owner authorization', refused: 'refused' };
const tag = c => [c.availability === 'planned' ? 'unavailable: planned' : null, c.stability === 'experimental' ? 'experimental' : null, GATE_TAG[c.gate] ?? null, c.gateRules?.length ? 'conditional gates' : null].filter(Boolean);
const label = c => (tag(c).length ? `  [${tag(c).join(', ')}]` : '');
const pad = (s, n) => s + ' '.repeat(Math.max(1, n - s.length));

/** Structured help model (also the --json `data` payload). */
export function helpModel(registry, path) {
  const command = path.length ? registry.index.get(path.join('.')) : null;
  if (command && command.path.length === path.length) {
    return {
      kind: 'aee.help', version: 1, level: 'action', path: command.path, summary: command.summary,
      synopsis: synopsis(command), availability: command.availability, stability: command.stability, owner: command.owner,
      effect: command.effect, gate: command.gate ?? null, gateRules: (command.gateRules ?? []).map(r => ({ when: r.when, gate: r.gate, reason: r.reason, ...((r.target ?? command.target) ? { target: r.target ?? command.target } : {}) })),
      provider: command.provider, providerContact: providerContactOf(command), target: command.target ?? null,
      arguments: command.arguments.map(a => ({ name: a.name, required: a.required, values: a.values ?? null, summary: a.summary })),
      options: [...command.optionSpecs.values()].map(o => ({ name: o.name, short: o.short ?? null, aliases: o.aliases ?? [], type: o.type, values: o.type === 'enum' ? o.values : null, summary: o.summary })),
      examples: command.examples ?? [], legacy: command.legacy ?? null,
    };
  }
  const children = visibleChildren(registry, path).map(c => c.group
    ? { name: c.token, group: true, summary: `${visibleChildren(registry, [...path, c.token]).length} actions` }
    : { name: c.token, summary: c.command.summary, availability: c.command.availability, stability: c.command.stability, gate: c.command.gate ?? null, gateRules: c.command.gateRules ?? [] });
  const domains = path.length ? [] : Object.entries(registry.domains).map(([name, d]) => ({ name, summary: d.summary, stability: d.stability }));
  return { kind: 'aee.help', version: 1, level: path.length ? 'group' : 'root', path, summary: path.length === 1 ? registry.domains[path[0]]?.summary ?? null : null, domains, commands: children };
}

function synopsis(c) {
  const args = c.arguments.map(a => (a.required ? `<${a.name}>` : `[${a.name}]`) + (a.variadic ? '...' : '')).join(' ');
  return ['aee', ...c.path, args, c.optionSpecs.size ? '[options]' : '', c.passthrough ? '[-- passthrough]' : ''].filter(Boolean).join(' ');
}

/** Human help text. */
export function renderHelp(model) {
  const lines = [];
  if (model.level === 'root') {
    lines.push('usage: aee [global-options] <domain> <action> [arguments] [options]', '', 'Commands:');
    for (const c of model.commands.filter(c => !c.group && !model.domains.some(d => d.name === c.name))) lines.push(`  ${pad(c.name, 14)}${c.summary}${label(c)}`);
    lines.push('', 'Domains:');
    for (const d of model.domains) lines.push(`  ${pad(d.name, 14)}${d.summary}${d.stability === 'experimental' ? '  [experimental]' : ''}`);
    lines.push('', 'Global options:', ...globalLines(),
      '', 'Planned commands report "unavailable" (exit 5) until implemented; legacy forms (install, status, claude-quota, run, ...)',
      'remain available through the compatibility facade: python3 aee help.', 'Use aee <domain> -h or aee help <domain> [action].',
      'Shell completion (bash, zsh): source <(aee completion zsh); AEE never edits shell startup files.');
    return lines.join('\n') + '\n';
  }
  if (model.level === 'group') {
    lines.push(`usage: aee ${model.path.join(' ')} <action> [arguments] [options]`);
    if (model.summary) lines.push('', model.summary);
    lines.push('', 'Actions:');
    for (const c of model.commands) lines.push(`  ${pad(c.name, 14)}${c.summary}${c.group ? '' : label(c)}`);
    return lines.join('\n') + '\n';
  }
  lines.push(`usage: ${model.synopsis}`, '', model.summary, '');
  lines.push(`Availability: ${model.availability === 'planned' ? `unavailable (planned, ${model.owner})` : 'implemented'}; stability: ${model.stability}`);
  const contact = { required: ' (contacts a provider)', conditional: ' (may contact a provider through an authorized snapshot command)', none: '' }[model.providerContact] ?? '';
  lines.push(`Effect: ${model.effect}${contact}${model.gate ? `; gate: ${model.gate}` : ''}`);
  if (model.target) lines.push(...targetLines(model.target));
  for (const r of model.gateRules) {
    lines.push(`  when ${condition(r.when)}: ${r.gate} (${r.reason})`);
    if (r.target) lines.push(...targetLines(r.target, '    '));
  }
  if (model.arguments.length) {
    lines.push('', 'Arguments:');
    for (const a of model.arguments) lines.push(`  ${pad(a.name, 20)}${a.summary}${a.values ? ` (${a.values.join('|')})` : ''}${a.required ? '' : ' [optional]'}`);
  }
  if (model.options.length) {
    lines.push('', 'Options:');
    for (const o of model.options) {
      const flags = [o.short ? `-${o.short}` : null, `--${o.name}`, ...o.aliases.map(a => `--${a}`)].filter(Boolean).join(', ');
      lines.push(`  ${pad(flags + (o.type === 'boolean' ? '' : ' VALUE'), 30)}${o.summary}${o.values ? ` (${o.values.join('|')})` : ''}`);
    }
  }
  lines.push('', 'Global options: -h -V -v/-vv/-vvv -q --json --no-color --non-interactive --debug -C DIR (see aee -h)');
  if (model.examples.length) lines.push('', 'Examples:', ...model.examples.map(e => `  ${e}`));
  if (model.legacy) lines.push('', `Legacy form (unchanged): aee ${model.legacy}`);
  lines.push('', `Exit codes: ${Object.entries(EXIT).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  return lines.join('\n') + '\n';
}

function globalLines() {
  const text = {
    help: 'Contextual help', version: 'Program version (root only)', verbose: 'Diagnostics on stderr (-vv, -vvv); presentation only',
    quiet: 'Suppress non-error stderr', json: 'One aee.cli/v1 envelope on stdout', 'no-color': 'Disable ANSI styling',
    'non-interactive': 'Never prompt', debug: '-vvv plus stack traces', directory: 'Project resolution root (no chdir)',
  };
  return Object.entries(GLOBAL_OPTIONS).map(([n, o]) => `  ${pad([o.short ? `-${o.short}` : null, `--${n}`].filter(Boolean).join(', ') + (o.type === 'path' ? ' DIR' : ''), 22)}${text[n]}`);
}

// The same explicit target constraints used by dispatch are visible before invoking a write.
const condition = when => Object.entries(when).map(([k, v]) => `${k}=${v.join('|')}`).join(' ');
function targetLines(target, indent = '  ') {
  const lines = [];
  if (target.require?.length) lines.push(`${indent}Requires explicit ${target.require.map(n => `--${n}`).join(', ')}`);
  if (target.root === 'required') lines.push(`${indent}Requires explicit --root`);
  if (target.rootWhen) lines.push(`${indent}Requires explicit --root when ${condition(target.rootWhen)}`);
  if (target.scope) lines.push(`${indent}Target scope: ${target.scope}`);
  if (target.resource) lines.push(`${indent}Exact ${target.resource.kind} resource: ${target.resource.argument ? `<${target.resource.argument}>` : `--${target.resource.option}`}`);
  return lines;
}
