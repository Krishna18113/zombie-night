import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createOmega, tool } from '@future-agi/omega-sdk';
import { defineWorkflow, toolStep } from '@future-agi/omega-core/framework';
import {
  AgentWorkflowRunner,
  type AgentWorkflowCheckpoint,
} from '@future-agi/omega-core/workflow';
import { z } from 'zod';
import { reportSchema, resultSchema } from '../../schemas/src/index.js';
import { DockerExecutor } from '../../runner/src/docker.js';
import { copySnapshot } from '../../runner/src/experiment.js';
import { execute } from '../../runner/src/process.js';
import { parseResult } from '../../runner/src/result.js';
import { resumeDurable, snapshotDigest, startDurable } from './durable.js';
import { assertions, compareText, findingSchema, hash } from './findings.js';
import { pinRevision } from './necromancer.js';
import {
  handoffSchema,
  reproducingCell,
  sourcePath,
  validateProposal,
} from './repair-contract.js';
import { lockRun, planSchema, State } from './state.js';
import { compareMatrix, readSonarTask, verdict } from './warden-evidence.js';
import { submitWardenScan, wardenScanConfig } from './warden-scan.js';

function readStateOptional(path: string, key: string): unknown {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db
      .prepare('SELECT value FROM values_store WHERE key=?')
      .get(key);
    return row ? JSON.parse(String(row.value)) : undefined;
  } finally {
    db.close();
  }
}

function readState(path: string, key: string): unknown {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return JSON.parse(
      String(
        db.prepare('SELECT value FROM values_store WHERE key=?').get(key)
          ?.value,
      ),
    );
  } finally {
    db.close();
  }
}

export async function verifyRepair(
  runDir: string,
  repairId: string,
  sonar?: { host: string; project: string; task: string },
  docker = new DockerExecutor(),
) {
  z.string()
    .regex(/^repair-[a-f0-9]{32}$/)
    .parse(repairId);
  const dir = await realpath(runDir);
  const candidate = join(dir, repairId);
  const snapshot = join(dir, 'snapshot');
  const db = join(candidate, 'state.sqlite');
  const plan = planSchema.parse(readState(join(dir, 'state.sqlite'), 'plan'));
  const handoff = handoffSchema.parse(
    JSON.parse(await readFile(join(candidate, 'handoff.json'), 'utf8')),
  );
  const finding = findingSchema.parse(
    readState(join(dir, 'coroner', 'state.sqlite'), handoff.findingId),
  );
  const cell = reproducingCell(finding);
  const attempt = handoff.attemptId.slice(repairId.length + 1);
  const diff = await readFile(join(candidate, 'repair.diff'), 'utf8');
  if (
    handoff.status !== 'PENDING_VERIFICATION' ||
    handoff.kind !== plan.config.kind ||
    handoff.repairId !== repairId ||
    repairId !== `repair-${hash([plan.runId, finding.id]).slice(0, 32)}` ||
    finding.id !==
      `finding-${hash([plan.runId, finding.fingerprint]).slice(0, 32)}` ||
    !/^attempt-[12]$/.test(attempt) ||
    handoff.attemptId !== `${repairId}-${attempt}` ||
    hash(diff) !== handoff.patchHash ||
    diff !== readState(db, `${attempt}:diff`) ||
    handoff.originalRevision !== readState(db, 'revision')
  )
    throw new Error('Repair integrity check failed');
  const committed = z
    .object({ attemptId: z.string(), patchHash: z.string() })
    .parse(readState(db, 'handoff'));
  if (
    committed.attemptId !== handoff.attemptId ||
    committed.patchHash !== handoff.patchHash ||
    (await snapshotDigest(snapshot)) !== plan.digest
  )
    throw new Error('Committed repair identity or snapshot mismatch');
  const evidence = z
    .object({ scope: z.array(sourcePath).max(3) })
    .parse(readState(db, 'evidence'));
  const proposal = validateProposal(
    JSON.stringify(readState(db, `${attempt}:proposal`)),
    evidence.scope,
  );
  for (const { path, content } of proposal.edits) {
    if (
      (await readFile(join(snapshot, path), 'utf8')) === content ||
      /\b(?:process\.exit|test\.skip|describe\.skip|it\.skip)\b/.test(content)
    )
      throw new Error('Patch contains a no-op or suspicious test suppression');
  }
  if (
    hash(
      [
        ...proposal.edits.map(({ path }) => path),
        proposal.regression.path,
      ].sort(compareText),
    ) !== hash([...handoff.changedFiles].sort(compareText)) ||
    hash(handoff.regressionLocations) !== hash([proposal.regression.path])
  )
    throw new Error('Changed file or regression list mismatch');
  const root = join(
    candidate,
    readStateOptional(db, 'wardenRetry') ? 'w2' : 'warden',
  );
  await mkdir(root, { recursive: true });
  if (!(await lstat(root)).isDirectory())
    throw new Error('Invalid Warden directory');
  const unlock = lockRun(root);
  try {
    const state = new State(root);
    try {
      const identity = hash([handoff, proposal, plan.digest]);
      if (state.get('identity') && state.get('identity') !== identity)
        throw new Error('Candidate changed since verification started');
      if (!state.get('identity')) {
        if (
          (await pinRevision(plan.target, snapshot)) !==
          handoff.originalRevision
        )
          throw new Error('Pinned revision no longer matches');
        state.transaction(() => {
          state.set('identity', identity);
          state.event('PENDING_VERIFICATION');
        });
      }
      const work = join(root, 'patched');
      const original = reportSchema.parse(
        JSON.parse(await readFile(join(dir, 'results.json'), 'utf8')),
      );
      if (
        original.runId !== plan.runId ||
        original.image !== plan.image ||
        original.results.some(
          (row) =>
            hash(row) !==
            hash(readResult(join(dir, 'state.sqlite'), row.cell.id)),
        )
      )
        throw new Error('Original matrix artifact mismatch');
      async function tree(path: string, patched: boolean, regression: boolean) {
        await rm(path, { recursive: true, force: true });
        await copySnapshot(snapshot, path);
        if (patched)
          for (const edit of proposal.edits)
            await writeFile(join(path, edit.path), edit.content);
        if (regression)
          await writeFile(
            join(path, proposal.regression.path),
            proposal.regression.content,
            { flag: 'wx' },
          );
      }
      const checkTree = join(root, 'integrity');
      await tree(checkTree, true, true);
      const generatedDiff = await execute(
        'git',
        [
          'diff',
          '--no-index',
          '--no-ext-diff',
          '--no-textconv',
          '--',
          snapshot,
          checkTree,
        ],
        15000,
      );
      const hunks = (text: string) =>
        text
          .split(/\r?\n/)
          .filter((line) => !/^(?:diff --git |--- |\+\+\+ )/.test(line))
          .join('\n');
      if (
        generatedDiff.exitCode !== 1 ||
        generatedDiff.outputTruncated ||
        hunks(generatedDiff.stdout) !== hunks(diff)
      )
        throw new Error('Reconstructed patch differs from the persisted diff');
      const tasks = [
        async () => {
          for (const side of ['before', 'after']) {
            if (state.get(side)) continue;
            const name = `graveyard-${repairId}-warden-${side}`;
            if (state.get(`${side}:active`)) await docker.removeContainer(name);
            const path = join(root, side);
            await tree(path, side === 'after', true);
            state.set(`${side}:active`, true);
            const result = parseResult(
              cell,
              await docker.run(
                plan.image,
                path,
                cell,
                {
                  ...plan.config,
                  command: ['node', '--test', proposal.regression.path],
                },
                name,
              ),
            );
            state.transaction(() => {
              state.set(side, result);
              state.set(`${side}:active`, false);
            });
          }
        },
        async () => {
          if (state.get('matrix')) return;
          await tree(work, true, false);
          const id = z.uuid().parse(state.get('matrixId') ?? randomUUID());
          state.set('matrixId', id);
          const output = join(root, 'matrix');
          await mkdir(output, { recursive: true });
          const matrixDir = join(output, plan.config.kind, id);
          const exists = await lstat(join(matrixDir, 'state.sqlite')).then(
            () => true,
            () => false,
          );
          const result = exists
            ? await resumeDurable(output, plan.config.kind, id, docker)
            : await startDurable(
                {
                  ...plan.config,
                  allowedRoot: root,
                  target: work,
                  output,
                  image: plan.image,
                },
                plan.workers,
                id,
                docker,
              );
          if (result.report.image !== plan.image)
            throw new Error('Patched matrix did not use the pinned image');
          state.set('matrix', result.report);
        },
      ];
      if (!state.get('matrix') || !state.get('after')) {
        state.event('VERIFYING');
        const tools = tasks.map((action, i) =>
          tool({
            name: `warden_stage_${i}`,
            description: 'Run independent repair verification',
            inputSchema: {
              type: 'object',
              properties: { stage: { type: 'number' } },
              required: ['stage'],
            },
            async execute() {
              await action();
              return { stage: i };
            },
          }),
        );
        const { workflow } = defineWorkflow({
          id: 'warden-v1',
          name: 'Warden',
          steps: tools.map((definition, i) =>
            toolStep(`stage-${i}`, definition, { arguments: { stage: i } }),
          ),
        });
        const runner = new AgentWorkflowRunner({
          runtime: createOmega({ tools }).runtime,
          durability: 'sync',
          onCheckpoint: (checkpoint) => state.checkpoint(checkpoint),
        });
        const checkpoint = state.get('checkpoint') as
          AgentWorkflowCheckpoint | undefined;
        const input = { input: { repairId } };
        const outcome = checkpoint
          ? await runner.resume(workflow, input, { checkpoint })
          : await runner.run(workflow, input);
        if (outcome.status !== 'succeeded')
          throw new Error(
            `Warden interrupted: ${outcome.steps.find((step) => step.error)?.error ?? outcome.status}`,
          );
      }
      const before = resultSchema.parse(state.get('before'));
      const after = resultSchema.parse(state.get('after'));
      const patched = reportSchema.parse(state.get('matrix'));
      const matrix = compareMatrix(
        original.results,
        patched.results,
        finding.fingerprint,
      );
      // Require original suite replay as well as the named new regression assertion.
      const linked =
        before.status === 'assertion_failure' &&
        !before.outputTruncated &&
        !after.outputTruncated &&
        assertions(before).some(
          ({ test }) => test === proposal.regression.testName,
        ) &&
        finding.attempts.some(
          ({ matches, result }) =>
            matches &&
            assertions(result).some(
              ({ fingerprint }) => fingerprint === finding.fingerprint,
            ),
        );
      const token = process.env.SONAR_TOKEN;
      const revision = z.string().parse(handoff.patchHash);
      let sonarError: string | null = null;
      if (
        sonar &&
        state.get('sonarTask') &&
        hash(sonar) !== hash(state.get('sonarTask'))
      )
        throw new Error('A different Sonar task is already recorded');
      if (sonar) state.set('sonarTask', sonar);
      let task =
        sonar ??
        z
          .object({ host: z.string(), project: z.string(), task: z.string() })
          .optional()
          .parse(state.get('sonarTask'));
      if (
        !task &&
        token &&
        linked &&
        !matrix.infrastructure.length &&
        !matrix.introduced.length &&
        !matrix.unresolved.length
      ) {
        try {
          const scan = wardenScanConfig(process.env);
          if (scan) {
            task = await submitWardenScan(root, revision, scan);
            state.set('sonarTask', task);
          }
        } catch {
          sonarError = 'Warden scan submission unavailable or invalid';
        }
      }
      const analysis =
        task && token
          ? await readSonarTask(
              task.host,
              token,
              task.task,
              task.project,
              revision,
            ).catch(() => {
              sonarError = 'Sonar API unavailable or invalid evidence';
              return null;
            })
          : null;
      const decision = [
        'infrastructure_error',
        'timeout',
        'unclassified_failure',
      ].some((status) => before.status === status || after.status === status)
        ? {
            status: 'NEEDS_REVIEW',
            reason: 'Independent regression yielded indeterminate evidence',
          }
        : verdict(
            linked && after.status === 'passed',
            matrix,
            analysis,
            revision,
          );
      const remainingAttempts = 2 - Number(attempt.slice(-1));
      const output = {
        repairId,
        findingId: finding.id,
        revision,
        kind: handoff.kind,
        ...decision,
        before,
        after,
        matrix,
        analysis,
        sonarError,
        remainingAttempts,
        changedFiles: handoff.changedFiles,
      };
      state.transaction(() => {
        state.set('verdict', output);
        state.event(decision.status, {
          reason: decision.reason,
          remainingAttempts,
        });
      });
      await writeFile(
        join(root, 'verification.json'),
        JSON.stringify(output, null, 2) + '\n',
      );
      const reviewPath = join(root, 'review.json');
      const pullRequestPath = join(root, 'pull-request.md');
      if (decision.status !== 'VERIFIED' || !analysis) {
        await rm(reviewPath, { force: true });
        await rm(pullRequestPath, { force: true });
      } else {
        await writeFile(
          reviewPath,
          JSON.stringify(
            {
              branch: `graveyard/${repairId}`,
              baseRevision: handoff.originalRevision,
              patchHash: revision,
              analysisId: analysis.analysisId,
              title: `Fix ${finding.evidence.test ?? 'environment-dependent assertion'}`,
              finding: finding.evidence,
              reproduction: cell,
              before: before.status,
              after: after.status,
              matrix,
              sonar: analysis?.url,
              limitations:
                'Independent human review still required; no publication or merge performed.',
            },
            null,
            2,
          ) + '\n',
        );
        await writeFile(
          pullRequestPath,
          [
            `# Review environmental repair ${repairId}`,
            '',
            `Proposed branch: \`graveyard/${repairId}\``,
            `Base revision: \`${handoff.originalRevision}\``,
            `Patch hash: \`${revision}\``,
            `Sonar analysis: ${analysis.url} (gate ${analysis.gate})`,
            '',
            `Regression: ${before.status} before, ${after.status} after.`,
            `Matrix: ${matrix.fixed.length} fixed, ${matrix.stillPassing.length} still passing, ${matrix.introduced.length} introduced.`,
            '',
            'Review the candidate in [repair.diff](../repair.diff) and the evidence in [verification.json](verification.json).',
            'Draft only; no branch, pull request, or merge was published.',
            '',
          ].join('\n'),
        );
      }
      return output;
    } finally {
      state.db.close();
    }
  } finally {
    unlock();
  }
}

function readResult(path: string, id: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return JSON.parse(
      String(
        db.prepare('SELECT value FROM results WHERE cell=?').get(id)?.value,
      ),
    );
  } finally {
    db.close();
  }
}
