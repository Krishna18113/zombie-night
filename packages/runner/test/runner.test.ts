import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  configSchema,
  eventSchema,
  locales,
  reportSchema,
  zones,
} from '../../schemas/src/index.js';
import {
  baseline,
  matrix,
  probePrefix,
  verifyEnvironment,
} from '../src/environment.js';
import { execute, type Execution } from '../src/process.js';
import { parseResult } from '../src/result.js';
import { runExperiment } from '../src/experiment.js';
import type { Executor } from '../src/docker.js';

const input = {
  allowedRoot: '.',
  target: 'disposable-smoke',
  output: '.',
  command: ['npm', 'test'],
};
const probe = (timezone: string, locale: string) =>
  probePrefix + JSON.stringify({ timezone, locale }) + '\n';
const execution: Execution = {
  stdout: probe('UTC', 'en-US'),
  stderr: '',
  exitCode: 0,
  timedOut: false,
  error: null,
  durationMs: 25,
  outputTruncated: false,
};

it('generates the ordered Cartesian product with unique IDs and a separate baseline', () => {
  const cells = matrix();
  expect(cells).toHaveLength(20);
  expect(new Set([baseline, ...cells].map(({ id }) => id)).size).toBe(21);
  expect(cells.map(({ timezone, locale }) => [timezone, locale])).toEqual(
    zones.flatMap((timezone) => locales.map((locale) => [timezone, locale])),
  );
});

describe('configuration validation', () => {
  it('sets safe defaults', () => {
    expect(configSchema.parse(input)).toMatchObject({
      timeoutMs: 120000,
      kind: 'discovery',
    });
  });
  it.each([
    { command: [] },
    { command: [''] },
    { command: ['node', 'a\0b'] },
    { timeoutMs: 0 },
    { timeoutMs: NaN },
    { timeoutMs: 1.1 },
    { image: '--privileged' },
    { target: '' },
    { kind: 'other' },
  ])('rejects invalid input %j', (overrides) => {
    expect(configSchema.safeParse({ ...input, ...overrides }).success).toBe(
      false,
    );
  });
});

it('validates the observed timezone alias and rejects wrong, missing or malformed environments', () => {
  const cell = { ...baseline, timezone: 'Asia/Kolkata' as const };
  expect(
    verifyEnvironment(cell, probe('Asia/Calcutta', 'en-US')).verified,
  ).toBe(true);
  for (const stdout of [
    probe('UTC', 'en-US'),
    probe('Asia/Calcutta', 'en-IN'),
    '',
    `${probePrefix}{`,
    probe('not-a-zone', 'en-US'),
  ]) {
    expect(verifyEnvironment(cell, stdout).verified).toBe(false);
  }
});

it('classifies explicit assertions, infrastructure, timeouts, unexplained exits and passes', () => {
  const status = (value: Partial<Execution>) =>
    parseResult(baseline, { ...execution, ...value }).status;
  expect(status({})).toBe('passed');
  expect(
    status({ exitCode: 1, stderr: 'AssertionError [ERR_ASSERTION]: mismatch' }),
  ).toBe('assertion_failure');
  expect(
    status({
      exitCode: 1,
      stdout: `${execution.stdout}not ok 1\n  code: 'ERR_ASSERTION'\n`,
    }),
  ).toBe('assertion_failure');
  expect(status({ exitCode: 1, stderr: 'Test failed' })).toBe(
    'unclassified_failure',
  );
  expect(
    status({ exitCode: 1, stderr: 'GRAVEYARD_EXEC_ERROR spawn ENOENT' }),
  ).toBe('infrastructure_error');
  expect(status({ exitCode: null, error: 'spawn failed' })).toBe(
    'infrastructure_error',
  );
  expect(status({ stdout: probe('UTC', 'de-DE') })).toBe(
    'infrastructure_error',
  );
  expect(status({ timedOut: true, stdout: '' })).toBe('timeout');
});

it('terminates a real child at the deadline and preserves normal exit codes', async () => {
  const result = await execute(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    150,
  );
  expect(result.timedOut).toBe(true);
  expect(result.durationMs).toBeLessThan(3000);
  const completed = await execute(
    process.execPath,
    ['-e', 'process.exit(7)'],
    3000,
  );
  expect(completed).toMatchObject({ exitCode: 7, timedOut: false });
});

it('persists a fixture report and timestamped events outside the original, without copying hidden credentials', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'graveyard-vitest-'));
  const root = join(scratch, 'allowed');
  const output = join(scratch, 'results');
  const target = join(root, 'disposable-smoke');
  await mkdir(target, { recursive: true });
  await mkdir(output);
  await writeFile(join(target, 'package.json'), '{"name":"disposable"}');
  await writeFile(join(target, '.env'), 'fixture-placeholder');
  const executor: Executor = {
    prepare: async () => 'fixture-image',
    run: async (_image, snapshot, cell) => {
      await expect(readFile(join(snapshot, '.env'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      return { ...execution, stdout: probe(cell.timezone, cell.locale) };
    },
  };
  try {
    await expect(
      runExperiment(
        { ...input, allowedRoot: root, target: '..', output },
        executor,
      ),
    ).rejects.toThrow('outside the permitted root');
    await expect(
      runExperiment({ ...input, allowedRoot: root, output: target }, executor),
    ).rejects.toThrow('outside the target');
    const { dir, report } = await runExperiment(
      { ...input, allowedRoot: root, output, kind: 'fixture' },
      executor,
    );
    expect(dir).toBe(join(output, 'fixture', report.runId));
    expect(
      reportSchema.parse(
        JSON.parse(await readFile(join(dir, 'results.json'), 'utf8')),
      ),
    ).toEqual(report);
    expect(report.results.map(({ status }) => status)).toEqual(
      Array(21).fill('passed'),
    );
    const events = (await readFile(join(dir, 'events.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => eventSchema.parse(JSON.parse(line)));
    expect(events).toHaveLength(44);
    expect(events[0]?.event).toBe('run_started');
    expect(events.at(-1)?.event).toBe('run_finished');
    expect(await readFile(join(target, '.env'), 'utf8')).toBe(
      'fixture-placeholder',
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

it.skipIf(process.env.GRAVEYARD_DOCKER_TEST !== '1')(
  'runs the disposable fixture in 21 fresh Docker containers',
  async () => {
    const output = await mkdtemp(join(tmpdir(), 'graveyard-docker-vitest-'));
    try {
      const { report } = await runExperiment({
        ...input,
        allowedRoot: resolve('fixtures'),
        output,
        kind: 'fixture',
      });
      expect(
        report.results.filter(({ status }) => status !== 'passed'),
      ).toEqual([]);
      expect(report.results).toHaveLength(21);
      await expect(
        readFile(resolve('fixtures/disposable-smoke/fixture-write-marker')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(output, { recursive: true, force: true });
    }
  },
  300_000,
);
