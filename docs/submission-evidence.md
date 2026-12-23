# Final overnight shift: evidence and limits

**Experiment:** `4702f3a7-ec55-4479-bd54-c18f112f893b` · date-fns 4.1.0 · read-only discovery.

## Verified from persisted records

| Evidence                         | Result                                                                                                                                                                                                                                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Launcher header and trailer      | `2026-12-22T18:42:47.9631936Z` → `2026-12-23T02:11:09.8153585Z`; 7h 28m 21.8521649s (7h 28m 22s rounded); exit 0                                                                                                                                                                                   |
| Matrix plan and finish receipt   | `2026-12-22T18:43:11.507Z` → `2026-12-23T01:53:45.764Z`; 7h 10m 34.257s                                                                                                                                                                                                                            |
| Matrix result rows               | 841 planned, attempted and complete. UTC/en-US baseline passed; 840 probes cover 35 timezones × 24 locales. 36 passes, 805 assertion failures.                                                                                                                                                     |
| Attempts and event mirror        | 841 `attempts` rows, all attempt number 1 and committed. All 2,529 matrix ledger events match the JSONL mirror by event name and timestamp. One matrix start and finish, no recorded stop, restart, interruption, retry or recovery; the largest gap between adjacent matrix receipts is 111.329s. |
| Coroner ledger                   | First checkpoint `01:54:00.649Z`; 32 started and 32 committed reproductions; 16 committed findings; final checkpoint `02:11:04.045Z`. The investigation completed its configured budget, not the entire candidate list.                                                                            |
| Night Clerk ledger and artifacts | First checkpoint `02:11:09.462Z`; final checkpoint `02:11:09.556Z`. The launcher recorded the report at `02:11:06.424Z`; treat the receipts as separate recorded milestones, not a single interchangeable timestamp. The JSON, Markdown and HTML reports are retained locally.                     |
| Execution config                 | Launcher config digest matches `overnight-final.json`. Docker plan uses `graveyard-date-fns:4.1.0`, one worker, a 16-finding investigation limit, and repair scope `none`.                                                                                                                         |
| Revisions                        | Upstream date-fns: `313b902b9a72c64501074db9bc2b9897d2db5140`. GRAVEYARD SHIFT runner: `020593f2d5b60e4de04197fd7e1ef74d0a93f096`. The dashboard build revision is separate.                                                                                                                       |

### Autonomy conclusion

**Inference:** A single recorded matrix invocation lasted over seven hours and is consistent with six or more hours of autonomous execution. The receipt sequence, single-attempt ledger, and successful closeout show no recovery boundary for this run.

**Owner observation:** The coordinator PID was 14464 and was observed still running after matrix completion while Coroner was investigating. The launcher warning also names PID 14464. This corroborates activity at particular times; it is not continuous independent process telemetry.

**Not verified:** The records do not establish that the coordinator never paused, that no intervention occurred, or that the entire window was independently observed as unattended. Do not claim uninterrupted six-hour qualification. The Omega `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning is real: tool effects may rerun on resume without a durable journal. There is no recorded resume, retry, duplicate result, or failed closeout here, so there is no observed impact on this completed run. The warning still matters for future recovery.

## What the 16 findings show

All 16 are distinct reproduced assertion fingerprints in `src/intlFormatDistance/test.ts`, under default-value cases. Each fingerprint occurred across the same 35 ar-EG timezone cells. The persisted same-timezone control with en-US passed in every investigation. The cases cover `now`, single and multiple seconds and minutes, single hours, and rounding/boundary cases such as over a minute, over an hour, and 60 seconds; both past and future wording are represented. The strongest illustrations are Arabic ‘الآن’ versus English `now`, and Arabic ‘قبل ثانية واحدة’ versus `1 second ago`.

These results isolate a locale-dependent **test portability issue**: assertions expect fixed English while the default environment yields localized output. The recorded control does not implicate timezone as the cause and does not establish any verified date-fns application defect. Comparing exact hashes shows that all 16 overlap the previous 1,051-cell archive; the original German/Japanese discovery exposed the same class of problem. This is repeat evidence, not 16 new discoveries. The report records **1,741 additional fingerprints** with `investigation_budget_exhausted`; those are unresolved, not confirmed or exonerated. Fingerprint counts and failed-cell counts have different denominators.

## Submission sources and reproduction

- Private originals: `runs/discovery/4702f3a7-ec55-4479-bd54-c18f112f893b/` contains the matrix ledger, event mirror, results, Coroner ledger and Night Clerk ledger and reports. The UTF-16 launcher log is `runs/overnight-4702f3a7-ec55-4479-bd54-c18f112f893b.log`. Do not publish them.
- Public: [sanitized summary](../packages/hq/public/evidence/date-fns-final.md), ZOMBIE HQ’s filterable archive, and the [archive verification commands](zombie-hq.md). With private originals available, `npm run export:archive --workspace=packages/hq -- --check` after `npm run build` regenerates the projection in memory and verifies it without rerunning tests against date-fns or rewriting evidence.
- Independent fixture: [Tirion repair acceptance](necromancer-acceptance.md), [Warden contract](warden.md), and the Workshop. Warden’s before/after regression and fixture matrix receipts are independent of the proposed patch author; the archived verdict is `NEEDS_REVIEW`, with no passing gate recorded for that patch revision.
- Separate recovery demonstration: [Omega recovery protocol](durable-orchestration.md). A disposable Docker harness kills the coordinator and verifies recovery after an explicit relaunch. It was not rerun for this submission integration.
- Quality gate: [SonarQube Cloud CI setup](sonarqube-ci.md). The owner attests that main at `4c60f4d` passed. The workflow scans same-repository PRs to main and configured branches, not a standalone push of this integration branch. Check the actual CI gate job and analyzed revision after an authorized PR. This attestation is neither feature-branch analysis nor patch verification.
