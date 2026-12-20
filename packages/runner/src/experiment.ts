import { randomUUID } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  configSchema,
  type Event,
  type Report,
} from '../../schemas/src/index.js';
import { DockerExecutor, type Executor } from './docker.js';
import { baseline, matrix } from './environment.js';
import {
  createRunDirectory,
  persistEvent,
  persistReport,
} from './persistence.js';
import { parseResult } from './result.js';

function within(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

export async function resolveExperiment(input: unknown) {
  const config = configSchema.parse(input);
  const root = await realpath(config.allowedRoot);
  const target = await realpath(resolve(root, config.target));
  if (!within(root, target))
    throw new Error('Target is outside the permitted root');
  if (!(await stat(target)).isDirectory())
    throw new Error('Target must be a directory');
  const manifestPath = join(target, 'package.json');
  if (!(await lstat(manifestPath)).isFile())
    throw new Error('Target package.json must be a regular file');
  const manifest = z
    .object({ name: z.string().optional() })
    .parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  // Require an existing parent so a symlink cannot silently route output into the target.
  const output = await realpath(config.output);
  if (within(target, output) || within(target, await realpath(tmpdir())))
    throw new Error('Output and temporary storage must be outside the target');
  const kindDir = join(output, config.kind);
  await mkdir(kindDir, { recursive: true, mode: 0o700 });
  if (
    !(await lstat(kindDir)).isDirectory() ||
    within(target, await realpath(kindDir))
  )
    throw new Error(
      'Run category must be a regular directory outside the target',
    );
  return {
    config,
    target,
    output,
    kindDir,
    packageName: manifest.name ?? null,
  };
}

export async function copySnapshot(target: string, snapshot: string) {
  await cp(target, snapshot, {
    recursive: true,
    filter: async (source) => {
      if (source === target) return true;
      const name = basename(source);
      if (
        name.startsWith('.') ||
        /^(?:node_modules|coverage)$/i.test(name) ||
        /\.(?:pem|key|p12|pfx)$/i.test(name)
      )
        return false;
      const entry = await lstat(source);
      return entry.isDirectory() || entry.isFile();
    },
  });
}

export async function runExperiment(
  input: unknown,
  executor: Executor = new DockerExecutor(),
) {
  const { config, target, output, packageName } =
    await resolveExperiment(input);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const dir = await createRunDirectory(output, config.kind, runId);
  const event = (data: Pick<Event, 'event' | 'cellId' | 'status'>) =>
    persistEvent(dir, { timestamp: new Date().toISOString(), runId, ...data });
  await event({ event: 'run_started' });
  let scratch: string | undefined;
  try {
    const image = await executor.prepare(config.image);
    scratch = await mkdtemp(join(tmpdir(), 'graveyard-'));
    const snapshot = join(scratch, 'input');
    await copySnapshot(target, snapshot);
    const results: Report['results'] = [];
    for (const cell of [baseline, ...matrix()]) {
      await event({ event: 'cell_started', cellId: cell.id });
      const result = parseResult(
        cell,
        await executor.run(image, snapshot, cell, config),
      );
      results.push(result);
      await event({
        event: 'cell_finished',
        cellId: cell.id,
        status: result.status,
      });
    }
    const report: Report = {
      runId,
      kind: config.kind,
      target,
      packageName,
      image,
      startedAt,
      finishedAt: new Date().toISOString(),
      results,
    };
    await persistReport(dir, report);
    await event({ event: 'run_finished' });
    return { dir, report };
  } catch (error) {
    await event({ event: 'run_aborted' });
    throw error;
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}
