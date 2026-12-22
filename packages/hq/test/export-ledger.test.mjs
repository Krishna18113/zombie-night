import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  coroner,
  familiesFromCoroner,
  matrix,
  phaseFamilies,
} from '../scripts/export-archive.mjs';

const run = { id: 'aceb0657-4fa1-4a04-96b0-6b70833aff9e', kind: 'fixture' };
const stamp = '2026-01-01T00:00:00.000Z';
const cells = [
  { id: 'baseline', timezone: 'UTC', locale: 'en-US' },
  { id: 'UTC_de-DE', timezone: 'UTC', locale: 'de-DE' },
];
const plan = {
  version: 1,
  runId: run.id,
  config: {
    target: 'fixture',
    allowedRoot: '.',
    output: '.',
    command: ['npm', 'test'],
    kind: run.kind,
  },
  target: '/private/fixture',
  image: 'fixture',
  packageName: null,
  workers: 1,
  digest: 'fixture',
  executionMode: 'docker',
  cells,
  startedAt: stamp,
};
let root;
let dir;
let db;

it('joins Phase 6.1 families to committed fingerprints and rejects inconsistent reports', async () => {
  const { experiments } = JSON.parse(
    await readFile(
      new URL('../public/evidence/archive.json', import.meta.url),
      'utf8',
    ),
  );
  const overnight = experiments[1];
  const committed = new Map();
  for (const family of overnight.families) {
    for (const variant of family.variants) {
      if (variant.coronerFindingId)
        committed.set(variant.fingerprint, {
          fingerprint: variant.fingerprint,
          id: variant.coronerFindingId,
          dependency: variant.coronerDependency,
        });
    }
  }
  const inspected = { findings: [...committed.values()] };
  await expect(
    phaseFamilies(overnight.cells, inspected, root),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  const folder = join(root, 'runs', 'phase61-34df4ada');
  await mkdir(folder, { recursive: true });
  const report = {
    ...overnight.analysis,
    runId: overnight.id,
    mode: 'archive-only',
    stopReason: 'complete',
    totalCells: overnight.cells.length,
    passed: overnight.cells.filter(({ status }) => status === 'passed').length,
    fingerprintsWithoutCommittedFinding:
      overnight.analysis.assertionFingerprints - committed.size,
    classifications: Object.fromEntries(
      [
        'Verified application defect',
        'Test portability issue',
        'Expected environmental behavior',
        'Infrastructure failure',
        'Unresolved finding',
      ].map((category) => [
        category,
        overnight.families.filter((family) => family.category === category)
          .length,
      ]),
    ),
    families: overnight.families,
  };
  const save = (data) =>
    writeFile(join(folder, 'morning.json'), JSON.stringify(data));
  await save(report);
  const projected = await phaseFamilies(overnight.cells, inspected, root);
  expect(projected.families).toEqual(overnight.families);
  await expect(
    phaseFamilies(overnight.cells.slice(1), inspected, root),
  ).rejects.toThrow('totals do not match');
  const mismatched = inspected.findings.map((finding, i) =>
    i === 0 ? { ...finding, id: `finding-${'f'.repeat(32)}` } : finding,
  );
  await expect(
    phaseFamilies(overnight.cells, { findings: mismatched }, root),
  ).rejects.toThrow('link does not match');
  await save({
    ...report,
    assertionFingerprints: report.assertionFingerprints + 1,
  });
  await expect(phaseFamilies(overnight.cells, inspected, root)).rejects.toThrow(
    'counts do not reconcile',
  );
});

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'hq-export-ledger-')));
  dir = join(root, 'runs', run.kind, run.id);
  await mkdir(dir, { recursive: true });
});
afterEach(async () => {
  db?.close();
  db = undefined;
  await rm(root, { recursive: true, force: true });
});

function open(directory = dir) {
  db = new DatabaseSync(join(directory, 'state.sqlite'));
  db.exec(
    'CREATE TABLE values_store(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE results(cell TEXT PRIMARY KEY,value TEXT); CREATE TABLE events(seq INTEGER PRIMARY KEY,value TEXT)',
  );
}
function value(key, value) {
  db.prepare('INSERT OR REPLACE INTO values_store VALUES (?,?)').run(
    key,
    JSON.stringify(value),
  );
}
function result(key, row) {
  db.prepare('INSERT OR REPLACE INTO results VALUES (?,?)').run(
    key,
    JSON.stringify(row),
  );
}
function event(row) {
  db.prepare('INSERT INTO events(value) VALUES (?)').run(
    JSON.stringify({ timestamp: stamp, ...row }),
  );
}
function seed() {
  value('plan', plan);
  value('finishedAt', stamp);
  for (const cell of cells)
    result(cell.id, {
      cell,
      status: cell.id === 'baseline' ? 'passed' : 'assertion_failure',
      durationMs: 5,
      stdout: 'PRIVATE_TRANSCRIPT',
      reason: 'PRIVATE_REASON',
    });
}

it('reads settled ledgers without creating sidecars and projects safe result reasons', async () => {
  open();
  seed();
  event({ event: 'worker_recovered' });
  db.close();
  db = undefined;
  const result = await matrix(run, root);
  expect(result.finishedAt).toBe(stamp);
  expect(result.cells.map(({ status }) => status)).toEqual([
    'passed',
    'assertion_failure',
  ]);
  expect(JSON.stringify(result.cells)).not.toContain('PRIVATE_');
  expect(result.rows).toMatchObject([{ event: 'worker_recovered', seq: 1 }]);
  expect(await readdir(dir)).toEqual(['state.sqlite']);
});

it('reads committed WAL records and rejects a WAL without its checked SHM companion', async () => {
  open();
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
  seed();
  expect((await matrix(run, root)).cells).toHaveLength(2);
  db.close();
  db = undefined;
  await writeFile(join(dir, 'state.sqlite-wal'), 'incomplete sidecar');
  await expect(matrix(run, root)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('rejects unapproved paths, missing ledgers and non-file evidence', async () => {
  await expect(matrix({ ...run, id: 'unapproved' }, root)).rejects.toThrow(
    'not allowlisted',
  );
  await expect(matrix(run, root)).rejects.toMatchObject({ code: 'ENOENT' });
  await mkdir(join(dir, 'state.sqlite'));
  await expect(matrix(run, root)).rejects.toThrow('Unexpected file type');
});

it('fails closed on malformed, incomplete, mismatched and unfinished matrix evidence', async () => {
  open();
  db.prepare('INSERT INTO values_store VALUES (?,?)').run(
    'plan',
    '{PRIVATE_MALFORMED',
  );
  await expect(matrix(run, root)).rejects.toThrow(
    /^Invalid JSON in archive input$/,
  );
  value('plan', { ...plan, executionMode: 'custom_executor' });
  await expect(matrix(run, root)).rejects.toThrow('provenance mismatch');
  value('plan', plan);
  await expect(matrix(run, root)).rejects.toThrow('incomplete');
  seed();
  result(cells[1].id, { cell: cells[0], status: 'passed', durationMs: 5 });
  await expect(matrix(run, root)).rejects.toThrow('result key mismatch');
  result(cells[1].id, {
    cell: { ...cells[1], locale: 'en-US' },
    status: 'passed',
    durationMs: 5,
  });
  await expect(matrix(run, root)).rejects.toThrow('environments disagree');
  seed();
  db.exec("DELETE FROM values_store WHERE key='finishedAt'");
  await expect(matrix(run, root)).rejects.toThrow(
    'matrix finish: schema mismatch',
  );
});

it('requires a matching Coroner commit and never selects private replay data', async () => {
  const morgue = join(dir, 'coroner');
  await mkdir(morgue);
  open(morgue);
  const id = `finding-${'c'.repeat(32)}`;
  const fingerprint = 'a'.repeat(64);
  const finding = {
    id,
    fingerprint,
    affectedCellIds: [cells[1].id],
    reproduction: 'confirmed',
    dependency: 'locale',
    representative: { cell: cells[1], stdout: 'PRIVATE_REPLAY' },
    evidence: {
      suite: 'suite',
      test: 'example',
      error: 'AssertionError',
      message: 'unexpected value',
      frames: [],
      files: [],
      fingerprint,
    },
    analysis: { hypothesis: 'PRIVATE_HYPOTHESIS' },
  };
  value(id, finding);
  await expect(coroner(run, root)).rejects.toThrow('commit count');
  event({ event: 'finding_committed', finding: id });
  expect(await coroner(run, root)).toMatchObject({
    findings: [{ id, representativeId: cells[1].id }],
  });
  expect(JSON.stringify(await coroner(run, root))).not.toContain('PRIVATE_');
  value(id, { ...finding, fingerprint: 'b'.repeat(64) });
  await expect(coroner(run, root)).rejects.toThrow('identity mismatch');
});

it('replaces the private fixture assertion text and fails closed on unreviewed labels', async () => {
  const morgue = join(dir, 'coroner');
  await mkdir(morgue);
  open(morgue);
  const id = `finding-${'d'.repeat(32)}`;
  const fingerprint = 'c'.repeat(64);
  const finding = {
    id,
    fingerprint,
    affectedCellIds: [cells[1].id],
    reproduction: 'confirmed',
    dependency: 'timezone',
    representative: { cell: cells[1] },
    evidence: {
      suite: 'invariant.test.cjs',
      test: 'business day uses UTC',
      frames: ['invariant.test.cjs:5'],
      error: 'AssertionError',
      message: 'PRIVATE_PAYLOAD',
      files: [],
      fingerprint,
    },
  };
  value(id, finding);
  event({ event: 'finding_committed', finding: id });
  const matrixCells = [
    { ...cells[0], status: 'passed' },
    { ...cells[1], status: 'assertion_failure' },
  ];
  const archived = familiesFromCoroner(
    run,
    matrixCells,
    await coroner(run, root),
    null,
  );
  expect(archived.families[0]).toMatchObject({
    category: 'Verified application defect',
    variants: [
      {
        message:
          'The invariant test asserted that the business day must use the UTC date.',
      },
    ],
    representatives: [{ cellId: cells[1].id }, { cellId: cells[0].id }],
  });
  expect(JSON.stringify(archived)).not.toContain('PRIVATE_PAYLOAD');
  value(id, {
    ...finding,
    evidence: {
      ...finding.evidence,
      frames: ['/private/workspace/file.cjs:42'],
    },
  });
  const invalid = await coroner(run, root);
  expect(() => familiesFromCoroner(run, matrixCells, invalid, null)).toThrow(
    /^Unexpected fixture evidence$/,
  );
});

it('validates date-fns evidence before exposing its labels or assertion text', () => {
  const id = `finding-${'a'.repeat(32)}`;
  const finding = {
    id,
    fingerprint: 'a'.repeat(64),
    affectedCellIds: [cells[1].id],
    representativeId: cells[1].id,
    dependency: 'locale',
    reproduction: 'confirmed',
    evidence: {
      suite: 'src/intlFormatDistance/test.ts > intlFormatDistance',
      test: 'outputs `now`',
      frames: ['src/intlFormatDistance/test.ts:9'],
      message: "expected 'jetzt' to be 'now' // Object.is equality",
    },
  };
  const matrixCells = [
    { ...cells[0], status: 'passed' },
    { ...cells[1], status: 'assertion_failure' },
  ];
  const project = () =>
    familiesFromCoroner(
      { id: 'synthetic', kind: 'discovery' },
      matrixCells,
      { findings: [finding], commits: [] },
      null,
    );
  expect(project().families[0].category).toBe('Unresolved finding');
  finding.evidence.message = 'private token=value';
  expect(project).toThrow(/^Unexpected date-fns assertion text$/);
  finding.evidence.suite = 'private/source.ts';
  expect(project).toThrow(/^Unexpected date-fns evidence label$/);
});
