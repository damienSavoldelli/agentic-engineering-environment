# Explicit context engineering (G.1)

Status: implemented opt-in application service, qualified with deterministic local
fixtures. Native harness loading, token savings and subscription savings are not
established by these fixtures. No session manager, reset, collector, CLI registration
or optional integration is activated.

Use [context.mjs](../core/services/context.mjs) with an explicit canonical project
directory and a bounded list of sources. The service reads only selected regular
UTF-8 files, checks workspace containment with the existing path service, fingerprints
through the existing mission evidence contract, and checks instruction markers with
the existing rules parser. It does not discover files, follow imports or change rules.
It accepts 1–128 entries, at most 256 KiB per distinct file and 1 MiB of distinct content.
An invalid source fails the preparation; nothing is silently dropped or truncated.
Global instructions remain owned and loaded by the native harness and are never copied.

Every source declares `id`, workspace-relative `path`, `authority` (`project`,
`component`, `mission`), `scope`, `applicability`, `roles`, `kind` and `origin`.
Inventory adds SHA-256 and UTF-8 byte size. `contextMetadata` removes content for
storage or review. Duplicate groups identify exact matching bytes; every original
source record remains present. Only byte-identical sources with identical authority,
scope, applicability, roles, kind and origin share one inline body. Conflicting or
semantically similar instructions are neither resolved nor removed.

```js
import {
  CONTEXT_ROLES, inventoryContext, contextMetadata, buildRoleContext,
  retrieveContext, buildContextHandoff, verifyContextHandoff,
} from '../core/services/context.mjs';

const inventory = await inventoryContext({
  directory: projectRoot, // explicit absolute directory
  sources: [{
    id: 'project', path: 'AGENTS.md', authority: 'project', scope: 'repository',
    applicability: 'current mission', roles: CONTEXT_ROLES,
    kind: 'instruction', origin: 'owner',
  }, /* explicitly selected mission criteria, security, role and candidate inputs */],
});
const metadata = contextMetadata(inventory);
const packet = buildRoleContext({
  inventory, role: 'Executor', session: currentNativeSession, loaded: [],
});
```

For all five roles (Orchestrator, Executor, Explorer, Validator, Reviewer), declared
role applicability selects entries. `instruction`, `security`, `specification`,
`acceptance` and `role` content is inline unless exact native loading is attested.
Other selected inputs/evidence are path/hash references with explicit retrieval
requirements. `retrieveContext({directory, packet, ids})` loads only those entries,
checks fingerprints and returns content; a changed file refuses retrieval.
Instructions and acceptance criteria must be classified correctly and included in the
explicit selection. The service cannot discover an omitted obligation or interpret
the semantics of an arbitrary document. Select the shared role rules, matching role
profile, applicable security restrictions, specifications and mission acceptance criteria.

A `loaded` attestation is `{id, sha256, session, via: 'native-harness'}`. It must match
the source identity/hash and current recipient session. A configured path or matching
filename is insufficient. Attestations are supplied by the caller; this service does
not inspect harness internals or authenticate the caller. When loading is unknown,
leave `loaded` empty for the self-contained mandatory-instruction fallback. Input
artifacts still require the declared retrieval. Packets with attested loading cannot
pass handoff verification in another session; rebuild using that recipient's loading
evidence or inline fallback. Never put actual native session identities or private
configuration into tracked evidence.

For independent gates, the builder excludes `decision`, `author-reasoning` and
`peer-verdict` sources. A `finding` is admitted only when its origin is the receiving
gate role, supporting that role's own correction continuity. Give gates fresh contexts,
the same frozen candidate and owner criteria. Send only the resulting role packet and
handoff, never the full preparation inventory or another role's packet. Free-text mission
fields must contain the assigned task and owner criteria, without author reasoning,
author summaries or peer conclusions. Classification is a caller trust boundary,
not content inspection or filesystem isolation. Native permissions remain authoritative.

`buildContextHandoff` reuses `buildMissionEnvelope` (`aee-mission/3`), preserving its
mandatory execution restrictions and candidate evidence representation. Supply the
packet, mission (`id`, `prompt`, `acceptance`, `outputs`), candidate (`id`, `evidence`
as path/SHA-256 references), remaining work, decision/finding IDs, stopping conditions
and explicit `createdAt`/`expiresAt`. It retains the full acceptance criteria and refuses
handoffs above 16 KiB, lists above 16 items and context packets above 512 KiB. Narrow
inputs or move explanatory material into evidence references; never truncate required
instructions. Gate handoffs accept no author decision references. Outputs describe
declared artifacts; they do not authorize any Git or remote action.

Runner consumption (INT-09G.6.1): a runner mission may carry a `context` binding (packet and handoff
`{path, sha256}`). Before every dispatch or reuse the programmatic runner calls
`verifyContextBinding({directory, mission, now})`, which checks the bound fingerprints, an Executor
packet/handoff addressed to that mission, expiry at that instant and `verifyContextHandoff`; any
failure refuses the mission before admission. A bound mission must not write evidence its handoff
carries (planning and the runner refuse it). Revalidate explicitly: rebuild the handoff from current
evidence when its state changed, then re-plan (`aee workflow plan`).
The Effect engine refuses bound missions.

On receipt use `verifyContextHandoff({directory, packet, handoff, now, session})`.
It checks fingerprints, the freshness interval and current input/candidate evidence.
The fingerprint detects accidental drift; it is not authentication. Admission remains
the existing native lifecycle's responsibility. A valid handoff neither grants admission
nor reuses an old admission. Changed content requires appropriate evidence and gates
under the existing lifecycle; G.3 owns evidence applicability and selective invalidation.
This service neither evaluates those policies nor changes G.4 accounting/budget controls.

Run the local measurement fixtures (maintainer tools: source checkout or source archive only; the
`user` distribution ships the runtime context service, not these scripts):

```sh
node scripts/measure-context.mjs
node scripts/measure-context.mjs --timings
node --test tests/context-engineering.test.mjs tests/mission-contract.test.mjs
```

The script extends the deterministic byte-measurement approach of
`scripts/measure-contracts.mjs`. It uses explicit real repository
instruction files in minimal, representative and repeated-instruction selections,
with equivalent before/after selected content per role. Repetition and loaded proofs
are fixture scenarios, not claims about observed native sessions. Negative reductions
are retained. It reports role-excluded content separately from equivalent-selection
optimization, selected/inline/loaded/reference content, genuine inline duplication
removed, serialized transmission, retrieval content and actual serialized retrieval
results. The latter is added to initial transmission for total delivery comparison.
Preparation reads each distinct file once for content and once for the existing evidence
snapshot; retrieval performs the same checks for requested entries. Optional local
timings measure those operations, including cache/scheduling noise, and are not
deterministic. Native preparation, supervision and repeated instruction loading remain
unknown unless independently observed. No tokens or subscription savings are inferred.

The existing [telemetry service](../core/services/telemetry.mjs) and mission measurement
interface remain the sole opt-in route for native token/accounting reports. This service
does not invoke them or create a parallel measurement store. The new API and script are
additive shared interfaces for controlled convergence; existing mission/evidence/rules,
role and native lifecycle interfaces retain their schemas and behavior.
