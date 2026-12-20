// Opt-in acceptance harness; it kills only the child process it starts.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  locales,
  reportSchema,
  zones,
} from '../../../dist/schemas/src/index.js';

const output = resolve('runs');
await mkdir(output, { recursive: true });
const root = resolve('fixtures');
const normal = randomUUID();
const crash = randomUUID();
const cli = resolve('dist/orchestration/src/main.js');
const start = (action, args) => {
  const child = spawn(process.execPath, [cli, action, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (bytes) => {
      output += bytes;
    });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, output }));
  });
  return { child, done };
};
const dir = (id) => join(output, 'fixture', id);
const manifest = join(output, `acceptance-${crash}.json`);
const original = await Promise.all(
  ['package.json', 'smoke.test.cjs'].map((file) =>
    readFile(join(root, 'disposable-smoke', file), 'utf8'),
  ),
);
const config = {
  allowedRoot: root,
  target: 'disposable-smoke',
  output,
  command: ['npm', 'test'],
  kind: 'fixture',
};
await writeFile(manifest, JSON.stringify(config));
const run = (id) =>
  start('start', ['--config', manifest, '--id', id, '--workers', '2']);
const successful = ({ code, output }) => assert.equal(code, 0, output);

function snapshot(id) {
  const db = new DatabaseSync(join(dir(id), 'state.sqlite'), {
    readOnly: true,
  });
  try {
    return {
      committed: db
        .prepare('SELECT cell FROM results ORDER BY cell')
        .all()
        .map(({ cell }) => cell),
      attempts: db
        .prepare('SELECT * FROM attempts ORDER BY cell, number')
        .all(),
    };
  } finally {
    db.close();
  }
}

async function validate(id) {
  const report = reportSchema.parse(
    JSON.parse(await readFile(join(dir(id), 'results.json'), 'utf8')),
  );
  const events = (await readFile(join(dir(id), 'events.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const expected = [
    ['UTC', 'en-US'],
    ...zones.flatMap((z) => locales.map((l) => [z, l])),
  ];
  assert.deepEqual(
    report.results.map(({ cell }) => [cell.timezone, cell.locale]),
    expected,
  );
  assert.equal(report.kind, 'fixture');
  assert.equal(report.runId, id);
  assert.equal(new Set(report.results.map(({ cell }) => cell.id)).size, 21);
  const canonical = (timeZone) =>
    new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
  for (const row of report.results) {
    assert.equal(row.status, 'passed', JSON.stringify(row));
    assert.equal(row.exitCode, 0);
    assert.equal(
      canonical(row.cell.timezone),
      canonical(row.observed.timezone),
    );
    assert.equal(row.cell.locale, row.observed.locale);
  }
  let maxParallel = 0;
  const active = new Set();
  for (const [index, event] of events.entries()) {
    assert.equal(event.seq, index + 1);
    assert.equal(event.runId, id);
    assert(Number.isFinite(Date.parse(event.timestamp)));
    if (event.event === 'worker_started') {
      assert(!active.has(event.cell));
      active.add(event.cell);
      maxParallel = Math.max(maxParallel, active.size);
    }
    if (
      ['worker_committed', 'worker_recovered', 'worker_retry'].includes(
        event.event,
      )
    )
      assert(active.delete(event.cell));
  }
  assert.equal(active.size, 0);
  assert.equal(maxParallel, 2);
  assert.equal(
    events.filter(({ event }) => event === 'worker_committed').length,
    21,
  );
  assert(events.some(({ event }) => event === 'checkpoint'));
  return {
    events,
    maxParallel,
    durationMs: Date.parse(report.finishedAt) - Date.parse(report.startedAt),
  };
}

successful(await run(normal).done);
const normalEvidence = await validate(normal);
config.command = [
  'node',
  '-e',
  `const {spawnSync}=require('node:child_process');
  const hold=process.env.LANG.startsWith('en_IN') ? 5000 : 0;
  setTimeout(()=>{const run=spawnSync('npm',['test'],{stdio:'inherit'});process.exit(run.status ?? 1);},hold);`,
];
await writeFile(manifest, JSON.stringify(config));
const first = run(crash);
let before;
let inFlight;
let interruptedAt;
try {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline && first.child.exitCode === null) {
    await sleep(100);
    let candidate;
    try {
      candidate = snapshot(crash);
    } catch {
      continue;
    }
    if (!candidate.committed.includes('baseline')) continue;
    const row = candidate.attempts.find(
      ({ state, cell }) => state === 'running' && cell.endsWith('en-IN'),
    );
    if (!row) continue;
    const probe = spawnSync(
      'docker',
      ['inspect', '--format', '{{.State.Running}}', row.container],
      { encoding: 'utf8', timeout: 5000 },
    );
    if (probe.status !== 0 || probe.stdout.trim() !== 'true') continue;
    interruptedAt = new Date().toISOString();
    assert(first.child.kill('SIGKILL'));
    before = candidate;
    inFlight = row;
    break;
  }
  assert(
    before && inFlight,
    'Never witnessed a running container before interruption',
  );
} finally {
  if (
    first.child.exitCode === null &&
    first.child.signalCode === null &&
    !first.child.killed
  )
    first.child.kill('SIGKILL');
}
const killed = await first.done;
assert.equal(killed.code, null, killed.output);
assert.equal(killed.signal, 'SIGKILL');
const afterKill = snapshot(crash);
assert(
  afterKill.attempts.some(
    (row) => row.cell === inFlight.cell && row.state === 'running',
  ),
  'Observed cell was not in-flight at process death',
);
const restartAt = new Date().toISOString();
successful(
  await start('resume', [
    '--output',
    output,
    '--kind',
    'fixture',
    '--id',
    crash,
  ]).done,
);
const resumed = await validate(crash);
const after = snapshot(crash);
const recovered = resumed.events
  .filter(({ event }) => event === 'worker_recovered')
  .map(({ cell, attempt, timestamp }) => ({ cell, attempt, timestamp }));
assert(recovered.some(({ cell }) => cell === inFlight.cell));
for (const id of afterKill.committed)
  assert.deepEqual(
    after.attempts.filter(({ cell }) => cell === id),
    afterKill.attempts.filter(({ cell }) => cell === id),
  );
assert.equal(after.committed.length, 21);
assert.equal(
  after.attempts.filter(({ state }) => state === 'committed').length,
  21,
);
assert.deepEqual(
  await Promise.all(
    ['package.json', 'smoke.test.cjs'].map((file) =>
      readFile(join(root, 'disposable-smoke', file), 'utf8'),
    ),
  ),
  original,
);
await assert.rejects(
  readFile(join(root, 'disposable-smoke', 'fixture-write-marker')),
  { code: 'ENOENT' },
);
const evidence = {
  normal: {
    id: normal,
    durationMs: normalEvidence.durationMs,
    maxParallel: normalEvidence.maxParallel,
  },
  recovered: {
    id: crash,
    durationMs: resumed.durationMs,
    maxParallel: resumed.maxParallel,
    interruptedAt,
    restartAt,
    beforeSignalCommitted: before.committed,
    committedAtDeath: afterKill.committed,
    witnessedInFlight: inFlight,
    recovered,
    attempts: after.attempts,
  },
};
await writeFile(
  join(dir(crash), 'recovery-evidence.json'),
  JSON.stringify(evidence, null, 2) + '\n',
);
console.log(
  JSON.stringify({
    ...evidence,
    recovered: { ...evidence.recovered, attempts: after.attempts.length },
  }),
);
