import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { configSchema } from '../../schemas/src/index.js';
import { resolveExperiment } from '../../runner/src/experiment.js';
import { nightClerk } from '../src/night-clerk.js';
import { main } from '../src/main.js';
import { resumeDurable, startDurable } from '../src/durable.js';
import { investigate } from '../src/coroner.js';
import { repair } from '../src/necromancer.js';
import { verifyRepair } from '../src/warden.js';

vi.mock('../src/durable.js', () => ({
  startDurable: vi.fn(),
  resumeDurable: vi.fn(),
}));
vi.mock('../../runner/src/experiment.js', () => ({
  resolveExperiment: vi.fn(),
}));
vi.mock('../src/night-clerk.js', () => ({ nightClerk: vi.fn() }));
vi.mock('../src/coroner.js', () => ({ investigate: vi.fn() }));
vi.mock('../src/necromancer.js', () => ({ repair: vi.fn() }));
vi.mock('../src/warden.js', () => ({ verifyRepair: vi.fn() }));
vi.mock('../src/fixture-handoff.js', () => ({
  commitFixtureHandoff: async (
    _dir: string,
    report: Awaited<ReturnType<typeof investigate>>,
  ) => report.findings.filter(({ repairCandidate }) => repairCandidate),
}));
const exitCode = process.exitCode;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.exitCode = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = exitCode;
});

it('starts or resumes a shift by its UUID and reports even if investigation fails', async () => {
  const output = await mkdtemp(join(tmpdir(), 'shift-cli-'));
  try {
    const id = '71824188-87df-4ccf-8c10-910de52ff8a9';
    const config = configSchema.parse({
      allowedRoot: output,
      target: 'fixture',
      output,
      command: ['node', '--test'],
      kind: 'fixture',
    });
    const kindDir = join(output, config.kind);
    const dir = join(kindDir, id);
    const durable = { dir } as Awaited<ReturnType<typeof startDurable>>;
    vi.mocked(resolveExperiment).mockResolvedValue({
      output,
      config,
      kindDir,
      target: dir,
      packageName: null,
    });
    vi.mocked(startDurable).mockResolvedValue(durable);
    vi.mocked(resumeDurable).mockResolvedValue(durable);
    vi.mocked(nightClerk).mockResolvedValue(join(dir, 'night-clerk'));
    const command = [
      'shift',
      '--config',
      'package.json',
      '--id',
      id,
      '--workers',
      '3',
    ];
    await main(command);
    expect(startDurable).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'graveyard-shift' }),
      3,
      id,
    );
    expect(investigate).toHaveBeenCalledExactlyOnceWith(dir, false);
    expect(nightClerk).toHaveBeenCalledExactlyOnceWith(dir);
    await mkdir(dir, { recursive: true });
    vi.mocked(investigate).mockRejectedValueOnce(new Error('interrupted'));
    await expect(main(command)).rejects.toThrow('interrupted');
    expect(resumeDurable).toHaveBeenCalledExactlyOnceWith(
      output,
      'fixture',
      id,
      undefined,
      config,
    );
    expect(nightClerk).toHaveBeenCalledTimes(2);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

it('rejects invalid budgets and fixture-only repair authorization before starting workers', async () => {
  const output = await mkdtemp(join(tmpdir(), 'shift-bounds-'));
  try {
    const config = configSchema.parse({
      allowedRoot: output,
      target: 'fixture',
      output,
      command: ['npm', 'test'],
      kind: 'discovery',
    });
    vi.mocked(resolveExperiment).mockResolvedValue({
      output,
      config,
      kindDir: output,
      target: output,
      packageName: null,
    });
    const args = [
      'shift',
      '--config',
      'package.json',
      '--id',
      '71824188-87df-4ccf-8c10-910de52ff8a9',
    ];
    for (const invalid of ['0', '257', '1.5', 'NaN'])
      await expect(
        main([...args, '--investigation-limit', invalid]),
      ).rejects.toThrow();
    await expect(
      main([...args, '--source', 'business-date.cjs']),
    ).rejects.toThrow('restricted to authorized fixtures');
    await expect(main(['shift', '--config', 'package.json'])).rejects.toThrow(
      'Usage: durable shift',
    );
    expect(startDurable).not.toHaveBeenCalled();
    expect(repair).not.toHaveBeenCalled();
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

it('passes the cancellation signal and cap on resume and reports a failed matrix only if its ledger exists', async () => {
  const output = await mkdtemp(join(tmpdir(), 'shift-partial-'));
  try {
    const id = '71824188-87df-4ccf-8c10-910de52ff8a9';
    const dir = join(output, 'fixture', id);
    const config = configSchema.parse({
      allowedRoot: output,
      target: 'fixture',
      output,
      command: ['npm', 'test'],
      kind: 'fixture',
    });
    vi.mocked(resolveExperiment).mockResolvedValue({
      output,
      config,
      kindDir: join(output, 'fixture'),
      target: output,
      packageName: null,
    });
    const stop = new AbortController();
    const args = [
      'shift',
      '--config',
      'package.json',
      '--id',
      id,
      '--investigation-limit',
      '3',
    ];
    vi.mocked(startDurable).mockRejectedValueOnce(
      new Error('matrix interrupted'),
    );
    await expect(main(args, stop.signal)).rejects.toThrow('matrix interrupted');
    expect(startDurable).toHaveBeenCalledWith(
      expect.anything(),
      2,
      id,
      undefined,
      stop.signal,
    );
    expect(nightClerk).not.toHaveBeenCalled();
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, 'state.sqlite'),
      'mock ledger; collector is mocked',
    );
    vi.mocked(resumeDurable).mockRejectedValueOnce(
      new Error('matrix interrupted'),
    );
    await expect(main(args, stop.signal)).rejects.toThrow('matrix interrupted');
    expect(nightClerk).toHaveBeenCalledExactlyOnceWith(dir);
    vi.mocked(resumeDurable).mockResolvedValueOnce({ dir } as Awaited<
      ReturnType<typeof resumeDurable>
    >);
    await main(args, stop.signal);
    expect(resumeDurable).toHaveBeenLastCalledWith(
      output,
      'fixture',
      id,
      undefined,
      config,
      stop.signal,
    );
    expect(investigate).toHaveBeenCalledExactlyOnceWith(
      dir,
      false,
      undefined,
      stop.signal,
      3,
    );
    expect(nightClerk).toHaveBeenCalledTimes(2);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

it.each(['start', 'lifecycle'])(
  'rejects out-of-workspace config inputs for %s',
  async (action) => {
    const args = action === 'lifecycle' ? ['--source', 'date.cjs'] : [];
    await expect(
      main([action, '--config', '../unauthorized.json', ...args]),
    ).rejects.toThrow('inside the current workspace');
    await expect(
      main([action, '--config', 'packages', ...args]),
    ).rejects.toThrow('regular file');
    expect(startDurable).not.toHaveBeenCalled();
  },
);

it('connects a workspace config to discovery, retries one rejected candidate, and reports the replacement', async () => {
  vi.mocked(startDurable).mockResolvedValue({
    dir: 'runs/fixture/id',
  } as Awaited<ReturnType<typeof startDurable>>);
  vi.mocked(investigate).mockResolvedValue({
    findings: [
      { id: 'finding', repairCandidate: true },
      { id: 'skip', repairCandidate: false },
    ],
  } as Awaited<ReturnType<typeof investigate>>);
  vi.mocked(repair).mockResolvedValue({
    repairId: 'repair',
    status: 'PENDING_VERIFICATION',
  } as Awaited<ReturnType<typeof repair>>);
  vi.mocked(verifyRepair)
    .mockResolvedValueOnce({
      status: 'REJECTED',
      remainingAttempts: 1,
      reason: 'gate',
    } as Awaited<ReturnType<typeof verifyRepair>>)
    .mockResolvedValueOnce({
      status: 'VERIFIED',
      remainingAttempts: 0,
      reason: 'passed',
    } as Awaited<ReturnType<typeof verifyRepair>>);
  await main(['lifecycle', '--config', 'package.json', '--source', 'date.cjs']);
  expect(startDurable).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'graveyard-shift' }),
    2,
    undefined,
  );
  expect(investigate).toHaveBeenCalledExactlyOnceWith('runs/fixture/id', false);
  expect(repair).toHaveBeenCalledTimes(2);
  expect(repair).toHaveBeenLastCalledWith('runs/fixture/id', 'finding', {
    scope: ['date.cjs'],
    retryRejected: true,
  });
  expect(verifyRepair).toHaveBeenCalledTimes(2);
  expect(process.exitCode).toBe(0);
});

it.each([
  [['passed'], 0],
  [['failed'], 1],
  [['failed', 'timeout'], 2],
  [['infrastructure_error'], 2],
] as const)(
  'summarizes resumed results %j with exit code %i',
  async (statuses, code) => {
    const id = '71824188-87df-4ccf-8c10-910de52ff8a9';
    vi.mocked(resumeDurable).mockResolvedValue({
      dir: 'mock-run',
      report: { runId: id, results: statuses.map((status) => ({ status })) },
    } as Awaited<ReturnType<typeof resumeDurable>>);
    await main(['resume', '--output', 'runs', '--kind', 'fixture', '--id', id]);
    expect(resumeDurable).toHaveBeenCalledExactlyOnceWith(
      'runs',
      'fixture',
      id,
    );
    expect(console.log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ dir: 'mock-run', runId: id, results: statuses.length }),
    );
    expect(process.exitCode).toBe(code);
  },
);

it('summarizes Coroner findings without printing their evidence', async () => {
  vi.mocked(investigate).mockResolvedValue({
    runId: 'example',
    kind: 'fixture',
    findings: [{ repairCandidate: true }, { repairCandidate: false }],
  } as Awaited<ReturnType<typeof investigate>>);
  await main(['coroner', '--run-dir', 'mock-run', '--gemini']);
  expect(investigate).toHaveBeenCalledExactlyOnceWith('mock-run', true);
  expect(console.log).toHaveBeenCalledExactlyOnceWith(
    JSON.stringify({
      runId: 'example',
      kind: 'fixture',
      findings: 2,
      repairCandidates: 1,
    }),
  );
  await expect(main(['coroner'])).rejects.toThrow('Usage: durable coroner');
  expect(investigate).toHaveBeenCalledTimes(1);
});

it('does not retry indeterminate verification or generate an unbounded replacement', async () => {
  vi.mocked(investigate).mockResolvedValue({
    findings: [{ id: 'finding', repairCandidate: true }],
  } as Awaited<ReturnType<typeof investigate>>);
  vi.mocked(repair).mockResolvedValue({
    repairId: 'repair',
    status: 'PENDING_VERIFICATION',
  } as Awaited<ReturnType<typeof repair>>);
  for (const [status, remainingAttempts] of [
    ['NEEDS_REVIEW', 1],
    ['REJECTED', 0],
  ] as const) {
    vi.mocked(repair).mockClear();
    vi.mocked(verifyRepair).mockResolvedValue({
      status,
      remainingAttempts,
    } as Awaited<ReturnType<typeof verifyRepair>>);
    await main([
      'lifecycle',
      '--run-dir',
      'runs/fixture/id',
      '--source',
      'date.cjs',
    ]);
    expect(repair).toHaveBeenCalledExactlyOnceWith(
      'runs/fixture/id',
      'finding',
      { scope: ['date.cjs'] },
    );
    expect(process.exitCode).toBe(1);
  }
});
