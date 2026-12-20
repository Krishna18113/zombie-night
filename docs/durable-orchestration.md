# Durable execution (Phase 2)

The `durable` command keeps the Phase 1 Docker executor independent of Omega and Gemini. Build with `npm run build` and pull `node:22-bookworm` into an accessible Linux Docker daemon. Keep the output root on a local disk, outside the target. Store configuration without credentials, for example in `runs/fixture-config.json` (create `runs` first):

```json
{
  "allowedRoot": "./fixtures",
  "target": "disposable-smoke",
  "output": "./runs",
  "kind": "fixture",
  "command": ["npm", "test"]
}
```

```powershell
$id = [guid]::NewGuid().ToString()
npm run durable -- start --config ./runs/fixture-config.json --workers 2 --id $id
npm run durable -- resume --output ./runs --kind fixture --id $id
npm run test:docker-recovery
```

Use `discovery` for authorized non-fixture targets. Workers range from 1 to 4, default 2. Keep the run directory, SQLite files (including WAL files if present), snapshot, and local Docker image to resume; do not copy individual live database files. Start exclusively creates the run directory; reuse its ID with `resume`, not `start`. The snapshot is retained, content-checked on restart, and mounted read-only; tests write only their container copy. The image is pinned by resolved Linux image ID.

## Recovery contract

- Omega 1.8.3 `defineWorkflow`, `toolStep`, and `AgentWorkflowRunner` drive a baseline followed by bounded batches. `durability: 'sync'` and `onCheckpoint` write the serializable Omega checkpoint to SQLite. `resume` uses that checkpoint, not the event log. The JSONL file is an export; during a hard stop the SQLite events are authoritative.
- Omega's `DurableRunWorker` is an agent-run queue, not a generic Docker-job queue. The graph invokes deterministic tools without an LLM. Omega can replay an unfinished batch tool; the cell ledger is the idempotency boundary. Its `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning describes tool-level replay and does not mean completed cells repeat. This workflow does not use tool interrupts or approvals.
- A local SQLite owner lock excludes competing coordinators. Separate transactions claim a unique cell attempt and commit a unique result plus its completion event. On restart, remove any old named container before marking its attempt interrupted and retrying. Docker `create` and `start --attach` are separate so a late create cannot itself start work. Keep the same Docker daemon during recovery. No distributed or shared-network-filesystem locking is supported.
- Assertion failures are evidence. Only recognized transient infrastructure errors get up to two retries (500 ms, then 1 s); the retry deadline is stored. An interrupted, uncommitted attempt may execute again. This does not promise exactly-once external execution, only one committed result per cell and no rerun of committed cells.
- Crash recovery begins after the initial snapshot and plan have been durably recorded. If initialization was interrupted before that point, start with a new UUID. In the unlikely event a container persists after losing access to the daemon, recovery fails closed until the same daemon can confirm cleanup.

The disposable Docker acceptance harness runs a normal experiment, starts a separate experiment, observes a running container with Docker, kills only the orchestration process it started, and restarts that experiment. It verifies fixture integrity and saves `recovery-evidence.json` alongside the recovery run. The portable Vitest tests do not replace this exercise.

## Gemini smoke

With `GEMINI_API_KEY` already available in your local environment, use `npm run durable -- gemini-smoke`. Alternatively, an existing ignored `.env` can be loaded explicitly with `node --env-file=.env dist/orchestration/src/main.js gemini-smoke`. The smoke uses Omega SDK `runAgent`, the `google:` route and `OMEGA_GOOGLE_MODEL` (defaults to `gemini-2.5-flash`). It sends a fixed prompt, sets a short deadline, and does not print the response or provider errors. Do not paste secrets into commands or commit them. Docker workflows do not call the model or require credentials.
