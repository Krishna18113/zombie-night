# GRAVEYARD SHIFT

GRAVEYARD SHIFT runs a project’s tests across Linux Docker timezone and locale combinations, reproduces selected failures against controls, and turns the evidence into a morning briefing in **ZOMBIE HQ**. A green test suite on one machine can hide assumptions about local clocks, calendars, and language. The shift makes those assumptions visible without treating every failed environment as a product bug.

## How it works

| Component     | Responsibility                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Gravedigger   | Prepare a pinned snapshot, baseline, and execution plan.                                                                  |
| Shift Workers | Run tests in isolated Docker containers and commit each cell result.                                                      |
| Coroner       | Group assertion fingerprints, rerun representative cases and controls, and record evidence within a budget.               |
| Necromancer   | Use Tirion to propose a patch and regression only when repair is authorized.                                              |
| Warden        | Independently run before/after regression and matrix checks; withhold approval without a revision-bound SonarQube result. |
| Night Clerk   | Summarize persisted evidence into a structured morning report.                                                            |

Future AGI Omega coordinates the workflows while SQLite records checkpoints and committed work. The exporter validates and projects local evidence into static assets; ZOMBIE HQ never needs access to a runner or database in archived mode.

## Latest completed overnight shift

The final read-only date-fns 4.1.0 run completed **841/841 cells**: one UTC/en-US baseline plus 35 timezones × 24 locales. **36 passed and 805 failed with assertions**. The matrix took **7h 10m 34s**, and the launcher took **7h 28m 22s** (rounded) and exited **0**. That exit means the workflow completed, not that the upstream tests all passed. The ledger shows one matrix invocation and one committed attempt per cell; this is not independent proof of uninterrupted unattended execution.

Coroner confirmed **16 locale-dependent test portability findings**, not 16 verified application defects. A strong example is `src/intlFormatDistance/test.ts`: the `outputs now` case received Arabic ‘الآن’ where the assertion expected English `now`; the same-timezone en-US control passed. The other 15 cases repeat the same pattern with relative-time phrases. All 16 fingerprints also appeared in the previous overnight archive. **1,741** more fingerprints were left uninvestigated when the budget was reached. No repairs were authorized.

See the [autonomy and findings audit](docs/submission-evidence.md), [sanitized morning report](packages/hq/public/evidence/date-fns-final.md), and [demo outline](docs/submission-demo.md).

## Controlled repair and recovery demonstrations

- Select **UTC business date · Controlled fixture** in The Workshop to see the actual Tirion candidate, a new regression that fails before and passes after, and Warden’s independent matrix receipt: four cells fixed and 17 still passing. The verdict is `NEEDS_REVIEW` because no passing SonarQube gate is bound to that patch. This fixture is not a date-fns repair.
- On a disposable Docker host, run `npm run build` then `npm run test:docker-recovery`. The [recovery harness](docs/durable-orchestration.md) kills its own coordinator during active work, then explicitly restarts the same UUID and verifies persisted results and interrupted-container cleanup. This is separate from the final overnight shift; Omega checkpoints do not themselves restart a dead OS process.

## ZOMBIE HQ frontend (no Docker)

Run `npm ci` and `npm run dev --workspace=packages/hq` to explore Mission Control, The Slab, The Morgue, The Workshop, Night Log, and Morning Report. The final overnight shift opens by default; the previous 1,051-cell shift, original discovery, and controlled repair remain selectable.

For production preview, run `npm run build --workspace=packages/hq` and `npm run preview --workspace=packages/hq`. For Vercel, use the repository root and Node 22, install with `npm ci`, build with `npm run build --workspace=packages/hq`, and publish only `packages/hq/dist`. No credentials, backend, or route rewrites are needed. See the [archive and deployment guide](docs/zombie-hq.md).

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

Use the [durable runner](docs/durable-orchestration.md) for Omega checkpoints and SQLite recovery, [Coroner](docs/coroner.md) for investigation, and [Necromancer](docs/necromancer.md) and [Warden](docs/warden.md) for authorized repair and independent verification. The original `graveyard` command above remains the sequential runner. See the [private operator runbook](docs/phase8-deployment.md) for supervision and the [SonarQube CI guide](docs/sonarqube-ci.md) for the OIDC scan and LCOV flow. Local `npm run coverage` does not establish a SonarQube quality gate.

### AI-assisted development disclosure

Tirion by Sonar was the primary AI coding tool used to develop GRAVEYARD SHIFT, including its core agents, orchestration, repair workflows, recovery, testing and quality gate remediation. OpenAI Codex was used by a team member for supplementary frontend UI enhancements. Future AGI Omega provides durable agent orchestration and workflow recovery. SonarQube Cloud provides code quality, security and coverage verification.

## Limitations and next steps

Docker evidence covers the pinned image and test command, not every deployment environment. Investigation is budgeted and fingerprints can recur across runs. The archive deliberately excludes logs, databases, model transcripts, and unreviewed source. The supported recovery design uses the same local disk and Docker daemon; it is not distributed failover. Future work: independently timestamp supervisor and operator activity, persist durable Omega tool receipts where supported, and broaden reviewed test images and locale controls.
