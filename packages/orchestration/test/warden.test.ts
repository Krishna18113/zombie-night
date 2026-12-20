import { expect, it, vi } from 'vitest';
import type { Result } from '../../schemas/src/index.js';
import { baseline, matrix } from '../../runner/src/environment.js';
import { assertions } from '../src/findings.js';
import {
  compareMatrix,
  readSonarTask,
  verdict,
  type SonarEvidence,
} from '../src/warden-evidence.js';

const pass: Result = {
  cell: baseline,
  status: 'passed',
  reason: 'fixture',
  observed: { timezone: 'UTC', locale: 'en-US' },
  exitCode: 0,
  durationMs: 1,
  stdout: '',
  stderr: '',
  outputTruncated: false,
};
const fail: Result = {
  ...pass,
  cell: matrix()[0]!,
  status: 'assertion_failure',
  exitCode: 1,
  stdout:
    "not ok 1 - intended defect\n  error: wrong date\n  code: 'ERR_ASSERTION'\n  at t (/work/project/test.cjs:1:1)",
};
const fingerprint = assertions(fail)[0]!.fingerprint;
const original = [pass, fail];
const patched = [pass, { ...pass, cell: fail.cell }];
const gate: SonarEvidence = {
  project: 'fixture',
  revision: 'patch',
  taskId: 'task',
  analysisId: 'analysis',
  gate: 'OK',
  conditions: [],
  issues: [],
  url: 'https://example.test',
  timestamp: '2026-01-01T00:00:00Z',
};

it('accepts only a clean matrix and a matching analysis; missing and stale gates cannot pass', () => {
  const matrix = compareMatrix(original, patched, fingerprint);
  expect(matrix.fixed).toEqual([fail.cell.id]);
  expect(verdict(true, matrix, gate, 'patch').status).toBe('VERIFIED');
  expect(verdict(true, matrix, null, 'patch').status).toBe('NEEDS_REVIEW');
  expect(verdict(true, matrix, gate, 'other').status).toBe('NEEDS_REVIEW');
  expect(
    verdict(true, matrix, { ...gate, gate: 'ERROR' }, 'patch').status,
  ).toBe('REJECTED');
  expect(verdict(false, matrix, gate, 'patch').status).toBe('REJECTED');
});

it('rejects unresolved and newly introduced failures and altered matrix identities', () => {
  expect(compareMatrix(original, original, fingerprint).unresolved).toEqual([
    fail.cell.id,
  ]);
  const introduced = compareMatrix(
    original,
    [{ ...fail, cell: baseline }, patched[1]!],
    fingerprint,
  );
  expect(introduced.introduced).toEqual(['baseline']);
  expect(verdict(true, introduced, gate, 'patch').status).toBe('REJECTED');
  expect(() => compareMatrix(original, [fail, pass], fingerprint)).toThrow(
    'configuration changed',
  );
});

it('rejects an older analysis revision before querying its gate', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        task: {
          id: 'task',
          componentKey: 'fixture',
          status: 'SUCCESS',
          analysisId: 'analysis',
        },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        analyses: [
          { key: 'analysis', revision: 'old', date: '2026-01-01T00:00:00Z' },
        ],
      }),
    );
  vi.stubGlobal('fetch', mock);
  try {
    expect(
      await readSonarTask(
        'https://example.test',
        'fixture-placeholder',
        'task',
        'fixture',
        'patch',
      ),
    ).toBeNull();
    expect(mock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
