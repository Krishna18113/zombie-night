# Warden (Phase 5)

Warden checks a persisted Necromancer candidate, reconstructs the original and patched test trees from the retained snapshot and structured proposal, compares the reconstructed patch against the recorded diff, and runs two independent Docker regression probes and the complete durable Omega matrix. The target is not edited. SQLite retains probe results, the matrix run ID, a checkpoint, and the verdict. Run the same command after interruption to reuse committed checks.

```powershell
npm run build
npm run durable -- lifecycle --config ./runs/target-config.json --source path/to/source.ts
npm run durable -- lifecycle --run-dir ./runs/fixture/<id> --source business-date.cjs
npm run durable -- warden --run-dir ./runs/fixture/<id> --repair repair-<id>
```

A `NEEDS_REVIEW` verdict exits 1. `verification.json` records the reason and the matrix comparison. Fixture results stay under the original fixture run. `REJECTED` and `NEEDS_REVIEW` are never publishable. `VERIFIED` produces a local review packet with a planned branch name, not an actual branch, push, PR or merge. The remaining attempt count is advisory; Warden does not start a replacement attempt.

## Sonar evidence and limitations

Warden can reconcile an operator-submitted Sonar task. Use a trusted scan pipeline to scan the exact retained patched tree under a dedicated project with the existing event gate; provide the patch hash from the handoff as `sonar.scm.revision`. Do not point this at the genuine main project's key for a fixture. The scanner and access to an authorized isolated project must be supplied separately. Treat operator submission as a trust boundary: the revision metadata is not a remote attestation of the uploaded bytes. To reconcile:

```powershell
npm run durable -- warden --run-dir ./runs/fixture/<id> --repair repair-<id> --sonar-task <ce-task-id>
```

Set `SONAR_HOST_URL` (HTTPS origin), `SONAR_PROJECT_KEY`, and `SONAR_TOKEN` through the local secret environment. Warden checks the Compute Engine task and project, finds that specific analysis, checks its revision, then retrieves its quality gate by analysis ID. The new-code issue summary is project-current, not immutable historical issue evidence. It is informational only. Absent, pending, stale, malformed, or inaccessible analysis cannot pass. Warden does not submit scans or change the quality gate. Refer to the [SonarQube Cloud Web API](https://sonarcloud.io/web_api).

## Actual verification

The live Docker run used the actual Tirion patch from experiment `aceb0657-4fa1-4a04-96b0-6b70833aff9e`. The regression failed by assertion before the repair and passed afterward. The matrix fixed four cells; 17 remained passing, zero new failures appeared, and zero original finding instances remained. The fixture source was unchanged. Warden recorded `NEEDS_REVIEW`: no Sonar gate was available for the patch. No scanner was on PATH, Sonar variables were absent, and Tirion Vortex reported disabled. The local branch was `master` with no Git remote configured; no main or event-gate analysis was run.

The unit tests use synthetic gate evidence, not a live cloud response. The assertion match and suppression checks are conservative heuristics and cannot establish semantic equivalence or defensively detect every weakened test. Live Warden process-kill recovery, scanner submission, automated retry handoff, GitHub publication and branch provisioning are not verified or implemented here.
