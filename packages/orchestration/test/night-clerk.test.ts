import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '../../schemas/src/index.js';
import { baseline, matrix } from '../../runner/src/environment.js';
import { collectShift, nightClerk } from '../src/night-clerk.js';
import { State } from '../src/state.js';

it('reports committed evidence without calling an interrupted cell completed and resumes report output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'clerk-'));
  try {
    const config = configSchema.parse({
      allowedRoot: dir,
      target: 'fixture',
      output: dir,
      command: ['node', '--test'],
      kind: 'fixture',
      matrix: { zones: ['Australia/Lord_Howe'], locales: ['ar-EG'] },
    });
    expect(() =>
      configSchema.parse({
        ...config,
        matrix: { zones: ['UTC', 'UTC'], locales: ['en-US'] },
      }),
    ).toThrow();
    const cells = [baseline, ...matrix(config.matrix)];
    const state = new State(dir);
    try {
      state.set('plan', {
        version: 1,
        runId: '71824188-87df-4ccf-8c10-910de52ff8a9',
        config,
        target: '<script>bad()</script>',
        image: 'test-image',
        packageName: null,
        workers: 2,
        digest: 'digest',
        cells,
        startedAt: '2026-12-21T01:00:00Z',
      });
      const attempt = state.claim(baseline.id, 'baseline')!;
      state.settle(baseline.id, attempt, 'committed', {
        cell: baseline,
        status: 'passed',
        observed: null,
        reason: 'committed',
        durationMs: 10,
        exitCode: 0,
        stdout: '',
        stderr: '',
        outputTruncated: false,
      });
      const second = cells[1]!;
      state.settle(second.id, state.claim(second.id, 'probe')!, 'interrupted');
    } finally {
      state.db.close();
    }
    const coronerDir = join(dir, 'coroner');
    await mkdir(coronerDir);
    const coroner = new State(coronerDir);
    try {
      coroner.set(`finding-${'a'.repeat(32)}:probe:active`, false);
    } finally {
      coroner.db.close();
    }
    const evidence = await collectShift(dir);
    expect(evidence.findings).toEqual([]);
    expect(evidence.environments).toMatchObject({
      planned: 2,
      attempted: 2,
      completed: 1,
      passed: 1,
      failed: 0,
    });
    expect(evidence.matrixElapsedMs).toBeNull();
    expect(evidence.recovery).toMatchObject([
      { stage: 'workers', event: 'worker_recovered' },
    ]);
    expect(evidence.model).toMatchObject({
      recordedUsd: null,
      tirionAttempts: 0,
    });
    const folder = await nightClerk(dir);
    const json = await readFile(join(folder, 'morning.json'), 'utf8');
    expect(JSON.parse(json).environments).toEqual(evidence.environments);
    expect(await readFile(join(folder, 'morning.md'), 'utf8')).toContain(
      'fixture; not a discovery',
    );
    const html = await readFile(join(folder, 'morning.html'), 'utf8');
    expect(html).toContain('&lt;script&gt;bad()&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(await nightClerk(dir)).toEqual(folder);
    expect(await readFile(join(folder, 'morning.json'), 'utf8')).toBe(json);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
