// @ts-check
// INT-09C.5 agent-domain services (cli-contract §2 `agent list|show|validate`). Read-only
// over the AEE role contracts (`agents/*.md`) and their dormant harness templates
// (`integrations/harnesses/claude-code/profiles/*.md`, `integrations/harnesses/codex/profiles/*.toml`).
// Native registration (`agent profile …`) is the C.2 harness service. Model, reasoning
// effort and permissions are owner-controlled and must never appear in a profile.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const ROLES = Object.freeze(['explorer', 'executor', 'validator', 'reviewer']);
const VARIANTS = Object.freeze({
  generic: role => `agents/${role}.md`,
  'claude-code': role => `integrations/harnesses/claude-code/profiles/${role}.md`,
  codex: role => `integrations/harnesses/codex/profiles/${role}.toml`,
});
/** Keys that would select model, effort, tools or permissions (owner-controlled). */
const FORBIDDEN = /^(model|model_reasoning_effort|reasoning_effort|effort|tools|allowed_tools|disallowed_tools|permissions|permissionMode|sandbox|sandbox_mode|approval_policy)$/i;

/** @param {string} code @param {string} message */
const diag = (code, message) => ({ code, message });
/** @param {string} text */
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** @param {string} rel */
function readVariant(rel) {
  const path = join(ROOT, rel);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) return null;
  return readFileSync(path, 'utf8');
}

/** Claude Code Markdown profile: `---` frontmatter of `key: value` lines, then the body. @param {string} text */
function parseMarkdownProfile(text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split('\n')) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) return null;
    fields[kv[1]] = kv[2];
  }
  return { fields, body: match[2].trim() };
}

/** Codex TOML profile: top-level `key = "string"` lines only (JSON-compatible strings). @param {string} text */
function parseTomlProfile(text) {
  const fields = {};
  for (const line of text.split('\n').filter(l => l.trim() && !l.trim().startsWith('#'))) {
    const kv = /^([A-Za-z_][\w-]*)\s*=\s*(".*")\s*$/.exec(line);
    if (!kv) return null;
    try { fields[kv[1]] = JSON.parse(kv[2]); } catch { return null; }
  }
  return { fields };
}

/** @param {string} role */
function inspectRole(role) {
  const errors = [];
  const variants = {};
  for (const [name, at] of Object.entries(VARIANTS)) {
    const text = readVariant(at(role));
    variants[name] = text === null ? { present: false, path: at(role) } : { present: true, path: at(role), sha256: sha256(text) };
    if (text === null) { errors.push(diag('variant-missing', `${name} profile missing`)); continue; }
    if (name === 'claude-code') {
      const parsed = parseMarkdownProfile(text);
      if (!parsed) { errors.push(diag('profile-syntax', 'claude-code profile frontmatter is invalid')); continue; }
      variants[name].name = parsed.fields.name ?? null;
      if (parsed.fields.name !== `aee-${role}`) errors.push(diag('profile-name', `claude-code profile name must be aee-${role}`));
      if (!parsed.fields.description) errors.push(diag('profile-description', 'claude-code profile needs a description'));
      for (const key of Object.keys(parsed.fields)) if (FORBIDDEN.test(key)) errors.push(diag('owner-controlled-key', `claude-code profile sets ${key}`));
      // Exactly name and description: any other native key (tools, hooks, MCP, isolation, …) is not an AEE profile field.
      if (Object.keys(parsed.fields).sort().join() !== 'description,name') errors.push(diag('profile-keys', 'claude-code profile requires exactly name and description'));
      variants[name].instructions = sha256(parsed.body);
    }
    if (name === 'codex') {
      const parsed = parseTomlProfile(text);
      if (!parsed) { errors.push(diag('profile-syntax', 'codex profile is not flat key = "string" TOML')); continue; }
      variants[name].name = parsed.fields.name ?? null;
      for (const key of Object.keys(parsed.fields)) if (FORBIDDEN.test(key)) errors.push(diag('owner-controlled-key', `codex profile sets ${key}`));
      const keys = Object.keys(parsed.fields).sort().join();
      if (keys !== 'description,developer_instructions,name') errors.push(diag('profile-keys', 'codex profile requires exactly name, description, developer_instructions'));
      if (parsed.fields.name !== `aee-${role}`) errors.push(diag('profile-name', `codex profile name must be aee-${role}`));
      variants[name].instructions = sha256(String(parsed.fields.developer_instructions ?? '').trim());
    }
  }
  const claude = variants['claude-code'];
  const codex = variants.codex;
  if (claude.instructions && codex.instructions && claude.instructions !== codex.instructions) {
    errors.push(diag('instructions-diverge', 'claude-code and codex instructions differ'));
  }
  return { role, name: `aee-${role}`, variants, errors };
}

/**
 * Lists AEE agent roles with their harness variants (paths relative to the AEE
 * distribution, content hashes only). Registration state is `agent profile list` (C.2).
 */
export function listAgents() {
  return { status: 'ok', kind: 'agent-list', agents: ROLES.map(role => {
    const info = inspectRole(role);
    return { role, name: info.name, variants: Object.fromEntries(Object.entries(info.variants).map(([k, v]) => [k, { present: v.present, sha256: v.sha256 ?? null }])),
      valid: info.errors.length === 0 };
  }), registration: 'project registration state: agent profile list (harness service)', errors: [] };
}

/**
 * Shows one AEE role: its generic role contract text (AEE-owned) and variant metadata.
 * @param {{ role: string }} input
 */
export function showAgent({ role }) {
  if (!ROLES.includes(role)) return { status: 'invalid', errors: [diag('role-unknown', 'Unknown role; use one of ' + ROLES.join(', '))] };
  const info = inspectRole(role);
  return { status: 'ok', kind: 'agent', role, name: info.name, contract: readVariant(VARIANTS.generic(role)), variants: info.variants,
    ownerControlled: 'model, reasoning effort and permissions stay in native settings', errors: info.errors };
}

/** Validates every role and harness variant (syntax, names, keys, consistency). Read-only. */
export function validateAgents() {
  const results = ROLES.map(inspectRole).map(r => ({ role: r.role, status: r.errors.length ? 'fail' : 'pass', errors: r.errors }));
  return { status: results.some(r => r.status === 'fail') ? 'fail' : 'ok', results, errors: [] };
}
