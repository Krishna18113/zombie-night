import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Result } from '../../schemas/src/index.js';
import {
  analyzeArchive,
  observations,
  portabilityFamilies,
} from '../src/root-cause.js';
import { State } from '../src/state.js';

const path = 'src/intlFormatDistance/test.ts';
const source =
  'const result = intlFormatDistance(\nnew Date(1986, 3, 5),\nnew Date(1986, 3, 5),\n);\nexpect(result).toBe("now");';
const implementation =
  'new Intl.RelativeTimeFormat(options?.locale, { numeric: "auto" });';
function failure(locale: 'fr-FR' | 'ar-EG', received: string): Result {
  const cell = { id: locale, timezone: 'UTC' as const, locale };
  return {
    cell,
    observed: cell,
    status: 'assertion_failure',
    exitCode: 1,
    stdout: '',
    stderr: ` FAIL  ${path} > intlFormatDistance > with default values > same date > outputs now\nAssertionError: expected '${received}' to be 'now' // Object.is equality\n ❯ ${path}:5:24`,
    reason: 'Assertion',
    durationMs: 10,
    outputTruncated: false,
  };
}

it('merges evidenced translations but preserves fingerprints and refuses unsupported equivalence', () => {
  const french = failure('fr-FR', 'maintenant');
  const arabic = failure('ar-EG', 'الآن');
  const classify = (row: Result, control = true) =>
    observations(row, source, implementation, control)[0]!;
  expect(classify(french)).toMatchObject({
    category: 'Test portability issue',
    expectedBehavior: 'Expected environmental behavior',
    frames: [`${path}:5`],
  });
  expect(classify(arabic).key).toBe(classify(french).key);
  expect(classify(arabic).fingerprint).not.toBe(classify(french).fingerprint);
  expect(classify(failure('ar-EG', 'wrong')).category).toBe(
    'Unresolved finding',
  );
  expect(classify(french, false).category).toBe('Unresolved finding');
  expect(classify({ ...french, outputTruncated: true }).category).toBe(
    'Unresolved finding',
  );
  expect(
    classify({ ...french, stderr: french.stderr.replace(':5:', ':4:') })
      .category,
  ).toBe('Unresolved finding');
  expect(classify({ ...french, status: 'timeout' }).category).toBe(
    'Infrastructure failure',
  );
});

it('groups only fully supported fingerprints and retains each original cell', () => {
  const french = failure('fr-FR', 'maintenant');
  const arabic = failure('ar-EG', 'الآن');
  const cell = { id: 'en-GB', timezone: 'UTC', locale: 'en-GB' } as const;
  const control: Result = {
    ...french,
    cell,
    observed: cell,
    status: 'passed',
    exitCode: 0,
    stderr: '',
  };
  expect(portabilityFamilies([french, arabic], source, implementation)).toEqual(
    [],
  );
  const [family] = portabilityFamilies(
    [control, french, arabic],
    source,
    implementation,
  );
  expect(
    family?.variants.map(({ affectedCellIds }) => affectedCellIds),
  ).toEqual([['fr-FR'], ['ar-EG']]);
  const [partial] = portabilityFamilies(
    [control, french, arabic, { ...arabic, outputTruncated: true }],
    source,
    implementation,
  );
  expect(
    partial?.variants.map(({ affectedCellIds }) => affectedCellIds),
  ).toEqual([['fr-FR']]);
});

it('resumes a budgeted checkpoint without rewriting the archived results', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'root-cause-'));
  try {
    const archive = join(dir, 'archive');
    const output = join(dir, 'analysis');
    const coroner = join(archive, 'coroner');
    await mkdir(coroner, { recursive: true });
    new State(coroner).db.close();
    const file = join(archive, 'results.json');
    const contents = JSON.stringify({
      runId: '71824188-87df-4ccf-8c10-910de52ff8a9',
      kind: 'fixture',
      target: 'fixture',
      packageName: null,
      image: 'test-image',
      startedAt: '2026-12-21T01:00:00Z',
      finishedAt: '2026-12-21T01:01:00Z',
      results: [failure('fr-FR', 'maintenant'), failure('ar-EG', 'الآن')],
    });
    await writeFile(file, contents);
    await expect(analyzeArchive(archive, join(archive, 'bad'))).rejects.toThrow(
      'outside the archive',
    );
    await expect(
      analyzeArchive(archive, output, { maxCells: 1 }),
    ).resolves.toMatchObject({ inspected: 1, complete: false });
    await expect(
      analyzeArchive(archive, output, { maxCells: 1 }),
    ).resolves.toMatchObject({ inspected: 2, complete: true });
    expect(await readFile(file, 'utf8')).toBe(contents);
    const report = JSON.parse(
      await readFile(join(output, 'morning.json'), 'utf8'),
    );
    expect(
      report.families.map(
        (family: { affectedCellIds: string[] }) => family.affectedCellIds,
      ),
    ).toEqual([['fr-FR'], ['ar-EG']]);
    expect(report.repair.submitted).toBe(0);
    await expect(
      analyzeArchive(archive, output, { maxLogBytes: 1 }),
    ).rejects.toThrow('rules changed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
