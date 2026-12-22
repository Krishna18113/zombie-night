import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { DockerExecutor } from '../../runner/src/docker.js';
import { probePrefix } from '../../runner/src/environment.js';
import { parseResult } from '../../runner/src/result.js';
import type { Cell } from '../../schemas/src/index.js';
import { investigate, parseAnalysis } from '../src/coroner.js';
import { startDurable } from '../src/durable.js';
import { assertions, diagnostic } from '../src/findings.js';

const base: Cell = { id: 'demo', timezone: 'Asia/Kolkata', locale: 'de-DE' };
function output(cell: Cell, names: string[], stamp = '2026-04-03T10:12:15Z') {
  return {
    stdout:
      `${probePrefix}${JSON.stringify(cell)}\n` +
      names
        .map(
          (name) =>
            `not ok 1 - ${name}\n  ---\n  error: 'error at ${stamp} /tmp/xyz 0xabc'\n  code: 'ERR_ASSERTION'\n  stack: |\n    Test.run (/work/project/environment.test.cjs:4:12)\n  ...\n`,
        )
        .join('') +
      ['timezone', 'locale', 'interaction', 'flake']
        .filter((name) => !names.includes(name))
        .map((name, i) => `ok ${10 + i} - ${name}\n`)
        .join(''),
    stderr: '',
    error: null,
    durationMs: 10,
    timedOut: false,
    outputTruncated: false,
    exitCode: names.length ? 1 : 0,
  };
}

it('normalizes volatile evidence without merging different tests', () => {
  const first = assertions(parseResult(base, output(base, ['one', 'two'])));
  const other = assertions(
    parseResult(base, output(base, ['one'], '2026-10-21T11:12:15Z')),
  );
  expect(first).toHaveLength(2);
  expect(first[0]?.fingerprint).toBe(other[0]?.fingerprint);
  expect(first[0]?.fingerprint).not.toBe(first[1]?.fingerprint);
  const offline = parseResult(base, {
    ...output(base, ['one']),
    stdout: '',
    error: 'daemon down',
  });
  expect(assertions(offline)).toEqual([]);
  expect(diagnostic(offline)?.category).toBe('infrastructure_failure');
  expect(
    diagnostic(parseResult(base, output({ ...base, locale: 'en-US' }, [])))
      ?.category,
  ).toBe('environment_mismatch');
});

it('keeps assertion evidence separate across indented TAP and Vitest sections', () => {
  const result = parseResult(base, {
    ...output(base, ['tap']),
    stdout:
      `${probePrefix}${JSON.stringify(base)}\r\n` +
      `${' '.repeat(16_384)}\r\n` +
      "  not ok 1 - tap\r\n  error: first message\r\n  code: 'ERR_ASSERTION'\r\n" +
      '  FAIL date.test.ts > vitest\r\n  AssertionError: second message\r\n',
  });
  expect(assertions(result)).toMatchObject([
    { test: 'tap', message: 'first message' },
    { test: 'vitest', message: 'second message' },
  ]);
});

it('extracts explicit Jest matcher failures, not suite errors or passing cases', () => {
  const result = parseResult(base, {
    ...output(base, ['jest']),
    stdout: `${probePrefix}${JSON.stringify(base)}\n`,
    stderr: [
      'PASS test/success.test.js',
      'FAIL test/date.test.js',
      '  ● computes offset',
      '',
      '    expect(received).toEqual(expected) // deep equality',
      '  ● Test suite failed to run',
      '    SyntaxError: import failed',
    ].join('\n'),
  });
  expect(result.status).toBe('assertion_failure');
  expect(assertions(result)).toMatchObject([
    {
      suite: 'test/date.test.js',
      test: 'computes offset',
      error: 'JestAssertion',
      files: ['test/date.test.js'],
    },
  ]);
  const suiteError = parseResult(base, {
    ...output(base, ['jest']),
    stdout: `${probePrefix}${JSON.stringify(base)}\n`,
    stderr:
      'FAIL test/date.test.js\n  ● Test suite failed to run\n  SyntaxError: missing import',
  });
  expect(suiteError.status).toBe('unclassified_failure');
});

it('rejects invalid model output and fabricated source locations', () => {
  expect(() => parseAnalysis('not json', [])).toThrow();
  const valid = {
    hypothesis: 'UTC assumption',
    supportingEvidence: ['same assertion'],
    sourceLocations: [{ file: 'test.ts', line: 1 }],
    confidence: 'medium',
    repairStrategy: 'make timezone explicit',
    regressionTest: 'exercise UTC and Kolkata',
    uncertainties: [],
  };
  expect(parseAnalysis(JSON.stringify(valid), ['test.ts'])).toEqual(valid);
  expect(() => parseAnalysis(JSON.stringify(valid), [])).toThrow();
  expect(() =>
    parseAnalysis(JSON.stringify({ ...valid, confidence: 100 }), ['test.ts']),
  ).toThrow();
});

it('reproduces timezone, locale, and interaction fixtures, flags flakes and resumes without redoing committed probes', async () => {
  const root = resolve('fixtures');
  const source = join(root, 'disposable-coroner', 'environment.test.cjs');
  const original = await readFile(source, 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'coroner-vitest-'));
  const calls: string[] = [];
  let inject = true;
  class Fixtures extends DockerExecutor {
    override async prepare() {
      return 'fixture-image';
    }
    override async removeContainer() {
      /* No real container in the portable test. */
    }
    override async run(_image: string, _snapshot: string, cell: Cell) {
      const replay = cell.id.startsWith('finding-');
      if (replay) {
        calls.push(cell.id);
        if (calls.length === 2 && inject)
          throw new Error('fixture interruption');
      }
      const tz = cell.timezone === 'Asia/Kolkata';
      const locale = cell.locale === 'de-DE';
      return output(cell, [
        ...(tz ? ['timezone'] : []),
        ...(locale ? ['locale'] : []),
        ...(tz && locale ? ['interaction', ...(!replay ? ['flake'] : [])] : []),
      ]);
    }
  }
  try {
    const executor = new Fixtures();
    const input = {
      allowedRoot: root,
      target: 'disposable-coroner',
      output: dir,
      command: ['npm', 'test'],
      kind: 'fixture',
    };
    const run = await startDurable(input, 2, undefined, executor);
    await expect(investigate(run.dir, false, executor)).rejects.toThrow(
      'fixture interruption',
    );
    inject = false;
    const result = await investigate(run.dir, false, executor);
    expect(calls.filter((id) => id === calls[0])).toHaveLength(1);
    expect(result.kind).toBe('fixture');
    expect(
      result.findings
        .map(({ evidence, dependency }) => [evidence.test, dependency])
        .sort(),
    ).toEqual([
      ['flake', 'inconclusive'],
      ['interaction', 'interaction'],
      ['locale', 'locale'],
      ['timezone', 'timezone'],
    ]);
    expect(
      result.findings.filter(({ repairCandidate }) => repairCandidate),
    ).toHaveLength(3);
    expect(
      result.diagnostics.some(
        ({ category }) => category === 'potentially_flaky',
      ),
    ).toBe(true);
    const count = calls.length;
    expect(await investigate(run.dir, false, executor)).toEqual(result);
    expect(calls).toHaveLength(count);
    const bounded = await startDurable(input, 2, undefined, executor);
    const partial = await investigate(
      bounded.dir,
      false,
      executor,
      undefined,
      1,
    );
    expect(partial.findings).toHaveLength(1);
    expect(partial.unfinished).toHaveLength(3);
    expect(
      partial.unfinished?.every(
        ({ reason, affectedCellIds }) =>
          reason === 'investigation_budget_exhausted' &&
          affectedCellIds.length > 0,
      ),
    ).toBe(true);
    expect(calls.length - count).toBeLessThanOrEqual(4);
    expect(
      await investigate(bounded.dir, false, executor, undefined, 1),
    ).toEqual(partial);
    expect(await readFile(source, 'utf8')).toBe(original);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
