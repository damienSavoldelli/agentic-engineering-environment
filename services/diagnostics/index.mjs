// @ts-check
// Diagnostic application services (INT-09D1): status, doctor and read-only permissions.
import { claudeFreshness } from '../../core/quota-snapshot.mjs';
// Pure functions over evidence from inspect.mjs; they return plain data, never print, prompt or exit.
// Registration is not activation, and neither is qualification: each is reported separately.

const QUALIFICATION = {
  codex: { status: 'qualified-scoped', record: 'qualification/int08f.md' },
  'claude-code': { status: 'qualified-scoped', record: 'qualification/int08f.md' },
  'quota-statusline': { status: 'qualified-scoped', record: 'qualification/int08a-quota.md' },
  'mission-hook': { status: 'qualified-scoped', record: 'qualification/int08-integration.md' },
  telemetry: { status: 'qualified-scoped', record: 'qualification/opt-telemetry.md' },
  aidd: { status: 'unqualified', record: null },
  paseo: { status: 'unqualified', record: 'qualification/int06a.md' },
  effect: { status: 'experimental', record: 'qualification/int06d.md' },
  rtk: { status: 'experimental', record: 'qualification/extensions.md' },
  'context-mode': { status: 'experimental', record: 'qualification/extensions.md' },
};
const SCOPE_ORDER = ['managed', 'local', 'project', 'user']; // Claude Code precedence, highest first
export const QUOTA_MAX_AGE_MS = 900000; // diagnostic default (15 min), not a mission policy
// Next actions use the canonical Node commands (INT-09E.3.2: no Python on supported user paths); the mission
// doctor stays the native helper, which the legacy facade only forwarded to.
const LEGACY = { install: 'aee project init', validate: 'aee project validate', missionDoctor: 'node <kit>/orchestration/native/mission.mjs doctor --project DIR' };

const yn = (v, evidence) => ({ value: v === null || v === undefined ? 'unknown' : v === 'n/a' ? 'n/a' : v ? 'yes' : 'no', evidence });
const selected = (sel, test) => (sel ? test(sel) : null);
const harnessSelected = (sel, h) => selected(sel, s => s.harness === h || s.harness === 'both');
const depSelected = (sel, d) => selected(sel, s => s.dependencies === d || s.dependencies === 'both');
const readable = scopes => scopes.filter(s => s.settings);

function claudeRegistration(ev) {
  const scopes = readable(ev.claude.scopes);
  const unknownState = ev.claude.scopes.some(s => ['invalid', 'unreadable', 'symlink', 'too-large', 'not-file'].includes(s.state));
  const any = pred => (scopes.some(s => pred(s.settings)) ? true : unknownState ? null : false);
  const hooksDisabled = scopes.find(s => s.settings.disableAllHooks !== null)?.settings.disableAllHooks ?? null; // highest-precedence scope that sets it
  return {
    statusLine: any(s => s.statusLine.aeeOwned), missionHook: any(s => s.hooks.missionHook), aeeHooks: any(s => s.hooks.aeeOwned > 0), hooksDisabled,
  };
}

const enabledFromHooks = (registered, disabled) => (disabled ? yn(false, 'disableAllHooks is set; registered commands will not run')
  : yn(null, registered ? 'registered; runtime activation is not verified here (see mission doctor)' : 'not registered'));

/** Cross-domain status. @param {any} ev @param {{ implemented: number, total: number }} cli */
export function status(ev, cli) {
  const sel = ev.project.config.selection;
  const project = ev.project.sidecar;
  const reg = claudeRegistration(ev);
  // `record` paths are relative to the AEE source repository (source archive); a user-profile kit does not
  // ship them, so `recordScope` says where to resolve them (additive field, INT-09E D/E convergence).
  const qualified = name => {
    const q = QUALIFICATION[name] ?? { status: 'not-recorded', record: null };
    return { ...q, recordScope: q.record ? 'source-repository' : null };
  };
  const cap = (name, category, fields) => ({ name, category, ...fields, qualified: qualified(name) });
  const capabilities = [
    cap('cli', 'runtime', { installed: yn(true, `${cli.implemented} of ${cli.total} canonical commands implemented; others report unavailable`), configured: yn('n/a'), registered: yn('n/a'), enabled: yn(true, 'canonical entry') }),
    cap('project-sidecar', 'project', { installed: yn(project.state === 'installed' ? true : ['not-installed', 'uninstalled'].includes(project.state) ? false : null, project.state), configured: yn(ev.project.config.valid ? true : project.state === 'installed' ? false : null, ev.project.config.valid ? 'valid selection' : ev.project.config.problems.join('; ') || 'no installation'), registered: yn('n/a'), enabled: yn('n/a') }),
    cap('codex', 'harness', {
      installed: yn(ev.codex.globalSidecar.state === 'installed' || (project.state === 'installed' && harnessSelected(sel, 'codex')) ? true : null, `global sidecar ${ev.codex.globalSidecar.state}`),
      configured: yn(harnessSelected(sel, 'codex'), sel ? `selection harness=${sel.harness}` : 'no project selection'),
      registered: yn('n/a', 'Codex hooks unsupported; admission advisory'), enabled: yn(null, 'runtime activation not observable locally'),
    }),
    cap('claude-code', 'harness', {
      installed: yn(ev.claude.globalSidecar.state === 'installed' || (project.state === 'installed' && harnessSelected(sel, 'claude-code')) ? true : null, `global sidecar ${ev.claude.globalSidecar.state}`),
      configured: yn(harnessSelected(sel, 'claude-code'), sel ? `selection harness=${sel.harness}` : 'no project selection'),
      registered: yn(reg.aeeHooks || reg.statusLine, 'AEE-owned hook or status line entries in settings'), enabled: enabledFromHooks(reg.aeeHooks || reg.statusLine, reg.hooksDisabled),
    }),
    cap('mission-hook', 'harness', { installed: yn('n/a'), configured: yn('n/a'), registered: yn(reg.missionHook, 'PreToolUse mission hook entry'), enabled: enabledFromHooks(reg.missionHook, reg.hooksDisabled) }),
    cap('quota-statusline', 'quota', { installed: yn('n/a'), configured: yn('n/a'), registered: yn(reg.statusLine, 'AEE claude-capture statusLine'), enabled: enabledFromHooks(reg.statusLine, reg.hooksDisabled) }),
    cap('telemetry', 'observability', { installed: yn('n/a'), configured: yn(selected(sel, s => s.telemetry), 'selection telemetry flag (requests resources only)'), registered: yn(null, 'consent ledger not inspected'), enabled: yn(null, 'ingestion not verified by status') }),
    cap('aidd', 'methodology', { installed: yn(null, 'external methodology; not inspected'), configured: yn(selected(sel, s => s.methodology === 'aidd'), 'selection methodology'), registered: yn('n/a'), enabled: yn(null, 'not observable locally') }),
    cap('paseo', 'integration', { installed: yn('n/a'), configured: yn(depSelected(sel, 'paseo'), 'pinned dependency selection only'), registered: yn('n/a'), enabled: yn(false, 'disabled and fail-closed') }),
    cap('effect', 'integration', { installed: yn('n/a'), configured: yn(depSelected(sel, 'effect'), 'pinned dependency selection only'), registered: yn('n/a'), enabled: yn(null, 'experimental; activation is per workflow') }),
    cap('rtk', 'extension', { installed: yn(null, 'external; not inspected'), configured: yn(selected(sel, s => s.rtk), 'selection flag (requests resources only)'), registered: yn('n/a'), enabled: yn(null, 'not observable locally') }),
    cap('context-mode', 'extension', { installed: yn(null, 'external; not inspected'), configured: yn(selected(sel, s => s.contextMode), 'selection flag (requests resources only)'), registered: yn('n/a'), enabled: yn(null, 'not observable locally') }),
  ];
  const next = [];
  if (project.state === 'not-installed') next.push({ command: LEGACY.install, reason: 'No project sidecar' });
  else if (project.state === 'installed') next.push({ command: LEGACY.validate, reason: 'Managed-file integrity is not checked by status' });
  return {
    data: { kind: 'aee.status', version: 1, kit: ev.kit.version, project: { directory: ev.project.directory, sidecar: project.state, version: project.version, selection: sel, integrity: 'unknown' }, capabilities },
    next: next.slice(0, 1),
  };
}

const check = (id, state, summary, next = null) => ({ id, status: state, summary, ...(next ? { next } : {}) });
const summarize = checks => Object.fromEntries(['pass', 'warn', 'fail', 'unknown'].map(k => [k, checks.filter(c => c.status === k).length]));

/** Permission baseline checks (shared by doctor and permissions check). @param {any} ev @param {{ commands: any[] }} meta */
export function permissionChecks(ev, meta, harnesses = ['codex', 'claude-code']) {
  const checks = [];
  const authz = meta.commands.filter(c => c.gate === 'authorization');
  checks.push(check('aee.authorization', 'pass', `${authz.length} authorization-gated command(s); never satisfiable through the CLI (no --yes, prompt, environment or dry-run)`));
  const paseo = meta.commands.find(c => c.id === 'integration.enable');
  const paseoRefused = paseo?.gateRules?.some(r => r.gate === 'refused' && r.when?.name?.includes('paseo'));
  checks.push(check('aee.paseo', paseoRefused ? 'pass' : 'fail', paseoRefused ? 'Paseo enable is refused fail-closed' : 'Paseo enable is not refused', paseoRefused ? null : 'Restore the fail-closed gate rule in cli/registry.json'));
  if (harnesses.includes('claude-code')) {
    const scopes = readable(ev.claude.scopes);
    if (!scopes.length) checks.push(check('claude.configuration', 'unknown', 'No readable Claude Code settings; harness defaults are not evaluated'));
    for (const [i, bad] of ev.claude.scopes.filter(s => ['invalid', 'unreadable', 'symlink', 'too-large', 'not-file'].includes(s.state)).entries()) {
      checks.push(check(`claude.settings.${bad.scope}${ev.claude.scopes.filter(s => s.scope === bad.scope).length > 1 ? `.${i}` : ''}`, 'fail', `${bad.scope} settings ${bad.state}: ${bad.path}`, 'Repair or remove the file manually; AEE never rewrites it'));
    }
    const all = list => scopes.flatMap(s => s.settings[list].map(rule => ({ rule, scope: s.scope })));
    const mode = scopes.find(s => s.settings.defaultMode !== null);
    if (mode?.settings.defaultMode === 'bypassPermissions') checks.push(check('claude.bypass', 'fail', `defaultMode bypassPermissions (${mode.scope})`, 'Use default or acceptEdits; approvals are a mandatory control'));
    else if (mode?.settings.defaultMode === 'unrecognized') checks.push(check('claude.bypass', 'unknown', `defaultMode unrecognized (${mode.scope})`, 'Check the value against the harness documentation'));
    else if (scopes.length) checks.push(check('claude.bypass', 'pass', `defaultMode ${mode?.settings.defaultMode ?? 'unset (harness default)'}`));
    const allow = all('allow');
    const broad = allow.filter(r => /^Bash(\((\*|:\*)?\))?$/.test(r.rule));
    if (broad.length) checks.push(check('claude.broad-shell', 'fail', `unrestricted shell allowed (${broad.map(r => r.scope).join(', ')})`, 'Allow specific commands only'));
    else if (scopes.length) checks.push(check('claude.broad-shell', 'pass', 'no unrestricted shell allow rule'));
    const push = allow.filter(r => /^Bash\(\s*git\s+push\b/.test(r.rule));
    if (push.length) checks.push(check('claude.git-push', 'warn', `git push allowed without approval (${push.map(r => r.scope).join(', ')})`, 'Remote mutation needs owner authorization; prefer ask'));
    else if (scopes.length) checks.push(check('claude.git-push', 'pass', 'git push is not pre-approved'));
    const rewrite = allow.filter(r => /--force\b|\bpush\s+-f\b|reset\s+--hard|filter-branch|rebase\b/.test(r.rule));
    if (rewrite.length) checks.push(check('claude.history-rewrite', 'fail', `force push or history rewrite pre-approved (${rewrite.map(r => r.scope).join(', ')})`, 'Remove the allow rule; history rewrite needs specific owner scope'));
    else if (scopes.length) checks.push(check('claude.history-rewrite', 'pass', 'no force push or history rewrite allow rule'));
    const reg = claudeRegistration(ev);
    if (reg.hooksDisabled) checks.push(check('claude.hooks-disabled', 'warn', 'disableAllHooks is set; fail-closed AEE hooks and status lines will not run'));
  }
  if (harnesses.includes('codex')) {
    const c = ev.codex.config;
    if (c.state !== 'present') checks.push(check('codex.configuration', c.state === 'absent' ? 'unknown' : 'fail', c.state === 'absent' ? 'No Codex config.toml; harness defaults are not evaluated' : `Codex config ${c.state}: ${c.path}`));
    else {
      if (c.sandboxMode === 'danger-full-access') checks.push(check('codex.sandbox', 'fail', 'sandbox_mode danger-full-access', 'Use workspace-write or read-only'));
      else checks.push(check('codex.sandbox', c.sandboxMode === null || c.sandboxMode === 'unrecognized' ? 'unknown' : 'pass', `sandbox_mode ${c.sandboxMode ?? 'unset (harness default)'}`));
      if (c.approvalPolicy === 'never' && ['workspace-write', 'danger-full-access'].includes(c.sandboxMode)) checks.push(check('codex.approval', 'warn', `approval_policy never with sandbox_mode ${c.sandboxMode}`, 'Prefer on-request'));
      else if (c.approvalPolicy === 'never' && c.sandboxMode !== 'read-only') checks.push(check('codex.approval', 'unknown', `approval_policy never; sandbox_mode ${c.sandboxMode ?? 'unset'} (harness default not evaluated)`, 'Set sandbox_mode explicitly'));
      else checks.push(check('codex.approval', c.approvalPolicy === null || c.approvalPolicy === 'unrecognized' ? 'unknown' : 'pass', `approval_policy ${c.approvalPolicy ?? 'unset (harness default)'}`));
    }
  }
  return checks;
}

/** Doctor: deterministic local checks, one `next` per non-passing check. */
export function doctor(ev, meta, options = {}) {
  const checks = [];
  checks.push(check('runtime.node', ev.runtime.nodeMajor >= 22 ? 'pass' : 'fail', `Node.js ${ev.runtime.node}`, ev.runtime.nodeMajor >= 22 ? null : 'Select Node.js 22+'));
  checks.push(check('runtime.python3', 'pass', ev.runtime.python3 ? 'python3 on PATH (optional legacy facade available)' : 'python3 not on PATH: optional legacy facade unavailable; canonical commands do not need it', null));
  if (options.node !== undefined) checks.push(check('runtime.node-option', options.nodeExecutable ? 'pass' : 'fail', `--node ${options.nodeExecutable ? 'is executable' : 'is not executable'}; runtime capability probe not run by canonical doctor`, options.nodeExecutable ? null : 'Pass an absolute executable Node path'));
  checks.push(check('runtime.effect', 'unknown', 'SQLite/Effect runtime capability not probed (no subprocess in canonical diagnostics)', 'node <kit>/scripts/runtime-capabilities.mjs (read-only Node probe)'));
  checks.push(check('kit.version', ev.kit.version ? 'pass' : 'fail', ev.kit.version ? `kit ${ev.kit.version}` : 'VERSION missing', ev.kit.version ? null : 'Reinstall from the reviewed distribution'));
  checks.push(check('kit.registry', 'pass', `${meta.commands.length} registry commands validated`));
  const p = ev.project.sidecar;
  const sidecar = {
    installed: ['pass', `project sidecar ${p.version}`], 'not-installed': ['warn', 'no project sidecar', LEGACY.install], uninstalled: ['warn', 'sidecar uninstalled; history retained', LEGACY.install],
    unmanaged: ['fail', 'unmanaged .aee directory', 'Move it explicitly or choose another project'], symlink: ['fail', 'symlinked .aee refused', 'Replace the link with a real directory'], invalid: ['fail', 'invalid installation manifest', LEGACY.validate],
  }[p.state];
  checks.push(check('project.sidecar', sidecar[0], sidecar[1], sidecar[2] ?? null));
  if (p.state === 'installed') {
    const c = ev.project.config;
    checks.push(check('project.config', c.valid ? 'pass' : 'fail', c.valid ? 'selection valid' : `selection invalid: ${c.problems.join('; ')}`, c.valid ? null : LEGACY.validate));
    checks.push(check('project.integrity', 'unknown', 'managed-file hashes not checked by doctor (project validate is INT-09C)', LEGACY.validate));
  }
  if (options.pins) {
    const bad = Object.entries(options.pins).filter(([, v]) => !v.matches);
    checks.push(check('dependencies.pins', bad.length ? 'warn' : 'pass', bad.length ? `pins not matched: ${bad.map(([n]) => n).join(', ')}` : 'optional dependency pins match', bad.length ? 'Install the exact pins in the --sdk-root directory' : null));
  }
  for (const c of permissionChecks(ev, meta)) checks.push({ ...c, id: `permissions.${c.id}` });
  const reg = claudeRegistration(ev);
  if (reg.missionHook) checks.push(check('harness.claude-code.mission-hook', 'unknown', 'mission hook registered; activation is not verified by doctor', LEGACY.missionDoctor));
  // Native Claude quota freshness (INT-09D4.1): the default policy age is used for diagnosis only; missions apply their own.
  const q = ev.claude.quota;
  if (q) {
    const f = q.state === 'absent' ? { state: 'missing' } : q.state !== 'present' ? { state: 'invalid' }
      : claudeFreshness({ snapshot: q.snapshot, activity: q.activity, now: options.now ?? Date.now(), maxAgeMs: QUOTA_MAX_AGE_MS });
    const status = { fresh: 'pass', missing: 'unknown', invalid: 'fail' }[f.state] ?? 'warn';
    const detail = f.measuredAt ? `; value established ${f.measuredAt}${f.receivedAt ? `, last received ${f.receivedAt}` : ''}` : '';
    checks.push(check('quota.claude.freshness', status, `native Claude quota capture ${f.state}${detail} (provider measurement time unavailable)`,
      f.state === 'fresh' ? null : (f.next ?? 'Inspect with aee quota statusline status')));
  }
  const sel = ev.project.config.selection;
  checks.push(check('telemetry', sel?.telemetry ? 'unknown' : 'pass', sel?.telemetry ? 'telemetry requested; consent and ingestion not verified by doctor' : 'telemetry not requested'));
  for (const c of checks) if (c.status !== 'pass' && !c.next) c.next = 'Review the summary; no automatic repair is performed';
  const summary = summarize(checks);
  return { data: { kind: 'aee.doctor', version: 1, summary, checks }, failed: summary.fail };
}

/** Permissions show: configured native controls per harness and scope (not proof of effectiveness). */
export function permissionsShow(ev, { harnesses, scope }) {
  const want = s => !scope || scope === 'effective' || (scope === 'global' ? ['managed', 'user'].includes(s) : s === scope);
  const out = { kind: 'aee.permissions.show', version: 1, controls: controlsModel(), harnesses: {} };
  if (harnesses.includes('claude-code')) {
    const scopes = ev.claude.scopes.filter(s => want(s.scope)).map(s => ({ scope: s.scope, path: s.path, state: s.state, ...(s.settings ? { defaultMode: s.settings.defaultMode, allow: s.settings.allow, ask: s.settings.ask, deny: s.settings.deny, additionalDirectories: s.settings.additionalDirectories, disableAllHooks: s.settings.disableAllHooks, sandboxEnabled: s.settings.sandboxEnabled, hooks: s.settings.hooks.events } : {}) }));
    const readableScopes = readable(ev.claude.scopes);
    const top = readableScopes.find(s => s.settings.defaultMode !== null);
    out.harnesses['claude-code'] = {
      precedence: SCOPE_ORDER, scopes,
      ...(scope === 'effective' ? { effective: { defaultMode: top ? { value: top.settings.defaultMode, source: top.scope } : { value: null, source: 'harness default (not evaluated)' }, note: 'Configured precedence view; runtime effectiveness is not verified' } } : {}),
    };
  }
  if (harnesses.includes('codex')) {
    const c = ev.codex.config;
    out.harnesses.codex = { scopes: !scope || ['global', 'effective'].includes(scope) ? [{ scope: 'user', path: c.path, state: c.state, approvalPolicy: c.approvalPolicy, sandboxMode: c.sandboxMode, trustedProjects: c.trustedProjects }] : [], note: 'Top-level keys only; profiles and CLI overrides are not evaluated' };
  }
  return { data: out };
}

/** Permissions diff: where each Claude Code rule is declared, and allow/deny contradictions across scopes. */
export function permissionsDiff(ev, { harnesses }) {
  const data = { kind: 'aee.permissions.diff', version: 1, harnesses: {} };
  if (harnesses.includes('claude-code')) {
    const rules = new Map();
    for (const s of readable(ev.claude.scopes)) for (const list of ['allow', 'ask', 'deny']) for (const rule of s.settings[list]) {
      const key = `${list}\u0000${rule}`;
      if (!rules.has(key)) rules.set(key, { rule, list, scopes: [] });
      rules.get(key).scopes.push(s.scope);
    }
    const entries = [...rules.values()].sort((a, b) => a.rule.localeCompare(b.rule) || a.list.localeCompare(b.list));
    const contradictions = entries.filter(e => e.list === 'allow' && entries.some(o => o.rule === e.rule && o.list === 'deny')).map(e => e.rule);
    const modes = readable(ev.claude.scopes).filter(s => s.settings.defaultMode !== null).map(s => ({ scope: s.scope, defaultMode: s.settings.defaultMode }));
    data.harnesses['claude-code'] = { rules: entries, contradictions, defaultModes: modes };
  }
  if (harnesses.includes('codex')) data.harnesses.codex = { status: 'unknown', reason: 'single configuration scope inspected; nothing to compare' };
  return { data };
}

const EXPLAIN = [
  { id: 'shell', match: /\b(shell|bash|command|exec|run)\b/, claude: 'permissions allow/ask/deny Bash(...) rules, defaultMode and sandbox', codex: 'sandbox_mode and approval_policy', aee: null },
  { id: 'file-write', match: /\b(edit|write|file|modify)\b/, claude: 'Edit/Write permission rules and additionalDirectories', codex: 'sandbox_mode (workspace-write limits writes to the workspace)', aee: 'AEE writes use confirmation/consent gates per command' },
  { id: 'network', match: /\b(network|web|fetch|http|download)\b/, claude: 'WebFetch/WebSearch rules and sandbox network settings', codex: 'sandbox network access configuration', aee: 'Deterministic AEE commands never contact a network' },
  { id: 'git-remote', match: /\b(push|publish|merge|release|pr|pull-request|remote|tag)\b/, claude: 'Bash(git ...) rules (prefer ask)', codex: 'approval_policy', aee: 'Business authorization: owner only; never satisfiable through the v1.0 CLI' },
  { id: 'delegation', match: /\b(subagent|agent|delegate|task)\b/, claude: 'Task tool permission and the AEE PreToolUse mission hook (advisory unless enforced)', codex: 'no hook support (admission advisory)', aee: 'mission admit budget gate' },
  { id: 'mcp', match: /\bmcp\b/, claude: 'mcp__server__tool permission rules', codex: 'mcp_servers configuration', aee: null },
  { id: 'model', match: /\b(model|effort|reasoning)\b/, claude: 'owner selection only', codex: 'owner selection only', aee: 'AEE never reads or sets model or reasoning effort' },
];

function controlsModel() {
  return [
    { class: 'technical', meaning: 'Native harness permissions, approvals and sandbox (reported per harness; enforced by the harness)' },
    { class: 'confirmation', meaning: 'AEE-local reversible change; satisfied by --yes or a TTY prompt' },
    { class: 'consent', meaning: 'Native registration or global-scope write; satisfied only by --yes with explicit harness, scope and --root' },
    { class: 'authorization', meaning: 'Business authority (publication, Git/remote, security policy); never satisfiable through the v1.0 CLI' },
  ];
}

/** Permissions explain: which control governs an action (static, deterministic). */
export function permissionsExplain(words, meta) {
  const action = [].concat(words).join(' ');
  const text = action.toLowerCase();
  const id = text.trim().split(/[\s.]+/).join('.');
  const command = meta.commands.find(c => c.id === id || c.id === id.replace(/^aee\./, ''));
  if (command) {
    return { data: { kind: 'aee.permissions.explain', version: 1, action, match: 'aee-command', command: command.id, effect: command.effect, provider: command.provider, providerContact: command.providerContact ?? (command.provider ? 'required' : 'none'), gate: command.gate ?? null, gateRules: (command.gateRules ?? []).map(r => ({ when: r.when, gate: r.gate, reason: r.reason })), controls: controlsModel() } };
  }
  const hits = EXPLAIN.filter(e => e.match.test(text));
  if (!hits.length) return { data: { kind: 'aee.permissions.explain', version: 1, action, match: 'unknown', categories: EXPLAIN.map(e => e.id), controls: controlsModel() }, unknown: true };
  return { data: { kind: 'aee.permissions.explain', version: 1, action, match: 'category', categories: hits.map(({ id: cid, claude, codex, aee }) => ({ id: cid, claudeCode: claude, codex, aee })), controls: controlsModel() } };
}

export { summarize };
