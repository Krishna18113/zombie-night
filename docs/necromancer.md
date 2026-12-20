# The Necromancer (Phase 4)

Necromancer reads a committed Coroner finding, verifies its confirmed assertion replay, and pins the retained Phase 2 snapshot against the target's original Git blob contents. It will not repair flaky, unclassified, infrastructure, timeout, or security-sensitive findings. The target is never edited. Select up to three existing application source files explicitly; existing tests, manifests, security-sensitive file names, tool settings and quality gates are not writable. Only a new standalone Node `.test.cjs` regression test is accepted. This initial bridge is intended for small JavaScript/TypeScript compatibility fixes, not arbitrary build ecosystems.

```powershell
npm run build
npm run durable -- necromancer --run-dir 'runs/fixture/<id>' --finding 'finding-<id>' --source business-date.cjs
# Optional: --provider <saved-Tirion-profile> --timeout-seconds 90
node packages/orchestration/test/necromancer-live.mjs
```

Use only with reviewed source you authorize sending to Tirion's configured model provider. Git provenance requires a committed, local target and verifies up to 500 snapshot files against Git blobs; snapshots containing checkout conversions or untracked files are refused. This command does not initiate Sonar analysis, change a gate, or merge anything.

## Installed capability evidence

Tirion `0.5.0.983+a793bae22837` was inspected with `tirion --help` and `tirion help headless`, plus its bundled CLI, headless, cost accounting, and Vortex docs. The CLI supports `--cd`, `--prompt`, build model and saved-provider overrides, structured output schema and result formats, `--timeout`, resume/session IDs, and `--prompt-permission-mode fail-on-ask`. Permission modes and configured rules are independent. The bridge retains required OS command sandboxing, denies all agent tools, and lets Tirion author a structured proposal. Only the host applies validated replacements in isolated snapshot copies. It does not use blanket permissions or change Tirion settings.

Tirion supports persisted CLI sessions and separately exposes cost accounting, but this path deliberately uses ephemeral sessions and persists operations through Omega/SQLite instead. Reported dollar expenditure is `null`; no CLI dollar cap was verified for this mode. The bridge bounds attempts, model requests, output tokens, and elapsed time. The bundled Vortex docs describe optional SonarQube integration; this workflow does not configure credentials or invoke Vortex. No general deterministic command-worker API was verified in the installed Omega exports; a supported workflow tool wraps the CLI.

## Evidence and recovery

The repair directory contains SQLite checkpoints, sanitized event receipts, the isolated snapshots, `repair.diff` when available, and `handoff.json`. Raw headless transcripts are not stored; recognized credential shapes are refused in proposals, source evidence, diffs and regression output. Pattern checks are not a guarantee that arbitrary embedded secrets can be detected. Do not supply sensitive source.

An interrupted model request consumes an attempt; its tool-free child cannot mutate the candidate. Completed proposals, regression results and handoffs are reused on restart. Interrupted Docker probes are cleaned up by name before retry. Use the same run ID, finding, scope, provider and timeout on resume. There are at most two model attempts per finding.

The exact same new regression test runs against both original and patched source in the confirmed failing environment. A test with the named assertion failing before and passing afterward can earn only `PENDING_VERIFICATION`. This is not a semantic proof that the proposed test captures the defect: Warden must inspect the patch and regression, rerun the full matrix and enforce the existing quality gate. A timeout, invalid proposal, missing evidence or nonpassing regression is not an approved repair.
