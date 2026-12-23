<div align="center">
  <img src="packages/hq/public/art/night-crew.png" alt="The GRAVEYARD SHIFT night crew" width="720" />
  <h1>GRAVEYARD SHIFT</h1>
  <p><strong>You sleep. Your code gets investigated.</strong></p>
  <p>Autonomous overnight software investigation and evidence-driven repair.</p>
  <p><strong>Built for the WeMakeDevs Night Shift Hackathon</strong></p>
  <p><a href="runs/submission-evidence/overnight-run.log">Overnight run log</a> · <a href="packages/hq/public/evidence/date-fns-final.md">Morning Report</a> · <a href="https://sonarcloud.io/dashboard?id=Krishna18113_zombie-night">SonarQube Cloud</a> · <a href="#quick-start">Quick start</a> · <a href="https://zombie-night-beige.vercel.app/">Open ZOMBIE HQ</a></p>
</div>

## While you sleep, the night crew gets to work

A green test suite on your laptop does not guarantee that your software behaves the same way in Tokyo, New York or Berlin. Timezones, daylight saving time and regional language settings can expose hidden assumptions.

GRAVEYARD SHIFT takes an authorized repository and its test command, runs the tests across isolated Linux Docker environments, reproduces selected failures and prepares a morning briefing. When a repair is authorized, it can generate a candidate patch and independently verify it before acceptance.

## One night. 841 environments.

| Recorded launcher execution | Matrix completion | Passing cells | Assertion-failing cells | Confirmed findings |
| :-------------------------: | :---------------: | :-----------: | :---------------------: | :----------------: |
|       **7h 28m 22s**        |    **841/841**    |    **36**     |         **805**         |       **16**       |

Our final discovery shift investigated the real **date-fns 4.1.0** library. The matrix ran for **7h 10m 34s**, with 2,529 persisted events and no recorded interruptions. These are archived experiment results, not simulated dashboard metrics. The elapsed threshold is met; the records alone do not independently establish unattended operation.

## Meet the night crew

<table>
  <tr>
    <td width="160" align="center"><img src="packages/hq/public/art/gravedigger.png" width="140" alt="Gravedigger character" /></td>
    <td><h3>01 · Gravedigger</h3><strong>The experiment architect</strong><p>Pins the source revision, prepares a snapshot, establishes the baseline and creates the execution plan.</p><p><strong>Handoff:</strong> A reproducible experiment for the Shift Workers.</p></td>
  </tr>
  <tr>
    <td width="160" align="center"><img src="packages/hq/public/art/shift-worker.png" width="140" alt="Shift Workers character" /></td>
    <td><h3>02 · Shift Workers</h3><strong>The tireless test engineers</strong><p>Run the test command in isolated Docker containers across timezone and locale combinations. Commit each result durably.</p><p><strong>Handoff:</strong> Environment results and failure evidence for Coroner.</p></td>
  </tr>
  <tr>
    <td width="160" align="center"><img src="packages/hq/public/art/coroner.png" width="140" alt="Coroner character" /></td>
    <td><h3>03 · Coroner</h3><strong>The failure detective</strong><p>Fingerprints assertions, groups related failures and reruns representative cases against controls within an investigation budget.</p><p><strong>Handoff:</strong> Reproduced findings and evidence for repair admission or reporting.</p></td>
  </tr>
  <tr>
    <td width="160" align="center"><img src="packages/hq/public/art/necromancer.png" width="140" alt="Necromancer character" /></td>
    <td><h3>04 · Necromancer</h3><strong>The authorized repair specialist</strong><p>Uses Tirion to propose a scoped candidate patch and regression test only when repair is authorized and supported by evidence.</p><p><strong>Handoff:</strong> A candidate patch and regression evidence for Warden.</p></td>
  </tr>
  <tr>
    <td width="160" align="center"><img src="packages/hq/public/art/warden.png" width="140" alt="Warden character" /></td>
    <td><h3>05 · Warden</h3><strong>The independent quality guardian</strong><p>Checks before/after behavior, previously passing environments and revision-bound SonarQube evidence. Withholds acceptance when required evidence is missing.</p><p><strong>Handoff:</strong> An independent verification receipt and verdict.</p></td>
  </tr>
  <tr>
    <td width="160" align="center"><img src="packages/hq/public/art/night-clerk.png" width="140" alt="Night Clerk character" /></td>
    <td><h3>06 · Night Clerk</h3><strong>The morning storyteller</strong><p>Turns persisted results, findings, repair outcomes and unresolved work into Markdown, JSON and HTML reports.</p><p><strong>Handoff:</strong> An evidence-backed briefing for the developer.</p></td>
  </tr>
</table>

## How the crew works together

```mermaid
flowchart TD
    A[Authorized repository and test command] --> G[Gravedigger]
    G --> S[Shift Workers: Docker matrix]
    S --> C[Coroner: reproduce and classify]
    C --> D{Repair authorized and supported?}
    D -->|Yes| N[Necromancer: Tirion candidate]
    N --> W[Warden: independent checks and SonarQube evidence]
    W --> R[Night Clerk: report]
    D -->|No| R
    R --> H[ZOMBIE HQ]
```

**Omega** coordinates the workflows; **SQLite** preserves checkpoints, execution leases and committed results. The final overnight run was discovery-only, so Necromancer and Warden remained on standby. Their capabilities were demonstrated separately in the controlled repair fixture.

## Explore ZOMBIE HQ

The dashboard is an interactive archive of real evidence. No Docker daemon, model credentials or backend is required to explore it.

| View            | What you can discover                                         |
| --------------- | ------------------------------------------------------------- |
| Mission Control | The overnight results, execution duration and agent lifecycle |
| The Slab        | Individual timezone and locale test outcomes                  |
| The Morgue      | Reproduced failures, controls and investigation limits        |
| The Workshop    | Tirion candidate patch and independent Warden verification    |
| Night Log       | Persisted execution timeline                                  |
| Morning Report  | Findings, unresolved work and next steps                      |

## Latest completed overnight shift

The final read-only date-fns 4.1.0 run completed **841/841 cells**: one UTC/en-US baseline plus 35 timezones × 24 locales. **36 passed and 805 failed with assertions**. The matrix took **7h 10m 34s**, and the launcher took **7h 28m 22s** (rounded) and exited **0**. That exit means the workflow completed, not that the upstream tests all passed. The ledger shows one matrix invocation and one committed attempt per cell; this is not independent proof of uninterrupted unattended execution.

Coroner confirmed **16 locale-dependent test portability findings**, not 16 verified application defects. A strong example is `src/intlFormatDistance/test.ts`: the `outputs now` case received Arabic ‘الآن’ where the assertion expected English `now`; the same-timezone en-US control passed. The other 15 cases repeat the same pattern with relative-time phrases. All 16 fingerprints also appeared in the previous overnight archive. **1,741** more fingerprints were left uninvestigated when the budget was reached. No repairs were authorized.

See the [timestamped overnight run log](runs/submission-evidence/overnight-run.log), [run-log verification guide](runs/submission-evidence/README.md), [autonomy and findings audit](docs/submission-evidence.md), [sanitized morning report](packages/hq/public/evidence/date-fns-final.md), and [demo outline](docs/submission-demo.md).

## Controlled repair and recovery demonstrations

- Select **UTC business date · Controlled fixture** in The Workshop to see the actual Tirion candidate, a new regression that fails before and passes after, and Warden’s independent matrix receipt: four cells fixed and 17 still passing. The verdict is `NEEDS_REVIEW` because no passing SonarQube gate is bound to that patch. This separate 21-cell fixture is not a date-fns repair; Warden recorded no new failures.
- On a disposable Docker host, run `npm run build` then `npm run test:docker-recovery`. The [recovery harness](docs/durable-orchestration.md) kills its own coordinator during active work, then explicitly restarts the same UUID and verifies persisted results and interrupted-container cleanup. This is separate from the final overnight shift; Omega checkpoints do not themselves restart a dead OS process.

## Quick start

### Explore ZOMBIE HQ (no Docker)

Run `npm ci` and `npm run dev --workspace=packages/hq` to explore Mission Control, The Slab, The Morgue, The Workshop, Night Log, and Morning Report. The final overnight shift opens by default; the previous 1,051-cell shift, original discovery, and controlled repair remain selectable.

For production preview, run `npm run build --workspace=packages/hq` and `npm run preview --workspace=packages/hq`. For Vercel, use the repository root and Node 22, install with `npm ci`, build with `npm run build --workspace=packages/hq`, and publish only `packages/hq/dist`. No credentials, backend, or route rewrites are needed. See the [archive and deployment guide](docs/zombie-hq.md).

## Linux supervision and overnight preflight

See the [deployment and qualification runbook](docs/phase8-deployment.md) for the private Linux service, calibration protocol, evidence boundaries, and remaining verification. The frontend remains archive-only.

## Setup and checks (PowerShell)

Install Node.js 22.18 or newer, npm, Git, and Docker with a running **Linux** daemon. On Windows, npm workspaces require permission to create links, and Docker Desktop must be accessible to the account running the CLI.

```powershell
npm ci
npm run typecheck
npm run lint
npm run format:check
npm test
npm run coverage
npm run build
docker info --format '{{.OSType}}'
docker pull node:22-bookworm
New-Item -ItemType Directory -Force runs | Out-Null
```

Run the dependency-free disposable fixture via the CLI:

```powershell
npm run graveyard -- --allowed-root ./fixtures --target disposable-smoke --output ./runs --fixture -- npm test
```

Run the opt-in container test with the same local image:

```powershell
$env:GRAVEYARD_DOCKER_TEST = '1'
npm test
Remove-Item Env:GRAVEYARD_DOCKER_TEST
```

## Run and resume a durable experiment

For a disposable fixture, create `runs/fixture-config.json` with the following configuration (after creating `runs` and building the project):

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
# If interrupted, resume using the same experiment ID:
npm run durable -- resume --output ./runs --kind fixture --id $id
```

Keep the run directory, SQLite state, snapshot and original Docker image. The coordinator does not automatically restart itself; the operator or an external supervisor must restart it. Committed cells are preserved, while interrupted uncommitted attempts may execute again. See the [durable execution guide](docs/durable-orchestration.md) and [full shift runbook](docs/phase8-deployment.md) for the complete lifecycle.

## Run an authorized target

Specify a permitted root and a repository inside it. The root is an operator allowlist input, not an authorization service. The output directory must already exist and must be outside the target. Pass the test executable and arguments after `--`; the CLI does not use a shell to parse them. This example uses a local dependency image:

```powershell
npm run graveyard -- --allowed-root C:/approved-projects --target example --output ./runs --image graveyard-example-deps:local --timeout-ms 180000 -- npm test
```

For a single-package npm target with a lockfile, make a new, non-sensitive staging directory that contains **only** its reviewed `package.json` and `package-lock.json`, then build a dependency image before the run:

```powershell
docker build --file ./docker/Dockerfile.dependencies --tag graveyard-example-deps:local C:/staging/reviewed-manifests
```

This separate build can fetch dependencies but does not run lifecycle scripts. Do not pass credentials as build arguments or include npm credentials in the context or image. Targets requiring lifecycle scripts, private registries, workspaces, non-Node services or fixture config in dotfiles need a separately reviewed image or runner extension. The runner uses `/opt/target-deps/node_modules` if present and never installs dependencies per cell.

The runner skips dotfiles/directories, symlinks, `node_modules`, `coverage` and common private-key extensions in the snapshot. It cannot recognize arbitrary names containing secrets: use reviewed targets and images, and do not share raw output without review. Docker receives no host model keys or Sonar token as container environment variables. Each container gets a fresh writable copy, a read-only root and source mount, dropped capabilities, resource limits and no network. The probe verifies Node's actual Intl defaults before the test command runs; this does not promise that libc tools or test commands that override their own environment use the same locale. Use a dedicated Docker host for targets you do not trust.

## Outcomes and artifacts

- `runs/fixture/<id>/` contains disposable runs; `runs/discovery/<id>/` contains authorized discovery runs. A complete run writes `results.json` and `events.jsonl` there. An aborted run may have events but no final report.
- For the sequential `graveyard` command: exit `0` means all tests passed. Exit `1`: at least one assertion or unclassified test failure, with no infrastructure error. Exit `2`: setup, runtime verification, timeout, or another infrastructure problem. Unknown nonzero exits are not assumed to be assertion failures.
- The report identifies the resolved image ID, target, timezone/locale requested and observed, duration and Docker exit status when available. Stdout and stderr are capped at 1 MiB each per cell and marked when truncated. Keep artifacts private if target logs may contain sensitive data.

## Omega, Tirion and SonarQube Cloud

Use the [durable runner](docs/durable-orchestration.md) for Omega checkpoints and SQLite recovery, [Coroner](docs/coroner.md) for investigation, and [Necromancer](docs/necromancer.md) and [Warden](docs/warden.md) for authorized repair and independent verification. The original `graveyard` command above remains the sequential runner. See the [private operator runbook](docs/phase8-deployment.md) for supervision and the [SonarQube CI guide](docs/sonarqube-ci.md) for the OIDC scan and LCOV flow. Local `npm run coverage` does not establish a SonarQube quality gate.

### AI-assisted development disclosure

Tirion by Sonar was the primary AI coding tool used to develop GRAVEYARD SHIFT, including its core agents, orchestration, repair workflows, recovery, testing and quality gate remediation. OpenAI Codex was used by a team member for supplementary frontend UI enhancements. Future AGI Omega provides durable agent orchestration and workflow recovery. SonarQube Cloud provides code quality, security and coverage verification.

## Limitations and next steps

Docker evidence covers the pinned image and test command, not every deployment environment. Investigation is budgeted and fingerprints can recur across runs. The archive deliberately excludes logs, databases, model transcripts, and unreviewed source. The supported recovery design uses the same local disk and Docker daemon; it is not distributed failover. Future work: independently timestamp supervisor and operator activity, persist durable Omega tool receipts where supported, and broaden reviewed test images and locale controls.
