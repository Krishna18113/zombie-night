# Coroner acceptance evidence

The real Linux Docker acceptance harness completed successfully against the intentionally failing `fixtures/disposable-coroner` project. Experiment `33d16c65-0860-483e-aaf1-e407ef453fd7` completed the Phase 2 matrix; the Coroner invocation took **36.654 seconds**. The baseline passed, and the harness verified that the fixture source was unchanged.

| Fixture test                  | Confirmed pattern among tested controls | Affected matrix cells |
| ----------------------------- | --------------------------------------- | --------------------: |
| disposable locale defect      | Locale                                  |                     5 |
| disposable timezone defect    | Timezone                                |                     4 |
| disposable interaction defect | Timezone and locale interaction         |                     1 |

The report was validated against the Coroner schema. The local evidence is in `runs/fixture/33d16c65-0860-483e-aaf1-e407ef453fd7/coroner/`; it is fixture evidence, not discovery. Portable tests also cover invalid model responses, volatile fingerprints, infrastructure exclusion, potential flakiness, and resuming an interrupted operation without repeating committed probes. The portable restart test injects an error; it does not claim an additional process-kill test.

The authenticated Gemini route was proven in Phase 2. The Phase 3 shell had no API key, so there was no authenticated Coroner analysis request in this acceptance run.
