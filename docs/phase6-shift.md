# Phase 6: run and monitor a shift

## Pinned Luxon preflight

The test target is unmodified Luxon 3.7.2, commit `4262a38ded7762e22608a9feb9f117b40d338ced`, under MIT. Its license permits this use; retain its copyright and license notice with copies. The upstream CI uses `America/New_York` and US English. This profile uses three upstream suites (arithmetic, differences, and DST) and a separate New York baseline. No defect was planted. A second screened target, date-fns v4.1.0 at `313b902b9a72c64501074db9bc2b9897d2db5140`, is also MIT.

From the repository root, prepare the first candidate with Docker Desktop's Linux engine:

```powershell
git clone --branch 3.7.2 --depth 1 https://github.com/moment/luxon.git runs/luxon-3.7.2
git -C runs/luxon-3.7.2 rev-parse HEAD
New-Item -ItemType Directory runs/luxon-deps
Copy-Item runs/luxon-3.7.2/package.json,runs/luxon-3.7.2/package-lock.json runs/luxon-deps
docker build -f docker/Dockerfile.dependencies -t graveyard-luxon:3.7.2 runs/luxon-deps
npm run build
```

Use a fresh UUID for a new shift. Keep the UUID, config, image and worktree for recovery:

```powershell
$shiftId = [guid]::NewGuid().ToString()
npm run durable -- shift --config docs/luxon-shift.json --id $shiftId --workers 2
```

From another shell, use the printed/stored UUID to read live committed counts from SQLite:

```powershell
npm run durable -- shift-status --run-dir "runs/discovery/$shiftId"
```

Resume by repeating the same `shift` command. The matrix keeps committed cells and cleans up interrupted attempts on the same Docker daemon. It rejects configuration changes on resume. The final timestamped worker log is `events.jsonl`; `shift-status` reads committed progress while the run is active. Night Clerk emits `night-clerk/morning.json`, `morning.md`, and `morning.html`. To render directly from persisted evidence:

```powershell
npm run durable -- night-clerk --run-dir "runs/discovery/$shiftId"
```

Do not pass `--source` for mere upstream test assumptions. With explicit, authorized source paths, `shift` lets Necromancer and Warden evaluate at most two eligible findings, with at most two attempts per finding. Without a dedicated Sonar candidate project and a revision-bound passing gate, an otherwise successful repair remains `NEEDS_REVIEW`. Gemini is not needed for deterministic reporting; narrative generation is not enabled.

## Second candidate: date-fns

The pinned date-fns release contains an npm lockfile and a Vitest test script. Prepare its separate image with the same dependency-only context:

```powershell
git clone --branch v4.1.0 --depth 1 https://github.com/date-fns/date-fns.git runs/date-fns-4.1.0
git -C runs/date-fns-4.1.0 rev-parse HEAD
New-Item -ItemType Directory runs/date-fns-deps
Copy-Item runs/date-fns-4.1.0/package.json,runs/date-fns-4.1.0/package-lock.json runs/date-fns-deps
docker build -f docker/Dockerfile.dependencies -t graveyard-date-fns:4.1.0 runs/date-fns-deps
$shiftId = [guid]::NewGuid().ToString()
npm run durable -- shift --config docs/date-fns-shift.json --id $shiftId --workers 2
```

## Observed duration and limitations

At two workers, the reviewed Luxon profile completed 21/21 cells in 114.270 seconds, with 5 passing and 16 failing. Two assertions reproduced when changing timezone and passed in the New York control. These are upstream tests that rely on New York DST arithmetic (`test/datetime/diff.test.js:234–249`), not verified library defects. A `docker stats` sample from an earlier run of the same three suites showed 358–360 MiB and 182–190% CPU per active container (2 GiB and 2 CPU limits). Those samples are not peaks. The unrestricted full-suite exploratory probe did not have a passing baseline and is not calibration evidence.

Omitting `matrix` retains the original 20 probes. A profile may set unique `matrix.zones` and `matrix.locales`; the supported Cartesian product permits up to 110 probes plus one baseline. At the observed throughput, that sweep is roughly 10 minutes before reproduction, not seven hours. Use new, independently justified test workloads and measure them before estimating an overnight shift. No qualifying overnight run is implied by the commands above; do not repeat the same work to pad runtime.
