# Warden (Phase 5)

Warden checks a persisted Necromancer candidate, reconstructs the original and patched test trees from the retained snapshot and structured proposal, compares the reconstructed patch against the recorded diff, and runs two independent Docker regression probes and the complete durable Omega matrix. The target is not edited. SQLite retains probe results, the matrix run ID, a checkpoint, and the verdict. Run the same command after interruption to reuse committed checks.

```powershell
npm run build
npm run durable -- lifecycle --config ./runs/target-config.json --source path/to/source.ts
npm run durable -- lifecycle --run-dir ./runs/fixture/<id> --source business-date.cjs
npm run durable -- warden --run-dir ./runs/fixture/<id> --repair repair-<id>
```

A `NEEDS_REVIEW` verdict exits 1. `verification.json` records the reason and the matrix comparison. Fixture results stay under the original fixture run. `REJECTED` and `NEEDS_REVIEW` are never publishable. `VERIFIED` produces `review.json` and `pull-request.md` with the planned branch, patch hash and revision-bound Sonar evidence. These are local review artifacts, not an actual branch, push, PR or merge. A subsequent non-verified verdict removes both artifacts. `lifecycle` uses the remaining attempt only after a committed `REJECTED` verdict for attempt one; it does not retry `NEEDS_REVIEW`. The replacement uses `w2/` so its independent evidence and Sonar task do not overwrite the first attempt's evidence.

## Sonar evidence and limitations

Warden can reconcile an operator-submitted Sonar task. Use a trusted scan pipeline to scan the exact retained patched tree under a dedicated project with the existing event gate; provide the patch hash from the handoff as `sonar.scm.revision`. Do not point this at the genuine main project's key for a fixture. The scanner and access to an authorized isolated project must be supplied separately. Treat operator submission as a trust boundary: the revision metadata is not a remote attestation of the uploaded bytes. To reconcile:

```powershell
npm run durable -- warden --run-dir ./runs/fixture/<id> --repair repair-<id> --sonar-task <ce-task-id>
```

Set `SONAR_HOST_URL` (HTTPS origin), `SONAR_PROJECT_KEY`, and `SONAR_TOKEN` through the local secret environment. Warden checks the Compute Engine task and project, finds that specific analysis, checks its revision, then retrieves its quality gate by analysis ID. The new-code issue summary is project-current, not immutable historical issue evidence. It is informational only. Absent, pending, stale, malformed, or inaccessible analysis cannot pass. Warden does not change the quality gate. Refer to the [SonarQube Cloud Web API](https://sonarcloud.io/web_api).

### Automatic candidate scans

For a run whose exact candidate snapshot and regression test are authorized for upload, provision a dedicated SonarQube Cloud project with the required gate. Set `WARDEN_SONAR_PROJECT`, `WARDEN_SONAR_ORGANIZATION`, and `WARDEN_SONAR_SCANNER` (absolute path to a trusted, directly executable SonarScanner launcher). Supply `SONAR_TOKEN` privately to the local process with only the access the dedicated project requires. This local credential is independent of GitHub CI OIDC and MCP authentication. The `main` project is rejected as a candidate scan target. Do not enable this for a snapshot containing material you cannot upload.

Once the independent regression and matrix pass, Warden scans its reconstructed candidate, including the regression test, without running candidate build scripts. It passes the patch hash as `sonar.scm.revision` and reuses the recorded Compute Engine task receipt on resume. Warden still requires an analysis with the matching revision and an analysis-specific passing gate. If interrupted before the scanner writes its receipt, the remote submission may repeat. If the task remains pending, rerun Warden to reconcile it; do not provision a new repair for pending or unavailable evidence.

## Actual verification

The live Docker run used the actual Tirion patch from experiment `aceb0657-4fa1-4a04-96b0-6b70833aff9e`. The regression failed by assertion before the repair and passed afterward. The matrix fixed four cells; 17 remained passing, zero new failures appeared, and zero original finding instances remained. The fixture source was unchanged. Warden recorded `NEEDS_REVIEW`: no Sonar gate was available for the patch. No scanner was on PATH, Sonar variables were absent, and Tirion Vortex reported disabled. The local branch was `master` with no Git remote configured; no main or event-gate analysis was run.

The unit tests use synthetic gate evidence, not a live cloud response. The assertion match and suppression checks are conservative heuristics and cannot establish semantic equivalence or defensively detect every weakened test. Scanner submission and bounded retry handoff are covered by mocked checks. Live scan submission and Warden process-kill recovery have not been verified; Warden does not publish to GitHub or provision branches.
