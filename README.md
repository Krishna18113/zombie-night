# GRAVEYARD SHIFT

GRAVEYARD SHIFT is ZOMBIE HQ's environmental test runner. Phase 1 runs a fixed UTC / en-US control, then all 20 timezone/locale combinations, in separate Linux Docker containers. No target is repaired or modified, and no LLM is called.

## ZOMBIE HQ frontend (no Docker)

Run `npm ci` and `npm run dev --workspace=packages/hq` to explore the read-only archived experiments. See the [frontend setup and archive guide](docs/zombie-hq.md).

## Phase 8 Linux supervision and overnight preflight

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
- Exit `0`: all tests passed. Exit `1`: at least one assertion or unclassified test failure, with no infrastructure error. Exit `2`: setup, runtime verification, timeout, or another infrastructure problem. Unknown nonzero exits are not assumed to be assertion failures.
- The report identifies the resolved image ID, target, timezone/locale requested and observed, duration and Docker exit status when available. Stdout and stderr are capped at 1 MiB each per cell and marked when truncated. Keep artifacts private if target logs may contain sensitive data.

## Omega, Tirion and SonarQube Cloud

See [integration research](docs/integration-notes.md) for the pinned Omega APIs and Gemini settings. `.env.example` documents placeholders only; the runner never loads it. Tirion remains on GPT-6.2 Sol in this session, and the runner does not invoke it or change user settings.

For SonarQube Cloud, run `npm run coverage` and use your project's existing scanner and CI configuration. Supply the actual `sonar.organization`, `sonar.projectKey` and scanner credential through that environment. `sonar-project.properties` only supplies source, test and LCOV locations; it does not create or change a quality gate.

The original `graveyard` command remains the sequential Phase 1 runner. Use the [Phase 2 durable command](docs/durable-orchestration.md) for parallel Docker execution with Omega checkpoints and SQLite recovery. Use the [Phase 3 Coroner](docs/coroner.md) to classify, cluster, and reproduce failures from a completed durable run. The [Phase 4 Necromancer](docs/necromancer.md) generates isolated, unapproved repair candidates and regression evidence. There is no scheduler, independent regression verifier, quality-gate enforcement, overnight run, morning report or dashboard yet.
