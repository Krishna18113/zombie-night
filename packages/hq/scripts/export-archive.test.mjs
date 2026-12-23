import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { archiveSchema } from '../src/archive.ts';

const directory = new URL('../public/evidence/', import.meta.url);
const raw = await readFile(new URL('archive.json', directory), 'utf8');
const { experiments } = archiveSchema.parse(JSON.parse(raw));
const [original, overnight, fixture, latest] = experiments;

function matrixCounts(run) {
  const passed = run.cells.filter(({ status }) => status === 'passed').length;
  return [run.planned, run.cells.length, passed, run.cells.length - passed];
}

function findingCounts(run) {
  const variants = run.families.flatMap(({ variants }) => variants);
  return [
    variants.length,
    new Set(variants.map(({ fingerprint }) => fingerprint)).size,
    new Set(variants.flatMap(({ coronerFindingId }) => coronerFindingId ?? []))
      .size,
  ];
}

test('reconciles source matrix and Coroner counts without losing variants', () => {
  assert.deepEqual(experiments.map(matrixCounts), [
    [21, 21, 11, 10],
    [1051, 1051, 36, 1015],
    [21, 21, 17, 4],
    [841, 841, 36, 805],
  ]);
  assert.deepEqual(experiments.map(findingCounts), [
    [154, 154, 154],
    [2111, 2111, 172],
    [1, 1, 1],
    [16, 16, 16],
  ]);
  assert.equal(
    original.families.filter(
      ({ category }) => category === 'Test portability issue',
    ).length,
    7,
  );
  assert.equal(overnight.families.length, 1165);
  assert.equal(
    overnight.families.filter(
      ({ category, relatedBehavior }) =>
        category === 'Test portability issue' &&
        relatedBehavior === 'Expected environmental behavior',
    ).length,
    36,
  );
  assert.equal(
    overnight.families.filter(
      ({ category }) => category === 'Unresolved finding',
    ).length,
    1129,
  );
});

test('preserves every family, variant and representative cell relationship', () => {
  for (const { cells, families, analysis, execution } of experiments) {
    const all = new Map(cells.map((cell) => [cell.id, cell]));
    const covered = new Set();
    for (const { affectedCellIds, variants, representatives } of families) {
      assert.deepEqual(
        new Set(variants.flatMap(({ cellIds }) => cellIds)),
        new Set(affectedCellIds),
      );
      for (const id of affectedCellIds) {
        assert.notEqual(all.get(id)?.status, undefined);
        assert.notEqual(all.get(id).status, 'passed');
        covered.add(id);
      }
      for (const { cellId } of representatives) assert.ok(all.has(cellId));
    }
    const accounted = cells.filter(
      (cell) =>
        covered.has(cell.id) ||
        (execution && cell.uninvestigatedFingerprints > 0),
    );
    assert.deepEqual(
      accounted,
      cells.filter(({ status }) => status !== 'passed'),
    );
    assert.equal(analysis.inspectedCells, cells.length);
  }
});

test('final shift keeps successful process completion separate from failed cells and uninvestigated fingerprints', () => {
  assert.equal(latest.execution.exitCode, 0);
  assert.equal(latest.execution.repairScope, 'none');
  assert.equal(latest.analysis.confirmedFindings, 16);
  assert.equal(latest.analysis.uninvestigatedFingerprints, 1741);
  assert.equal(latest.analysis.assertionFingerprints, 1757);
  assert.equal(latest.repairs.length, 0);
  assert.ok(
    latest.families.every(
      (family) =>
        family.category === 'Test portability issue' &&
        family.reproduction === 'confirmed',
    ),
  );
  assert.equal(latest.events[0].event, 'shift_launched');
  assert.equal(latest.events.at(-1).event, 'shift_completed');
});

test('timeline keeps external restarts separate from checkpoint receipts', () => {
  const stop = overnight.events.find(
    ({ event }) => event === 'experiment_stopped',
  );
  const restart = overnight.events.find(
    ({ event }) => event === 'experiment_restarting',
  );
  const coroner = overnight.events.find(
    ({ event }) => event === 'investigation_restarted',
  );
  assert.equal(stop.timestamp, '2026-12-21T15:17:14.300Z');
  assert.equal(restart.timestamp, '2026-12-21T15:19:22.657Z');
  assert.match(restart.detail, /125 committed cells; 0 active cells/);
  assert.equal(coroner.timestamp, '2026-12-21T21:40:29.104Z');
  assert.ok(
    overnight.events.some(
      ({ event, source }) => source === 'Coroner' && event === 'checkpoint',
    ),
  );
  assert.ok(
    overnight.events.some(
      ({ event, source }) =>
        source === 'Night Clerk' && event === 'report_recorded',
    ),
  );
  assert.equal(
    fixture.events.some(({ source }) => source === 'Night Clerk'),
    false,
  );
  for (const { events } of experiments)
    assert.deepEqual(
      events.map(({ timestamp }) => timestamp),
      events.map(({ timestamp }) => timestamp).sort(),
    );
});

test('publishes only sanitized fixture changes and no private evidence in snapshots', async () => {
  const [repair] = fixture.repairs;
  assert.equal(repair.status, 'NEEDS_REVIEW');
  assert.equal(repair.sonar, null);
  assert.equal(repair.before.status, 'assertion_failure');
  assert.equal(repair.after.status, 'passed');
  assert.equal(repair.affectedCellIds.length, 4);
  assert.match(
    repair.diff,
    /diff --git a\/business-date\.cjs b\/business-date\.cjs/,
  );
  assert.match(
    repair.diff,
    /\+exports\.businessDay = \(instant\) => new Date\(instant\)\.getUTCDate\(\);/,
  );
  const sensitive =
    /(?:\b[a-z]:[\\/]|\/work\/project\/|GRAVEYARD_ENV|"(?:stdout|stderr)"\s*:|<script\b|sonarError|snapshotDigest|<container-id>)/i;
  assert.equal(
    sensitive.test(raw),
    false,
    'archive has a private path or unprojected evidence',
  );
  assert.ok(gzipSync(raw).length < 600_000);
  for (const { id, reports } of experiments) {
    for (const { format, file } of reports) {
      const snapshot = await readFile(new URL(file, directory), 'utf8');
      assert.match(snapshot, new RegExp(id));
      assert.match(snapshot, /archive\.json/);
      assert.doesNotMatch(snapshot, sensitive);
      assert.doesNotMatch(snapshot, /diff --git/);
      if (format === 'JSON') assert.equal(JSON.parse(snapshot).id, id);
    }
  }
});
