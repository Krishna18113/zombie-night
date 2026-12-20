# The Coroner (Phase 3)

Coroner investigates completed Phase 2 experiments. It does not change the original experiment, edit the target, apply repairs, or run a frontend. It needs the original local Docker daemon, the pinned image, and the completed run directory with its snapshot and SQLite state. The Phase 2 JSON format is unchanged; a Phase 1 JSON-only report does not carry enough information to reproduce a run safely.

```powershell
npm run build
npm run durable -- coroner --run-dir ./runs/fixture/<experiment-id>
# Run the checked-in disposable failure fixture against the real Docker daemon:
node packages/orchestration/test/coroner-docker.mjs
```

Coroner writes `coroner/findings.json` and `coroner/state.sqlite` inside the experiment. Fixture reports remain in the fixture directory and are labeled `fixture`; discovery reports remain under their original discovery run. Rerun the same command to resume. An Omega checkpoint resumes the investigation graph; SQLite records each completed probe and finding. If a probe was interrupted, Coroner attempts to remove its previous named container before rerunning it. A provider request whose result was not committed may repeat on restart. Do not run Coroner against a run directory you do not trust.

The parser recognizes Node TAP assertion evidence and common assertion headers/stack frames. It may conservatively omit findings for other reporters, ambiguous output, or assertions without enough evidence. Infrastructure errors, environment mismatches, timeouts and unclassified outcomes stay in the diagnostic report. A previously failing test that passes on replay is only **potentially** flaky. One representative failing environment per fingerprint is investigated with at most four distinct probes. A pattern describes only these probes, not all configurations and not global minimality. A nonpassing control without a matching assertion or an explicit test pass is inconclusive.

## Optional Gemini analysis

Use Gemini only for reviewed experiments whose relevant source excerpts and structured assertion evidence you authorize sending to Google. Do not use `--gemini` on sensitive targets or logs. In the same shell that has `GEMINI_API_KEY` configured, run:

```powershell
npm run durable -- coroner --run-dir ./runs/fixture/<experiment-id> --gemini
```

Choose model mode at the start of an investigation and retain the same mode and `OMEGA_GOOGLE_MODEL` when resuming. The default model is `gemini-2.5-flash`. The Omega agent has no tools and receives only bounded evidence and matching source excerpts from the frozen snapshot. Repository contents are untrusted, and the reply is validated against a strict schema and checked against the supplied source file names. A rejected reply is not used; an accepted reply is still a hypothesis, not authorization or a verified patch. The offline command requires no API key.
