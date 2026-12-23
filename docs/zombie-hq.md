# ZOMBIE HQ · Graveyard Shift

Some bugs only come out at night. ZOMBIE HQ is the read-only command center for the Graveyard Shift environmental testing, investigation, and remediation crew.

## Run the archived demonstration

Use Node 22.18+ and run these from the repository root:

```powershell
npm ci
npm run dev --workspace=packages/hq
```

Open the local URL Vite prints. No Docker, database server, credentials, or running experiment is needed. The selector opens the final 841-cell experiment by default and retains the previous 1,051-cell overnight study, the original date-fns study, and the controlled repair fixture. The fixture's Warden gate is not a date-fns result.

For static hosting:

```powershell
npm run build --workspace=packages/hq
npm run preview --workspace=packages/hq
```

Publish only `packages/hq/dist/`, not the workspace root or `runs/`. The app uses hash routes and works on static hosts without rewrite rules. It validates the archive before rendering and never requests raw logs, SQLite databases, or secrets.

## Refresh the archive from original local evidence

```powershell
npm run build
npm run export:archive --workspace=packages/hq
npm run export:archive --workspace=packages/hq -- --check
```

The exporter uses a fixed set of archived run IDs and writes the browser-safe projection to `packages/hq/public/evidence/`. It does not rerun a cell, invoke any agent, or alter the observed run. The demo uses sanitized report views rather than publishing the original unredacted files. Raw evidence remains under `runs/` for local inspection. Treat the static bundle as public: the fixture diff and approved assertion evidence are deliberately included.

The interval in Night Log is based on evidence of a process start/restart followed by a closed interval. It is not an independent six-hour qualification or proof of unattended wall-clock time spanning unrecorded interruptions. A persisted checkpoint is not a restart. Phase 6.1 group membership is not evidence of a verified application defect. Incomplete source evidence is shown as unavailable or unresolved.

## Checks

```powershell
npm run build --workspace=packages/hq
npm run typecheck --workspace=packages/hq
npm run build
npm run lint
npm test
npm run test:export --workspace=packages/hq
```
