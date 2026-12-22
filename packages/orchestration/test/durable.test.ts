import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { DockerExecutor } from '../../runner/src/docker.js';
import { probePrefix } from '../../runner/src/environment.js';
import { startDurable, resumeDurable, retryable } from '../src/durable.js';
import { State, lockRun } from '../src/state.js';
import type { Cell } from '../../schemas/src/index.js';

it('uses the Omega graph to run the baseline then bounded waves and restores committed results', async () => {
  const output = await mkdtemp(join(tmpdir(), 'graveyard-omega-test-'));
  let pending = 0;
  let peak = 0;
  const calls: string[] = [];
  class TestExecutor extends DockerExecutor {
    override async prepare() {
      return 'test-image';
    }
    override async run(_image: string, _snapshot: string, cell: Cell) {
      calls.push(cell.id);
      peak = Math.max(peak, ++pending);
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending--;
      if (
        cell.id === 'UTC_en-IN' &&
        calls.filter((id) => id === cell.id).length === 1
      ) {
        return {
          exitCode: 125,
          stdout: '',
          stderr: 'connection reset by peer',
          error: null,
          durationMs: 5,
          timedOut: false,
          outputTruncated: false,
        };
      }
      return {
        exitCode: cell.id === 'baseline' ? 1 : 0,
        stdout: probePrefix + JSON.stringify(cell),
        stderr: 'AssertionError: fixture',
        error: null,
        durationMs: 5,
        timedOut: false,
        outputTruncated: false,
      };
    }
  }
  const docker = new TestExecutor();
  try {
    const { dir, report } = await startDurable(
      {
        allowedRoot: resolve('fixtures'),
        target: 'disposable-smoke',
        output,
        command: ['npm', 'test'],
        kind: 'fixture',
      },
      2,
      undefined,
      docker,
    );
    expect(report.kind).toBe('fixture');
    expect(calls[0]).toBe('baseline');
    expect(calls).toHaveLength(22);
    expect(peak).toBe(2);
    expect(report.results[0]?.status).toBe('assertion_failure');
    const state = new State(dir);
    try {
      expect(state.get('checkpoint')).toBeDefined();
      expect(state.get('matrixHeartbeat')).toBeNull();
      expect(state.active()).toEqual([]);
      expect(state.history('UTC_en-IN').retries).toBe(1);
      expect(state.claim('baseline', 'unused')).toBeUndefined();
    } finally {
      state.db.close();
    }
    const unlock = lockRun(dir);
    try {
      await expect(
        resumeDurable(output, 'fixture', report.runId, docker),
      ).rejects.toThrow(/locked/);
    } finally {
      unlock();
    }
    const resumed = await resumeDurable(
      output,
      'fixture',
      report.runId,
      docker,
    );
    expect(resumed.report).toEqual(report);
    expect(calls).toHaveLength(22);
    await writeFile(join(dir, 'snapshot', 'tampered.txt'), 'changed');
    await expect(
      resumeDurable(output, 'fixture', report.runId, docker),
    ).rejects.toThrow('integrity check failed');
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 20_000);

it('runs a persisted matrix beyond the Omega default superstep limit', async () => {
  const output = await mkdtemp(join(tmpdir(), 'graveyard-long-test-'));
  class TestExecutor extends DockerExecutor {
    override async prepare() {
      return 'test-image';
    }
    override async run(_image: string, _snapshot: string, cell: Cell) {
      return {
        exitCode: 0,
        stdout: probePrefix + JSON.stringify(cell),
        stderr: '',
        error: null,
        durationMs: 1,
        timedOut: false,
        outputTruncated: false,
      };
    }
  }
  try {
    const { report } = await startDurable(
      {
        allowedRoot: resolve('fixtures'),
        target: 'disposable-smoke',
        output,
        command: ['npm', 'test'],
        kind: 'fixture',
        matrix: {
          zones: [
            'UTC',
            'Asia/Kolkata',
            'Asia/Kathmandu',
            'America/New_York',
            'Pacific/Kiritimati',
            'Europe/London',
            'Europe/Berlin',
          ],
          locales: [
            'en-US',
            'en-IN',
            'de-DE',
            'ja-JP',
            'en-GB',
            'fr-FR',
            'ar-EG',
            'hi-IN',
            'zh-CN',
            'es-MX',
          ],
        },
      },
      1,
      undefined,
      new TestExecutor(),
    );
    expect(report.results).toHaveLength(71);
    expect(report.results.every(({ status }) => status === 'passed')).toBe(
      true,
    );
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 20_000);

it('drains the active cell and resumes without repeating committed work', async () => {
  const output = await mkdtemp(join(tmpdir(), 'graveyard-stop-test-'));
  const stop = new AbortController();
  const calls: string[] = [];
  const id = '71824188-87df-4ccf-8c10-910de52ff8a9';
  class TestExecutor extends DockerExecutor {
    override async prepare() {
      return 'test-image';
    }
    override async run(_image: string, _snapshot: string, cell: Cell) {
      calls.push(cell.id);
      if (cell.id === 'baseline') stop.abort(new Error('stop requested'));
      return {
        exitCode: 0,
        stdout: probePrefix + JSON.stringify(cell),
        stderr: '',
        error: null,
        durationMs: 1,
        timedOut: false,
        outputTruncated: false,
      };
    }
  }
  const docker = new TestExecutor();
  try {
    await expect(
      startDurable(
        {
          allowedRoot: resolve('fixtures'),
          target: 'disposable-smoke',
          output,
          command: ['npm', 'test'],
          kind: 'fixture',
          matrix: { zones: ['UTC'], locales: ['en-IN'] },
        },
        1,
        id,
        docker,
        stop.signal,
      ),
    ).rejects.toThrow('stop requested');
    expect(calls).toEqual(['baseline']);
    const { report } = await resumeDurable(output, 'fixture', id, docker);
    expect(report.results).toHaveLength(2);
    expect(calls).toEqual(['baseline', 'UTC_en-IN']);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

it('cleans a stale container lease before resuming the cell without replaying baseline', async () => {
  const output = await mkdtemp(join(tmpdir(), 'graveyard-stale-test-'));
  const id = '71824188-87df-4ccf-8c10-910de52ff8a9';
  const calls: string[] = [];
  let fail = true;
  class Executor extends DockerExecutor {
    override async prepare() {
      return 'test-image';
    }
    override async removeContainer(name: string) {
      calls.push(`cleanup:${name}`);
    }
    override async run(_image: string, _snapshot: string, cell: Cell) {
      calls.push(cell.id);
      if (cell.id !== 'baseline' && fail)
        throw new Error('executor interrupted');
      return {
        exitCode: 0,
        stdout: probePrefix + JSON.stringify(cell),
        stderr: '',
        durationMs: 1,
        error: null,
        timedOut: false,
        outputTruncated: false,
      };
    }
  }
  const docker = new Executor();
  try {
    await expect(
      startDurable(
        {
          allowedRoot: resolve('fixtures'),
          target: 'disposable-smoke',
          output,
          command: ['npm', 'test'],
          kind: 'fixture',
          matrix: { zones: ['UTC'], locales: ['en-IN'] },
        },
        1,
        id,
        docker,
      ),
    ).rejects.toThrow('executor interrupted');
    fail = false;
    const { dir, report } = await resumeDurable(output, 'fixture', id, docker);
    expect(report.results).toHaveLength(2);
    expect(calls).toEqual([
      'baseline',
      'UTC_en-IN',
      `cleanup:graveyard-${id}-UTC_en-IN`,
      'UTC_en-IN',
    ]);
    const state = new State(dir);
    try {
      expect(state.active()).toEqual([]);
    } finally {
      state.db.close();
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

it('does not retry timeout, missing dependency, or assertion evidence', () => {
  const execution = {
    exitCode: 1,
    stdout: '',
    stderr: '',
    durationMs: 4,
    timedOut: false,
    outputTruncated: false,
    error: null,
  };
  expect(retryable({ ...execution, stderr: '502 Bad Gateway' })).toBe(true);
  expect(
    retryable({ ...execution, timedOut: true, stderr: '502 Bad Gateway' }),
  ).toBe(false);
  expect(
    retryable({ ...execution, stderr: 'npm ERR! Cannot find module' }),
  ).toBe(false);
  expect(
    retryable({ ...execution, stderr: 'AssertionError: wrong date' }),
  ).toBe(false);
});
