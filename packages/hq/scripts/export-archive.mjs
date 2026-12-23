import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  archiveSchema,
  classifications,
  executionSchema,
  experimentSchema,
  familySchema,
} from '../src/archive.ts';
// Reuse the backend validators at export time only. Vite serves the static files.
import { resultSchema } from '../../../dist/schemas/src/index.js';
import {
  findingSchema,
  hash,
} from '../../../dist/orchestration/src/findings.js';
import { handoffSchema } from '../../../dist/orchestration/src/repair-contract.js';
import { planSchema } from '../../../dist/orchestration/src/state.js';
import { sonarEvidence } from '../../../dist/orchestration/src/warden-evidence.js';

const originalId = '6960153e-c810-4df8-864c-d37c8fd0d96c';
const overnightId = '34df4ada-6957-4ae4-a132-ec26c1b776d2';
const latestId = '4702f3a7-ec55-4479-bd54-c18f112f893b';
const fixtureId = 'aceb0657-4fa1-4a04-96b0-6b70833aff9e';
const repairId = 'repair-80b5e0e1882d86483186ef90f8ae2847';
const patchRevision =
  '42f507d42d72023ca8054d7a19850efb7a68584ab9863a4eda81e2747e654753';
const regressionLocation = 'graveyard-regression-business-day-utc.test.cjs';
const fixtureFiles = ['business-date.cjs', regressionLocation];
const repository = 'https://github.com/date-fns/date-fns.git';
const dateFnsRevision = '313b902b9a72c64501074db9bc2b9897d2db5140';
const runs = [
  {
    id: originalId,
    kind: 'discovery',
    stem: 'date-fns-original',
    label: 'date-fns 4.1.0 · Original shift',
  },
  {
    id: overnightId,
    kind: 'discovery',
    stem: 'date-fns-overnight',
    label: 'date-fns 4.1.0 · Overnight shift',
  },
  {
    id: fixtureId,
    kind: 'fixture',
    stem: 'utc-fixture',
    label: 'UTC business date · Controlled fixture',
  },
  {
    id: latestId,
    kind: 'discovery',
    stem: 'date-fns-final',
    label: 'date-fns 4.1.0 · Final overnight shift',
  },
];
const workspace = await realpath(
  fileURLToPath(new URL('../../../', import.meta.url)),
);
const phase61 = 'runs/phase61-34df4ada/morning.json';
const runPath = (run) => `runs/${run.kind}/${run.id}`;
const repairPath = `${runPath(runs[2])}/${repairId}`;
const launcherPath = `runs/overnight-${latestId}.log`;
const finalConfig = 'runs/overnight-final.json';
const finalReport = `runs/discovery/${latestId}/night-clerk/morning.json`;
const allowlistedInputs = new Set([
  phase61,
  launcherPath,
  finalConfig,
  finalReport,
  ...runs.flatMap((run) => [
    `${runPath(run)}/state.sqlite`,
    `${runPath(run)}/coroner/state.sqlite`,
    ...(run.kind === 'discovery'
      ? [`${runPath(run)}/night-clerk/state.sqlite`]
      : []),
  ]),
  `${repairPath}/state.sqlite`,
  `${repairPath}/warden/state.sqlite`,
  `${repairPath}/handoff.json`,
  `${repairPath}/repair.diff`,
  `${repairPath}/warden/verification.json`,
]);

class ExportError extends Error {}
function check(condition, message) {
  if (!condition) throw new ExportError(message);
}
function validate(schema, data, label) {
  const parsed = schema.safeParse(data);
  check(
    parsed.success,
    `${label}: schema mismatch at ${parsed.error?.issues[0]?.path.join('.') || '(root)'}`,
  );
  return parsed.data;
}
function decode(value) {
  try {
    return JSON.parse(String(value));
  } catch {
    throw new ExportError('Invalid JSON in archive input');
  }
}

async function checkedPath(relative, type, optional = false, root = workspace) {
  const expected = resolve(root, relative);
  check(
    !relative
      .split('/')
      .some(
        (part) => !part || part === '.' || part === '..' || /[:\\]/.test(part),
      ) && expected === join(root, ...relative.split('/')),
    'Noncanonical evidence path',
  );
  try {
    const info = await lstat(expected);
    const typeMatches = type === 'dir' ? info.isDirectory() : info.isFile();
    if (!typeMatches || (await realpath(expected)) !== expected)
      throw new ExportError(`Unexpected file type or realpath: ${relative}`);
    return { path: expected, info };
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  }
}
async function evidenceFile(relative, root = workspace) {
  check(allowlistedInputs.has(relative), 'Input path is not allowlisted');
  return (await checkedPath(relative, 'file', false, root)).path;
}
async function jsonFile(relative, root = workspace) {
  return decode(await readFile(await evidenceFile(relative, root), 'utf8'));
}
async function ledger(relative, read, root = workspace) {
  const path = await evidenceFile(relative, root);
  const wal = await checkedPath(`${relative}-wal`, 'file', true, root);
  const uri = pathToFileURL(path);
  uri.searchParams.set('mode', 'ro');
  // Do not create sidecars for settled ledgers. Overnight Coroner ended with
  // committed pages still in WAL; its existing checked SHM enables a read-only
  // SQLite view of those receipts without opening the archive for writes.
  if (wal?.info.size) await checkedPath(`${relative}-shm`, 'file', false, root);
  else uri.searchParams.set('immutable', '1');
  const db = new DatabaseSync(uri.href, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}
function value(db, key) {
  const row = db
    .prepare('SELECT value FROM values_store WHERE key = ?')
    .get(key);
  return row === undefined ? undefined : decode(row.value);
}

const datetime = z.iso.datetime();
const originalCellId = z
  .string()
  .regex(/^(?:baseline|[A-Za-z0-9_+.-]+_[A-Za-z]{2,3}-[A-Z]{2})$/);
const cellIds = z.array(originalCellId);
const hex64 = z.string().regex(/^[a-f0-9]{64}$/);
const findingId = z.string().regex(/^finding-[a-f0-9]{32}$/);
const storedResult = resultSchema.pick({
  cell: true,
  status: true,
  durationMs: true,
});
const resultReasons = {
  passed: 'Test command exited successfully',
  assertion_failure: 'Test output contains an explicit assertion error',
  infrastructure_error:
    'The recorded test execution encountered an infrastructure error',
  timeout: 'The recorded test execution timed out',
  unclassified_failure:
    'The recorded test execution failed without a classified assertion',
};
function outcome({ status, durationMs }) {
  return { status, durationMs, reason: resultReasons[status] };
}
const rawEventSchema = z
  .object({ event: z.string(), timestamp: datetime })
  .passthrough();
function rawEvents(db) {
  return db
    .prepare('SELECT seq, value FROM events ORDER BY seq')
    .all()
    .map(({ seq, value }) => ({
      ...validate(rawEventSchema, decode(value), 'ledger event'),
      seq,
    }));
}
const setEquals = (expected, actual) =>
  new Set(expected).size === expected.length &&
  new Set(actual).size === actual.length &&
  expected.length === actual.length &&
  expected.every((item) => actual.includes(item));
const only = (value, values, label) => {
  check(values.includes(value), `Unexpected ${label}`);
  return value;
};
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function matrix(run, root = workspace) {
  return ledger(
    `${runPath(run)}/state.sqlite`,
    (db) => {
      const plan = validate(planSchema, value(db, 'plan'), 'matrix plan');
      check(
        plan.runId === run.id &&
          plan.config.kind === run.kind &&
          (run.kind === 'fixture'
            ? plan.executionMode !== 'custom_executor'
            : plan.executionMode === 'docker'),
        'Matrix provenance mismatch',
      );
      const provenance = plan.config.provenance;
      check(
        run.kind === 'fixture'
          ? !provenance
          : provenance?.repository === repository &&
              provenance.revision === dateFnsRevision,
        'Unexpected repository provenance',
      );
      const rows = db
        .prepare(
          `SELECT cell AS id, json_extract(value, '$.cell') AS descriptor,
      json_extract(value, '$.status') AS status, json_extract(value, '$.durationMs') AS durationMs FROM results`,
        )
        .all();
      const results = new Map(
        rows.map(({ id, descriptor, status, durationMs }) => {
          const row = validate(
            storedResult,
            { cell: decode(descriptor), status, durationMs },
            'matrix result',
          );
          check(id === row.cell.id, 'Matrix result key mismatch');
          return [id, row];
        }),
      );
      check(
        setEquals(
          plan.cells.map(({ id }) => id),
          [...results.keys()],
        ),
        'Matrix is incomplete or contains unexpected results',
      );
      const cells = plan.cells.map((cell) => {
        validate(originalCellId, cell.id, 'cell id');
        const row = results.get(cell.id);
        check(
          row.cell.timezone === cell.timezone &&
            row.cell.locale === cell.locale,
          'Matrix environments disagree',
        );
        return { ...cell, ...outcome(row) };
      });
      return {
        plan,
        cells,
        finishedAt: validate(
          datetime,
          value(db, 'finishedAt'),
          'matrix finish',
        ),
        rows: rawEvents(db),
      };
    },
    root,
  );
}

const coronerEntry = findingSchema
  .pick({
    id: true,
    fingerprint: true,
    affectedCellIds: true,
    evidence: true,
    reproduction: true,
    dependency: true,
  })
  .extend({
    id: findingId,
    fingerprint: hex64,
    affectedCellIds: cellIds,
    representativeId: originalCellId,
  });
export async function coroner(run, root = workspace) {
  return ledger(
    `${runPath(run)}/coroner/state.sqlite`,
    (db) => {
      // Do not select replay transcripts, model reasoning, or observed host data.
      const found = db
        .prepare(
          `SELECT key, json_extract(value, '$.id') AS id,
      json_extract(value, '$.fingerprint') AS fingerprint,
      json_extract(value, '$.affectedCellIds') AS affectedCellIds,
      json_extract(value, '$.evidence') AS evidence,
      json_extract(value, '$.reproduction') AS reproduction,
      json_extract(value, '$.dependency') AS dependency,
      json_extract(value, '$.representative.cell.id') AS representativeId
      FROM values_store WHERE key GLOB 'finding-*' AND length(key) = 40`,
        )
        .all();
      const entries = new Map(
        found.map(({ key, affectedCellIds, evidence, ...fields }) => {
          const finding = validate(
            coronerEntry,
            {
              ...fields,
              affectedCellIds: decode(affectedCellIds),
              evidence: decode(evidence),
            },
            'Coroner finding',
          );
          check(
            key === finding.id &&
              finding.evidence.fingerprint === finding.fingerprint,
            'Coroner identity mismatch',
          );
          return [key, finding];
        }),
      );
      const rows = rawEvents(db);
      const commits = rows.filter(({ event }) => event === 'finding_committed');
      check(
        setEquals(
          [...entries.keys()],
          commits.map(({ finding }) => finding),
        ),
        'Coroner commit count does not match findings',
      );
      return {
        rows,
        commits,
        findings: commits.map(({ finding }) => entries.get(finding)),
      };
    },
    root,
  );
}

const [defect, portability, environmental, , unresolved] = classifications;
const relativeTimeBasis =
  'Pinned assertion and default-locale delegation, matching English and observed-locale Intl outputs, and an archived same-zone English pass.';
const unresolvedBasis =
  'No independently supported shared cause beyond the recorded failure evidence.';
const assertionMessage =
  /^expected '(?:[\p{L}\p{M}\p{N}\p{Zs}\u200e\u200f\u061c\u2019.,+\u2212()\-]|\/u200c)+' to be '[A-Za-z0-9 -]+' \/\/ Object\.is equality$/u;
const dateFnsSuite =
  /^src\/intlFormatDistance\/test\.ts > intlFormatDistance(?: > [A-Za-z0-9 ]+)*$/;
const dateFnsTest =
  /^(?:outputs `now`|works [A-Za-z0-9 ]+|falls back to \{ numeric: always \}|handles dates before 100 AD|normalizes the dates|allows to specify the context)$/;
const dateFnsFrame = /^src\/intlFormatDistance\/test\.ts:[1-9][0-9]{0,4}$/;
function checkDateFnsText({ suite, test, frames }) {
  check(
    dateFnsSuite.test(suite) &&
      dateFnsTest.test(test) &&
      frames.every((frame) => dateFnsFrame.test(frame)),
    'Unexpected date-fns evidence label',
  );
}
function checkAssertion(message) {
  check(
    message.length <= 180 && assertionMessage.test(message),
    'Unexpected date-fns assertion text',
  );
  return message;
}

export function familiesFromCoroner(run, cells, investigated, nightClerk) {
  const byId = new Map(cells.map((cell) => [cell.id, cell]));
  const firstReport = nightClerk?.rows.find(
    ({ event, next }) => event === 'checkpoint' && next?.[0] === 'report',
  );
  const documented = new Set(
    investigated.commits
      .filter(
        ({ timestamp }) => firstReport && timestamp < firstReport.timestamp,
      )
      .map(({ finding }) => finding),
  );
  if (run.id === originalId)
    check(
      documented.size === 7,
      'Original portability observations do not match the first report',
    );
  const families = investigated.findings.map((finding) => {
    const { id, affectedCellIds, evidence, fingerprint, representativeId } =
      finding;
    const affected = affectedCellIds.map((cellId) => byId.get(cellId));
    check(
      affected.every((cell) => cell?.status === 'assertion_failure'),
      'Coroner finding links to an unexpected matrix cell',
    );
    const fixture = run.kind === 'fixture';
    const documentedPortability = run.id === originalId && documented.has(id);
    const { suite, test, frames, message } = evidence;
    if (fixture) {
      check(
        suite === 'invariant.test.cjs' &&
          test === 'business day uses UTC' &&
          frames.every((f) =>
            /^invariant\.test\.cjs:[1-9][0-9]{0,4}$/.test(f),
          ) &&
          finding.reproduction === 'confirmed' &&
          finding.dependency === 'timezone',
        'Unexpected fixture evidence',
      );
    } else {
      checkDateFnsText(evidence);
      check(
        !documentedPortability ||
          (affected.every(({ locale }) => locale === 'de-DE') &&
            finding.reproduction === 'confirmed' &&
            finding.dependency === 'locale'),
        'Documented portability evidence does not match the original archive',
      );
    }
    const control = cells.find(
      (cell) =>
        cell.status === 'passed' &&
        cell.timezone === byId.get(representativeId)?.timezone,
    );
    return {
      id,
      category: fixture
        ? defect
        : documentedPortability
          ? portability
          : unresolved,
      relatedBehavior: documentedPortability ? environmental : null,
      suite,
      test,
      frames,
      basis: fixture
        ? 'The controlled fixture requires a UTC business date. Coroner isolated the timezone dependency, and Warden independently observed the new regression fail before and pass after the change.'
        : documentedPortability
          ? 'One of the seven documented original German portability observations: Coroner isolated locale and the assertion expected fixed English wording.'
          : 'Coroner committed this assertion fingerprint. The original portability summary did not independently classify this observation; reproduction is not proof of an application defect.',
      affectedCellIds,
      timezones: [...new Set(affected.map(({ timezone }) => timezone))],
      locales: [...new Set(affected.map(({ locale }) => locale))],
      variants: [
        {
          fingerprint,
          message: fixture
            ? 'The invariant test asserted that the business day must use the UTC date.'
            : checkAssertion(message),
          cellIds: affectedCellIds,
          coronerFindingId: id,
          coronerDependency: finding.dependency,
        },
      ],
      representatives: [
        {
          role: 'archived Coroner representative',
          cellId: representativeId,
          evidence: id,
        },
        ...(control
          ? [
              {
                role: 'same timezone passing control',
                cellId: control.id,
                evidence: 'Matrix ledger',
              },
            ]
          : []),
      ],
    };
  });
  return {
    families,
    analysis: {
      inspectedCells: cells.length,
      assertionFingerprints: new Set(
        families.flatMap((family) =>
          family.variants.map(({ fingerprint }) => fingerprint),
        ),
      ).size,
      committedCoronerFindings: investigated.findings.length,
      stopReason: 'complete',
    },
  };
}

const count = z.number().int().nonnegative();
const phaseSchema = z.object({
  runId: z.literal(overnightId),
  mode: z.literal('archive-only'),
  stopReason: z.literal('complete'),
  totalCells: count,
  inspectedCells: count,
  passed: count,
  assertionFingerprints: count,
  committedCoronerFindings: count,
  fingerprintsWithoutCommittedFinding: count,
  classifications: z.record(z.enum(classifications), count),
  families: z.array(familySchema),
});
export async function phaseFamilies(cells, investigated, root = workspace) {
  const phase = validate(
    phaseSchema,
    await jsonFile(phase61, root),
    'Phase 6.1 report',
  );
  check(
    phase.totalCells === cells.length &&
      phase.inspectedCells === cells.length &&
      phase.passed ===
        cells.filter(({ status }) => status === 'passed').length &&
      phase.committedCoronerFindings === investigated.findings.length,
    'Phase 6.1 totals do not match matrix and Coroner ledgers',
  );
  const findings = new Map(
    investigated.findings.map((finding) => [finding.fingerprint, finding]),
  );
  const assertionFingerprints = new Set();
  const joinedFindings = new Set();
  const families = phase.families.map((family) => {
    validate(hex64, family.id, 'family id');
    checkDateFnsText(family);
    check(
      (family.category === portability &&
        family.relatedBehavior === environmental &&
        family.basis === relativeTimeBasis) ||
        (family.category === unresolved &&
          family.relatedBehavior === null &&
          family.basis === unresolvedBasis),
      'Unexpected Phase 6.1 classification',
    );
    const variants = family.variants.map((variant) => {
      const { fingerprint, coronerFindingId, coronerDependency, message } =
        variant;
      validate(hex64, fingerprint, 'assertion fingerprint');
      assertionFingerprints.add(fingerprint);
      checkAssertion(message);
      const verifiedFinding = findings.get(fingerprint);
      check(
        coronerFindingId === (verifiedFinding?.id ?? null) &&
          coronerDependency === (verifiedFinding?.dependency ?? null),
        'Phase 6.1 Coroner link does not match committed record',
      );
      if (verifiedFinding) joinedFindings.add(coronerFindingId);
      return variant;
    });
    for (const { role, evidence } of family.representatives) {
      only(
        role,
        [
          'archived failure',
          'same timezone passing control',
          'same timezone different failing locale',
          'same locale different failing timezone',
          'archived passing control',
          'committed Coroner reproduction',
        ],
        'Phase 6.1 representative role',
      );
      check(
        evidence === 'results.json' ||
          (role === 'committed Coroner reproduction' &&
            variants.some(
              ({ coronerFindingId }) => coronerFindingId === evidence,
            )),
        'Unexpected representative source',
      );
    }
    return { ...family, variants };
  });
  check(
    assertionFingerprints.size === phase.assertionFingerprints &&
      joinedFindings.size === phase.committedCoronerFindings &&
      assertionFingerprints.size - joinedFindings.size ===
        phase.fingerprintsWithoutCommittedFinding &&
      classifications.every(
        (category) =>
          families.filter((f) => f.category === category).length ===
          phase.classifications[category],
      ),
    'Phase 6.1 fingerprint, finding or classification counts do not reconcile',
  );
  return {
    families,
    analysis: {
      inspectedCells: phase.inspectedCells,
      assertionFingerprints: phase.assertionFingerprints,
      committedCoronerFindings: phase.committedCoronerFindings,
      stopReason: phase.stopReason,
    },
  };
}

const wardenMatrix = z.object(
  Object.fromEntries(
    [
      'fixed',
      'stillPassing',
      'introduced',
      'unresolved',
      'unrelated',
      'infrastructure',
    ].map((key) => [key, cellIds]),
  ),
);
const wardenVerdict = z.object({
  repairId: z.literal(repairId),
  kind: z.literal('fixture'),
  findingId,
  revision: z.literal(patchRevision),
  status: z.enum(['VERIFIED', 'REJECTED', 'NEEDS_REVIEW']),
  reason: z.string(),
  before: resultSchema,
  after: resultSchema,
  matrix: wardenMatrix,
  analysis: sonarEvidence.nullable(),
  changedFiles: z.array(z.string()),
});
function sanitizeFixtureDiff(raw) {
  // This one reviewed diff is the sole code excerpt published. Pin the stored
  // revision before rewriting only the source/target headers to relative names.
  check(
    hash(raw) === patchRevision,
    'Fixture diff does not match the tested patch',
  );
  const fileName = (header) => {
    const path = header.replace(/^"|"$/g, '');
    return only(
      path.slice(path.lastIndexOf('/') + 1),
      fixtureFiles,
      'fixture diff path',
    );
  };
  return (
    raw
      .split(/\r?\n/)
      .map((line) => {
        const header = /^diff --git ("[^"]+"|\S+) ("[^"]+"|\S+)$/.exec(line);
        if (header)
          return `diff --git a/${fileName(header[1])} b/${fileName(header[2])}`;
        if (line.startsWith('--- ') && line !== '--- /dev/null')
          return `--- a/${fileName(line.slice(4))}`;
        if (line.startsWith('+++ ')) return `+++ b/${fileName(line.slice(4))}`;
        return line;
      })
      .join('\n')
      .trimEnd() + '\n'
  );
}
async function fixtureRepair(cells, families, root) {
  const handoff = validate(
    handoffSchema,
    await jsonFile(`${repairPath}/handoff.json`, root),
    'repair handoff',
  );
  const verdict = validate(
    wardenVerdict,
    await jsonFile(`${repairPath}/warden/verification.json`, root),
    'Warden verification',
  );
  const stage = await ledger(
    `${repairPath}/warden/state.sqlite`,
    (db) => ({
      verdict: validate(
        wardenVerdict,
        value(db, 'verdict'),
        'committed Warden verdict',
      ),
      rows: rawEvents(db),
    }),
    root,
  );
  const necromancer = await ledger(
    `${repairPath}/state.sqlite`,
    rawEvents,
    root,
  );
  const family = families.find(({ id }) => id === handoff.findingId);
  check(
    hash(verdict) === hash(stage.verdict) &&
      stage.rows.at(-1)?.event === verdict.status &&
      handoff.repairId === repairId &&
      handoff.kind === 'fixture' &&
      handoff.findingId === verdict.findingId &&
      family &&
      handoff.patchHash === verdict.revision &&
      verdict.before.status === 'assertion_failure' &&
      verdict.after.status === 'passed' &&
      setEquals(fixtureFiles, handoff.changedFiles) &&
      setEquals(fixtureFiles, verdict.changedFiles) &&
      setEquals([regressionLocation], handoff.regressionLocations) &&
      setEquals(family.affectedCellIds, handoff.affectedCellIds) &&
      setEquals(handoff.affectedCellIds, verdict.matrix.fixed) &&
      setEquals(
        cells.filter(({ status }) => status === 'passed').map(({ id }) => id),
        verdict.matrix.stillPassing,
      ) &&
      ['introduced', 'unresolved', 'unrelated', 'infrastructure'].every(
        (key) => verdict.matrix[key].length === 0,
      ),
    'Fixture test or verification evidence does not reconcile',
  );
  check(
    verdict.status === 'NEEDS_REVIEW' &&
      verdict.reason === 'No completed Sonar gate tied to this patch' &&
      verdict.analysis === null,
    'Unexpected fixture Sonar gate evidence',
  );
  const diff = sanitizeFixtureDiff(
    await readFile(
      await evidenceFile(`${repairPath}/repair.diff`, root),
      'utf8',
    ),
  );
  return {
    repair: {
      id: repairId,
      findingId: verdict.findingId,
      originalTest: `${family.suite} > ${family.test}`,
      status: verdict.status,
      reason: verdict.reason,
      revision: verdict.revision,
      diff,
      regressionLocations: handoff.regressionLocations,
      affectedCellIds: handoff.affectedCellIds,
      before: outcome(verdict.before),
      after: outcome(verdict.after),
      sonar: null,
    },
    originalRevision: handoff.originalRevision,
    verification: Object.fromEntries(
      Object.entries(verdict.matrix).map(([key, ids]) => [key, ids.length]),
    ),
    warden: stage.rows,
    necromancer,
  };
}

const project = (source, row, detail, event = row.event) => ({
  timestamp: row.timestamp,
  event,
  source,
  detail,
});
const checkpoint = (source, row, description) =>
  project(source, row, `${description} (ledger #${row.seq}; not a restart).`);
const finishedCheckpoints = (rows) =>
  rows.filter((row) => row.event === 'checkpoint' && row.phase === 'finished');
async function nightClerkLedger(run, root) {
  if (run.kind === 'fixture') return null;
  return ledger(
    `${runPath(run)}/night-clerk/state.sqlite`,
    (db) => ({
      reportedAt: validate(
        datetime,
        value(db, 'endedAt'),
        'Night Clerk report timestamp',
      ),
      rows: rawEvents(db),
    }),
    root,
  );
}

export function projectEvents(run, primary, investigated, nightClerk, fixture) {
  const replay = [];
  const matrixDetail = {
    experiment_created: () =>
      `Persisted a work plan for ${primary.cells.length} cells.`,
    experiment_started: () => 'Matrix process started.',
    experiment_stopped: () =>
      run.id === overnightId
        ? 'Initial matrix invocation stopped at the Omega step limit.'
        : 'Matrix process stopped.',
    experiment_restarting: (row) => {
      const { committed, active } = validate(
        z.object({ committed: cellIds, active: cellIds }),
        row,
        'matrix relaunch',
      );
      return `External process relaunch reused ${committed.length} committed cells; ${active.length} active cells to recover.`;
    },
    experiment_finished: () =>
      `Matrix completed ${primary.cells.length}/${primary.cells.length} cells.`,
    worker_recovered: () => 'An interrupted worker was recovered.',
    worker_interrupted: () => 'An interrupted worker attempt was recorded.',
    worker_retry: () => 'A retry was recorded for a worker attempt.',
  };
  for (const row of primary.rows) {
    if (Object.hasOwn(matrixDetail, row.event))
      replay.push(project('Matrix', row, matrixDetail[row.event](row)));
  }
  const firstCheckpoint = primary.rows.find(
    ({ event }) => event === 'checkpoint',
  );
  const matrixEnd = finishedCheckpoints(primary.rows).at(-1);
  if (firstCheckpoint)
    replay.push(
      checkpoint('Matrix', firstCheckpoint, 'First recorded matrix checkpoint'),
    );
  if (matrixEnd)
    replay.push(
      checkpoint(
        'Matrix',
        matrixEnd,
        'Matrix workflow reached its final checkpoint',
      ),
    );
  const lastCell = primary.rows.findLast(
    ({ event }) => event === 'worker_committed',
  );
  if (lastCell)
    replay.push(
      project('Matrix', lastCell, 'Final original matrix result committed.'),
    );

  const { rows, commits } = investigated;
  const investigationStart = rows.find(({ event }) => event === 'checkpoint');
  if (investigationStart)
    replay.push(
      checkpoint(
        'Coroner',
        investigationStart,
        'Investigation plan checkpointed',
      ),
    );
  if (commits.length > 1)
    replay.push(project('Coroner', commits[0], 'First finding committed.'));
  if (commits.length)
    replay.push(
      project(
        'Coroner',
        commits.at(-1),
        `${commits.length} findings committed in the archived investigation.`,
      ),
    );
  const investigationEnd = finishedCheckpoints(rows).at(-1);
  if (investigationEnd)
    replay.push(
      checkpoint(
        'Coroner',
        investigationEnd,
        'Investigation workflow reached its final checkpoint',
      ),
    );

  if (run.id === overnightId) {
    const required = (seq, event) => {
      const row = rows.find((row) => row.seq === seq && row.event === event);
      check(row, 'Expected overnight Coroner milestone is missing');
      return row;
    };
    replay.push(
      checkpoint(
        'Coroner',
        required(379, 'checkpoint'),
        'Checkpoint before the investigation pause',
      ),
      project(
        'Coroner',
        required(380, 'reproduction_started'),
        'An external Coroner relaunch resumed committed work; this is its first recorded reproduction.',
        'investigation_restarted',
      ),
      checkpoint(
        'Coroner',
        required(1033, 'checkpoint'),
        'Last committed investigation checkpoint before authorized external cancellation',
      ),
      project(
        'Coroner',
        required(1035, 'reproduction_committed'),
        'Final reproduction receipt committed; this cluster did not become a finding.',
      ),
      project(
        'Coroner',
        required(1036, 'reproduction_started'),
        'Final control probe started; no result committed before external cancellation.',
      ),
    );
  }

  if (nightClerk) {
    const reports = finishedCheckpoints(nightClerk.rows);
    check(
      reports.length > 0,
      'Expected archived Night Clerk checkpoints are missing',
    );
    for (const [index, row] of reports.entries()) {
      const detail =
        index < reports.length - 1
          ? 'Interim report workflow finished'
          : 'Last recorded report workflow finished';
      replay.push(checkpoint('Night Clerk', row, detail));
    }
    const detail =
      run.id === overnightId
        ? 'Closeout report was generated separately after external cancellation.'
        : 'Final Night Clerk report timestamp.';
    replay.push({
      timestamp: nightClerk.reportedAt,
      event: 'report_recorded',
      source: 'Night Clerk',
      detail,
    });
  }
  if (fixture) {
    for (const row of fixture.necromancer) {
      if (row.event === 'regression_committed') {
        const side = only(row.side, ['before', 'after'], 'regression side');
        replay.push(
          project(
            'Necromancer',
            row,
            `Candidate regression committed (${side} repair).`,
          ),
        );
      }
      if (row.event === 'repair_attempt_committed')
        replay.push(
          project(
            'Necromancer',
            row,
            'Tested fixture candidate and regression handed off to Warden.',
          ),
        );
    }
    for (const row of fixture.warden) {
      if (row.event === 'VERIFYING')
        replay.push(
          project(
            'Warden',
            row,
            'Independent regression and matrix verification started.',
          ),
        );
      if (row.event === 'NEEDS_REVIEW')
        replay.push(
          project(
            'Warden',
            row,
            'Regression failed before and passed after; four cells fixed, 17 still passing. No completed Sonar gate tied to this patch.',
          ),
        );
    }
  }
  return replay.sort(
    (left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp),
  );
}

export function validateLinks(cells, families) {
  const matrixById = new Map(cells.map((cell) => [cell.id, cell]));
  const covered = new Set();
  check(
    new Set(families.map(({ id }) => id)).size === families.length,
    'Duplicate family IDs',
  );
  for (const family of families) {
    const affected = family.affectedCellIds.map((id) => matrixById.get(id));
    check(
      affected.every((cell) => cell && cell.status !== 'passed'),
      'Finding family links to an unknown or passing cell',
    );
    check(
      setEquals(family.timezones, [
        ...new Set(affected.map(({ timezone }) => timezone)),
      ]) &&
        setEquals(family.locales, [
          ...new Set(affected.map(({ locale }) => locale)),
        ]),
      'Family environment groups do not match the linked cells',
    );
    const linked = new Set();
    for (const variant of family.variants) {
      check(
        variant.cellIds.length === new Set(variant.cellIds).size,
        'Duplicate variant cell link',
      );
      for (const id of variant.cellIds) linked.add(id);
    }
    check(
      setEquals(family.affectedCellIds, [...linked]),
      'Family affected cells do not match its assertion variants',
    );
    for (const id of linked) covered.add(id);
    check(
      family.representatives.every(({ cellId }) => matrixById.has(cellId)),
      'Representative links to a non-matrix cell',
    );
  }
  check(
    setEquals(
      cells.filter(({ status }) => status !== 'passed').map(({ id }) => id),
      cells
        .filter(
          (cell) => covered.has(cell.id) || cell.uninvestigatedFingerprints > 0,
        )
        .map(({ id }) => id),
    ),
    'Families do not cover every archived failing matrix cell',
  );
}

const formats = [
  ['Markdown', 'md'],
  ['JSON', 'json'],
  ['HTML', 'html'],
];
const overnightReportSchema = z.object({
  runId: z.literal(latestId),
  executionMode: z.literal('docker'),
  target: z.object({
    packageName: z.literal('date-fns'),
    revision: z.literal(dateFnsRevision),
  }),
  startedAt: datetime,
  matrixFinishedAt: datetime,
  matrixElapsedMs: z.number().int().positive(),
  environments: z.object({
    planned: z.number(),
    attempted: z.number(),
    completed: z.number(),
    passed: z.number(),
    failed: z.number(),
    cells: z.array(
      z.object({
        id: originalCellId,
        timezone: z.string(),
        locale: z.string(),
        attempts: z.literal(1),
        result: z.object({
          status: storedResult.shape.status,
          durationMs: storedResult.shape.durationMs,
        }),
      }),
    ),
  }),
  confirmedFindings: z.number().int().nonnegative(),
  findings: z.array(
    z.object({
      id: findingId,
      dependency: z.literal('locale'),
      reproduction: z.literal('confirmed'),
      evidence: coronerEntry.shape.evidence,
      affectedCellIds: cellIds,
      attempts: z.tuple([
        z.object({
          cell: z.object({ timezone: z.string(), locale: z.string() }),
          matches: z.literal(true),
          status: z.literal('assertion_failure'),
        }),
        z.object({
          cell: z.object({ timezone: z.string(), locale: z.literal('en-US') }),
          matches: z.literal(false),
          status: z.literal('passed'),
        }),
        z.object({ matches: z.literal(true) }),
        z.object({ matches: z.literal(false) }),
      ]),
    }),
  ),
  unfinishedInvestigations: z
    .array(
      z.object({
        fingerprint: hex64,
        affectedCellIds: cellIds.min(1),
        reason: z.literal('investigation_budget_exhausted'),
      }),
    )
    .min(1),
  repairs: z.tuple([]),
});

export function projectFinalExecution(log, config) {
  const lines = log
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  const launch = validate(
    z.object({
      experiment: z.literal(latestId),
      repositoryRevision: executionSchema.shape.revision,
      configSha256: z.string().regex(/^[0-9a-f]{64}$/i),
      workers: executionSchema.shape.workers,
      investigationLimit: executionSchema.shape.investigationLimit,
      repairScope: executionSchema.shape.repairScope,
      startedUtc: executionSchema.shape.startedAt,
    }),
    decode(lines[0]),
    'launcher start',
  );
  const end = validate(
    z.object({
      experiment: z.literal(latestId),
      shiftExit: z.literal(0),
      endedUtc: executionSchema.shape.finishedAt,
    }),
    decode(lines.at(-1)),
    'launcher finish',
  );
  check(
    digest(config) === launch.configSha256.toLowerCase(),
    'Launcher config digest mismatch',
  );
  const { target } = validate(
    z.object({ target: z.string().regex(/^date-fns-\d+\.\d+\.\d+$/) }),
    decode(config),
    'launcher configuration',
  );
  return validate(
    executionSchema,
    {
      revision: launch.repositoryRevision,
      targetVersion: target.slice('date-fns-'.length),
      startedAt: launch.startedUtc.replace(/\+00:00$/, 'Z'),
      finishedAt: end.endedUtc.replace(/\+00:00$/, 'Z'),
      workers: launch.workers,
      investigationLimit: launch.investigationLimit,
      repairScope: launch.repairScope,
      exitCode: end.shiftExit,
      mode: 'docker',
    },
    'public launcher evidence',
  );
}

export function reconcileFinalReport(
  raw,
  primary,
  investigated,
  families,
  execution,
) {
  const report = validate(
    overnightReportSchema,
    raw,
    'final Night Clerk report',
  );
  const { plan, cells, finishedAt } = primary;
  const env = report.environments;
  const byId = new Map(cells.map((cell) => [cell.id, cell]));
  const passed = cells.filter(({ status }) => status === 'passed').length;
  check(
    report.startedAt === plan.startedAt &&
      report.matrixFinishedAt === finishedAt &&
      report.matrixElapsedMs ===
        Date.parse(finishedAt) - Date.parse(plan.startedAt) &&
      Date.parse(execution.startedAt) <= Date.parse(plan.startedAt) &&
      Date.parse(execution.finishedAt) >= Date.parse(finishedAt),
    'Matrix timestamps disagree',
  );
  check(
    env.planned === plan.cells.length &&
      env.completed === cells.length &&
      env.attempted === cells.length &&
      env.passed === passed &&
      env.failed === cells.length - passed &&
      setEquals(
        env.cells.map(({ id }) => id),
        [...byId.keys()],
      ) &&
      env.cells.every(({ id, timezone, locale, result }) => {
        const cell = byId.get(id);
        return (
          cell.timezone === timezone &&
          cell.locale === locale &&
          cell.status === result.status &&
          cell.durationMs === result.durationMs
        );
      }),
    'Night Clerk matrix does not match the ledger',
  );
  const receipts = new Map(
    report.findings.map((finding) => [finding.id, finding]),
  );
  check(
    report.confirmedFindings === investigated.findings.length &&
      report.confirmedFindings === execution.investigationLimit &&
      setEquals(
        report.findings.map(({ id }) => id),
        investigated.findings.map(({ id }) => id),
      ),
    'Night Clerk findings do not match Coroner commits',
  );
  for (const finding of investigated.findings) {
    const receipt = receipts.get(finding.id);
    const [probe, control] = receipt.attempts;
    check(
      finding.reproduction === receipt.reproduction &&
        finding.dependency === receipt.dependency &&
        isDeepStrictEqual(finding.evidence, receipt.evidence) &&
        setEquals(finding.affectedCellIds, receipt.affectedCellIds) &&
        probe.cell.locale === 'ar-EG' &&
        probe.cell.timezone === control.cell.timezone &&
        finding.affectedCellIds.every(
          (id) => byId.get(id)?.locale === probe.cell.locale,
        ),
      'Night Clerk reproduction evidence disagrees with Coroner',
    );
  }
  const known = new Set(
    investigated.findings.map(({ fingerprint }) => fingerprint),
  );
  const uninvestigated = new Map();
  for (const {
    fingerprint,
    affectedCellIds,
  } of report.unfinishedInvestigations) {
    check(
      !known.has(fingerprint) &&
        setEquals(affectedCellIds, [...new Set(affectedCellIds)]),
      'Duplicate unfinished fingerprint or cell',
    );
    known.add(fingerprint);
    for (const id of affectedCellIds) {
      check(
        byId.get(id)?.status === 'assertion_failure',
        'Unfinished fingerprint lacks a failing cell',
      );
      uninvestigated.set(id, (uninvestigated.get(id) ?? 0) + 1);
    }
  }
  return {
    cells: cells.map((cell) =>
      uninvestigated.has(cell.id)
        ? { ...cell, uninvestigatedFingerprints: uninvestigated.get(cell.id) }
        : cell,
    ),
    families: families.map((family) => ({
      ...family,
      category: portability,
      relatedBehavior: environmental,
      reproduction: 'confirmed',
      basis:
        'The recorded ar-EG probe reproduced the fingerprint; the same-timezone en-US control passed. The test expected fixed English text but received localized Arabic output. This isolates test portability, not an application defect.',
    })),
    analysis: {
      inspectedCells: cells.length,
      assertionFingerprints: known.size,
      committedCoronerFindings: report.confirmedFindings,
      confirmedFindings: report.confirmedFindings,
      uninvestigatedFingerprints: report.unfinishedInvestigations.length,
      stopReason: 'investigation_budget_exhausted',
    },
  };
}

export async function exportExperiment(run, root = workspace) {
  const [primary, investigated, nightClerk] = await Promise.all([
    matrix(run, root),
    coroner(run, root),
    nightClerkLedger(run, root),
  ]);
  const { plan, finishedAt } = primary;
  let cells = primary.cells;
  let { families, analysis } =
    run.id === overnightId
      ? await phaseFamilies(cells, investigated, root)
      : familiesFromCoroner(run, cells, investigated, nightClerk);
  let execution;
  if (run.id === latestId) {
    const [log, config, report] = await Promise.all([
      evidenceFile(launcherPath, root).then((path) =>
        readFile(path, 'utf16le'),
      ),
      evidenceFile(finalConfig, root).then((path) => readFile(path)),
      jsonFile(finalReport, root),
    ]);
    execution = projectFinalExecution(log, config);
    ({ cells, families, analysis } = reconcileFinalReport(
      report,
      primary,
      investigated,
      families,
      execution,
    ));
    check(
      nightClerk.reportedAt &&
        Date.parse(nightClerk.reportedAt) <= Date.parse(execution.finishedAt) &&
        finishedCheckpoints(investigated.rows).length > 0,
      'Missing investigation or report closeout',
    );
  }
  validateLinks(cells, families);
  const fixture =
    run.kind === 'fixture' ? await fixtureRepair(cells, families, root) : null;
  const events = projectEvents(run, primary, investigated, nightClerk, fixture);
  if (execution) {
    events.unshift({
      timestamp: execution.startedAt,
      event: 'shift_launched',
      source: 'Launcher',
      detail: 'Launcher started the read-only overnight shift.',
    });
    events.push({
      timestamp: execution.finishedAt,
      event: 'shift_completed',
      source: 'Launcher',
      detail: `Launcher recorded successful process completion (exit ${execution.exitCode}).`,
    });
  }
  return {
    experiment: {
      id: run.id,
      label: run.label,
      kind: run.kind,
      repository: run.kind === 'discovery' ? repository : null,
      revision:
        run.kind === 'discovery' ? dateFnsRevision : fixture.originalRevision,
      startedAt: plan.startedAt,
      matrixFinishedAt: finishedAt,
      updatedAt: events.at(-1)?.timestamp ?? finishedAt,
      planned: plan.cells.length,
      ...(execution && { execution, matrixLedgerEvents: primary.rows.length }),
      ...(fixture && { repairMatrix: fixture.verification }),
      cells,
      analysis,
      families,
      events,
      repairs: fixture ? [fixture.repair] : [],
      reports: formats.map(([format, extension]) => ({
        format,
        file: `${run.stem}.${extension}`,
      })),
    },
    confirmedCoronerFindings: investigated.findings.filter(
      ({ reproduction }) => reproduction === 'confirmed',
    ).length,
    verification: fixture?.verification ?? null,
  };
}

const descriptions = {
  [originalId]: [
    'The original overview described the first seven documented German locale portability findings. The final Coroner ledger contains 154 reproduced, locale-dependent fingerprints across German and Japanese cells. The remaining fingerprints are unresolved here, not application defects.',
    'Families here follow the original Coroner fingerprints rather than the later Phase 6.1 grouping rules.',
  ],
  [overnightId]: [
    'Phase 6.1 grouped every archived assertion fingerprint, including those without a committed Coroner finding. Expected environmental behavior is a secondary label on portability families, not another primary family.',
    'The matrix completed; the live Coroner investigation did not. The external matrix and Coroner relaunches are distinct from Omega checkpoints; no automatic process restart is evidenced.',
    'The longest evidenced uninterrupted execution segment was 5h 40m 24.676s, below the six-hour unattended target. This includes the relaunched matrix, the initial Coroner investigation, and the interim Night Clerk report. The last closeout report was generated separately.',
    'Phase 6.1 is an offline archive analysis with no recorded wall-clock publication timestamp in its report. No experiment was rerun for this export.',
  ],
  [latestId]: [
    'The latest shift was read-only. No repairs were authorized or attempted.',
    'Confirmed findings reproduce Arabic output against fixed English assertions. They are test portability findings, not verified date-fns defects. Other fingerprints exhausted the investigation budget.',
    'The ledger records a single matrix invocation with no recorded recovery; it does not independently prove process continuity or absence of operator intervention.',
  ],
  [fixtureId]: [
    'This controlled fixture intentionally demonstrates a timezone-dependent UTC application defect. It is not a date-fns discovery.',
    'Warden independently observed the new regression fail before and pass after the exact candidate revision. No completed revision-bound Sonar gate was available; NEEDS_REVIEW is not verification or approval.',
    'The full evidence archive contains only the sanitized tested diff, not the fixture sources or execution transcripts.',
  ],
};
function safeReport({ experiment, confirmedCoronerFindings, verification }) {
  const {
    id,
    label,
    kind,
    repository,
    revision,
    startedAt,
    matrixFinishedAt,
    updatedAt,
    planned,
    cells,
    analysis,
    families,
    repairs,
  } = experiment;
  const passed = cells.filter(({ status }) => status === 'passed').length;
  const matched = new Set(
    families.flatMap(({ variants }) =>
      variants
        .filter((v) => v.coronerFindingId !== null)
        .map((v) => v.fingerprint),
    ),
  ).size;
  return {
    id,
    label,
    kind,
    repository,
    revision,
    startedAt,
    matrixFinishedAt,
    updatedAt,
    ...(experiment.execution && { execution: experiment.execution }),
    matrix: {
      planned,
      completed: cells.length,
      passed,
      failed: cells.length - passed,
    },
    analysis: {
      ...experimentSchema.shape.analysis.parse(analysis),
      confirmedCoronerFindings,
      fingerprintsWithoutCommittedFinding:
        analysis.assertionFingerprints - matched,
    },
    families: Object.fromEntries(
      classifications.map((category) => [
        category,
        families.filter((family) => family.category === category).length,
      ]),
    ),
    repairs: repairs.map((repair) => ({
      id: repair.id,
      findingId: repair.findingId,
      originalTest: repair.originalTest,
      status: repair.status,
      reason: repair.reason,
      revision: repair.revision,
      regressionLocations: repair.regressionLocations,
      affectedCellIds: repair.affectedCellIds,
      before: repair.before,
      after: repair.after,
      sonar: repair.sonar,
      matrix: verification,
    })),
    notes: descriptions[id],
    fullEvidence: 'archive.json',
  };
}
function reportText(report) {
  const a = report.analysis;
  return [
    `Experiment: ${report.id} (${report.kind})`,
    `Revision: ${report.revision}`,
    `Original matrix: ${report.startedAt} to ${report.matrixFinishedAt} (UTC)`,
    ...(report.execution
      ? [
          `Launcher: ${report.execution.startedAt} to ${report.execution.finishedAt} (exit ${report.execution.exitCode})`,
          `Execution revision: ${report.execution.revision}`,
          `Target version: ${report.execution.targetVersion}; ${report.execution.mode}; ${report.execution.workers} worker(s); investigation limit ${report.execution.investigationLimit}; repair scope: ${report.execution.repairScope}.`,
        ]
      : []),
    '',
    `Matrix: ${report.matrix.completed}/${report.matrix.planned} complete; ${report.matrix.passed} passed, ${report.matrix.failed} failed.`,
    `Analysis: ${a.inspectedCells} cells inspected; ${a.assertionFingerprints} assertion fingerprints.`,
    `Coroner: ${a.committedCoronerFindings} committed findings (${a.confirmedCoronerFindings} reproduced); ${a.fingerprintsWithoutCommittedFinding} fingerprints without a committed finding.`,
    '',
    'Primary classifications (family counts):',
    ...Object.entries(report.families).map(
      ([category, value]) => `- ${category}: ${value}`,
    ),
    ...report.repairs.flatMap(
      ({ status, reason, revision, before, after, matrix }) => [
        '',
        `Warden: ${status} — ${reason}.`,
        `Tested change revision: ${revision}`,
        `Regression: ${before.status} before; ${after.status} after.`,
        `Verification matrix: ${matrix.fixed} fixed; ${matrix.stillPassing} still passing; ${matrix.introduced} introduced failures; ${matrix.unresolved} original finding instances remain.`,
      ],
    ),
    '',
    ...report.notes.flatMap((note) => [note, '']),
  ].join('\n');
}
const escapeHtml = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function snapshots(data) {
  const report = safeReport(data);
  const text = reportText(report);
  const values = {
    Markdown: `# ${report.label}\n\n${text}\n[Full evidence archive](archive.json)\n`,
    JSON: `${JSON.stringify(report, null, 2)}\n`,
    HTML: `<!doctype html>\n<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; base-uri 'none'"><title>${escapeHtml(report.label)}</title><link rel="stylesheet" href="report.css"><h1>${escapeHtml(report.label)}</h1><pre>${escapeHtml(text)}</pre><p><a href="archive.json">Full evidence archive</a></p></html>\n`,
  };
  return data.experiment.reports.map(({ format, file }) => [
    file,
    values[format],
  ]);
}

const directory = 'packages/hq/public/evidence';
async function publish(files, checkOnly, root) {
  for (const path of ['packages/hq/public', directory]) {
    if (!checkOnly && !(await checkedPath(path, 'dir', true, root)))
      await mkdir(resolve(root, path));
    await checkedPath(path, 'dir', false, root);
  }
  // Complete every read, projection, and validation before the first write.
  for (const [name, contents] of files) {
    const relative = `${directory}/${name}`;
    const current = await checkedPath(relative, 'file', !checkOnly, root);
    if (checkOnly) {
      check(
        contents === (await readFile(current.path, 'utf8')),
        `Generated artifact is stale: ${name}`,
      );
      continue;
    }
    const temp = `${relative}.${process.pid}.tmp`;
    await writeFile(resolve(root, temp), contents, {
      encoding: 'utf8',
      flag: 'wx',
    });
    try {
      await rename(resolve(root, temp), resolve(root, relative));
    } finally {
      await rm(resolve(root, temp), { force: true });
    }
  }
}

export async function generateArchive({
  root = workspace,
  runIds = runs.map(({ id }) => id),
  checkOnly = false,
} = {}) {
  const bundles = [];
  for (const id of runIds) {
    const run = runs.find((candidate) => candidate.id === id);
    check(run, 'Experiment is not allowlisted');
    bundles.push(await exportExperiment(run, root));
  }
  const archive = validate(
    archiveSchema,
    { version: 1, experiments: bundles.map(({ experiment }) => experiment) },
    'public archive',
  );
  // Make each cell/family/event its own line for Git review without pretty
  // printing the large repeated arrays of source cell IDs inside families.
  const compactLineJSON = (item) => JSON.stringify(item);
  const experiments = archive.experiments.map((experiment) => {
    const fields = Object.entries(experiment).map(([key, data]) => {
      const content =
        Array.isArray(data) && data.length
          ? `[\n${data.map(compactLineJSON).join(',\n')}\n]`
          : compactLineJSON(data);
      return `${JSON.stringify(key)}:${content}`;
    });
    return `{\n${fields.join(',\n')}\n}`;
  });
  const json = `{"version":${archive.version},"experiments":[\n${experiments.join(',\n')}\n]}\n`;
  const files = [...bundles.flatMap(snapshots), ['archive.json', json]];
  await publish(files, checkOnly, root);
  return `${checkOnly ? 'Checked' : 'Exported'} ${archive.experiments.length} experiments, ${files.length} files, archive ${Buffer.byteLength(json)} bytes (${digest(json).slice(0, 12)}).`;
}

async function main() {
  try {
    const args = process.argv.slice(2);
    check(
      args.length === 0 || (args.length === 1 && args[0] === '--check'),
      'Usage: export-archive.mjs [--check]',
    );
    console.log(await generateArchive({ checkOnly: args.length > 0 }));
  } catch (error) {
    // Never print input excerpts or environment-dependent absolute paths.
    console.error(
      error instanceof ExportError
        ? error.message
        : `Archive export failed (${error.code ?? error.name})`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
