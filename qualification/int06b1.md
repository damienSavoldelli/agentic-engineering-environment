# INT-06B.1: Controlled Paseo runtime and subscription provenance

Status: **Closed as partially qualified** by owner instruction. Controlled
environment preparation and verifier/session binding are implemented and
synthetically verified. Operational authentication provenance remains **unresolved
and unverified**. Paseo 0.22.4 remains adopted as an optional backend, operationally
disabled and fail-closed. Native execution remains independent. NO-GO for live
mission activation; a dedicated daemon remains a candidate, not a proven solution.
Baseline: `e71427dea456f9a869a181368405c2691f94e3f9`, Paseo 0.22.4.

Latest outcome: the owner-authorized single corrective attempt restored the exact
disposable instrumentation and corrected the sandbox address syntax, but macOS
rejected sandbox application with `Operation not permitted`. Qualification stopped
definitively before native protocol inspection or daemon/provider startup. See the
corrective-attempt section below. These local containment failures are not a Paseo
incompatibility. Earlier recommendations and conditional authorization language
remain historical records; this closure grants no further experiment or activation.

## Closure scope and retained evidence

Preserved without implementation changes: the controlled environment helper,
mandatory fail-closed `verifySubscription` boundary, immutable private verification
target, required provider session identity, and configuration/session drift checks.
No production authentication verifier or daemon launcher is delivered.

Reused evidence: **21/21** affected Paseo tests, **8/8** disposable experimental
transport tests, recorded source/artifact hashes and both containment failures
(profile syntax, exit 65; sandbox application denied, exit 71). The 8 experimental
tests remain recorded evidence of disposable instrumentation, not a permanent
runtime dependency. Their exact restoration hashes and cleanup are preserved below.
Neither attempt reached native protocol inspection, a daemon or a provider session.
No operational authentication claim is made.

This closure changes only this qualification record and the roadmap; the local
closure commit also preserves the previously implemented mission changes and their
existing runtime documentation/distribution entry. Targeted Git diff, staged-scope
and post-commit checks use normal hooks. Existing test, SDK, distribution and CI
evidence is reused; no investigation, experiment, audit or test is repeated.

Remaining reservations: the AEE-owned daemon → effective provider child/session →
subscription credential route is unproven; containment enforcement was unavailable
in the recorded execution environment. Same-session account/effective-route
evidence, mutation protection and a pre-generation gate remain unresolved. Claude
permission/isolation parity and the other INT-06A limitations remain unchanged.
A minimal upstream provenance/generation-gate enhancement may be considered in a
separately authorized mission; its necessity or sufficiency is not established by
the containment failures. Further INT-06B work is not authorized by this closure.

The [INT-06A record](int06a.md) remains authoritative within its scope. This work
does not reopen INT-01–INT-05, activate dependencies, change native execution or
implement INT-06B permission decisions, cancellation, recovery or observability.

## Effective authentication chain

Targeted read-only inspection used the already installed INT-02 package artifacts,
not runtime state, credentials or historical experiment outputs. Server, client
and protocol manifests each report 0.22.4 and Apache-2.0. No third-party code or
assets were imported. Statements below describe inspected implementation paths;
they do not demonstrate a running process or a provider billing route.

1. AEE's current adapter connects to an owner-provisioned loopback WebSocket. Its
   caller-environment denylist cannot establish the separately started daemon's
   environment. The new environment helper constructs a fresh four-key environment
   without reading `process.env`; it is not connected to a launcher.
2. Paseo's `daemonLaunchEnvironment` clones the supplied environment. Managed mode
   deletes daemon-setting variables, deliberately preserving general provider
   credentials/runtime controls. Thus Paseo's term “managed” is not a subscription
   security policy. AEE would have to provide the entire clean environment before
   this layer. `PASEO_HOME` selects separate daemon state/configuration.
3. `supervisor-entrypoint` copies its environment into `workerEnv`, loads persisted
   configuration from that home, acquires a PID lock and starts a restart-capable
   daemon worker. AEE currently owns neither that process nor its lock. A lock/PID
   describes lifecycle ownership, not the credential route of an agent turn.
4. `createProviderEnvSpec` merges runtime-settings environment and session overlays
   over the daemon environment. `createExternalProcessEnv` removes runtime/nesting
   controls, not general API credentials. `agent-manager` stores `launchEnv` and
   reuses it on resume/reload; enabled plugin session hooks can transform env and
   wrap the launch. Clean daemon env plus clean provider config does not prove a
   preexisting agent has a clean session overlay. A new private state directory
   and controlled provisioning would be necessary parts of the candidate design.
5. Codex `createSession`/resume calls `buildCodexAppServerEnv(runtimeSettings,
   launchContext.env)`, then spawns the resolved Codex `app-server` with that full
   environment. `CODEX_HOME` or `HOME/.codex` selects state. Native config, auth
   storage, provider selection, executable resolution and resumed thread settings
   remain additional inputs. Paseo also supports custom Codex providers; AEE's
   provider allowlist rejects their override keys. No effective Codex configuration
   or account receipt tied to this worker is available at the current AEE boundary.
6. Claude builds its SDK env from `process.env`, runtime settings and launch env.
   The SDK spawn hook applies those settings again; settings sources include
   `user`, `project`, `local`. A clean daemon env alone cannot exclude file settings
   or alternate credential routes. Claude permission/isolation parity stays blocked.
7. SDK `config.get()` reports config-shaped state. Agent `runtimeInfo` reports
   provider/session identity, optional model/effort/mode and untyped extra metadata.
   Neither is a typed receipt of actual authentication selection, child executable,
   effective environment or account for that session. Provider diagnostics and
   usage are not such a receipt either. The caller-side native auth query is only
   supplemental and may resolve a different executable/home than the daemon.

## Trust and enforcement

Trusted computing base for any future verifier: AEE application/injection code,
reviewed launcher and dependencies, OS process/filesystem controls, selected native
executables, owner-approved settings and subscription stores. Local same-user
mutation, compromised dependencies and a dishonest injected verifier are not
prevented by JavaScript object freezing or a configuration hash.

| Boundary | Enforced or observed now | What cannot be attested now |
| --- | --- | --- |
| Environment preparation | Exact explicit HOME/PASEO_HOME/PATH plus locale; no credential, proxy, loader, shell, provider or config variables copied | No process consumes it; path ownership, files and native store contents are not checked |
| Daemon configuration | Reject selected provider command/env/profile/options overrides; require disabled plugins, tools, MCP injection and auxiliary metadata providers | Response does not expose all worker/session inputs; other clients or files can mutate state |
| Process ownership | Loopback endpoint and SDK connection observed | No AEE child handle, UID/executable/start-time proof or binding of socket to owned worker; loopback alone permits endpoint substitution |
| Agent/session target | Require provider-matching, nonempty runtime session ID; bind agent, workspace, canonical cwd and observed configuration | Daemon-reported IDs are not independent process or authentication evidence; session overlay is not proved absent |
| Subscription guard | Must exist and return exactly true; exceptions, timeouts and all other returns block before local auth or submission | The injected verifier is trusted application code; an always-true callback can defeat this boundary and is not supported production verification |
| Stability | Refresh/recheck after verification and local auth; provider session ID participates in reuse and post-turn identity checks | No atomic verify-and-submit protocol; concurrent mutation/restart and change-and-restore races remain possible |
| Owner choices/native path | No creation, model/effort setter, permission response, settings write or daemon launch added | Existing permissions remain subject to INT-06A limitations; native execution is independent |

The immutable `binding` passed to `verifySubscription` is a private **target**, not
a receipt: URL, agentId, provider, cwd, workspaceId, providerSessionId, configuration
hash and SDK version. IDs/paths remain in memory; the AEE identity contains the
configuration digest, not raw bindings. No new runtime persistence/logging exists.
Sanitized failures never copy verifier exception details. A successful synthetic
callback proves call ordering and rejection behavior only.

## Candidate dedicated runtime and unresolved boundary

The preparation helper accepts exactly `home`, `paseoHome` and a nonempty list of
absolute normalized executable directories; it rejects unknown fields, relative
or sparse/empty PATH entries, colons and control characters. Its returned object is
frozen. A future launcher must pass it as the whole environment, without ambient
merging, shell startup, development entrypoints, service reuse or automatic attach.
This controls unknown future environment variable names as well as today's API keys.
It does not control configuration files in those directories.

Before a future launch, the owner must review the executable chain and native
homes/settings/stores without changing selected models, effort or permissions.
The helper does not yet support custom native-home variables. Dropping an owner's
custom home would change effective settings and is not an authorized workaround.
No empty-home substitution, secret copying, config rewriting or automatic login is
implemented. Filesystem modes, symlinks, executable hashes, private state location
and mutation protection must be checked by a future owner-authorized launcher.

The exact missing link is **owned daemon process → effective provider child and
its native session → selected subscription account/credential route for the
submitted turn**. Neither clean environment construction, PID ownership, a
session ID nor CLI login status closes it alone. Dedicated state and controlled
provisioning could reduce uncertainty without modifying Paseo, but sufficiency
cannot be established from these SDK observations. AEE therefore ships no
production verifier and keeps the CLI/default integration fail-closed. No successful
runtime attestation is emitted by this increment.

Feasible next options, each requiring a reviewed evidence design:

- Qualify an OS-supervised, dedicated daemon and narrowly provisioned owner-selected
  session, bind endpoint/worker/session lifecycle, inspect effective configuration
  without logging secrets, and obtain native account/auth evidence from the exact
  provider child. Determine whether this is possible without changing Paseo; a
  separate CLI query or a log string is insufficient.
- If that child/session evidence cannot be obtained through the unchanged release,
  retain native AEE execution and fail-closed Paseo. A future upstream receipt or
  explicitly authorized instrumentation could be evaluated separately. No fork,
  wrapper, direct worker RPC bridge or dependency modification is introduced here.

## Targeted evidence

Environment: local macOS, Node 22.14.0; only synthetic clients, outputs and auth
responses, and private temporary directories. No daemon or provider process ran.

- PASS: initial focused test-name selection, 9 tests, including three new cases
  for env construction, verifier target and rejection. Subsequent mandatory native
  session binding justified the expanded Paseo-file check below.
- Initial `node --test tests/paseo.test.mjs`: 20 pass, 1 fixture failure. The Claude
  negative fixture still reported a Codex runtime provider and hit the new binding
  rejection before permission-parity rejection. Updated its synthetic provider to
  Claude; production permission behavior was not relaxed.
- PASS: final `node --test tests/paseo.test.mjs`: 21/21, including four new tests.
  This affected file was rerun because session identity is now mandatory and its
  synthetic fixture changed. No live SDK/provider calls were used.
- PASS: `python3 scripts/check-distribution.py`: 115 exact public package files;
  inventory updated solely for this new qualification record.
- PASS: `git diff --check`.

The initial selection command was:

```sh
node --test --test-name-pattern='controlled environment|subscription verif|subscription verification|preflight rejects|preflight timeout|real SDK contract fixture|effective Paseo configuration|unrelated daemon/provider' tests/paseo.test.mjs
```

The required runtime session identity changes every Paseo preflight and its reuse
hash, so this file's synthetic fixtures/checks are revalidated. INT-06A's independent
integration tests, real SDK import, CI and historical distribution evidence remain
reused. No historical labs, dependency audits, integration suite or unrelated suites
were rerun. Actual auth routing, process ownership, launch/restart behavior, provider
file-config inheritance and Claude isolation have no new operational evidence.

## Inspected source fingerprints

Paths below are package-relative to `@getpaseo/`; hashes identify the installed
bytes inspected, not an installed/running binary attestation. No private lab path,
runtime database, configuration, credential or real session identifier is recorded.

| Artifact | SHA-256 |
| --- | --- |
| server/dist/src/server/config-environment.js | 047f2589009a761484a0c816b5062311d76d22226afb64ab12490134737dbd01 |
| server/dist/scripts/supervisor-entrypoint.js | 1c118f5798a685740bcdc9eefe444b5b0b68fb8de6e5b5157d3ad192bb09e75e |
| server/dist/server/server/agent/provider-launch-config.js | 7112d6333c3d10b2254184b0e4f4bde2b6b0b612cb9529b8b01f8f45bd763e3a |
| server/dist/server/server/agent/agent-manager.js | 598f050e2cbf5f709e6807187adc3103df5f2e8dafc071ca26c1c99200189b80 |
| server/dist/server/server/agent/providers/codex-app-server-agent.js | db2b6789212d83654df9c9eae69c68d7199fd9a658f734fd32eb33e894c2c19a |
| server/dist/server/server/agent/providers/claude/agent.js | 159d7446109a0aa77dbaae0bba953d0b2213d97758995b6b156ad0fedcafc3f4 |
| server/dist/server/server/agent/providers/claude/query.js | 1108b921de6d039685161e8af3314f6a6a1d45f24e2d88c42ac8642b19799f6a |
| client/dist/index.d.ts | 8efde9a5c4c8e47c2e80f82d9d4561174d514e6539667cd0ac9ad802282922b0 |
| protocol/dist/agent-types.d.ts | 9d0c9d1166340545f7758e88b1bbe3caaa23f32b4e3063ecd161681f3b60f28b |

## Recommendation and authorization boundary

NO-GO for operational Paseo activation or expanding to INT-06B.2–B.5 on an assumption
of subscription verification. GO only for designing the missing evidence mechanism
and, after separate authorization, testing its feasibility. A live daemon/session
experiment will be necessary for operational demonstration but cannot by itself
resolve a missing observation interface.

That authorization must explicitly cover starting/stopping a pinned dedicated
local daemon in private state, its approved executable/home/configuration inputs,
and provisioning or binding an owner-selected subscription session with unchanged
model, effort and native permissions. Any real test prompt/turn, process inspection
and sanitized evidence capture must be scoped explicitly. No paid API, credentials
in logs, installation/update, global settings changes or remote writes are implied.
Until then, stop at this deterministic increment.

## Authorized offline qualification attempt: stopped at containment

The owner subsequently authorized disposable private transport instrumentation,
focused deterministic tests and contained offline qualification with one
prompt-free Codex session, conditional on verified native protocol compatibility,
network containment and unambiguous owner settings. No generation, external network
access, refresh/login, paid API, dependency modification or Claude session was
authorized. The owner required immediate stopping if containment could not be
verified. This attempt reached that stop condition before provider startup.

Implemented temporarily outside the repository: a gate on the pinned installed
`CodexAppServerClient.request` and `notify` methods. No installed module was edited.
It requires protocol/containment approval flags before transport writes, permits
explicit initialization/inspection methods, permits only one exactly matched
owner-approved thread-start request, and permanently rejects generation, mutation,
resume, refresh and unknown methods. Same-client inspection binds its actual child
handle and native thread ID; child replacement/exit and transport errors invalidate
the gate. Native responses remain in memory; inspection returns sanitized booleans,
never a production-verifier approval. Effective routing configuration is collected
but not classified as safe: native schema compatibility was not reached. This is
partial disposable instrumentation, not a delivered production preflight mechanism.

Targeted read-only manifest checks confirmed server/client/protocol 0.22.4. The
existing native Codex installation resolves through its 0.180.0 installation;
its runtime version/protocol was not executed or qualified. The installed transport
file SHA-256 was
`aa5a19c1e86cd65bf3a1e18a3a5e243c604280eb5620d5836be1b618dd3e9420`.

PASS: the existing pinned Node runtime ran `--test` on the temporary
`transport-gate.test.mjs`: **8/8**, using the actual installed transport class and
synthetic EventEmitter/stream children, without provider processes or network:

- Protocol and containment approvals both required before any write.
- Same-child, same-thread inspection and redacted results.
- Generation, mutation, resume and unknown requests/notifications rejected before stdin.
- Refresh, repeated initialization, changed owner parameters and a second thread rejected.
- Missing/inconsistent native-session binding prevents account queries.
- Synthetic API-key account does not yield positive ChatGPT evidence.
- Child replacement, exit and explicit stop invalidate inspection.
- Native RPC errors are sanitized and close the gate.

The exact attempted containment smoke check, with private paths parameterized, was:

```sh
/usr/bin/env -i HOME="$HOME" PASEO_HOME="$PRIVATE_RUN/state" \
  PATH='/usr/bin:/bin' LANG='C.UTF-8' \
  /usr/bin/sandbox-exec -f "$PRIVATE_RUN/network.sb" \
  "$PINNED_NODE" --input-type=module \
  -e 'process.stdout.write("sandbox-init-ok\n")'
```

The proposed profile was:

```scheme
(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "127.0.0.1:48733"))
```

FAIL / STOP: exit **65**, with the sanitized diagnostic
`sandbox-exec: host must be * or localhost in network address`.
The proposed numeric-host syntax was invalid for this macOS policy parser. Node
did not start. No outbound connection attempt or network containment effectiveness
test occurred. This is a profile-preparation failure, not evidence that macOS
containment is fundamentally unavailable or that native provenance is impossible.
No fallback, profile retry, sandbox escalation or alternate hook was attempted.

NOT RUN: native schema generation, account/config RPCs, owner model/effort/permission
resolution, daemon launch, provider discovery, agent/session creation, live process
ownership/session binding, generation or API routing negatives against a real child.
There is no operational authentication receipt. Existing 21 passing tests and all
earlier evidence were reused without repetition. Production `verifySubscription`
was unchanged and remains fail-closed.

The disposable gate, tests and profile were removed after recording their hashes;
no daemon/provider cleanup was needed because none started. No credentials, native
configuration, raw native responses, real session identifiers or runtime state were
read or captured. No dependencies, native settings, global configuration, model,
effort or native permissions were changed. No commit or remote operation occurred.

| Disposable artifact | SHA-256 |
| --- | --- |
| transport-gate.mjs | 9b8dfb98d71fe0f345aa197479ca1eedee1b52fb40ff72ed080d51d1ad0610d1 |
| transport-gate.test.mjs | 2bed72c873cfdb74c59f6644651961c781bb0e1f1df701e7515ecd916da2aa1f |
| network.sb | 1a8acd38ca21710c072ac407f7a99e00020e67c6ec2453cc2aeb03940e2bb2d9 |

Recommendation: **NO-GO for live Paseo activation**. The supported SDK's missing
same-child auth/config evidence and pre-generation gate still justify considering
a minimal upstream enhancement. This failed containment preparation does not prove
that enhancement sufficient, necessary in every architecture, or operationally
validated. The next local prerequisite would be correcting the same containment
profile to supported loopback syntax and verifying it under renewed scoped
authorization; no such retry is included in this stopped attempt.

## Single authorized corrective attempt: definitive stop

The owner authorized one bounded correction of the macOS containment profile,
reuse of identically restored disposable instrumentation and its recorded 8/8
tests, and continuation of the original offline procedure only if containment and
native protocol compatibility could be verified. All prior security, subscription,
model, effort and permission constraints remained mandatory. Another containment
failure required definitive stopping.

PASS: restored `transport-gate.mjs` and `transport-gate.test.mjs` outside the
repository and verified their SHA-256 values exactly matched the recorded hashes
above. Verified the installed Paseo transport's SHA-256 still matched its recorded
value. The 8/8 focused tests and prior 21 passing tests were reused, not rerun.
No alternate instrumentation or dependency changes were introduced.

PASS: verified the original profile against its recorded hash and checked that
the sole profile change was the supported address spelling:

```diff
-(allow network-outbound (remote ip "127.0.0.1:48733"))
+(allow network-outbound (remote ip "localhost:48733"))
```

The default outbound-deny rule and explicit loopback port restriction were retained;
no wildcard host/port, external target or additional allow rule was introduced.
Corrected profile SHA-256:
`afff6704ad70b155cb0171c69b846a2a4c67dc56bdc4c13941123a8eb9f2de00`.
This verifies the intended textual restriction, not runtime network enforcement.

FAIL / DEFINITIVE STOP: repeated only the previously recorded no-network Node
initialization smoke command with this corrected profile and the existing pinned
Node executable. The result was exit **71**:

```text
sandbox-exec: sandbox_apply: Operation not permitted
```

The corrected profile reached sandbox application rather than the earlier
numeric-host parse failure. The execution environment did not permit applying it.
This is the native sandbox application error, not an automatic approval-review
rejection. Node did not start. No containment effectiveness probes, external
connection attempts, schema generation, native auth/config queries, daemon,
provider discovery or Codex session followed. There was no escalation, sandbox
bypass, further correction, alternative containment or alternative hook.

Network containment and preservation of its runtime guarantees therefore remain
**unverified**. The attempt cannot proceed under the owner's prerequisites.
Same-session subscription provenance remains **unverified**, not disproved.
Owner settings were not resolved because the earlier containment prerequisite
failed; no model, reasoning effort, native permission or authentication setting
was changed. Production `verifySubscription` was unchanged and remains fail-closed.

Cleanup: removed the restored disposable sources/tests and corrected profile and
verified their private directory no longer existed. No daemon/provider cleanup
was necessary because neither started. Only this existing qualification record
was changed by the corrective attempt. No public files were added/removed, so no
distribution check was needed. Targeted record-whitespace and `git diff --check`
checks passed. No unrelated checks, tests, audit, commit or remote operation ran.

Recommendation: **NO-GO for operational activation; this local qualification is
definitively stopped.** The result establishes an unavailable containment
prerequisite in this execution environment, not infeasibility of the authentication
mechanism or of macOS containment generally. A minimal upstream Paseo enhancement
for same-provider-child account/effective-route evidence bound to the native
session, with a pre-generation fail-closed gate, remains a reasonable separately
scoped direction. Its sufficiency is not operationally demonstrated by this attempt.
