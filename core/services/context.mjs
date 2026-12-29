// Explicit, read-only context preparation. No discovery, telemetry, dispatch or admission.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, normalize, resolve } from 'node:path';
import { sha256, safePath } from './installation.mjs';
import { managedSections } from './rules.mjs';
import { snapshot, validEvidence } from '../mission-evidence.mjs';
import { buildMissionEnvelope } from '../mission-contract.mjs';

export const CONTEXT_VERSION = 'aee-context/1';
export const CONTEXT_ROLES = ['Orchestrator', 'Executor', 'Explorer', 'Validator', 'Reviewer'];
const KINDS = ['instruction', 'security', 'specification', 'acceptance', 'role', 'input', 'evidence', 'decision', 'finding', 'author-reasoning', 'peer-verdict'];
const INLINE = new Set(['instruction', 'security', 'specification', 'acceptance', 'role']);
const GATES = new Set(['Validator', 'Reviewer']);
const MAX_FILE = 256 * 1024, MAX_TOTAL = 1024 * 1024, MAX_PACKET = 512 * 1024;
const bytes = value => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
const text = value => typeof value === 'string' && value.trim().length > 0;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const requireThat = (ok, message) => { if (!ok) throw new Error(message); };
const digest = value => sha256(JSON.stringify(value));
const withoutContent = ({ content, ...entry }) => entry;
const sameSemantics = e => JSON.stringify([e.authority, e.scope, e.applicability, e.roles, e.kind, e.origin]);
const allowed = (e, role) => e.roles.includes(role) && (!GATES.has(role) ||
  (!['decision', 'author-reasoning', 'peer-verdict'].includes(e.kind) && (e.kind !== 'finding' || e.origin === role)));

function assertInventory(inventory) {
  requireThat(inventory?.version === CONTEXT_VERSION && Array.isArray(inventory.entries) &&
    inventory.fingerprint === digest(inventory.entries.map(withoutContent)), 'invalid inventory fingerprint');
  for (const e of inventory.entries) requireThat(text(e.content) || e.content === '', 'inventory content required');
  for (const e of inventory.entries) requireThat(sha256(e.content) === e.sha256 && bytes(e.content) === e.sizeBytes, 'inventory content changed');
}

function descriptor(source) {
  requireThat(source && text(source.id) && /^[a-zA-Z0-9_-]{1,64}$/.test(source.id), 'invalid context id');
  requireThat(text(source.path) && !isAbsolute(source.path) && normalize(source.path) === source.path &&
    !source.path.split('/').includes('..'), 'context path must be normalized and workspace-relative');
  requireThat(['project', 'component', 'mission'].includes(source.authority), 'invalid authority; global instructions remain harness-owned');
  requireThat(text(source.scope) && text(source.applicability), 'scope and applicability are required');
  requireThat(Array.isArray(source.roles) && source.roles.length && new Set(source.roles).size === source.roles.length &&
    source.roles.every(r => CONTEXT_ROLES.includes(r)), 'invalid roles');
  requireThat(KINDS.includes(source.kind) && ['owner', 'author', 'external', ...CONTEXT_ROLES].includes(source.origin), 'invalid kind or origin');
  return { id: source.id, path: source.path, authority: source.authority, scope: source.scope,
    applicability: source.applicability, roles: CONTEXT_ROLES.filter(r => source.roles.includes(r)), kind: source.kind, origin: source.origin };
}

/** Reads only explicit ordinary UTF-8 files. Metadata retains every authority/applicability. */
export async function inventoryContext({ directory, sources }) {
  requireThat(isAbsolute(directory ?? '') && lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink(), 'explicit directory required');
  const root = realpathSync(directory);
  requireThat(Array.isArray(sources) && sources.length > 0 && sources.length <= 128, 'select 1–128 context sources');
  const selected = sources.map(descriptor);
  requireThat(new Set(selected.map(s => s.id)).size === selected.length, 'duplicate context id');
  const cache = new Map();
  let total = 0;
  for (const source of selected) {
    if (cache.has(source.path)) continue;
    const file = safePath(root, source.path), stat = lstatSync(file);
    requireThat(stat.isFile() && stat.size <= MAX_FILE, 'context source must be a bounded regular file');
    const buffer = readFileSync(file);
    total += buffer.length;
    requireThat(buffer.length <= MAX_FILE && total <= MAX_TOTAL, 'selected context exceeds byte bound');
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
    cache.set(source.path, { content, sha256: sha256(buffer), sizeBytes: buffer.length });
  }
  // Existing evidence contract supplies the path/hash reference, checked against the actual read.
  const evidence = await snapshot(root, [...cache.keys()]);
  requireThat(evidence.every(e => e.sha256 === cache.get(e.path).sha256), 'context changed during inventory');
  const entries = selected.map(s => {
    const body = cache.get(s.path);
    if (s.kind === 'instruction') requireThat(!managedSections(body.content).errors.length, 'invalid managed instruction sections');
    return { ...s, ...body };
  });
  const groups = new Map();
  for (const e of entries) groups.set(e.sha256, [...(groups.get(e.sha256) ?? []), e]);
  const duplicates = [...groups].filter(([, group]) => group.length > 1).map(([sha256, group]) => ({
    sha256, ids: group.map(e => e.id), sameSemantics: new Set(group.map(sameSemantics)).size === 1,
  }));
  const metadata = entries.map(withoutContent);
  return { version: CONTEXT_VERSION, fingerprint: digest(metadata), entries, duplicates,
    selectedBytes: entries.reduce((n, e) => n + e.sizeBytes, 0), uniqueFileBytes: total, evidence };
}

/** Content-free inventory for storage/transmission; full inventory is local preparation data. */
export function contextMetadata(inventory) {
  return { ...inventory, entries: inventory.entries.map(withoutContent) };
}

/** No inference from configured rules: loaded proofs are caller attestations for this session. */
export function buildRoleContext({ inventory, role, session, loaded = [] }) {
  assertInventory(inventory);
  requireThat(CONTEXT_ROLES.includes(role) && text(session), 'role and current session are required');
  requireThat(Array.isArray(loaded), 'loaded proofs must be an array');
  const bodies = [], entries = [], retrieval = [], keys = new Map();
  for (const e of inventory.entries.filter(e => allowed(e, role))) {
    const entry = withoutContent(e);
    const proof = loaded.find(p => p.id === e.id && p.sha256 === e.sha256 && p.session === session && p.via === 'native-harness');
    if (proof) entries.push({ ...entry, representation: 'native-loaded' });
    else if (!INLINE.has(e.kind)) {
      entries.push({ ...entry, representation: 'retrieve' });
      retrieval.push({ path: e.path, sha256: e.sha256, sizeBytes: e.sizeBytes });
    } else {
      // Share a body only when both the exact bytes AND instruction semantics match.
      const key = e.sha256 + sameSemantics(e);
      if (!keys.has(key)) {
        const id = `body-${bodies.length + 1}`;
        keys.set(key, id);
        bodies.push({ id, content: e.content });
      }
      entries.push({ ...entry, representation: 'inline', body: keys.get(key) });
    }
  }
  const uniqueRetrieval = [...new Map(retrieval.map(e => [e.path, e])).values()];
  const packet = { version: CONTEXT_VERSION, role, inventoryFingerprint: inventory.fingerprint, entries, bodies,
    retrieval: uniqueRetrieval, loading: { basis: 'caller-attested exact id/hash/session; otherwise mandatory content inline',
      sessionBinding: sha256(session),
      isolation: 'instruction boundary only; native permissions govern file access' } };
  requireThat(bytes(packet) <= MAX_PACKET, 'role context exceeds packet bound; narrow explicit inputs without dropping mandatory content');
  return packet;
}

/** Explicit subsequent retrieval, bounded to this packet and checked against its fingerprints. */
export async function retrieveContext({ directory, packet, ids }) {
  requireThat(Array.isArray(ids) && ids.length > 0 && ids.length <= 128 && new Set(ids).size === ids.length, 'explicit unique retrieval ids required');
  const entries = ids.map(id => packet.entries.find(e => e.id === id && e.representation === 'retrieve'));
  requireThat(entries.every(Boolean), 'retrieval outside role packet');
  const inventory = await inventoryContext({ directory, sources: entries });
  requireThat(inventory.entries.every((e, i) => e.sha256 === entries[i].sha256), 'retrieval content changed');
  return inventory.entries.map(({ id, path, sha256, content }) => ({ id, path, sha256, content }));
}

/** Existing mission envelope + bounded continuity facts; no new session manager. */
export function buildContextHandoff({ packet, mission, candidate, remainingWork, decisions = [], unresolved = [],
  stoppingConditions, createdAt, expiresAt }) {
  requireThat(candidate && text(candidate.id) && Array.isArray(candidate.evidence) && candidate.evidence.length > 0 &&
    candidate.evidence.every(e => text(e.path) && hash(e.sha256)), 'candidate identity and evidence required');
  requireThat(text(mission?.id) && text(mission.prompt) && Array.isArray(mission.acceptance) && mission.acceptance.length > 0 &&
    mission.acceptance.every(text) && Array.isArray(mission.outputs) && mission.outputs.every(text), 'mission objective, acceptance and outputs required');
  for (const list of [remainingWork, stoppingConditions]) requireThat(Array.isArray(list) && list.length > 0 && list.length <= 16 && list.every(text), 'bounded work and stopping conditions required');
  requireThat(instant(createdAt) && instant(expiresAt) && Date.parse(expiresAt) > Date.parse(createdAt), 'handoff freshness interval required');
  requireThat(Array.isArray(decisions) && Array.isArray(unresolved) && decisions.length <= 16 && unresolved.length <= 16, 'bounded decision/finding references required');
  for (const [ids, kind] of [[decisions, 'decision'], [unresolved, 'finding']]) {
    requireThat(ids.every(id => packet.entries.some(e => e.id === id && e.kind === kind)), 'handoff reference outside role context');
  }
  requireThat(!GATES.has(packet.role) || decisions.length === 0, 'independent gates cannot receive author decisions');
  const envelope = buildMissionEnvelope({ mission, inputEvidence: packet.entries.map(({ path, sha256 }) => ({ path, sha256 })),
    dependencies: [{ id: candidate.id, result: { status: 'completed' }, evidence: candidate.evidence }], candidateId: candidate.id });
  const body = { version: CONTEXT_VERSION, role: packet.role, contextFingerprint: digest(packet), envelope,
    candidateId: candidate.id, remainingWork, decisions, unresolved, stoppingConditions, createdAt, expiresAt,
    admission: 'Fresh native lifecycle admission is required; this handoff grants no authority.' };
  requireThat(bytes(body) <= 16384, 'handoff exceeds 16 KiB; use bounded evidence references');
  return { ...body, fingerprint: digest(body) };
}

/** Verify on receipt; freshness and file integrity never confer lifecycle admission. */
export async function verifyContextHandoff({ directory, packet, handoff, now, session }) {
  if (!handoff || !packet) return false;
  const { fingerprint, ...body } = handoff;
  if (!instant(now) || !instant(body.createdAt) || !instant(body.expiresAt) || fingerprint !== digest(body) || body.contextFingerprint !== digest(packet) || body.role !== packet.role ||
      Date.parse(now) < Date.parse(body.createdAt) || Date.parse(now) >= Date.parse(body.expiresAt)) return false;
  if (packet.entries.some(e => e.representation === 'native-loaded') && (!text(session) || sha256(session) !== packet.loading.sessionBinding)) return false;
  try { return await validEvidence(realpathSync(directory), [...body.envelope.inputEvidence, ...body.envelope.candidateEvidence]); }
  catch { return false; }
}

/** Equivalent selected content; compare a full inline baseline to the same role's packet. */
export function measureRoleContext({ inventory, packet }) {
  assertInventory(inventory);
  const selected = inventory.entries.filter(e => allowed(e, packet.role));
  requireThat(packet.inventoryFingerprint === inventory.fingerprint &&
    JSON.stringify(packet.entries.map(e => e.id)) === JSON.stringify(selected.map(e => e.id)), 'measurement requires equivalent selection');
  const before = { version: CONTEXT_VERSION, role: packet.role, entries: selected };
  const selectedContentBytes = selected.reduce((n, e) => n + e.sizeBytes, 0);
  const inlineContentBytes = packet.bodies.reduce((n, b) => n + bytes(b.content), 0);
  const loadedContentBytes = packet.entries.filter(e => e.representation === 'native-loaded').reduce((n, e) => n + e.sizeBytes, 0);
  const referenceContentBytes = packet.entries.filter(e => e.representation === 'retrieve').reduce((n, e) => n + e.sizeBytes, 0);
  const beforeBytes = bytes(before), afterBytes = bytes(packet);
  return { role: packet.role, selectedContentBytes, inlineContentBytes, loadedContentBytes, referenceContentBytes,
    redundantInlineBytesRemoved: selectedContentBytes - inlineContentBytes - loadedContentBytes - referenceContentBytes,
    beforeTransmittedBytes: beforeBytes, afterTransmittedBytes: afterBytes, transmittedReductionBytes: beforeBytes - afterBytes,
    transmittedReductionPercent: Number((100 * (beforeBytes - afterBytes) / beforeBytes).toFixed(2)),
    retrieval: { files: packet.retrieval.length, contentBytes: packet.retrieval.reduce((n, e) => n + e.sizeBytes, 0), referencesBytes: bytes(packet.retrieval) },
    repeatedInstructionLoading: 'unknown outside explicit caller-attested loaded proofs',
    tokens: 'not measured', subscriptionSavings: 'not inferred', telemetry: 'not activated' };
}

/**
 * Runtime consumption check (INT-09G.6.1) for a runner mission's `context` binding {packet, handoff}: the bound
 * file fingerprints, the handoff's own verification at `now` (packet fingerprint, freshness, carried input and
 * candidate evidence) through `verifyContextHandoff`, and an Executor packet/handoff addressed to this mission.
 * Read-only; a failure is never repaired here. Revalidation is explicit: rebuild the handoff when its state changed,
 * then re-plan to obtain a new binding.
 * @returns {Promise<{valid: true} | {valid: false, reason: string, next: string}>}
 */
const NEXT_CONTEXT = 'rebuild the handoff from current evidence for this mission, then re-plan with aee workflow plan';
const nested = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
/** Carried paths a mission would write: a bound mission must not edit the state its handoff describes. */
export const selfWrittenContext = (handoff, outputs) => [...(handoff?.envelope?.inputEvidence ?? []), ...(handoff?.envelope?.candidateEvidence ?? [])]
  .map(e => e.path).filter(p => outputs.some(o => nested(p.replace(/\/$/, ''), o.replace(/\/$/, ''))));
export async function verifyContextBinding({ directory, mission, now }) {
  const refuse = reason => ({ valid: false, reason, next: NEXT_CONTEXT });
  try {
    const root = realpathSync(directory);
    const { packet: p, handoff: h } = mission.context;
    await snapshot(root, [p.path, h.path]); // path safety: workspace-relative regular files only
    const files = [p, h].map(r => ({ r, data: readFileSync(resolve(root, r.path)) }));
    if (files.some(f => sha256(f.data) !== f.r.sha256)) return refuse('packet or handoff changed since planning');
    const [packet, handoff] = files.map(f => JSON.parse(f.data.toString('utf8')));
    if (packet?.role !== 'Executor' || handoff?.role !== 'Executor') return refuse('context is not an Executor packet and handoff');
    if (handoff.envelope?.mission?.id !== mission.id) return refuse('handoff is addressed to another mission');
    const written = selfWrittenContext(handoff, mission.outputs);
    if (written.length) return refuse(`mission outputs overwrite evidence its handoff carries (${written.join(', ')}); bind only missions with separate outputs`);
    if (!instant(now) || !instant(handoff.expiresAt) || Date.parse(now) >= Date.parse(handoff.expiresAt)) return refuse('handoff expired at execution time');
    if (!await verifyContextHandoff({ directory: root, packet, handoff, now })) return refuse('handoff verification failed (fingerprint, freshness or carried evidence)');
    return { valid: true };
  } catch { return refuse('context binding unreadable or malformed'); }
}
