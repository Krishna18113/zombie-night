import type { Cell, Result } from '../../schemas/src/index.js';
import { verifyEnvironment } from './environment.js';
import type { Execution } from './process.js';

export function jestAssertions(output: string) {
  const assertions = [];
  let suite = '';
  let test = '';
  for (const line of output.split('\n')) {
    const text = line.trim();
    if (text.startsWith('FAIL ') || text.startsWith('PASS ')) {
      suite = text.startsWith('FAIL ') ? text.slice(5) : '';
      test = '';
    } else if (text.startsWith('● ')) {
      test = text.slice(2);
    } else if (
      suite &&
      test &&
      (text.startsWith('expect(received).') ||
        text.startsWith('expect(received) '))
    ) {
      assertions.push({ suite, test, matcher: text });
      test = '';
    }
  }
  return assertions;
}

export function parseResult(cell: Cell, execution: Execution): Result {
  const {
    exitCode,
    durationMs,
    stdout,
    stderr,
    outputTruncated,
    timedOut,
    error,
  } = execution;
  const { observed, verified } = verifyEnvironment(cell, stdout);
  const base = {
    cell,
    observed,
    exitCode,
    durationMs,
    stdout,
    stderr,
    outputTruncated,
  };
  const result = (status: Result['status'], reason: string): Result => ({
    ...base,
    status,
    reason,
  });
  if (timedOut) return result('timeout', 'Per-cell deadline exceeded');
  if (error) return result('infrastructure_error', error);
  if (!verified)
    return result(
      'infrastructure_error',
      'Node runtime environment missing or mismatched',
    );
  if (exitCode === null)
    return result(
      'infrastructure_error',
      'Process terminated without an exit code',
    );
  if (exitCode === 0)
    return result('passed', 'Test command exited successfully');
  if (/^GRAVEYARD_EXEC_ERROR /m.test(stderr))
    return result(
      'infrastructure_error',
      'Test command failed to start or was interrupted',
    );
  const output = `${stdout}\n${stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
  if (
    jestAssertions(output).length > 0 ||
    output
      .split('\n')
      .some((line) =>
        /^(?:AssertionError(?:\s*\[ERR_ASSERTION\])?:|\[ERR_ASSERTION\]:|code:\s+['"]ERR_ASSERTION['"]\s*$)/.test(
          line.trimStart(),
        ),
      )
  )
    return result(
      'assertion_failure',
      'Test output contains an explicit assertion error',
    );
  return result(
    'unclassified_failure',
    'Nonzero exit without recognized assertion evidence',
  );
}
