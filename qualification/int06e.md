# INT-06E — Installation, configuration and lifecycle

Status: Implemented and checked at isolated local lifecycle scope on 2026-12-26.
Baseline: INT-06D closure `3d831b9`. Branch: `feat/int06e-installation-lifecycle`.
No commit, owner acceptance, native activation or production qualification implied.

## Scope and reused mechanisms

Reuses KIT-01C's `scripts/aee.py`, schema-1 configuration, explicit distribution
inventory, hashes, backups, conflict detection and rollback. OPT-01 policy and
OPT-02/03 telemetry resources remain dormant distribution members. No duplicate
installer, collector, orchestration engine or shared runtime is introduced.
ADR 0004 and recorded INT-06A/B/D pins and reservations remain authoritative.

- Explicit global Codex and Claude Code scopes install only a private AEE sidecar
  beneath a user-supplied configuration root. Both harness/root flags are required;
  project flags cannot be combined. Native settings, instructions, hooks and
  permissions are preserved. Global resources need a manual reviewed reference.
- Project initialization/update still supports `none` or `aidd` methodology.
  Explicit migration copies an intact AEE selection from another installation,
  preserves its source and uses the invoking distribution. No arbitrary native
  configuration conversion, global inheritance or AIDD installation occurs.
- Optional pinned manifests prepare `@getpaseo/client@0.22.4`, `effect@4.2.2` and
  `@effect/sql-sqlite-node@4.2.2`. The standard package manager remains a separate
  owner operation. Installation remains offline and never invokes it. Paseo is
  operationally disabled and fail-closed; dependency presence grants no authority.
- `doctor` probes the selected Node's SQLite/backup capabilities and optionally
  reads external package metadata without importing packages. It changes no global
  Node configuration and opens no database. Missing capabilities are reported,
  never repaired or implicitly bypassed.
- Dry-run and mutations share destination/metadata preflight. Existing managed
  edits and unmanaged collisions block; snapshots include configuration and pins.
  New managed files use 0600 and directories 0700, preserving existing permissions.

## Targeted evidence

Environment: Darwin arm64, Python 3.14.0, existing PATH Node 22.14.0.
Only isolated temporary installation roots and synthetic package metadata were used.
No owner's global configuration was inspected or modified. Commands:

```sh
python3 -m unittest discover -s tests -p lifecycle_test.py
python3 scripts/check-distribution.py
git diff --check
```

The lifecycle suite passed 17 tests without skips. Coverage includes legacy
schema/defaults, offline project installation, installed-copy reuse, both global
scopes, dry-run without directory creation, explicit opt-in and harness mismatch,
byte-preserved native settings/policies/hooks, source-preserving AIDD migration,
source conflicts, exact optional pins, unmanaged/edited manifest conflicts,
configuration/manifest rollback, retained external package data, private new-file
permissions, invalid options and missing executables. The Node probe uses synthetic
matching/wrong package versions with throwing entry points that must never load.
It detects SQLite without backup on Node 22.14.0; this is a capability result, not
an Effect workflow execution. INT-06D's prior Node 22.22.0 result is reused without
rerunning its suite or inspecting its external dependencies.

The exact distribution inventory/local documentation links and whitespace checks
passed. No unrelated runner, Paseo, permission, metrics, historical lab or audit
suites were rerun. No dependencies, daemon, live session, paid API, remote operation,
model/effort change or global configuration mutation was performed.

## Limits and remaining risks

Global installation distributes dormant AEE configuration alongside native files;
automatic native settings merge/registration and arbitrary personal-policy migration
are unsupported. The installer remains a single-process trusted-local-user tool,
without atomic whole-tree crash recovery or malicious-local-user protection.
Interrupted writes require manual reviewed recovery from retained snapshots.

Only the selected direct dependencies are pinned until an owner generates/reviews
a private package lock. No package fetch, transitive resolution, dependency-tree
integrity/security check, native package build or package-manager compatibility is
qualified here. Existing licensing metadata and security reservations are reused;
no upstream code/assets are imported. Metadata version matching is not integrity
verification. Native installation needs neither Node nor any optional dependency.

Rollback restores managed configuration, kit and dependency manifests, not external
package trees/locks, manually registered native settings or Effect runtime databases.
Those are preserved and require separate reconciliation before reuse. No runtime
database migration or external side-effect rollback is supplied. Capability detection
does not establish Effect integration readiness. All INT-06B effective authentication,
permission parity, isolation, remote lifecycle and provider telemetry reservations
remain; INT-07 real-world qualification is still required. Other platforms and Node
versions have no new qualification from this increment.
