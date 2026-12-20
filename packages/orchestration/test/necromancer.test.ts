import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { Cell, Config } from '../../schemas/src/index.js';
import { DockerExecutor } from '../../runner/src/docker.js';
import { probePrefix } from '../../runner/src/environment.js';
import { execute } from '../../runner/src/process.js';
import { investigate } from '../src/coroner.js';
import { startDurable } from '../src/durable.js';
import { repair } from '../src/necromancer.js';
import {
  reproducingCell,
  validateProposal,
  type Proposal,
} from '../src/repair-contract.js';
import { tirionArgs, type Worker } from '../src/tirion-worker.js';

const proposal: Proposal = {
  edits: [
    {
      path: 'business-date.cjs',
      content:
        'exports.businessDay = (instant) => new Date(instant).getUTCDate();\n',
    },
  ],
  regression: {
    path: 'graveyard-regression-business-day.test.cjs',
    content:
      "const { test } = require('node:test'); const assert = require('node:assert/strict'); const {businessDay}=require('./business-date.cjs'); test('UTC regression',()=>assert.equal(businessDay('2025-01-02T00:00:00Z'),2));\n",
    testName: 'UTC regression',
  },
  explanation: 'Use the UTC date accessor.',
};

it('validates paths, authorized scope, credential patterns, and restrictive CLI flags', () => {
  expect(
    validateProposal(JSON.stringify(proposal), ['business-date.cjs']),
  ).toEqual(proposal);
  expect(() =>
    validateProposal(JSON.stringify(proposal), ['other.cjs']),
  ).toThrow('authorized');
  expect(() =>
    validateProposal(
      JSON.stringify({
        ...proposal,
        edits: [{ path: '../source.cjs', content: 'a' }],
      }),
      ['../source.cjs'],
    ),
  ).toThrow();
  expect(() =>
    validateProposal(
      JSON.stringify({
        ...proposal,
        explanation: "password='literal-fixture-secret'",
      }),
      ['business-date.cjs'],
    ),
  ).toThrow('credential');
  const args = tirionArgs('workspace', 'prompt', 3);
  expect(args).toContain('fail-on-ask');
  expect(args).toContain('required');
  expect(args[args.indexOf('--deny-tool') + 1]).toBe('*');
  expect(args[args.indexOf('--timeout') + 1]).toBe('3');
  expect(args).not.toContain('--allow-network');
});

it('resumes verification without re-invoking the worker, preserves Git source and persists Warden handoff (mocked worker/Docker)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'necromancer-test-'));
  const target = join(root, 'source-fixture');
  await cp(resolve('fixtures/disposable-necromancer'), target, {
    recursive: true,
  });
  const original = await readFile(join(target, 'business-date.cjs'), 'utf8');
  const git = async (...args: string[]) => {
    const result = await execute('git', ['-C', target, ...args], 10_000);
    expect(result.exitCode, result.stderr).toBe(0);
    return result.stdout.trim();
  };
  let attempted = 0;
  let verificationInterrupted = false;
  const worker: Worker = {
    async generate() {
      attempted++;
      const failed = attempted === 1;
      return {
        ...(failed ? {} : { proposal }),
        receipt: {
          exitCode: failed ? 143 : 0,
          timedOut: failed,
          durationMs: 1,
          model: 'gpt-6.2-sol',
          expenditureUsd: null,
          disposition: failed ? 'tool_failed' : 'completed',
        },
      };
    },
  };
  class FixtureDocker extends DockerExecutor {
    override async prepare() {
      return 'fixture-image';
    }
    override async removeContainer() {
      /* Mocked Docker. */
    }
    override async run(
      _image: string,
      snapshot: string,
      cell: Cell,
      config: Config,
    ) {
      const regression = config.command[0] === 'node';
      const source = await readFile(
        join(snapshot, 'business-date.cjs'),
        'utf8',
      );
      if (
        regression &&
        source.includes('getUTCDate') &&
        !verificationInterrupted
      ) {
        verificationInterrupted = true;
        throw new Error('fixture verification interruption');
      }
      const failure =
        cell.timezone === 'America/New_York' && !source.includes('getUTCDate');
      const name = regression ? 'UTC regression' : 'business day uses UTC';
      return {
        stdout:
          `${probePrefix}${JSON.stringify(cell)}\n` +
          (failure
            ? `not ok 1 - ${name}\n error: 'wrong day'\n code: 'ERR_ASSERTION'\n stack: |\n  at test (/work/project/invariant.test.cjs:5:2)\n`
            : `ok 1 - ${name}\n`),
        stderr: '',
        durationMs: 1,
        exitCode: failure ? 1 : 0,
        error: null,
        timedOut: false,
        outputTruncated: false,
      };
    }
  }
  try {
    await git('init');
    await git(
      'add',
      '--',
      'package.json',
      'business-date.cjs',
      'invariant.test.cjs',
    );
    // This isolated test repository has no user signing requirement or hooks.
    await git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.test',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'Fixture revision',
    );
    const revision = await git('rev-parse', 'HEAD');
    const docker = new FixtureDocker();
    const run = await startDurable(
      {
        allowedRoot: root,
        target: 'source-fixture',
        output: root,
        command: ['npm', 'test'],
        kind: 'fixture',
      },
      2,
      undefined,
      docker,
    );
    const findings = await investigate(run.dir, false, docker);
    const finding = findings.findings[0]!;
    expect(() =>
      reproducingCell({ ...finding, reproduction: 'not_reproduced' }),
    ).toThrow('not an isolated');
    expect(() =>
      reproducingCell({
        ...finding,
        representative: { ...finding.representative, status: 'timeout' },
      }),
    ).toThrow('not an isolated');
    const options = { scope: ['business-date.cjs'] };
    await expect(
      repair(run.dir, finding.id, options, worker, docker),
    ).rejects.toThrow('fixture verification interruption');
    const result = await repair(run.dir, finding.id, options, worker, docker);
    expect(result).toMatchObject({
      status: 'PENDING_VERIFICATION',
      originalRevision: revision,
      before: { status: 'assertion_failure' },
      after: { status: 'passed' },
    });
    expect(attempted).toBe(2);
    expect(result.receipts.map(({ timedOut }) => timedOut)).toEqual([
      true,
      false,
    ]);
    expect(
      JSON.parse(
        await readFile(join(run.dir, result.repairId, 'handoff.json'), 'utf8'),
      ),
    ).toEqual(result);
    expect(
      await readFile(join(run.dir, result.repairId, 'repair.diff'), 'utf8'),
    ).toContain('getUTCDate');
    expect(await readFile(join(target, 'business-date.cjs'), 'utf8')).toBe(
      original,
    );
    expect(await git('status', '--porcelain')).toBe('');
    expect(await repair(run.dir, finding.id, options, worker, docker)).toEqual(
      result,
    );
    expect(attempted).toBe(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);
