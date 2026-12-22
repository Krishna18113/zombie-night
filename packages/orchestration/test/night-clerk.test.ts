import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { configSchema } from '../../schemas/src/index.js';
import { baseline, matrix } from '../../runner/src/environment.js';
import { collectShift, nightClerk } from '../src/night-clerk.js';
import { State } from '../src/state.js';
import { createMonitor } from '../src/monitor.js';
import { main } from '../src/main.js';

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
      state.set('matrixHeartbeat', '2026-12-21T01:00:10.000Z');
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
    const server = await createMonitor([dir]);
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing listener');
      const url = `http://127.0.0.1:${address.port}/experiments`;
      const path = `${url}/${evidence.runId}`;
      expect(await (await fetch(url)).json()).toEqual({
        ids: [evidence.runId],
      });
      const response = await fetch(`${path}/matrix`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject([
        { status: 'passed' },
        { status: null },
      ]);
      const details = await (await fetch(path)).text();
      expect(details).not.toContain('bad()');
      expect(JSON.parse(details)).toMatchObject({
        matrixHeartbeat: '2026-12-21T01:00:10.000Z',
        summary: { confirmed: 0, interruptions: 1 },
      });
      expect(await (await fetch(`${path}/families`)).json()).toEqual({
        findings: [],
        portability: [],
        unfinished: [],
      });
      expect(await (await fetch(`${path}/repairs`)).json()).toEqual([]);
      expect(await (await fetch(`${path}/verification`)).json()).toEqual([]);
      expect(await (await fetch(`${path}/events`)).json()).toMatchObject([
        { stage: 'workers', event: 'worker_recovered' },
      ]);
      expect((await fetch(`${path}/raw-logs`)).status).toBe(404);
      expect((await fetch(path, { method: 'POST' })).status).toBe(405);
      expect(
        (await fetch(path, { headers: { origin: 'https://example.invalid' } }))
          .status,
      ).toBe(403);
      expect((await fetch(`${url}/%2e%2e%2fstate.sqlite`)).status).toBe(404);
      expect(
        (await fetch(`${url}/44016295-781f-45f5-b2fa-acfabaaab773`)).status,
      ).toBe(404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const repairId = `repair-${'b'.repeat(32)}`;
    const repairDir = join(dir, repairId);
    await mkdir(join(repairDir, 'warden'), { recursive: true });
    const repair = new State(repairDir);
    const warden = new State(join(repairDir, 'warden'));
    const bounded = new State(coronerDir);
    try {
      repair.set('evidence', {
        findingId: 'finding-fixture',
        source: 'PRIVATE_SOURCE',
      });
      repair.set('revision', 'original');
      repair.set('attempt-1:receipt', {
        exitCode: null,
        durationMs: 3,
        timedOut: false,
        disposition: 'interrupted',
        model: 'gpt-6.2-sol',
        expenditureUsd: null,
        stdout: 'PRIVATE_LOG',
      });
      repair.event('tirion_interrupted');
      warden.set('verdict', {
        revision: 'candidate',
        status: 'REJECTED',
        reason: 'Regression persists',
        analysis: null,
      });
      bounded.set('unfinished', [
        {
          fingerprint: 'budgeted',
          affectedCellIds: [cells[1]!.id],
          reason: 'investigation_budget_exhausted',
        },
      ]);
    } finally {
      repair.db.close();
      warden.db.close();
      bounded.db.close();
    }
    const partial = await collectShift(dir);
    expect(partial.unfinishedInvestigations).toMatchObject([
      { fingerprint: 'budgeted' },
    ]);
    expect(partial.repairs).toMatchObject([
      {
        id: repairId,
        findingId: 'finding-fixture',
        attempts: [{ disposition: 'interrupted' }],
        verdicts: [{ stage: 'warden', status: 'REJECTED', analysis: null }],
      },
    ]);
    expect(partial.recovery).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: repairId,
          event: 'tirion_interrupted',
        }),
      ]),
    );
    expect(JSON.stringify(partial)).not.toMatch(/PRIVATE_SOURCE|PRIVATE_LOG/);

    const findingId = `finding-${'a'.repeat(32)}`;
    const fingerprint = 'c'.repeat(64);
    const failure = {
      cell: cells[1]!,
      status: 'assertion_failure' as const,
      observed: null,
      reason: 'Business date differs',
      durationMs: 15,
      exitCode: 1,
      stdout: 'PRIVATE_TRANSCRIPT',
      stderr: '',
      outputTruncated: false,
    };
    const findings = new State(coronerDir);
    try {
      findings.set(findingId, {
        id: findingId,
        fingerprint,
        affectedCellIds: [failure.cell.id],
        evidence: {
          suite: 'Invariant',
          test: 'business day uses UTC',
          error: 'AssertionError',
          message: failure.reason,
          frames: [],
          files: [],
          fingerprint,
        },
        representative: failure,
        patterns: [],
        reproduction: 'confirmed',
        dependency: 'timezone',
        attempts: [{ cell: failure.cell, result: failure, matches: true }],
        repairCandidate: true,
        model: 'not_requested',
        analysis: null,
      });
      findings.event('investigation_cancelled');
    } finally {
      findings.db.close();
    }
    const matrixState = new State(dir);
    try {
      const attempt = matrixState.claim(failure.cell.id, 'retry')!;
      matrixState.settle(failure.cell.id, attempt, 'committed', failure);
      matrixState.set('finishedAt', '2026-12-21T01:00:30.000Z');
    } finally {
      matrixState.db.close();
    }
    const stage = new State(repairDir);
    const retry = join(repairDir, 'w2');
    await mkdir(retry);
    const reviewer = new State(retry);
    try {
      stage.set('evidence', { findingId });
      stage.set('attempt-2:receipt', {
        exitCode: 0,
        durationMs: 2,
        timedOut: false,
        disposition: 'completed',
        model: 'gpt-6.2-sol',
        expenditureUsd: 0.25,
      });
      reviewer.event('verification_interrupted');
      const interrupted = await collectShift(dir);
      expect(interrupted.unresolved).toEqual([findingId]);
      expect(interrupted.recovery).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            stage: `${repairId}/w2`,
            event: 'verification_interrupted',
          }),
        ]),
      );
      reviewer.set('verdict', {
        revision: 'candidate2',
        status: 'VERIFIED',
        reason: 'Gate and regression passed',
        analysis: {
          project: 'fixture',
          revision: 'candidate2',
          taskId: 'task',
          analysisId: 'analysis',
          gate: 'OK',
          conditions: [],
          issues: [],
          url: 'https://example.invalid',
          timestamp: '2026-12-21T01:01:00.000Z',
        },
      });
    } finally {
      reviewer.db.close();
      stage.db.close();
    }
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main(['shift-status', '--run-dir', dir]);
      expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({
        planned: 2,
        attempted: 2,
        completed: 2,
        failed: 1,
        matrixFinishedAt: '2026-12-21T01:00:30.000Z',
      });
      await main(['night-clerk', '--run-dir', dir]);
      expect(log.mock.calls[1]).toEqual([folder]);
      await expect(main(['night-clerk'])).rejects.toThrow(
        'Usage: durable night-clerk',
      );
    } finally {
      log.mockRestore();
    }
    const revised = await readFile(join(folder, 'morning.json'), 'utf8');
    expect(revised).not.toBe(json);
    expect(revised).not.toContain('PRIVATE_TRANSCRIPT');
    expect(JSON.parse(revised)).toMatchObject({
      confirmedFindings: 1,
      unresolved: [],
      matrixElapsedMs: 30000,
      model: { tirionAttempts: 2, recordedCharges: 1, recordedUsd: 0.25 },
      findings: [
        { attempts: [{ status: 'assertion_failure', matches: true }] },
      ],
      repairs: [{ verdicts: [{ status: 'REJECTED' }, { status: 'VERIFIED' }] }],
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
