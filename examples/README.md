# Examples

Status: Implemented documentation example only.

The following dry mission illustrates the foundation; it launches no harness:

1. Copy the [mission template](../templates/missions/mission.md) into a working document.
2. Define a documentation correction, its authorized files and acceptance criteria.
3. Make the correction and run `python3 scripts/check-foundation.py` plus
   `git diff --check`.
4. Use the [evidence template](../templates/evidence/record.md) to record sanitized
   results and limitations. Obtain human review before any authorized merge.

Future executable examples must declare component prerequisites, versions, expected
outputs, costs and cleanup. Use fictional data; never copy private project context.
