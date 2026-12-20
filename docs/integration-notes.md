# Integration notes

## Local inventory

| Component                                                                     | Detected version       |
| ----------------------------------------------------------------------------- | ---------------------- |
| Node.js                                                                       | 26.15.1                |
| npm                                                                           | 11.3.0                 |
| Omega CLI                                                                     | 1.5.0                  |
| `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory` | 1.8.3 each             |
| Tirion CLI                                                                    | 0.5.0.983+a793bae22837 |
| Docker CLI                                                                    | 29.4.0 (build 9d7ad9f) |

The installed Omega CLI version is distinct from the pinned npm packages. Use package export maps and declarations to choose SDK APIs; do not infer CLI flags from npm versions.

## Verified provider configuration

The [official Omega repository](https://github.com/future-agi/omega) documents the `google:` provider and `GEMINI_API_KEY`. In installed core 1.8.3, `dist/model-registry/builtin-providers.js` registers `google`, reads `GEMINI_API_KEY`, and uses `OMEGA_GOOGLE_MODEL` for the provider's model override. Its gateway model catalog lists `gemini-2.5-flash` for Google. The preferred qualified model is therefore `google:gemini-2.5-flash`, with `OMEGA_GOOGLE_MODEL=gemini-2.5-flash` for the provider override. The install and catalog were checked; live availability for the user's key, quota, and region was not checked. No credential or paid request is needed in Phases 0–1.

`GRAVEYARD_TIRION_MODEL=gpt-6.2-sol` is reserved for a future project adapter. It is not a claim about Tirion CLI flags or an environment variable recognized by Tirion itself.

## Future orchestration boundaries

The [official cookbook](https://github.com/future-agi/omega/blob/main/examples/cookbook/README.md) identifies three relevant designs. Its `main` branch can differ from the installed release; the notes below separate the examples' design guidance from local package evidence.

- **39, checkpointed workflow:** persist progress before starting the next workflow superstep. An interrupted, unfinished step is eligible to repeat; externally visible effects still need idempotency. The installed core exports `./workflow` with `AgentWorkflowRunner`; its declarations include `resume` and checkpoint types. Never treat an event log alone as a restart protocol.
- **41, scheduled agent:** separate due-run decisions from worker execution, deduplicate with a stable schedule identity, and advance schedule state only after successful completion. The installed SDK includes remote cron and fleet schedule types. Before adopting the cookbook's CLI commands, validate them against the installed CLI or choose a version-aligned entry point.
- **18, governed coding agent:** use a disposable workspace, explicit approval policy, activity log, budget and verifier. The installed SDK publicly exports `defineHarness` and governed process and sandbox types. That is not a headless Tirion API; a separate adapter must establish Tirion's actual supported invocation and permissions before implementing repairs.

The deterministic `Executor` interface and report/event schemas are the integration seam. A later phase should give each attempt a durable cell identity, retain result evidence before acknowledging completion, use SQLite transactions for claims and checkpoints, and test crash/resume against real completed and in-flight work. No durable or autonomous workflow is started here.
