import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { reportSchema, type Result } from '../../schemas/src/index.js';
import { assertions, findingSchema, hash, normalize } from './findings.js';
import { lockRun, State } from './state.js';

const intlPath = 'src/intlFormatDistance/test.ts';
const categories = [
  'Verified application defect',
  'Test portability issue',
  'Expected environmental behavior',
  'Infrastructure failure',
  'Unresolved finding',
] as const;
type Category = (typeof categories)[number];
type Observation = ReturnType<typeof assertions>[number] & {
  category: Category;
  key: string;
  expectedBehavior?: Category;
};

function rawFrames(row: Result) {
  const frames = new Map<string, Set<string>>();
  for (const section of `${row.stdout}\n${row.stderr}`
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split(/^\s*FAIL\s+/m)
    .slice(1)) {
    const title = normalize(section.split('\n', 1)[0]!);
    const message = /^AssertionError:\s*(.+)$/m.exec(section)?.[1];
    const frame =
      /^\s*❯ (?:\/work\/project\/)?([\w./@+-]+\.[cm]?[jt]sx?):(\d+):\d+/m.exec(
        section,
      );
    if (!message || !frame) continue;
    const key = JSON.stringify([title, normalize(message)]);
    const locations = frames.get(key) ?? new Set<string>();
    locations.add(`${frame[1]}:${frame[2]}`);
    frames.set(key, locations);
  }
  return frames;
}

function relativeValue(
  expected: string,
): [number, Intl.RelativeTimeFormatUnit] | undefined {
  if (expected === 'now') return [0, 'second'];
  if (expected === 'yesterday') return [-1, 'day'];
  if (expected === 'tomorrow') return [1, 'day'];
  const match =
    /^(in )?(\d+) (second|minute|hour|day|week|month|quarter|year)s?( ago)?$/.exec(
      expected,
    );
  if (!match || Boolean(match[1]) === Boolean(match[4])) return undefined;
  return [
    Number(match[2]) * (match[1] ? 1 : -1),
    match[3] as Intl.RelativeTimeFormatUnit,
  ];
}

export function observations(
  row: Result,
  testSource: string,
  implementation: string,
  sameZoneControl: boolean,
): Observation[] {
  if (row.status === 'passed') return [];
  const evidence = assertions(row);
  if (!evidence.length) {
    const category =
      row.status === 'timeout' || row.status === 'infrastructure_error'
        ? 'Infrastructure failure'
        : 'Unresolved finding';
    const key = hash([row.cell.id, row.status]);
    return [
      {
        suite: null,
        test: null,
        error: row.status,
        message: row.reason,
        frames: [],
        files: [],
        fingerprint: key,
        key,
        category,
      },
    ];
  }
  const recovered = rawFrames(row);
  const lines = testSource.split(/\r?\n/);
  return evidence.map((item) => {
    const title = `${item.suite} > ${item.test}`;
    const locations = recovered.get(JSON.stringify([title, item.message]));
    const frames =
      item.frames.length || locations?.size !== 1
        ? item.frames
        : [...locations];
    const equality =
      /^expected '(.*?)' to be '(.*?)' \/\/ Object\.is equality$/.exec(
        item.message,
      );
    const expected = equality?.[2];
    const line = Number(frames[0]?.split(':').at(-1));
    const source = lines[line - 1]?.trim();
    const call = lines
      .slice(0, Math.max(0, line - 1))
      .join('\n')
      .match(
        /const result = intlFormatDistance\(\s*new Date\([^\n]+\),\s*new Date\([^\n]+\),\s*\);\s*$/,
      );
    const value = expected === undefined ? undefined : relativeValue(expected);
    const locale = row.observed?.locale;
    const portability =
      !row.outputTruncated &&
      sameZoneControl &&
      Boolean(
        locale &&
        value &&
        Intl.RelativeTimeFormat.supportedLocalesOf(locale).length &&
        item.suite?.startsWith(
          `${intlPath} > intlFormatDistance > with default values > `,
        ) &&
        frames[0]?.startsWith(`${intlPath}:`) &&
        source === `expect(result).toBe(${JSON.stringify(expected)});` &&
        call &&
        /new Intl\.RelativeTimeFormat\(options\?\.locale,\s*\{\s*numeric: "auto"/.test(
          implementation,
        ) &&
        new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' }).format(
          ...value,
        ) === expected &&
        new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
          ...value,
        ) === equality?.[1],
      );
    const category = portability
      ? 'Test portability issue'
      : 'Unresolved finding';
    // Only discard the received value when source, controls and the Intl oracle
    // independently support that it is a translation of the same value/unit.
    const key = portability
      ? hash([
          category,
          item.suite,
          item.test,
          frames,
          'Object.is',
          expected,
          'default-locale',
        ])
      : hash([category, item.fingerprint, frames]);
    return {
      ...item,
      frames,
      key,
      category,
      ...(portability
        ? { expectedBehavior: 'Expected environmental behavior' as const }
        : {}),
    };
  });
}

function inside(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

async function optionalSource(root: string, path: string) {
  try {
    const file = await realpath(join(root, 'snapshot', path));
    if (!inside(root, file))
      throw new Error('Snapshot source escapes the archive');
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

export function portabilityFamilies(
  rows: Result[],
  test: string,
  implementation: string,
) {
  const controls = new Set(
    rows
      .filter(
        (row) => row.status === 'passed' && row.observed?.locale === 'en-GB',
      )
      .map(({ cell }) => cell.timezone),
  );
  const indexed = new Map<string, { key: string | null; cells: Set<string> }>();
  for (const row of rows) {
    for (const item of observations(
      row,
      test,
      implementation,
      controls.has(row.cell.timezone),
    )) {
      const key = item.category === 'Test portability issue' ? item.key : null;
      const previous = indexed.get(item.fingerprint) ?? {
        key,
        cells: new Set<string>(),
      };
      if (previous.key !== key) previous.key = null;
      previous.cells.add(row.cell.id);
      indexed.set(item.fingerprint, previous);
    }
  }
  const grouped = new Map<
    string,
    Array<{ fingerprint: string; affectedCellIds: string[] }>
  >();
  for (const [fingerprint, { key, cells }] of indexed) {
    if (key === null) continue;
    const variants = grouped.get(key) ?? [];
    variants.push({ fingerprint, affectedCellIds: [...cells] });
    grouped.set(key, variants);
  }
  return [...grouped].map(([id, variants]) => ({
    id,
    variants,
    classification: 'Test portability issue' as const,
    expectedBehavior: 'Expected environmental behavior' as const,
  }));
}

export async function livePortabilityFamilies(root: string, rows: Result[]) {
  const test = await optionalSource(root, intlPath);
  const implementation = await optionalSource(
    root,
    'src/intlFormatDistance/index.ts',
  );
  return test && implementation
    ? portabilityFamilies(rows, test, implementation)
    : [];
}

function committed(root: string) {
  const db = new DatabaseSync(join(root, 'coroner', 'state.sqlite'), {
    readOnly: true,
  });
  try {
    return db
      .prepare(
        "SELECT key, value FROM values_store WHERE key GLOB 'finding-*' ORDER BY key",
      )
      .all()
      .filter(({ key }) => /^finding-[a-f0-9]{32}$/.test(String(key)))
      .map(({ value }) => findingSchema.parse(JSON.parse(String(value))));
  } finally {
    db.close();
  }
}

export interface AnalysisBudget {
  wallMs: number;
  maxCells: number;
  maxLogBytes: number;
  representatives: number;
}

const defaults: AnalysisBudget = {
  wallMs: 600_000,
  maxCells: 2_000,
  maxLogBytes: 4_000_000,
  representatives: 4,
};
const turn = () => new Promise<void>((done) => setImmediate(done));

async function emit(root: string, name: string, text: string) {
  const file = join(root, name);
  await writeFile(`${file}.tmp`, text, { mode: 0o600, flag: 'wx' }).catch(
    async (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
      // A crashed writer may have left a temp file. Never truncate through a link.
      const { unlink } = await import('node:fs/promises');
      await unlink(`${file}.tmp`);
      await writeFile(`${file}.tmp`, text, { mode: 0o600, flag: 'wx' });
    },
  );
  await rename(`${file}.tmp`, file);
}

function summarize(
  report: ReturnType<typeof reportSchema.parse>,
  findings: ReturnType<typeof committed>,
  state: State,
  cursor: number,
  budget: AnalysisBudget,
  stopReason: string,
) {
  const families = new Map<
    string,
    {
      evidence: Observation;
      variants: Map<string, { message: string; cells: Set<string> }>;
      cells: Map<string, Result['cell']>;
    }
  >();
  const fingerprints = new Set<string>();
  const findingByFingerprint = new Map(findings.map((f) => [f.fingerprint, f]));
  const passed = report.results.filter((row) => row.status === 'passed');
  for (let i = 0; i < cursor; i++) {
    const cell = report.results[i]!.cell;
    for (const entry of state.get(`observations:${i}`) as Observation[]) {
      const family = families.get(entry.key) ?? {
        evidence: entry,
        variants: new Map(),
        cells: new Map(),
      };
      const variant = family.variants.get(entry.fingerprint) ?? {
        message: entry.message,
        cells: new Set<string>(),
      };
      variant.cells.add(cell.id);
      family.variants.set(entry.fingerprint, variant);
      family.cells.set(cell.id, cell);
      families.set(entry.key, family);
      if (entry.error === 'AssertionError' || entry.error === 'JestAssertion')
        fingerprints.add(entry.fingerprint);
    }
  }
  const classified = [...families].map(([id, family]) => {
    const cells = [...family.cells.values()];
    const choices = new Map<
      string,
      { role: string; cellId: string; evidence: string }
    >();
    const keep = (
      cell: Result['cell'] | undefined,
      role: string,
      evidence: string,
    ) => {
      if (
        cell &&
        !choices.has(cell.id) &&
        choices.size < budget.representatives
      )
        choices.set(cell.id, { role, cellId: cell.id, evidence });
    };
    const variants = [...family.variants].map(([fingerprint, variant]) => {
      const finding = findingByFingerprint.get(fingerprint);
      const primary = finding?.attempts.find(
        (attempt) => attempt.matches && variant.cells.has(attempt.cell.id),
      );
      if (primary && choices.size === 0)
        keep(primary.cell, 'committed Coroner reproduction', finding!.id);
      return {
        fingerprint,
        message: variant.message,
        cellIds: [...variant.cells],
        coronerFindingId: finding?.id ?? null,
        coronerDependency: finding?.dependency ?? null,
      };
    });
    keep(cells[0], 'archived failure', 'results.json');
    const first = family.cells.get(choices.keys().next().value!);
    if (first) {
      keep(
        passed.find(({ cell }) => cell.timezone === first.timezone)?.cell,
        'same timezone passing control',
        'results.json',
      );
      keep(
        cells.find(
          (cell) =>
            cell.timezone === first.timezone && cell.locale !== first.locale,
        ),
        'same timezone different failing locale',
        'results.json',
      );
      keep(
        cells.find(
          (cell) =>
            cell.locale === first.locale && cell.timezone !== first.timezone,
        ),
        'same locale different failing timezone',
        'results.json',
      );
      keep(passed[0]?.cell, 'archived passing control', 'results.json');
    }
    return {
      id,
      category: family.evidence.category,
      relatedBehavior: family.evidence.expectedBehavior ?? null,
      suite: family.evidence.suite,
      test: family.evidence.test,
      frames: family.evidence.frames,
      basis: family.evidence.expectedBehavior
        ? 'Pinned assertion and default-locale delegation, matching English and observed-locale Intl outputs, and an archived same-zone English pass.'
        : 'No independently supported shared cause beyond the recorded failure evidence.',
      affectedCellIds: cells.map((cell) => cell.id),
      timezones: [...new Set(cells.map((cell) => cell.timezone))],
      locales: [...new Set(cells.map((cell) => cell.locale))],
      variants,
      representatives: [...choices.values()],
    };
  });
  const classifications = Object.fromEntries(
    categories.map((category) => [
      category,
      classified.filter((family) => family.category === category).length,
    ]),
  );
  return {
    runId: report.runId,
    mode: 'archive-only',
    stopReason,
    budget,
    inspectedCells: cursor,
    totalCells: report.results.length,
    passed: passed.length,
    assertionFingerprints: fingerprints.size,
    committedCoronerFindings: findings.length,
    fingerprintsWithoutCommittedFinding: [...fingerprints].filter(
      (fingerprint) => !findingByFingerprint.has(fingerprint),
    ).length,
    classifications,
    families: classified,
    repair: {
      submitted: 0,
      status: 'disabled in archive mode',
      acceptance:
        'Requires explicit workspace authorization, verified contract violation, independent Warden regression and exact-revision SonarQube gate.',
    },
  };
}

function render(report: ReturnType<typeof summarize>) {
  const counts = Object.entries(report.classifications)
    .map(([name, count]) => `- ${name}: ${count}`)
    .join('\n');
  const portable = report.families.filter((family) => family.relatedBehavior);
  const lines = portable
    .slice(0, 40)
    .map(
      (family) =>
        `- ${family.suite} > ${family.test}: ${family.affectedCellIds.length} cells, ${family.timezones.length} zones, ${family.locales.length} locales`,
    );
  return `# Night Clerk · Phase 6.1\n\nRun ${report.runId} · archive only · ${report.stopReason}\n\nInspected ${report.inspectedCells}/${report.totalCells} cells. Matrix: ${report.passed} passed, ${report.totalCells - report.passed} failed.\n\n${report.assertionFingerprints} original assertion fingerprints indexed; ${report.fingerprintsWithoutCommittedFinding} without a committed finding. ${report.committedCoronerFindings} committed Coroner findings available.\n\n## Primary classifications (family counts)\n\n${counts}\n\n${portable.length} portability families also document expected environmental behavior: the default Intl locale changes relative-time wording while the test asserts English. This secondary label does not count as another failure family.\n\n${lines.join('\n')}\n\nSee morning.json for every family, argument for classification, original fingerprint, affected cell, and representative. An unresolved family is not a verified defect. No reproduction, repair or Sonar scan was launched.\n`;
}

// Archive mode has no executor, model, repair worker, or Sonar client.
export async function analyzeArchive(
  runDir: string,
  output: string,
  settings: Partial<AnalysisBudget> = {},
) {
  const start = performance.now();
  const budget = { ...defaults, ...settings };
  if (Object.values(budget).some((n) => !Number.isSafeInteger(n) || n < 1))
    throw new Error('Analysis budgets must be positive integers');
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const root = await realpath(runDir);
    const requested = resolve(output);
    const parent = await realpath(resolve(requested, '..'));
    if (inside(root, requested) || inside(root, parent))
      throw new Error('Analysis output must be outside the archive');
    await mkdir(requested, { mode: 0o700 }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      },
    );
    const dir = await realpath(requested);
    if (inside(root, dir) || inside(dir, root))
      throw new Error('Analysis output must be separate from the archive');
    const unlock = lockRun(dir);
    try {
      const state = new State(dir);
      try {
        const bytes = await readFile(join(root, 'results.json'));
        const report = reportSchema.parse(JSON.parse(bytes.toString('utf8')));
        const findings = committed(root);
        const test = await optionalSource(root, intlPath);
        const implementation = await optionalSource(
          root,
          'src/intlFormatDistance/index.ts',
        );
        const identity = hash([
          1,
          createHash('sha256').update(bytes).digest('hex'),
          hash(findings),
          test,
          implementation,
          process.versions.icu,
          budget.maxLogBytes,
        ]);
        const previous = state.get('analysisIdentity');
        if (previous !== undefined && previous !== identity)
          throw new Error(
            'Archive or analysis rules changed; select a new output directory',
          );
        state.set('analysisIdentity', identity);
        const passed = report.results.filter((row) => row.status === 'passed');
        const controls = new Set(
          passed
            .filter((row) => row.observed?.locale === 'en-GB')
            .map((row) => row.cell.timezone),
        );
        let cursor = Number(state.get('cursor') ?? 0);
        const from = cursor;
        while (
          cursor < report.results.length &&
          cursor - from < budget.maxCells &&
          performance.now() - start < budget.wallMs &&
          !stopped
        ) {
          const row = report.results[cursor]!;
          const oversized =
            Buffer.byteLength(row.stdout) + Buffer.byteLength(row.stderr) >
            budget.maxLogBytes;
          const entries =
            oversized && row.status !== 'passed'
              ? observations(
                  {
                    ...row,
                    stdout: '',
                    stderr: '',
                    reason: 'Log exceeds per-cell inspection budget',
                  },
                  '',
                  '',
                  false,
                )
              : observations(
                  row,
                  test,
                  implementation,
                  controls.has(row.cell.timezone),
                );
          state.transaction(() => {
            state.set(`observations:${cursor}`, entries);
            state.set('cursor', cursor + 1);
          });
          cursor++;
          await turn();
        }
        const outputReport = summarize(
          report,
          findings,
          state,
          cursor,
          budget,
          stopped
            ? 'signal'
            : cursor === report.results.length
              ? 'complete'
              : 'budget',
        );
        await emit(
          dir,
          'morning.json',
          JSON.stringify(outputReport, null, 2) + '\n',
        );
        const markdown = render(outputReport);
        await emit(dir, 'morning.md', markdown);
        await emit(
          dir,
          'morning.html',
          `<!doctype html><html lang="en"><meta charset="utf-8"><title>Night Clerk · Phase 6.1</title><pre>${markdown.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</pre></html>\n`,
        );
        return {
          dir,
          inspected: cursor,
          complete: cursor === report.results.length,
        };
      } finally {
        state.db.close();
      }
    } finally {
      unlock();
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
