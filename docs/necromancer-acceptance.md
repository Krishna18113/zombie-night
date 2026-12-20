# Necromancer acceptance evidence

The opt-in live harness ran with the installed headless Tirion CLI requesting GPT-6.2 Sol and the real Linux Docker daemon. Experiment `aceb0657-4fa1-4a04-96b0-6b70833aff9e` used the disposable UTC application fixture. Unlike the Phase 3 test-only fixture, this version has a separate application defect so the repair need not alter an existing assertion. The original Phase 3 fixture was left unchanged.

Repair `repair-80b5e0e1882d86483186ef90f8ae2847` completed in **23.843 s**; Tirion returned a valid structured proposal on attempt one (exit `0`, **14.368 s**). The proposed application change replaced `getDate()` with `getUTCDate()`. The only other changed file was the newly generated `graveyard-regression-business-day-utc.test.cjs`. That exact test failed by assertion against the original source and passed against the isolated patched copy. The original disposable Git checkout remained clean and its source was unchanged. The reported dollar amount was unavailable.

The handoff status is `PENDING_VERIFICATION`, not approved. The local repair directory under `runs/fixture/<experiment-id>/<repair-id>/` contains the handoff, patch, events, state and both verification trees. The diff is an archival Git directory comparison; use the persisted changed-file list and verified patched copy rather than applying its machine-local paths blindly.

Portable tests use mocked Tirion and Docker outputs to verify recovery, timeouts, two-attempt limits, isolation and artifacts. The recovery test injects a verification interruption and proves resuming does not re-invoke Tirion or discard the committed before result; it is distinct from the live, uninterrupted acceptance run.
