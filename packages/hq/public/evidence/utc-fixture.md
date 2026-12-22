# UTC business date · Controlled fixture

Experiment: aceb0657-4fa1-4a04-96b0-6b70833aff9e (fixture)
Revision: 0c2fafae26de1b9c239e2ec50560714582e6fed0
Original matrix: 2026-12-20T17:57:04.783Z to 2026-12-20T17:57:37.847Z (UTC)

Matrix: 21/21 complete; 17 passed, 4 failed.
Analysis: 21 cells inspected; 1 assertion fingerprints.
Coroner: 1 committed findings (1 reproduced); 0 fingerprints without a committed finding.

Primary classifications (family counts):
- Verified application defect: 1
- Test portability issue: 0
- Expected environmental behavior: 0
- Infrastructure failure: 0
- Unresolved finding: 0

Warden: NEEDS_REVIEW — No completed Sonar gate tied to this patch.
Tested change revision: 42f507d42d72023ca8054d7a19850efb7a68584ab9863a4eda81e2747e654753
Regression: assertion_failure before; passed after.
Verification matrix: 4 fixed; 17 still passing; 0 introduced failures; 0 original finding instances remain.

This controlled fixture intentionally demonstrates a timezone-dependent UTC application defect. It is not a date-fns discovery.

Warden independently observed the new regression fail before and pass after the exact candidate revision. No completed revision-bound Sonar gate was available; NEEDS_REVIEW is not verification or approval.

The full evidence archive contains only the sanitized tested diff, not the fixture sources or execution transcripts.

[Full evidence archive](archive.json)
