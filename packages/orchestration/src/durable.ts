import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createOmega, tool } from '@future-agi/omega-sdk';
import { defineWorkflow, toolStep } from '@future-agi/omega-core/framework';
import {
  AgentWorkflowRunner,
  type AgentWorkflowCheckpoint,
} from '@future-agi/omega-core/workflow';
import { z } from 'zod';
import {
  reportSchema,
  type Cell,
  type Config,
} from '../../schemas/src/index.js';
import { DockerExecutor } from '../../runner/src/docker.js';
import { baseline, matrix } from '../../runner/src/environment.js';
import {
  copySnapshot,
  resolveExperiment,
} from '../../runner/src/experiment.js';
import { createRunDirectory } from '../../runner/src/persistence.js';
import { execute, type Execution } from '../../runner/src/process.js';
import { parseResult } from '../../runner/src/result.js';
import { lockRun, planSchema, State, type Plan } from './state.js';

export async function snapshotDigest(root: string) {
  const tree = createHash('sha256');
  async function walk(prefix: string) {
    for (const name of (await readdir(join(root, prefix))).sort()) {
      const path = prefix ? `${prefix}/${name}` : name;
      const entry = await lstat(join(root, path));
      if (entry.isDirectory()) {
        tree.update(JSON.stringify(['directory', path]));
        await walk(path);
      } else if (entry.isFile()) {
        const file = createHash('sha256');
        for await (const bytes of createReadStream(join(root, path)))
          file.update(bytes);
        tree.update(
          JSON.stringify([
            'file',
            path,
            entry.mode & 0o777,
            file.digest('hex'),
          ]),
        );
      } else throw new Error('Unexpected entry in durable snapshot');
    }
  }
  if (!(await lstat(root)).isDirectory())
    throw new Error('Snapshot must be a regular directory');
  await walk('');
  return tree.digest('hex');
}

export function retryable(exec: Execution) {
  return (
    !exec.timedOut &&
    /(?:connection reset by peer|temporarily unavailable|\beconnreset\b|\beagain\b|\b503 service unavailable\b|\b502 bad gateway\b)/i.test(
      `${exec.error ?? ''}\n${exec.stderr}`,
    )
  );
}

async function atomicWrite(path: string, text: string) {
  await writeFile(`${path}.tmp`, text, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

export async function startDurable(
  input: unknown,
  concurrency = 2,
  id: string = randomUUID(),
  docker = new DockerExecutor(),
  stop?: AbortSignal,
) {
  stop?.throwIfAborted();
  const runId = z.uuid().parse(id);
  const workers = planSchema.shape.workers.parse(concurrency);
  const { config, target, output, packageName } =
    await resolveExperiment(input);
  if (config.provenance) {
    const git = (...args: string[]) =>
      execute('git', ['-C', target, ...args], 15_000);
    const [head, remote, changes] = await Promise.all([
      git('rev-parse', 'HEAD'),
      git('remote', 'get-url', 'origin'),
      git('status', '--porcelain', '--untracked-files=all', '--ignored'),
    ]);
    if (
      head.exitCode !== 0 ||
      head.stdout.trim() !== config.provenance.revision ||
      remote.exitCode !== 0 ||
      remote.stdout.trim() !== config.provenance.repository ||
      changes.exitCode !== 0 ||
      changes.outputTruncated ||
      changes.stdout.trim()
    )
      throw new Error(
        'Target provenance requires a clean checkout at the configured origin and revision',
      );
  }
  const image = await docker.prepare(config.image);
  stop?.throwIfAborted();
  const dir = await createRunDirectory(output, config.kind, runId);
  return withState(dir, async (state) => {
    const snapshot = join(dir, 'snapshot');
    await copySnapshot(target, snapshot);
    const plan = planSchema.parse({
      version: 1,
      config,
      runId,
      target,
      image,
      packageName,
      workers,
      digest: await snapshotDigest(snapshot),
      executionMode:
        docker.constructor === DockerExecutor ? 'docker' : 'custom_executor',
      cells: [{ ...baseline, ...config.baseline }, ...matrix(config.matrix)],
      startedAt: new Date().toISOString(),
    });
    state.transaction(() => {
      state.set('plan', plan);
      state.event('experiment_created', {
        workers,
        image,
        snapshotDigest: plan.digest,
      });
    });
    return runPlan(dir, state, plan, docker, false, stop);
  });
}

export async function resumeDurable(
  output: string,
  category: string,
  id: string,
  docker = new DockerExecutor(),
  expectedConfig?: Config,
  stop?: AbortSignal,
) {
  const root = await realpath(output);
  const kind = z.enum(['fixture', 'discovery']).parse(category);
  const runId = z.uuid().parse(id);
  const parent = join(root, kind);
  const dir = join(parent, runId);
  if (
    !(await lstat(parent)).isDirectory() ||
    !(await lstat(dir)).isDirectory() ||
    !(await lstat(join(dir, 'state.sqlite'))).isFile()
  )
    throw new Error('Invalid durable run directory');
  return withState(dir, async (state) => {
    const plan = planSchema.parse(state.get('plan'));
    if (plan.runId !== runId || plan.config.kind !== kind)
      throw new Error('Persisted experiment identity mismatch');
    if (
      expectedConfig &&
      JSON.stringify(plan.config) !== JSON.stringify(expectedConfig)
    )
      throw new Error('Resume with the original shift configuration');
    if ((await snapshotDigest(join(dir, 'snapshot'))) !== plan.digest)
      throw new Error('Durable snapshot integrity check failed');
    return runPlan(dir, state, plan, docker, true, stop);
  });
}

async function withState<T>(dir: string, fn: (state: State) => Promise<T>) {
  const unlock = lockRun(dir);
  try {
    const state = new State(dir);
    try {
      return await fn(state);
    } finally {
      state.db.close();
    }
  } finally {
    unlock();
  }
}

async function runCell(
  dir: string,
  state: State,
  plan: Plan,
  cell: Cell,
  docker: DockerExecutor,
  stop?: AbortSignal,
) {
  const container = `graveyard-${plan.runId}-${cell.id}`;
  while (!state.result(cell.id)) {
    const { retries, retryAt } = state.history(cell.id);
    if (retryAt > Date.now()) await delay(retryAt - Date.now());
    stop?.throwIfAborted();
    const attempt = state.claim(cell.id, container);
    if (attempt === undefined) return;
    const execution = await docker.run(
      plan.image,
      join(dir, 'snapshot'),
      cell,
      plan.config,
      container,
    );
    const result = parseResult(cell, execution);
    if (
      result.status === 'infrastructure_error' &&
      retries < 2 &&
      retryable(execution)
    ) {
      state.settle(
        cell.id,
        attempt,
        'retry',
        result,
        Date.now() + 500 * 2 ** retries,
      );
    } else state.settle(cell.id, attempt, 'committed', result);
  }
}

async function runPlan(
  dir: string,
  state: State,
  plan: Plan,
  docker: DockerExecutor,
  restarting: boolean,
  stop?: AbortSignal,
) {
  const complete = state.get('finishedAt');
  let heartbeat: NodeJS.Timeout | undefined;
  try {
    if (!complete) {
      const pulse = () =>
        state.set('matrixHeartbeat', new Date().toISOString());
      pulse();
      heartbeat = setInterval(() => {
        try {
          pulse();
        } catch {
          clearInterval(heartbeat);
          console.error('Unable to persist matrix heartbeat');
        }
      }, 10_000).unref();
      const active = state.active();
      state.event(restarting ? 'experiment_restarting' : 'experiment_started', {
        active: active.map(({ cell }) => cell),
        committed: plan.cells
          .filter(({ id }) => state.result(id))
          .map(({ id }) => id),
      });
      for (const { cell, container, attempt } of active) {
        await docker.removeContainer(container);
        state.settle(cell, attempt, 'interrupted');
      }
      const batches: Cell[][] = [plan.cells.slice(0, 1)];
      for (let i = 1; i < plan.cells.length; i += plan.workers)
        batches.push(plan.cells.slice(i, i + plan.workers));
      const tools = batches.map((batch, index) =>
        tool({
          name: `graveyard_batch_${index}`,
          description: 'Execute the persisted cells for this workflow stage.',
          inputSchema: {
            type: 'object',
            properties: { runId: { type: 'string' } },
            required: ['runId'],
            additionalProperties: false,
          },
          async execute({ runId }) {
            if (runId !== plan.runId)
              throw new Error('Workflow input identity mismatch');
            const outcomes = await Promise.allSettled(
              batch.map((cell) =>
                runCell(dir, state, plan, cell, docker, stop),
              ),
            );
            for (const outcome of outcomes)
              if (outcome.status === 'rejected') throw outcome.reason;
            return { cells: batch.map(({ id }) => id) };
          },
        }),
      );
      const { workflow } = defineWorkflow({
        id: 'graveyard-durable-v1',
        name: 'Graveyard durable experiment',
        steps: tools.map((definition, index) =>
          toolStep(`batch-${index}`, definition, {
            arguments: { runId: plan.runId },
          }),
        ),
      });
      const runtime = createOmega({ tools }).runtime;
      const runner = new AgentWorkflowRunner({
        runtime,
        // One superstep per persisted batch plus workflow boundaries.
        maxSupersteps: batches.length + 2,
        superstepBudget: 'per-invocation',
        durability: 'sync',
        onCheckpoint: (checkpoint) => state.checkpoint(checkpoint),
      });
      const checkpoint = state.get('checkpoint') as
        AgentWorkflowCheckpoint | undefined;
      const input = { input: { runId: plan.runId } };
      if (
        checkpoint?.phase !== 'finished' ||
        plan.cells.some(({ id }) => !state.result(id))
      ) {
        const outcome = checkpoint
          ? await runner.resume(workflow, input, { checkpoint })
          : await runner.run(workflow, input);
        if (
          outcome.status !== 'succeeded' ||
          plan.cells.some(({ id }) => !state.result(id))
        )
          throw new Error(
            `Omega workflow did not finish all cells (${outcome.status}): ${outcome.steps.find((step) => step.error)?.error ?? outcome.statusReason ?? outcome.stopReason ?? 'incomplete'}`,
          );
      }
      state.transaction(() => {
        state.set('finishedAt', new Date().toISOString());
        state.event('experiment_finished');
      });
    }
    const report = reportSchema.parse({
      ...plan,
      kind: plan.config.kind,
      results: plan.cells.map(({ id }) => state.result(id)),
      finishedAt: state.get('finishedAt'),
    });
    await atomicWrite(
      join(dir, 'results.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
    return { dir, report };
  } catch (error) {
    state.event(stop?.aborted ? 'experiment_cancelled' : 'experiment_stopped');
    throw error;
  } finally {
    clearInterval(heartbeat);
    if (!complete) state.set('matrixHeartbeat', null);
    await atomicWrite(join(dir, 'events.jsonl'), state.jsonl(plan.runId));
  }
}
