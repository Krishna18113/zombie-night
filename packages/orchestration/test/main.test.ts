import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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
