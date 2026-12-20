# Phase 2 Docker acceptance evidence

The Windows host ran `npm run test:docker-recovery` against Docker Desktop's Linux daemon. This was an actual process termination and restart, not a simulated failure. Both disposable fixture paths used two workers. All times below were recorded by the host in UTC.

| Check                  | Normal run                             | Crash and restart run                  |
| ---------------------- | -------------------------------------- | -------------------------------------- |
| Experiment ID          | `a1896b1a-3804-46f4-9217-ebe940080bbe` | `4c090564-97e0-4197-bb0b-27c25b46ded4` |
| Experiment duration    | 70.209 s                               | 104.177 s, including recovery          |
| Peak concurrent claims | 2                                      | 2                                      |
| Final results          | 21 passed                              | 21 passed                              |

The harness observed the `UTC_en-IN` attempt 1 container running via `docker inspect`, sent `SIGKILL` to its orchestration child at `2026-12-20T17:16:06.925Z`, and verified the child exited by signal. Immediately before the signal and after process death, the only committed cell was `baseline`. It launched a new process with the same experiment ID and SQLite store at `2026-12-20T17:16:07.038Z`.

Recovery recorded attempt 1 of `UTC_en-IN` as interrupted at `2026-12-20T17:16:31.303Z` and attempt 1 of `UTC_en-US` at `2026-12-20T17:16:32.478Z`, after Docker cleanup. The final ledger held **23 attempts: 21 committed results and 2 interrupted attempts**. The baseline attempt did not change on restart. Each cell had exactly one committed result. Both runs validated the expected matrix, requested and observed environments, JSON and JSONL, and the original fixture contents.

The full local artifacts are under `runs/fixture/<experiment-id>/`. The restart run includes `recovery-evidence.json`. No discovery target was tested. The Gemini credential was not present in the execution environment; authenticated Gemini availability was not verified.
