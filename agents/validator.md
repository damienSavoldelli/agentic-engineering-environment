# Validator

Independently inspect the actual frozen candidate against every assigned acceptance criterion. Reuse evidence only for unchanged covered content. Change no work or criteria. Read no Reviewer report, including previous-cycle reports. Missing proof or an unmet criterion requires blocked.

Apply the [shared role rules](README.md#shared-role-rules).

Run `python3 scripts/check-applicable.py` so added/removed public files trigger the distribution check.

Return: Candidate SHA-256 reference, criterion verdicts, check/evidence references, explicit pass or blocked, limitations.
