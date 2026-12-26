# INT-07 — Operational observability and benchmark readiness

Status: targeted observability delivery and prepared protocol; INT-07 remains open.
Baseline: `70811b41828cb7bd073dc44563b3fe21140bc243` (PR #8 merged).
Date: 2026-12-26. Branch: `feat/int07-observability-benchmark`.

## Frame, authority and reuse

This mission covers observable activation, demonstrated telemetry limitations,
measurement readiness and a reusable A/B/C benchmark protocol. No full campaign,
paid API, global/native hook change, external AIDD patch, dependency/portability
work, successor mission or adopting-project implementation is authorized. Git
branch, scoped commits, normal push and PR are authorized; merge stays human.
Owner-selected model/effort are unchanged. Direct author work plus mandatory
independent Validator/Reviewer gates; no recursive delegation. Each gate receives
the frozen candidate and criteria without its peer's report. One correction cycle
is budgeted; missing proof blocks the affected qualification, not independent work.

Reuse [INT-07C/D](int07cd.md), [OPT](opt-telemetry.md) and INT-06 evidence unchanged
within their scopes. No historical qualification suite is rerun. Paseo remains
inactive/fail-closed, Effect experimental, PEA Tracker B2.4 NO-GO, no B2.5 work.
External installed source was inspected for behavior only; none is redistributed.
No external lab was revisited. Existing Apache-2.0 licensing is unchanged.

## Activation: observed versus supplied

| Layer | Evidence and scoped result |
| --- | --- |
| Installation | Owner reports both global sidecars installed/validated and adopting-project update validated; this mission does not rerun lifecycle tests |
| Configuration | Read-only global selections are direct/native, harness-specific, methodology none; telemetry/RTK/Context Mode false; installation intent is not activation |
| Codex activation | The current native instruction context explicitly references the global native mission contract; it was opened and applied in this session. Its bytes match the baseline checkout contract. No project-local selected contract was found in the AEE checkout |
| Claude activation | A global instruction reference and matching contract bytes were observed; no live Claude mission was launched, so effective Claude loading is unqualified |
| Adopting-project activation | Owner-reported updated installation is retained; no current live project activation or development qualification is inferred |
| Operational qualification | This mission verifies one bounded post-consent Codex ingestion/join below; full mission telemetry, automatic closure capture and representative development/campaign qualification remain open |

This is observable instruction receipt plus explicit contract reading, not a harness
loader trace or proof that arbitrary missions obey it. AEE's configuration telemetry
flag remains false: the owner separately selected native measurement for this
mission; no automatic AEE telemetry activation was introduced.

## Consent and demonstrated recovery

Installed native CLI: AIDD 5.9.0, Node 22.14.0, Darwin arm64. Read-only
`aidd telemetry --help`, `on --help`, `ingest --help`, `task --help` and `status`
confirmed the actual procedures. Initially status explicitly said this clone had
not run `aidd telemetry on`; no declaration or ingestion was attempted before
owner approval. The owner subsequently enabled native consent for this AEE clone.

Exact owner procedure from the intended checkout: `aidd telemetry on` and confirm
in an interactive terminal; non-interactive use requires explicitly approved
`aidd telemetry on --yes`. It writes a clone-local `aidd.telemetry` Git token,
shared by linked worktrees, and a private native consent interval. Default storage
is `$HOME/.config/aidd/telemetry/`; all location overrides were unset during the
check. `ledger/consents.jsonl`, UTC daily usage partitions, roots/cursors and bindings
remain private. Identity is a separate native setting and was not changed. Paths,
session/repository identities, task labels and usage metadata can be present even
with anonymous person labeling. Pre-consent calls are excluded. Native
`aidd telemetry off` stops future measurement without deleting history. The
[procedure](../observability/telemetry/README.md#native-consent-and-post-usage-verification-aidd-590)
records precedence, scope and implications; no consent token or identity is tracked.

After owner enablement, read-only status confirmed measured state. The existing
actual-thread declaration utility succeeded prospectively at the timestamp below,
using the existing authorized project-installed AIDD helper interface. No helper
or hook was modified. `aidd telemetry task INT-07-observability-benchmark` succeeded
and bound this feature branch; native output explicitly said no Claude session
was bound. That branch binding is not claimed as Codex session attribution.

Two explicit post-usage `aidd telemetry ingest --quiet` invocations exited 0.
The first revealed fresh responses after ingestion and a native helper row absent
from the supplied root-only evidence. This demonstrates why success/row count alone
cannot prove timely complete capture. The second used a fixed cutoff and included
both identified native rollouts, then reconciled identities against scoped native
rows. No collector, cursor reset, consent bypass or hook scheduling change occurred.
Automatic end-of-mission ingestion remains unqualified. A final assistant response
can emit usage after the last in-session capture.

## Recovered evidence and correction

Read-only reinspection confirms the previously recovered nine main-agent calls:
60,998 uncached input, 345,347 cache-read, zero cache-write, 3,902 output, total
410,247. Their nine source response identities match the nine native rows; all five
inspected native counter fields are present and nonnegative. Provider input totals
406,345 including cache. The 1,152 reasoning tokens are included in output and are
not added. The supplied two displayed quota points are historical owner evidence,
not a fresh observation, exact usage or comparable savings estimate.

The 52 earlier unrecognized shapes cannot be assigned a mission-wide impact from
that count. The inspected Codex decoder can warn on missing/non-count fields while
still producing a row. The nine matched events have all required numeric fields,
and their normalized totals match; no loss for those nine is demonstrated. No
persisted, window-correlated warning detail was used to explain all 52. Resolving
remaining warnings needs native diagnostic categories and affected response/field
counts within an explicitly fixed window, including other harnesses as applicable.
No assertion that all warnings are harmless follows.

Demonstrated AEE limitation: `report` iterated ledger rows only, so source responses
missing from stale ingestion disappeared from output. The new `coverage` command
in [the existing utility](../scripts/telemetry-context.cjs) exposes both missing-join
directions, source identity conflicts, task-attribution counts and native counter
availability without copying source usage into another ledger. Existing `declare`
and `report` behavior/output stay unchanged. It deduplicates through the same parser
and native tool/response keys, uses the existing half-open UTC window and never sums
or collects usage. It returns aggregate counts without private identities.
It does not compare arithmetic or discover unknown threads; collection completeness
remains explicitly unqualified even when supplied identities reconcile.

## Fixed partial mission window

Private inputs, bindings and scoped native-row projection remain ignored in the
checkout. The projection preserves native rows without counter rewriting and is
not a collector. The report read both identified rollouts; no message bodies were
exported. Native automatic helper usage is included, with its precise role unknown;
no user-requested work-agent launch is inferred from that helper.

| Observation | Value and boundary |
| --- | --- |
| Consent starts | 2026-12-26T18:48:16.028Z |
| Actual main-thread task declaration | 2026-12-26T18:48:49.686Z; no retroactive or child binding |
| Exclusive cutoff | 2026-12-26T18:52:02.051Z |
| Pre-consent source responses | 15 across the two identified rollouts, excluded from consented totals |
| Post-consent source / native responses | 11 / 11; zero source-without-ledger, ledger-without-source or source identity conflicts |
| Native agent labels | 10 main, 1 subagent; helper role remains unknown |
| Task attribution | 8 declared, 3 unknown, 0 ambiguous; two main responses precede declaration and one helper has no own declaration |
| Native uncached input / cache read / cache write | 19,426 / 600,737 / 0 |
| Native output / included reasoning | 10,469 / 1,961 |
| Cumulative tokens in this partial window | 630,632 = uncached + cache read + cache write + output |
| Counter availability | All five inspected native fields valid for all 11 rows |
| Current mission quota / context peak / total duration / supervision | Unavailable; no trusted full-boundary snapshots/timers |

This is neither full mission consumption nor full telemetry qualification. It
excludes pre-consent usage, later work, independent gates and final closure.
The helper and two early main responses remain task-unattributed. No quota savings
or causal optimization is inferred. Native session/main-child labels plus matching
source evidence are stronger than branch task binding but do not grant declarations.

## Benchmark readiness and remaining exact actions

The [reusable protocol](../observability/benchmark-protocol.md) specifies native-only,
AIDD and AIDD+AEE arms, equivalent controls/criteria, owner-frozen models/effort,
quota resolution, cache/order effects, variability, measurement windows, quality,
agent/human activity, redundant work, budgets and stopping. It proposes two real
AEE task families per initial harness campaign, six balanced matched blocks (36
runs), with actual issue selection and budget approval still required. Candidates
include multi-day native reporting and confirmed real parent/child attribution
regressions. The adopting project is excluded until its NO-GO is explicitly cleared;
no B2.5 work is proposed. No pilot or campaign was executed.

| Remaining acceptance / blocker | Exact action and owner |
| --- | --- |
| Full-window timely ingestion, including closure | Owner/native AIDD: authorize and run post-close native ingestion after final usage, record exit status and final fixed cutoff, then reconcile root/helper/gate response identities; qualify automatic end-of-mission capture separately before relying on it |
| Mission/session/agent coverage | Native host and mission owners: inventory actual root/child/helper threads, enable supported prospective declarations before their usage; preserve unknown roles/bindings where host support is absent; do not backfill this mission |
| Unrecognized shapes | Native AIDD diagnostics: obtain sanitized warning categories and affected response/counter counts in an authorized window; distinguish partial fields from dropped calls before assigning impact |
| Quota primary metric | Owner: provide trusted start/end snapshots, resolution/update/reset semantics and exclusive-account windows; tokens alone cannot fill this gap |
| Valid A/B/C instruction scopes | Owner: approve isolated native instruction scopes preserving security; establish effective AIDD/AEE absence/presence without changing global hooks/installations |
| Comparable real tasks and repetitions | Owner: select untouched real tickets, pin starts/tests/controls, approve budgets and campaign; only then execute balanced blocks |
| Broader INT-07 operational criteria | Separate authorized representative native development and programmatic missions, Claude Code/AIDD runtime evidence, and measured comparable quota/quality/time/supervision; retain all INT-06 reservations |

Telemetry remains a primary blocking acceptance criterion. The successful partial
capture narrows the blocker; it does not close INT-07.

## Checks and independent closure

Author checks: five new deterministic coverage cases passed (unknown/null/zero and
privacy, missing ingestion, half-open boundaries and identical duplicates, missing
source/invalid counter/identity mismatch, conflicting source/ledger duplicates).
They also assert unchanged `report` behavior and unchanged private input bytes.
The affected foundation, integration, distribution and whitespace checks passed
after recording the [current target evolution](int07-provenance.json); the historical
import hash remains intact. The first integration check correctly refused the
changed imported target before that explicit provenance update.
Only these new cases and affected structural/whitespace checks were run;
previous qualification campaigns are reused, not rerun. Independent verdicts will
identify the frozen delivery commit and their exact scope separately. This record
makes no independent pass claim before those verdicts exist.

## Independent closure — scoped delivery passed

Both fresh-context gates inspected frozen delivery commit
`05ab588d43842fa1e1d4908a6531aaa636d3f6ad`, archive SHA-256
`3bda6901bb737bc60ccb81d26d91c9d59e6b375e7b3c82ed5804c3596d534d74`.
This append records verdict metadata only and is outside that frozen delivery.
Neither gate read its peer report or changed files. No correction cycle was needed.

| Gate | Verdict and recorded checks | Limits |
| --- | --- | --- |
| Validator | PASS for all six scoped delivery criteria; verified candidate/archive, new five-case suite, foundation/integration/distribution and baseline-to-candidate whitespace checks; clean candidate | Sanitized operational facts assessed as recorded evidence, not independently reproduced from private native inputs |
| Reviewer | PASS; no findings; inspected actual 14-file diff, utility/provenance, protocol and qualification claims; verified candidate/archive and ran new five-case suite | Private inputs not reread; no full native/Claude or campaign qualification |

Both explicitly retain full INT-07 telemetry/operational blockers, including closure
capture, unknown bindings, warning impact and comparable quota measurements.
Shared filesystem/tool access is not permission isolation. The two mandatory gates
were the only principal-launched work agents; native automatic helper activity is
separately identified in the partial window. No historical qualification suite was
rerun. Gate, publication and final-response consumption are outside that fixed window.
This closure append receives author whitespace/confidentiality review only;
independent verdicts apply to the identified delivery, not their own summary.
