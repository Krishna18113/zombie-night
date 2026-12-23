# Overnight run-log evidence

**Submission log:** [overnight-run.log](overnight-run.log) · experiment `4702f3a7-ec55-4479-bd54-c18f112f893b`.

This read-only Docker shift tested date-fns 4.1.0 across 841 environment cells. It committed 36 passes and 805 assertion failures. Launcher exit `0` means the shift completed, not that every test passed. Coroner confirmed 16 findings within its investigation budget; 1,741 other fingerprints were not investigated. No repairs were authorized.

## What the timestamps support

- Launcher: **7h 28m 21.8521649s** elapsed (7h 28m 22s rounded).
- Matrix: **7h 10m 34.257s** elapsed. The ledger records one invocation, 841 first attempts committed, and no logged stops, restarts, interruptions, retries, or recoveries. This is evidence of more than six hours of autonomous execution with no recorded interruption, not independent proof that the process was continuously unattended or never paused.
- Coroner and Night Clerk completion are represented by their final persisted checkpoints. The launcher's report pointer has an earlier timestamp than the Night Clerk checkpoints; the log retains each source's timestamp instead of replacing either with an inferred report time.
- The launcher warned that Omega had no durable tool journal and that tool effects could rerun on resume. No resume or duplicate attempt is recorded here.

## How to verify

1. Read the `[launcher]` boundaries for the original UTC timestamp strings, execution revision and configuration SHA-256. Compare the matrix duration to the `[report]` boundary timestamps. Each `[matrix]`, `[coroner]`, and `[night-clerk]` row uses the original SQLite sequence and timestamp. `[derived]` lines are summaries, not events.
2. The public log keeps each phase boundary and samples existing matrix worker commits: the first, the next commit at least 15 minutes after each selected commit, and the final commit. Missing sequence numbers are unprojected rows, not a recording outage. The complete 2,529-row matrix ledger was checked against its JSONL mirror by event name, timestamp, and order before sampling.
3. With access to the private originals, calculate `Get-FileHash runs/overnight-final.json -Algorithm SHA256` and compare it to the logged digest (case-insensitive). Check the UTF-16 launcher output, the experiment's `state.sqlite` and `events.jsonl`, `coroner/state.sqlite`, `night-clerk/state.sqlite`, and `night-clerk/morning.json`. Compare SQLite rows using `SELECT seq, value FROM events ORDER BY seq` in read-only mode. The matrix attempts can be checked with `SELECT number, state, count(*) FROM attempts GROUP BY number, state`. The launcher and report cross-checks and other limitations are documented in the [autonomy audit](../../docs/submission-evidence.md). The [public Morning Report](../../packages/hq/public/evidence/date-fns-final.md) contains the sanitized experiment summary.

Only approved fields are projected: source, timestamp, event name, sequence, and bounded configuration and result facts. The bundle contains no raw logs, databases, host paths, or secrets. The public log alone is not a cryptographic attestation of the private inputs.

## Separate crash-recovery demonstration

The [durable orchestration recovery protocol](../../docs/durable-orchestration.md#recovery-contract) and [Docker recovery harness](../../packages/orchestration/test/docker-recovery.mjs) describe the disposable controlled test that deliberately kills and relaunches a coordinator. It is a different run and its runtime and events are not counted toward the overnight result.
