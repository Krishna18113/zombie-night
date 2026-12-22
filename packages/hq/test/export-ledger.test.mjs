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
  exportExperiment,
  familiesFromCoroner,
  generateArchive,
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

it('projects a discovery only after its matrix, findings and partial Night Clerk receipts reconcile', async () => {
  const original = {
    id: '6960153e-c810-4df8-864c-d37c8fd0d96c',
    kind: 'discovery',
    label: 'Discovery',
    stem: 'discovery',
  };
  const folder = join(root, 'runs', original.kind, original.id);
  const morgue = join(folder, 'coroner');
  const clerk = join(folder, 'night-clerk');
  await Promise.all([
    mkdir(morgue, { recursive: true }),
    mkdir(clerk, { recursive: true }),
  ]);
  open(folder);
  seed();
  const provenance = {
    repository: 'https://github.com/date-fns/date-fns.git',
    revision: '313b902b9a72c64501074db9bc2b9897d2db5140',
  };
  value('plan', {
    ...plan,
    runId: original.id,
    config: { ...plan.config, kind: original.kind, provenance },
  });
  event({ event: 'experiment_stopped' });
  db.close();
  open(morgue);
  for (let i = 1; i <= 7; i++) {
    const id = `finding-${i.toString().padStart(32, '0')}`;
    const fingerprint = i.toString().padStart(64, '0');
    value(id, {
      id,
      fingerprint,
      affectedCellIds: [cells[1].id],
      reproduction: 'confirmed',
      dependency: 'locale',
      representative: { cell: cells[1] },
      evidence: {
        suite: 'src/intlFormatDistance/test.ts > intlFormatDistance',
        test: 'outputs `now`',
        frames: ['src/intlFormatDistance/test.ts:18'],
        error: 'AssertionError',
        message: "expected 'jetzt' to be 'now' // Object.is equality",
        files: [],
        fingerprint,
      },
    });
    event({ event: 'finding_committed', finding: id });
  }
  event({ event: 'checkpoint', phase: 'finished' });
  db.close();
  open(clerk);
  const reportedAt = '2026-01-01T00:02:00.000Z';
  const reportStart = {
    event: 'checkpoint',
    next: ['report'],
    timestamp: '2026-01-01T00:01:00.000Z',
  };
  value('endedAt', reportedAt);
  const output = join(root, 'packages', 'hq', 'public', 'evidence');
  await mkdir(join(root, 'packages', 'hq'), { recursive: true });
  const options = { root, runIds: [original.id] };
  await expect(
    generateArchive({ ...options, runIds: ['unapproved'] }),
  ).rejects.toThrow('Experiment is not allowlisted');
  await expect(generateArchive(options)).rejects.toThrow(
    'portability observations do not match',
  );
  await expect(readdir(output)).rejects.toMatchObject({ code: 'ENOENT' });
  event(reportStart);
  await expect(exportExperiment(original, root)).rejects.toThrow(
    'Night Clerk checkpoints are missing',
  );
  event({ event: 'checkpoint', phase: 'finished', timestamp: reportedAt });
  const projected = await exportExperiment(original, root);
  expect(projected).toMatchObject({
    confirmedCoronerFindings: 7,
    verification: null,
    experiment: { ...provenance, repairs: [], updatedAt: reportedAt },
  });
  expect(projected.experiment.families.map(({ category }) => category)).toEqual(
    Array(7).fill('Test portability issue'),
  );
  expect(projected.experiment.events.at(-1)).toMatchObject({
    source: 'Night Clerk',
    event: 'report_recorded',
  });
  expect(JSON.stringify(projected)).not.toContain('PRIVATE_');
  await expect(generateArchive(options)).resolves.toMatch(
    /^Exported 1 experiments, 4 files/,
  );
  const path = join(output, 'archive.json');
  const json = await readFile(path, 'utf8');
  expect(JSON.parse(json).experiments[0]).toMatchObject({
    id: original.id,
    updatedAt: reportedAt,
  });
  expect((await readdir(output)).sort()).toEqual([
    'archive.json',
    'date-fns-original.html',
    'date-fns-original.json',
    'date-fns-original.md',
  ]);
  await expect(
    generateArchive({ ...options, checkOnly: true }),
  ).resolves.toMatch(/^Checked 1 experiments, 4 files/);
  await writeFile(path, `${json} `);
  await expect(
    generateArchive({ ...options, checkOnly: true }),
  ).rejects.toThrow('Generated artifact is stale: archive.json');
  expect(await readFile(path, 'utf8')).toBe(`${json} `);
});

it('fails closed on incomplete or contradictory fixture verification and unreviewed diff bytes', async () => {
  const morgue = join(dir, 'coroner');
  const repairId = 'repair-80b5e0e1882d86483186ef90f8ae2847';
  const repair = join(dir, repairId);
  const warden = join(repair, 'warden');
  await mkdir(morgue);
  await mkdir(warden, { recursive: true });
  open();
  seed();
  db.close();
  open(morgue);
  const findingId = `finding-${'c'.repeat(32)}`;
  const fingerprint = 'e'.repeat(64);
  value(findingId, {
    id: findingId,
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
      message: 'PRIVATE_ASSERTION',
      files: [],
      fingerprint,
    },
  });
  event({ event: 'finding_committed', finding: findingId });
  db.close();
  open(repair);
  db.close();
  open(warden);
  const patchHash =
    '42f507d42d72023ca8054d7a19850efb7a68584ab9863a4eda81e2747e654753';
  const regressionLocations = [
    'graveyard-regression-business-day-utc.test.cjs',
  ];
  const changedFiles = ['business-date.cjs', ...regressionLocations];
  const affectedCellIds = [cells[1].id];
  const handoff = {
    repairId,
    findingId,
    kind: 'fixture',
    originalRevision: 'a'.repeat(40),
    attemptId: 'attempt-1',
    changedFiles,
    regressionLocations,
    patchHash,
    affectedCellIds,
    status: 'PENDING_VERIFICATION',
    verificationRequirements: [],
    receipts: [],
    before: null,
    after: null,
  };
  const probe = {
    cell: cells[1],
    observed: null,
    reason: 'PRIVATE_REASON',
    durationMs: 2,
    stdout: 'PRIVATE_LOG',
    stderr: '',
    outputTruncated: false,
  };
  const verdict = {
    repairId,
    findingId,
    kind: 'fixture',
    revision: patchHash,
    status: 'NEEDS_REVIEW',
    reason: 'No completed Sonar gate tied to this patch',
    analysis: null,
    changedFiles,
    before: { ...probe, status: 'assertion_failure', exitCode: 1 },
    after: { ...probe, status: 'passed', exitCode: 0 },
    matrix: {
      fixed: affectedCellIds,
      stillPassing: ['baseline'],
      introduced: [],
      unresolved: [],
      unrelated: [],
      infrastructure: [],
    },
  };
  const saveVerdict = (record) =>
    writeFile(join(warden, 'verification.json'), JSON.stringify(record));
  const project = () => exportExperiment(run, root);
  await writeFile(join(repair, 'handoff.json'), JSON.stringify(handoff));
  await expect(project()).rejects.toMatchObject({ code: 'ENOENT' });
  await saveVerdict(verdict);
  value('verdict', { ...verdict, reason: 'Not the published verdict' });
  await expect(project()).rejects.toThrow(
    /^Fixture test or verification evidence does not reconcile$/,
  );
  value('verdict', verdict);
  await expect(project()).rejects.toThrow(
    /^Fixture test or verification evidence does not reconcile$/,
  );
  event({ event: verdict.status });
  const mutations = [
    { matrix: { ...verdict.matrix, stillPassing: [] } },
    { matrix: { ...verdict.matrix, introduced: affectedCellIds } },
    { after: { ...verdict.after, status: 'assertion_failure' } },
  ];
  for (const mutation of mutations) {
    const mutated = { ...verdict, ...mutation };
    await saveVerdict(mutated);
    value('verdict', mutated);
    await expect(project()).rejects.toThrow(
      /^Fixture test or verification evidence does not reconcile$/,
    );
  }
  const wrongGate = {
    ...verdict,
    reason: 'An unreviewed reason claims a gate passed',
  };
  await saveVerdict(wrongGate);
  value('verdict', wrongGate);
  await expect(project()).rejects.toThrow(
    /^Unexpected fixture Sonar gate evidence$/,
  );
  await saveVerdict(verdict);
  value('verdict', verdict);
  await writeFile(join(repair, 'repair.diff'), 'PRIVATE_UNREVIEWED_DIFF');
  await expect(project()).rejects.toThrow(
    /^Fixture diff does not match the tested patch$/,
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
