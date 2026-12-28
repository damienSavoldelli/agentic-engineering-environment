// Native lifecycle diagnostics for direct Claude Code / Codex sessions. Read-only and deterministic:
// it inspects settings files, instruction files and recorded mission state, never writes configuration,
// never approves worktree trust and never calls a model. Configuration describes the NEXT session; only
// recorded hook observations describe a running one, so a removed registration is never reported inactive.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
const HOOK = /mission\.mjs["']?\s+hook\b/;
const inside = (root, p) => p === root || p.startsWith(root + path.sep);
const mtime = p => stat(p).then(s => s.mtimeMs, () => null);

// Registered AEE Claude Code profile names (integrations/harnesses/claude-code/profiles) -> gate role.
export const GATE_PROFILES = { 'aee-validator': 'validator', 'aee-reviewer': 'reviewer' };

async function profileRegistered(projectDir, type) {
  if (!projectDir) return 'unknown';
  const file = path.join(projectDir, '.claude', 'agents', `${type}.md`);
  try {
    const info = await lstat(file);
    if (!info.isFile()) return 'invalid';
    const head = (await readFile(file, 'utf8')).split('\n').slice(0, 10).join('\n');
    return new RegExp(`^name:\\s*${type}\\s*$`, 'm').test(head) ? 'registered' : 'invalid';
  } catch { return 'absent'; }
}

// Declared role (model-selected subagent_type) -> observed metadata -> conservative classification.
// The declared type is never identity or authorization: `trust` is always `advisory`. Validation is
// granted only to an exact gate profile name, registered in this project's .claude/agents with the same
// name, whose role the mission declared, for a frozen candidate, at most once per role and candidate.
// Anything missing, look-alike or uncertain falls back to `execution` (the stricter threshold).
export async function classifyRole(input, { gates = [], projectDir = null, frozen = null, used = [] } = {}) {
  const raw = input?.tool_input?.subagent_type;
  const declared = typeof raw === 'string' ? raw.slice(0, 64) : null;
  const base = { declared, trust: 'advisory', registration: 'not-applicable', phase: 'execution' };
  if (!declared || !declared.trim()) return { ...base, classification: 'missing' };
  if (!Object.hasOwn(GATE_PROFILES, declared)) {
    const near = Object.keys(GATE_PROFILES).some(p => declared.trim().toLowerCase().replace(/[\s_]+/g, '-') === p);
    return { ...base, classification: near ? 'ambiguous' : 'other' };
  }
  const role = GATE_PROFILES[declared];
  const registration = await profileRegistered(projectDir, declared);
  const out = { ...base, role, registration };
  if (!gates.includes(role)) return { ...out, classification: 'undeclared-gate' };
  if (registration !== 'registered') return { ...out, classification: 'unregistered-gate' };
  if (!frozen) return { ...out, classification: 'no-frozen-candidate' };
  if (used.some(u => u.role === role && u.candidate === frozen)) return { ...out, candidate: frozen, classification: 'repeat-gate' };
  return { ...out, candidate: frozen, classification: 'gate-profile', phase: 'validation' };
}

// Extract AEE hook registrations from one settings file.
function registrations(settings) {
  const out = [];
  for (const entry of Array.isArray(settings?.hooks?.PreToolUse) ? settings.hooks.PreToolUse : []) {
    for (const h of Array.isArray(entry?.hooks) ? entry.hooks : []) {
      if (h?.type === 'command' && typeof h.command === 'string' && HOOK.test(h.command)) out.push({ matcher: entry.matcher ?? null, command: h.command });
    }
  }
  return out;
}

// Resolve the script and --dir of a registration against the project, flagging out-of-scope paths.
// Quotes are removed before splitting: paths containing spaces are not supported here.
async function inspectRegistration(reg, projectDir) {
  const tokens = reg.command.replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, () => projectDir).replace(/["']/g, '').split(/\s+/).filter(Boolean);
  const script = tokens.find(t => /mission\.mjs$/.test(t)) ?? null;
  const dirIndex = tokens.indexOf('--dir');
  const dir = dirIndex >= 0 ? tokens[dirIndex + 1] ?? null : null;
  const issues = [];
  const unresolved = [script, dir].some(p => p && p.includes('$'));
  if (!dir) issues.push('missing --dir (the hook refuses every launch)');
  for (const [label, p] of [['script', script], ['mission directory', dir]]) {
    if (!p || p.includes('$')) continue;
    if (!path.isAbsolute(p)) issues.push(`${label} is relative to the hook working directory: ${p}`);
    else if (!inside(projectDir, path.resolve(p))) issues.push(`${label} outside this project/worktree: ${p}`);
  }
  if (!/^(Agent\|Task|Task\|Agent|Agent|Task)$/.test(reg.matcher ?? '')) issues.push(`unexpected matcher ${JSON.stringify(reg.matcher)}`);
  const installed = unresolved || !script ? 'unknown' : (await lstat(path.resolve(projectDir, script)).then(s => s.isFile(), () => false)) ? 'installed' : 'missing-script';
  return { ...reg, script, dir, installed, issues };
}

async function sessionStart(transcript) {
  try {
    for (const line of (await readFile(transcript, 'utf8')).split('\n')) {
      try { const at = Date.parse(JSON.parse(line).timestamp); if (Number.isFinite(at)) return at; } catch { /* skip */ }
    }
  } catch { /* unreadable */ }
  return null;
}

async function findTranscript(base, session) {
  if (!base || !/^[\w-]{1,128}$/.test(session)) return null;
  for (const name of await readdir(base).catch(() => [])) {
    const file = path.join(base, name, `${session}.jsonl`);
    if (await lstat(file).then(s => s.isFile(), () => false)) return file;
  }
  return null;
}

// Configured (settings now) / installed (script present) / effective (observed for a session) hook state.
// decisions === null means the recorded observations could not be read (unreadable mission state).
// Unreadable settings or observations never yield an inactive verdict (`not-observed`) nor `stale-active`.
export async function hookState({ projectDir, decisions = [], session = null, env = process.env } = {}) {
  const observationsKnown = Array.isArray(decisions);
  if (!observationsKnown) decisions = [];
  projectDir = await realpath(projectDir).catch(() => projectDir);
  const configDir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const sources = [
    { scope: 'project-local', file: path.join(projectDir, '.claude', 'settings.local.json') },
    { scope: 'project', file: path.join(projectDir, '.claude', 'settings.json') },
    { scope: 'user', file: path.join(configDir, 'settings.json') }];
  const configured = [], unreadable = [];
  for (const s of sources) {
    let text;
    try { text = await readFile(s.file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') unreadable.push(s.scope); continue; }
    let json; try { json = JSON.parse(text); } catch { unreadable.push(s.scope); continue; }
    for (const reg of registrations(json)) configured.push({ scope: s.scope, ...(await inspectRegistration(reg, projectDir)) });
  }
  const issues = [];
  if (configured.length > 1) issues.push(`${configured.length} AEE hook registrations: each launch is admitted once per registration and observations become ambiguous`);
  if (configured.some(c => c.scope === 'user')) issues.push('user-scope registration applies to every project and worktree; register project-locally only');
  for (const c of configured) for (const i of c.issues) issues.push(`${c.scope}: ${i}`);
  if (unreadable.length) issues.push(`unreadable settings (${unreadable.join(', ')}): configuration undetermined`);
  // Deleting a file changes its directory mtime, so a removal is still dated.
  // The user configuration directory changes constantly, so only its settings file is dated.
  // An absent user settings file may have been deleted at an unknown time: configuration time is then unknown.
  // Likewise an absent project .claude/ directory (deleted with its settings) cannot date a removal.
  const userDated = await mtime(sources[2].file) !== null;
  const projectDated = await mtime(path.join(projectDir, '.claude')) !== null;
  const changes = (await Promise.all([...sources.map(s => mtime(s.file)), mtime(path.join(projectDir, '.claude'))])).filter(Number.isFinite);
  const configChangedAt = changes.length && userDated && projectDated ? Math.max(...changes) : null;
  const nextSession = unreadable.length ? 'undetermined' : configured.length ? 'will-register' : 'will-not-register';

  const configurationKnown = !unreadable.length;
  if (!observationsKnown) issues.push('recorded hook observations unreadable: running hook state undetermined');
  const hookRows = decisions.filter(d => d.via === 'hook' && d.observation);
  const sessions = [...new Set(hookRows.map(d => d.observation.session).filter(s => typeof s === 'string'))].sort();
  const current = { session, effective: 'undetermined', restartRequired: null, startedAt: null, lastObservedAt: null };
  let next;
  if (!session) {
    next = 'Effective state of the running session is undetermined: rerun with --session <session_id>, or restart Claude Code so the current configuration applies.';
  } else {
    const rows = hookRows.filter(d => d.observation.session === session);
    const base = await realpath(path.join(configDir, 'projects')).catch(() => null);
    const transcript = rows.find(r => typeof r.observation.transcript === 'string')?.observation.transcript ?? await findTranscript(base, session);
    const started = transcript ? await sessionStart(transcript) : null;
    const last = rows.length ? Math.max(...rows.map(r => Date.parse(r.decision.at)).filter(Number.isFinite)) : null;
    current.startedAt = started ? new Date(started).toISOString() : null;
    current.lastObservedAt = Number.isFinite(last) ? new Date(last).toISOString() : null;
    const changedSinceStart = started === null || configChangedAt === null ? null : configChangedAt > started;
    current.restartRequired = changedSinceStart;
    // An observation proves the current state only when it postdates a dated configuration.
    if (Number.isFinite(last) && configChangedAt !== null && last > configChangedAt) {
      current.effective = configured.length ? 'observed-active' : configurationKnown ? 'stale-active' : 'undetermined';
    } else if (Number.isFinite(last)) {
      current.effective = 'undetermined';
    } else {
      current.effective = changedSinceStart === false && !configured.length && configurationKnown && observationsKnown ? 'not-observed' : 'undetermined';
    }
    if (current.effective === 'stale-active') {
      current.restartRequired = true;
      next = 'The hook still runs in this session although no registration remains; restart Claude Code to deactivate it.';
    } else if (changedSinceStart) {
      next = 'Hook configuration changed after this session started; the running session may keep its previous hooks. Restart Claude Code for the configuration to apply.';
    } else if (!configurationKnown || !observationsKnown) {
      next = 'Hook configuration or recorded observations are unreadable; the running hook state is undetermined (a previously loaded hook may still run). Repair them, then check with doctor again.';
    } else if (changedSinceStart === null) {
      next = 'Session start or configuration time is unknown; treat the running hook state as undetermined and restart Claude Code before relying on it.';
    } else if (configured.length && current.effective !== 'observed-active') {
      next = 'Registered before this session started but not yet observed; the next real subagent launch records an observation (check with doctor again).';
    } else next = configured.length ? 'Hook observed in this session; no action.' : 'No registration and none observed in this session; launches are not hook-admitted.';
  }
  if (issues.length) next = `Fix: ${issues[0]}. Then: ${next}`;
  return { configured, nextSession, current, observedSessions: sessions.length, configChangedAt: configChangedAt ? new Date(configChangedAt).toISOString() : null,
    issues, next, limitations: ['Managed, plugin and command-line hook sources are not inspected.',
      'Next-session registration assumes Claude Code reads hook settings at session start (observed in INT-07G: deletion did not stop a running session).',
      'Observations distinguish, they do not authenticate (see hookObservations).'] };
}

// Instruction and worktree scope preflight. Native worktree trust is reported, never approved.
export async function preflight(projectDir) {
  const git = async (...args) => (await run('git', args, { cwd: projectDir })).stdout.trim();
  const root = await git('rev-parse', '--show-toplevel').then(r => realpath(r), () => null);
  const issues = [], warnings = [];
  if (!root) return { root: null, worktree: null, issues: ['not inside a Git repository: instruction scope undetermined'], warnings, instructions: {}, trust: 'native-owner-confirmation', next: 'Run from the repository or worktree root.' };
  const linked = await git('rev-parse', '--git-dir').then(async d => (await realpath(path.resolve(root, d))) !== (await realpath(path.resolve(root, await git('rev-parse', '--git-common-dir')))), () => null);
  const instructions = {};
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const file = path.join(root, name);
    const info = await lstat(file).catch(() => null);
    if (!info) { instructions[name] = 'missing'; continue; }
    const real = await realpath(file).catch(() => null);
    instructions[name] = real && inside(root, real) ? 'present' : 'outside-scope';
    if (instructions[name] === 'outside-scope') issues.push(`${name} resolves outside this worktree`);
  }
  if (instructions['AGENTS.md'] === 'missing') issues.push('AGENTS.md missing at the worktree root');
  if (instructions['CLAUDE.md'] === 'missing') issues.push('CLAUDE.md missing: Claude Code will not load the shared AGENTS.md policy');
  else if (instructions['CLAUDE.md'] === 'present' && !/AGENTS\.md/.test(await readFile(path.join(root, 'CLAUDE.md'), 'utf8'))) issues.push('CLAUDE.md does not reference AGENTS.md');
  // Claude Code also loads CLAUDE.md files from ancestor directories; Codex reads AGENTS.md from the Git root down.
  const ancestors = [];
  for (let dir = path.dirname(root); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    for (const name of ['CLAUDE.md', 'CLAUDE.local.md']) if (await lstat(path.join(dir, name)).then(() => true, () => false)) ancestors.push(path.join(dir, name));
  }
  if (ancestors.length) warnings.push(`ancestor instructions outside the worktree may also load in Claude Code: ${ancestors.join(', ')}`);
  if (await lstat(path.join(root, 'CLAUDE.local.md')).then(() => true, () => false)) warnings.push('CLAUDE.local.md present: private instructions specific to this checkout');
  const next = issues.length ? `Fix: ${issues[0]}.` : warnings.length ? 'Review the listed out-of-scope instructions before delegating.' : 'Instruction scope resolved within this worktree.';
  return { root, worktree: linked === null ? 'unknown' : linked ? 'linked' : 'main', instructions, ancestors, issues, warnings,
    trust: 'native-owner-confirmation', next,
    limitations: ['Native worktree/folder trust is confirmed by the owner in the harness; it is not inspected or approved here.',
      'Global instructions (user CLAUDE.md, Codex home AGENTS.md) load in addition; they are not read.'] };
}

// Deterministic next action for a native mission from its recorded state.
export function nextAction({ decisions = [], candidates = [], gates = [], declared = [], closure = null, remainingMs = null }) {
  if (closure?.status === 'completed-analysis') return 'Analysis completed without implementation qualification; preserve the evidence.';
  if (closure?.status === 'abandoned') return 'Mission abandoned without qualification; preserve historical evidence and refusals.';
  if (closure?.status === 'closed') return 'Mission closed. Move the state directory aside before the next begin; to remove the hook, delete its registration and restart Claude Code (a running session keeps it).';
  const last = decisions.at(-1)?.decision;
  // The budget gate's own owner action (INT-08A `next`) is reused verbatim; none weakens a control.
  if (last && !last.admit) return `Last admission refused (${last.phase}): stop new delegation and report to the owner (${last.reasons.slice(0, 2).join('; ')}).${Array.isArray(last.next) && last.next.length ? ` Owner action: ${last.next[0]}.` : ''}`;
  if (remainingMs !== null && remainingMs <= 0) return 'Deadline passed: stop and report to the owner; an extension requires an appended owner override.';
  if (!decisions.length) return 'Run admit --phase execution before delegated or long work.';
  // Same rule as the hook and closure: one failed freeze fails that candidate permanently.
  const bad = new Set(candidates.filter(c => c.structural?.status !== 'pass' || c.circular?.length).map(c => c.candidate));
  const latest = candidates.at(-1)?.candidate;
  const failed = latest !== undefined && bad.has(latest);
  const frozen = failed ? undefined : latest;
  if (failed) return 'Candidate failed a freeze (kept permanently): fix the reported structural/circular findings, commit a new candidate, then freeze again.';
  if (!frozen) return 'Freeze a clean committed candidate (freeze) before independent checks.';
  // Same rule as closure (INT-08D): a verdict stamped with an earlier freeze of the label no longer counts.
  const freezes = candidates.filter(c => c.candidate === frozen).length;
  const judged = gates.filter(g => g.candidate === frozen && (g.freeze === undefined || g.freeze === freezes));
  const missing = declared.filter(role => !judged.some(g => g.role === role));
  if (missing.length) return `Run independent ${missing.join(' and ')} in fresh contexts on ${frozen}, then record each with gate.`;
  const notPassed = declared.filter(role => judged.filter(g => g.role === role).at(-1)?.verdict !== 'pass');
  if (notPassed.length) return `Gate not passed (${notPassed.join(', ')}): admit --phase correction for the single bounded correction, or close and report.`;
  return `Close with close --candidate ${frozen} --admit.`;
}
