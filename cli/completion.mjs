// @ts-check
// Shell completion scripts generated from the registry completion model (INT-09D5, contract §4.5).
// Pure and static: the generated script contains only registry enumerations and calls no Node service,
// provider or network. Nothing here edits shell startup files; the user installs the printed script.
// Hidden and planned commands are not offered (completion lists what runs); help still lists them.
import { completionModel } from './registry.mjs';

export const COMPLETION_SHELLS = Object.freeze(['bash', 'zsh']);
export const COMPLETION_DEFERRED = Object.freeze(['fish', 'powershell']);

// Registry tokens are validated identifiers; quoting is still applied so no value can break the script.
const quote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
const words = list => quote([...new Set(list)].join(' '));

/** Builds the per-prefix tables shared by every supported shell. @param {any} registry */
export function completionTables(registry) {
  const model = completionModel(registry);
  const runnable = new Set(registry.commands.filter(c => c.availability === 'implemented' && c.stability !== 'hidden').map(c => c.path.join(' ')));
  const commands = model.commands.filter(c => runnable.has(c.path.join(' ')));
  const children = new Map(), options = new Map(), values = new Map(), argValues = new Map();
  const add = (map, key, items) => map.set(key, [...(map.get(key) ?? []), ...items]);
  for (const c of commands) {
    for (let i = 0; i < c.path.length; i++) add(children, c.path.slice(0, i).join(' '), [c.path[i]]);
    const key = c.path.join(' ');
    add(options, key, c.options.flatMap(o => [...o.long, ...(o.short ? [o.short] : [])]));
    for (const o of c.options) for (const flag of [...o.long, ...(o.short ? [o.short] : [])]) {
      if (o.values) values.set(`${key}|${flag}`, o.values);
      else if (o.path) values.set(`${key}|${flag}`, ['__path__']);
    }
    // Deferred completion shells are not offered as values of `aee completion` itself.
    add(argValues, key, c.arguments.flatMap(a => a.values ?? []).filter(v => key !== 'completion' || !COMPLETION_DEFERRED.includes(v)));
  }
  const globals = model.globalOptions.flatMap(o => [o.long, ...(o.short ? [o.short] : [])]);
  const globalPaths = model.globalOptions.filter(o => o.takesValue).flatMap(o => [o.long, ...(o.short ? [o.short] : [])]);
  return { children, options, values, argValues, globals, globalPaths };
}

function caseBlock(name, map, keyOf = k => k) {
  const arms = [...map.entries()].filter(([, v]) => v.length).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `    ${quote(keyOf(k))}) printf '%s' ${words(v)} ;;`);
  return [`${name}() {`, `  case "$1" in`, ...arms, '  esac', '}'].join('\n');
}

/** Bash 3.2+ functions (macOS default bash has no associative arrays). @param {ReturnType<typeof completionTables>} t */
function bashFunctions(t) {
  return [
    caseBlock('_aee_children', t.children),
    caseBlock('_aee_options', t.options),
    caseBlock('_aee_argvalues', t.argValues),
    caseBlock('_aee_values', t.values),
    `_aee_global_paths=${words(t.globalPaths)}`,
    `_aee_globals=${words(t.globals)}`,
    `_aee() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" prev="\${COMP_WORDS[COMP_CWORD-1]}" path="" i w kids vals candidate skip=0
  for ((i = 1; i < COMP_CWORD; i++)); do
    w="\${COMP_WORDS[i]}"
    if [ "$skip" = 1 ]; then skip=0; continue; fi
    case " $_aee_global_paths " in *" $w "*) skip=1; continue ;; esac
    case "$w" in -*) continue ;; esac
    kids=" $(_aee_children "$path") "
    case "$kids" in *" $w "*) path="\${path:+$path }$w" ;; esac
  done
  case " $_aee_global_paths " in *" $prev "*) COMPREPLY=(); while IFS= read -r candidate; do COMPREPLY+=("$candidate"); done < <(compgen -d -- "$cur"); return ;; esac
  vals="$(_aee_values "$path|$prev")"
  if [ "$vals" = "__path__" ]; then COMPREPLY=(); while IFS= read -r candidate; do COMPREPLY+=("$candidate"); done < <(compgen -f -- "$cur"); return; fi
  if [ -n "$vals" ]; then COMPREPLY=($(compgen -W "$vals" -- "$cur")); return; fi
  case "$cur" in -*) COMPREPLY=($(compgen -W "$(_aee_options "$path") $_aee_globals" -- "$cur")); return ;; esac
  COMPREPLY=($(compgen -W "$(_aee_children "$path") $(_aee_argvalues "$path")" -- "$cur"))
}`,
  ].join('\n');
}

/**
 * Completion script for one shell. zsh reuses the same generated functions through zsh's own
 * bashcompinit, so command data is generated once and never duplicated per shell.
 * @param {any} registry @param {string} shell
 */
export function completionScript(registry, shell) {
  if (!COMPLETION_SHELLS.includes(shell)) throw new Error(`completion for ${shell} is not available yet`);
  const body = bashFunctions(completionTables(registry));
  const header = `# aee ${shell} completion, generated from the AEE command registry (static; executes nothing).`;
  if (shell === 'bash') return `${header}\n# Install: source <(aee completion bash)   (add that line to ~/.bashrc yourself)\n${body}\ncomplete -o default -F _aee aee\n`;
  return `#compdef aee\n${header}\n# Install: source <(aee completion zsh)   (add that line to ~/.zshrc yourself, after compinit)\nautoload -U +X bashcompinit && bashcompinit\n${body}\ncomplete -o default -F _aee aee\n`;
}
