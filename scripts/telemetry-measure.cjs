// Deterministic, read-only mission measurement over existing native AIDD evidence.
// Reuses telemetry-context.cjs attribution; never collects, ingests, declares or calls a model.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ctx = require('./telemetry-context.cjs');

const INTERFACE = 'aee.mission-measurement/v1';
const FIELDS = ['input', 'cache_read', 'cache_write', 'cache_write_1h', 'output', 'reasoning'];
const ROLES = ['main', 'subagent', 'advisor', 'unknown'];
// Fields each supported native reader can supply; others are not applicable, not missing.
const TOOL_FIELDS = { codex: ['input', 'cache_read', 'cache_write', 'output', 'reasoning'], 'claude-code': FIELDS };
const validCounter = value => Number.isSafeInteger(value) && value >= 0;
// Length-prefixed framing so distinct input sets cannot produce the same hashed byte stream.
const frame = (hash, label, bytes = Buffer.alloc(0)) => {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes));
  hash.update(`${Buffer.byteLength(label)}:${label}${data.length}:`).update(data);
};
// Same duplicate semantics as telemetry-context.cjs: object keys sorted recursively, array order kept.
const canonical = value => JSON.stringify(value, (key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item);
// Native ledger `agent` first; Codex rows lacking it fall back to supplied rollout evidence.
function roleOf(row) {
  if (ctx.claudeAgents.has(row.agent)) return row.agent;
  const kind = row.tool === 'codex' ? row.observed?.rollout?.agent?.kind : undefined;
  return kind === 'main' ? 'main' : kind === 'child' || kind === 'subagent' ? 'subagent' : 'unknown';
}

// Per-field sums only (fields overlap by provider semantics); null stays unavailable, never zero.
// availability per field: measured (all rows valid), partial, unavailable (no valid value) or no-rows,
// so an unavailable counter is never read as zero consumption.
function consumption(rows, fields = FIELDS) {
  const valid = f => rows.filter(r => validCounter(r[f])).length;
  return {
    rows: rows.length,
    availability: Object.fromEntries(fields.map(f => [f, !rows.length ? 'no-rows' : valid(f) === rows.length ? 'measured'
      : valid(f) ? 'partial' : 'unavailable'])),
    measured: Object.fromEntries(FIELDS.map(f => [f, rows.reduce((s, r) => s + (validCounter(r[f]) ? r[f] : 0), 0)])),
    unavailable: Object.fromEntries(FIELDS.map(f => [f, rows.filter(r => r[f] == null).length])),
    invalid: Object.fromEntries(FIELDS.map(f => [f, rows.filter(r => r[f] != null && !validCounter(r[f])).length])),
  };
}

// Window start: explicit, or the earliest prospective native/AEE declaration of the task.
async function prepareWindow({ task, from, until, nativeBindings, store }) {
  const end = ctx.instant(until);
  if (from !== undefined) return { from, until, source: 'explicit', start: ctx.instant(from), end };
  const times = [];
  if (nativeBindings !== undefined) {
    const native = await ctx.nativeSessions(nativeBindings);
    for (const row of native.declarations) if (!row.none && row.task === task) times.push(ctx.instant(row.declared_at));
  }
  for (const row of await ctx.readDeclarations(store)) if (row.declared.task === task) times.push(ctx.instant(row.at));
  const before = times.filter(t => t < end);
  if (!before.length) throw new Error('No task declaration before --until; supply --from explicitly');
  const start = Math.min(...before);
  return { from: new Date(start).toISOString(), until, source: 'first-task-declaration', start, end };
}

// Inventory and integrity scan of relevant partitions; counts only, no row content retained in output.
async function scanPartitions(ledgerDir, start, end, hash) {
  const partitions = [], seen = new Map(), digests = {};
  const integrity = { malformedLines: 0, incompleteTailLines: 0, rowsOutsideWindow: 0, exactDuplicates: 0, conflictingDuplicates: 0 };
  const conflicted = new Set();
  for (const date of ctx.partitionDates(start, end)) {
    const file = path.join(ledgerDir, `${date}.jsonl`);
    if (!fs.existsSync(file)) { partitions.push({ date, state: 'missing', rows: 0, rowsInWindow: 0 }); continue; }
    const bytes = fs.readFileSync(file);
    frame(hash, `partition/${date}`, bytes);
    digests[date] = createHash('sha256').update(bytes).digest('hex');
    let rows = 0, inWindow = 0;
    const tail = { incomplete: 0 };
    // An unterminated, unparsable final line is an in-progress native append: incomplete, not malformed.
    for await (const line of ctx.lines(file, tail)) {
      rows++;
      let row;
      try { row = JSON.parse(line); ctx.instant(row.at); } catch { integrity.malformedLines++; continue; }
      if (typeof row.tool !== 'string' || typeof row.key !== 'string' || !row.key.trim()) { integrity.malformedLines++; continue; }
      const at = ctx.instant(row.at);
      if (at < start || at >= end) { integrity.rowsOutsideWindow++; continue; }
      inWindow++;
      const key = `${row.tool}\0${row.key}`, text = canonical(row);
      if (!seen.has(key)) seen.set(key, text);
      else if (seen.get(key) === text) integrity.exactDuplicates++;
      else if (!conflicted.has(key)) { conflicted.add(key); integrity.conflictingDuplicates++; }
    }
    integrity.incompleteTailLines += tail.incomplete;
    partitions.push({ date, state: rows ? 'present' : tail.incomplete ? 'incomplete' : 'empty', rows, rowsInWindow: inWindow });
  }
  return { partitions, integrity, uniqueRows: seen.size, digests };
}

function fingerprintFile(hash, label, file) {
  if (file === undefined || !fs.existsSync(file)) return frame(hash, `${label}/absent`);
  if (fs.statSync(file).isDirectory()) {
    for (const name of fs.readdirSync(file).filter(n => n.endsWith('.jsonl')).sort()) {
      frame(hash, `${label}/${name}`, fs.readFileSync(path.join(file, name)));
    }
  } else frame(hash, label, fs.readFileSync(file));
}

// Per-input digests with the same framing as the input fingerprint; null when the input cannot be read.
function inputDigests({ nativeBindings, store, rollouts, quotaSnapshots }) {
  const digest = (label, file) => {
    const h = createHash('sha256');
    try { fingerprintFile(h, label, file); return h.digest('hex'); } catch { return null; }
  };
  return [['native-bindings', digest('native-bindings', nativeBindings)], ['store', digest('store', store)],
    ...[...rollouts].sort().map(file => ['rollout', digest('rollout', file)]),
    ...[...quotaSnapshots].sort().map(file => ['quota-snapshot', digest('quota', file)])];
}
// Categories (never paths) whose inputs changed, appeared, disappeared or became unreadable.
function inputConsistency(before, after) {
  const changed = {}, unverifiable = {};
  after.forEach(([label, digest], index) => {
    const prior = before[index][1];
    if (digest === null || prior === null) unverifiable[label] = (unverifiable[label] ?? 0) + 1;
    else if (digest !== prior) changed[label] = (changed[label] ?? 0) + 1;
  });
  return { changed, unverifiable };
}

// Existing snapshots are account-level context only; no mission quota consumption is derived.
async function quotaContext(files, start, end) {
  if (!files.length) return { state: 'not-supplied', missionAttribution: 'not-inferred' };
  const { normalizeSnapshot } = await import('../core/budget-gate.mjs');
  const snapshots = files.map(file => {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    normalizeSnapshot(value);
    const at = Date.parse(value.capturedAt);
    return { provider: value.provider, source: value.source, capturedAt: new Date(at).toISOString(),
      position: at < start ? 'before-window' : at >= end ? 'at-or-after-window-end' : 'within-window',
      windows: value.windows, ...(value.limitReached !== undefined ? { limitReached: value.limitReached } : {}) };
  }).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.provider.localeCompare(b.provider));
  return { state: 'account-level-context', missionAttribution: 'not-inferred',
    reason: 'concurrent account activity shares the subscription quota', snapshots };
}

async function measure({ task, ledgerDir, nativeBindings, store, rollouts = [], from, until, maxLagSeconds,
  quotaSnapshots = [] }) {
  if (typeof task !== 'string' || !task.trim()) throw new Error('Missing --task');
  if (typeof ledgerDir !== 'string' || !fs.statSync(ledgerDir).isDirectory()) throw new Error('--ledger-dir must be a directory');
  if (typeof until !== 'string') throw new Error('Missing --until (explicit for determinism)');
  if (maxLagSeconds !== undefined && !(Number.isSafeInteger(maxLagSeconds) && maxLagSeconds >= 0)) {
    throw new Error('--max-lag-seconds must be a non-negative integer');
  }
  // Digests taken before any read; compared again after the attribution read (no retry).
  const inputs = { nativeBindings, store, rollouts, quotaSnapshots };
  const before = inputDigests(inputs);
  const window = await prepareWindow({ task, from, until, nativeBindings, store });
  if (window.start >= window.end) throw new Error('Empty or reversed interval');
  const hash = createHash('sha256');
  const scan = await scanPartitions(ledgerDir, window.start, window.end, hash);
  fingerprintFile(hash, 'native-bindings', nativeBindings);
  fingerprintFile(hash, 'store', store);
  for (const file of [...rollouts].sort()) fingerprintFile(hash, 'rollout', file);
  for (const file of [...quotaSnapshots].sort()) fingerprintFile(hash, 'quota', file);
  for (const [label, value] of [['task', task], ['from', window.from], ['until', window.until], ['lag', maxLagSeconds ?? '']]) {
    frame(hash, label, value);
  }

  const missing = scan.partitions.filter(p => p.state === 'missing').map(p => p.date);
  const gaps = [];
  if (missing.length) gaps.push('missing-partitions');
  const result = {
    interface: INTERFACE, task,
    window: { from: window.from, until: window.until, source: window.source, boundaries: 'half-open-utc' },
    inputFingerprint: `sha256:${hash.digest('hex')}`,
    partitions: scan.partitions,
    integrity: { ...scan.integrity, uniqueRowsInWindow: scan.uniqueRows },
  };
  if (scan.integrity.malformedLines || scan.integrity.conflictingDuplicates) {
    gaps.push(scan.integrity.malformedLines ? 'malformed-ledger-lines' : null,
      scan.integrity.conflictingDuplicates ? 'conflicting-duplicates' : null);
    return { ...result, status: 'refused', gaps: gaps.filter(Boolean).sort(),
      quota: await quotaContext(quotaSnapshots, window.start, window.end), ...limitations(nativeBindings) };
  }
  if (scan.integrity.incompleteTailLines) gaps.push('incomplete-partition-tail');

  const options = { ledgerDir, rollouts, declarations: store, nativeBindings, from: window.from, until: window.until,
    skipMissingPartitions: true };
  // Rows and coverage come from one attribution read; partitions changed since the integrity scan
  // (for example a native append) make the observation inconsistent, hence incomplete.
  const { rows, coverage } = await ctx.report({ ...options, coverage: true, includeRows: true });
  const quota = await quotaContext(quotaSnapshots, window.start, window.end);
  // Every fingerprinted input is revalidated after the attribution read: partitions (changed,
  // removed or newly present) and bindings, declarations, rollouts and quota snapshots.
  let unreadablePartitions = 0;
  const changedPartitions = Object.entries(scan.digests).filter(([date, digest]) => {
    const file = path.join(ledgerDir, `${date}.jsonl`);
    if (!fs.existsSync(file)) return true;
    try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== digest; }
    catch { unreadablePartitions++; return false; }
  }).length + scan.partitions.filter(p => p.state === 'missing' && fs.existsSync(path.join(ledgerDir, `${p.date}.jsonl`))).length;
  const consistency = inputConsistency(before, inputDigests(inputs));
  if (changedPartitions) consistency.changed['ledger-partitions'] = changedPartitions;
  if (unreadablePartitions) consistency.unverifiable['ledger-partitions'] = unreadablePartitions;
  const inputsChanged = Object.keys(consistency.changed).length > 0;
  const inputsUnverifiable = Object.keys(consistency.unverifiable).length > 0;
  if (inputsChanged) gaps.push('inputs-changed-during-measurement');
  if (inputsUnverifiable) gaps.push('inputs-unverifiable');
  const classOf = row => {
    const a = row.attribution;
    if (a.state === 'declared') return a.context?.task === task ? 'mission' : 'otherTask';
    if (a.state === 'native') return 'notEvaluated';
    return a.state; // unattributed | unknown | ambiguous
  };
  const classes = { mission: 0, otherTask: 0, unattributed: 0, unknown: 0, ambiguous: 0, notEvaluated: 0 };
  const reasons = {};
  for (const row of rows) {
    const c = classOf(row);
    classes[c]++;
    if (c === 'unknown' || c === 'ambiguous') reasons[row.attribution.reason] = (reasons[row.attribution.reason] ?? 0) + 1;
  }
  const mission = rows.filter(row => classOf(row) === 'mission');
  const byTool = {};
  for (const tool of [...new Set(mission.map(row => row.tool))].sort()) {
    const subset = mission.filter(row => row.tool === tool);
    byTool[tool] = { ...consumption(subset, TOOL_FIELDS[tool] ?? FIELDS), sessions: new Set(subset.map(r => r.session_id).filter(Boolean)).size,
      byRole: Object.fromEntries(ROLES.map(role => [role,
        consumption(subset.filter(r => roleOf(r) === role), TOOL_FIELDS[tool] ?? FIELDS)])) };
  }
  if (classes.unknown || classes.ambiguous) gaps.push('unresolved-attribution');
  if (classes.notEvaluated) gaps.push('attribution-not-evaluated');
  if (coverage.unsupportedToolRows) gaps.push('unsupported-tool-rows');
  if (coverage.incomplete.rolloutTailLines) gaps.push('incomplete-rollout-tail');
  if (coverage.incomplete.ledgerTailLines && !scan.integrity.incompleteTailLines) gaps.push('incomplete-partition-tail');
  if (coverage.incomplete.unsupportedRolloutFormats) gaps.push('unsupported-rollout-format');
  if (coverage.sourceWithoutLedger) gaps.push('source-responses-missing-from-ledger');
  if (mission.some(r => roleOf(r) === 'unknown')) gaps.push('unknown-agent-role');
  const total = consumption(mission);
  const invalidCounters = Object.values(total.invalid).some(Boolean);
  if (invalidCounters) gaps.push('invalid-counters');
  // Entirely unavailable usage is missing measurement, not zero: rows without any valid counter,
  // or a tool whose input or output counter is unavailable on every mission row.
  const fieldsOf = row => TOOL_FIELDS[row.tool] ?? FIELDS;
  const counterGaps = { rowsWithoutCounters: mission.filter(r => !fieldsOf(r).some(f => validCounter(r[f]))).length,
    whollyUnavailable: Object.entries(byTool).flatMap(([tool, t]) => ['input', 'output']
      .filter(f => t.availability[f] === 'unavailable').map(f => `${tool}.${f}`)) };
  const unavailableCounters = counterGaps.rowsWithoutCounters > 0 || counterGaps.whollyUnavailable.length > 0;
  if (unavailableCounters) gaps.push('unavailable-counters');

  const latest = subset => subset.length ? Math.max(...subset.map(r => ctx.instant(r.at))) : null;
  const iso = ms => ms === null ? null : new Date(ms).toISOString();
  const lastAt = latest(mission), ledgerLastAt = latest(rows);
  const lagSeconds = lastAt === null ? null : Math.floor((window.end - lastAt) / 1000);
  const freshness = { scope: 'mission-rows', lastRowAt: iso(lastAt), ledgerLastRowAt: iso(ledgerLastAt), lagSeconds,
    maxLagSeconds: maxLagSeconds ?? null,
    state: lastAt === null ? 'no-rows' : maxLagSeconds === undefined ? 'unevaluated' : lagSeconds <= maxLagSeconds ? 'fresh' : 'stale' };
  if (freshness.state === 'stale' || freshness.state === 'no-rows') gaps.push(`freshness-${freshness.state}`);

  const incomplete = missing.length || coverage.sourceWithoutLedger || invalidCounters || scan.integrity.incompleteTailLines ||
    unavailableCounters || inputsChanged || inputsUnverifiable ||
    coverage.incomplete.ledgerTailLines ||
    coverage.incomplete.rolloutTailLines || coverage.incomplete.unsupportedRolloutFormats ||
    ['stale', 'no-rows'].includes(freshness.state);
  return {
    ...result, status: incomplete ? 'incomplete' : gaps.length ? 'measured-with-gaps' : 'measured',
    gaps: gaps.sort(), freshness,
    attribution: { ...classes, unresolvedReasons: Object.fromEntries(Object.entries(reasons).sort()) },
    unsupported: { toolRows: coverage.unsupportedToolRows, rolloutFormats: coverage.incomplete.unsupportedRolloutFormats },
    codexSourceJoin: rollouts.length ? { sourceResponses: coverage.sourceResponses,
      sourceWithoutLedger: coverage.sourceWithoutLedger, ledgerWithoutSource: coverage.ledgerWithoutSource,
      conflictingSourceResponses: coverage.conflictingSourceResponses } : 'not-supplied',
    consumption: { scope: 'rows-attributed-to-task', total, byTool, counterGaps },
    inputConsistency: { state: inputsChanged ? 'changed' : inputsUnverifiable ? 'unverifiable' : 'stable',
      changed: consistency.changed, unverifiable: consistency.unverifiable },
    quota,
    ...limitations(nativeBindings),
  };
}

function limitations(nativeBindings) {
  return {
    roleSeparation: { main: 'ledger-agent-main', subagent: 'ledger-agent-subagent', advisor: 'ledger-agent-advisor',
      coordination: 'not-separable', subagentIdentity: 'unavailable',
      reason: 'native rows record the role but not individual subagent identity; main rows combine direct work and coordination' },
    claudeAttribution: nativeBindings === undefined ? 'not-evaluated' : 'native-session-bindings',
    collectionCompleteness: 'unqualified', estimatedApiCost: 'not-computed',
    inputStability: 'every fingerprinted input is revalidated after the single attribution read; a changed, added, removed or unreadable input makes the result incomplete',
  };
}

async function main(args) {
  const options = { rollouts: [], quotaSnapshots: [] };
  const map = { task: 'task', 'ledger-dir': 'ledgerDir', 'native-bindings': 'nativeBindings', store: 'store',
    from: 'from', until: 'until', 'max-lag-seconds': 'maxLagSeconds' };
  while (args.length) {
    const flag = args.shift(), value = args.shift();
    if (typeof value !== 'string' || !value.trim() || value.startsWith('--')) throw new Error(`Missing ${flag}`);
    if (flag === '--rollout') options.rollouts.push(value);
    else if (flag === '--quota-snapshot') options.quotaSnapshots.push(value);
    else if (flag.startsWith('--') && map[flag.slice(2)]) {
      const key = map[flag.slice(2)];
      if (options[key] !== undefined) throw new Error(`Duplicate ${flag}`);
      options[key] = key === 'maxLagSeconds' ? Number(value) : value;
    } else throw new Error(`Unknown option ${flag}`);
  }
  console.log(JSON.stringify(await measure(options), null, 2));
}

module.exports = { INTERFACE, measure, prepareWindow, roleOf };
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message); process.exitCode = 1;
});
