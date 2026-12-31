# RTK extension

Status: Experimental, optional, dormant. No RTK code is distributed or activated.

RTK 1.4.0 was observed in the existing local laboratory environment under Apache-2.0.
AEE supplies an opt-in [policy template](policy.example.json), not a hook or installer.
The lab's evidence/security policy is adapted with the owner's Apache-2.0 permission;
see the curated evidence (source archive: `qualification/extensions.md`). RTK remains an external
installation managed separately by the owner. Its license is separate from this
AEE integration policy.

## Explicit activation

After the owner selects and installs an external RTK version, copy the policy into
private project configuration, review the candidate command and explicitly choose
RTK for that command. No repository file installs, configures or runs it automatically.
Do not use `rtk init`, global hooks or command redirection for this integration.
The policy file is advisory: no AEE interceptor enforces it.

Use RTK for authorized bulky, repeatable local test or search output only after its
particular transformation is qualified for the needed signals. Synthetic lab tests
are not a universal qualification of every RTK filter. Prefer native output for
short output, exact evidence, unfamiliar transformations or changed tool versions.
Do not route Git staging, commits, pushes, resets, rebases, merges, history changes,
remote operations, credential tools, deployments or other sensitive/mutating
operations through RTK. A permissive tool setting does not authorize an operation.

## Exact evidence and recovery

Filtered output is a summary. Keep native exit status, required exact values and
failure diagnostics. When RTK prints a recovery hash, consult its existing capture
before any repeated execution:

```sh
rtk recall <capture-hash> --full
```

The observed 1.4.0 interface also supports `--from`, `--lines` and `--grep` for
selective recovery. Verify exact evidence against the recalled source. If capture
is unavailable or the transformation is unsuitable, record the missing evidence;
repeat only a safe, authorized, idempotent command when necessary. Never repeat a
sensitive or non-idempotent operation merely to recover output. `rtk bypass` still
executes the command; it is not a permission or business-authorization bypass.

Treat RTK history, raw captures and usage databases as private runtime data. Their
storage/retention must be reviewed before activation; no upstream default is
assumed safe for confidential data. Token/byte reduction does not prove a change
in subscription quota. Removing this manual policy disables AEE's extension use;
remove an external installation only through the owner's normal package procedure.
