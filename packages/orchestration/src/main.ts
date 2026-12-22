import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runAgent } from '@future-agi/omega-sdk';
import { resumeDurable, startDurable } from './durable.js';
import { investigate } from './coroner.js';
import { repair } from './necromancer.js';
import { verifyRepair } from './warden.js';
import { collectShift, nightClerk } from './night-clerk.js';
import { createMonitor } from './monitor.js';
import { commitFixtureHandoff } from './fixture-handoff.js';
import { analyzeArchive } from './root-cause.js';
import { resolveExperiment } from '../../runner/src/experiment.js';
import { z } from 'zod';

async function readConfig(path: string): Promise<unknown> {
  const root = await realpath(process.cwd());
  const inside = (candidate: string) => {
    const pathFromRoot = relative(root, candidate);
    return (
      pathFromRoot !== '..' &&
      !pathFromRoot.startsWith(`..${sep}`) &&
      !isAbsolute(pathFromRoot)
    );
  };
  const input = resolve(root, path);
  if (!inside(input))
    throw new Error('Config must be inside the current workspace');
  const canonical = await realpath(input);
  if (!inside(canonical) || !(await stat(canonical)).isFile())
    throw new Error(
      'Config must be a regular file inside the current workspace',
    );
  return JSON.parse(await readFile(canonical, 'utf8')) as unknown;
}

export async function main(argv = process.argv.slice(2), stop?: AbortSignal) {
  const [action, ...args] = argv;
  if (action === 'monitor') {
    const { values } = parseArgs({
      args,
      options: {
        'run-dir': { type: 'string', multiple: true },
        port: { type: 'string' },
      },
    });
    const port = z
      .number()
      .int()
      .min(1024)
      .max(65535)
      .parse(Number(values.port ?? '8080'));
    const server = await createMonitor(values['run-dir'] ?? []);
    server.maxConnections = 8;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    console.log(
      `Read-only shift monitor: http://127.0.0.1:${port}/experiments`,
    );
    return;
  }
  if (action === 'analyze-archive') {
    const { values } = parseArgs({
      args,
      options: {
        'run-dir': { type: 'string' },
        output: { type: 'string' },
        'wall-ms': { type: 'string' },
        'max-cells': { type: 'string' },
        'max-log-bytes': { type: 'string' },
        representatives: { type: 'string' },
      },
    });
    if (!values['run-dir'] || !values.output)
      throw new Error(
        'Usage: durable analyze-archive --run-dir PATH --output PATH',
      );
    const settings = Object.fromEntries(
      Object.entries({
        wallMs: values['wall-ms'],
        maxCells: values['max-cells'],
        maxLogBytes: values['max-log-bytes'],
        representatives: values.representatives,
      })
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, Number(value)]),
    );
    console.log(
      await analyzeArchive(values['run-dir'], values.output, settings),
    );
    return;
  }
  if (action === 'night-clerk' || action === 'shift-status') {
    const { values } = parseArgs({
      args,
      options: { 'run-dir': { type: 'string' } },
    });
    if (!values['run-dir'])
      throw new Error('Usage: durable night-clerk --run-dir PATH');
    if (action === 'shift-status') {
      const { environments, runId, matrixFinishedAt } = await collectShift(
        values['run-dir'],
      );
      const { planned, attempted, completed, passed, failed } = environments;
      console.log(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          runId,
          planned,
          attempted,
          completed,
          passed,
          failed,
          matrixFinishedAt,
        }),
      );
    } else console.log(await nightClerk(values['run-dir']));
    return;
  }
  if (action === 'shift') {
    const { values } = parseArgs({
      args,
      options: {
        config: { type: 'string' },
        id: { type: 'string' },
        workers: { type: 'string' },
        source: { type: 'string', multiple: true },
        'investigation-limit': { type: 'string' },
      },
    });
    if (!values.config || !values.id)
      throw new Error(
        'Usage: durable shift --config FILE --id UUID [--workers 1-4] [--source FILE]',
      );
    const id = z.uuid().parse(values.id);
    const input = await readConfig(values.config);
    const { output, config } = await resolveExperiment(input);
    if (values.source?.length && config.kind !== 'fixture')
      throw new Error(
        'Automatic shift repairs are restricted to authorized fixtures',
      );
    if (values.source?.length && values['investigation-limit'] !== undefined)
      throw new Error(
        'Investigation cap is supported for read-only shifts only',
      );
    const limit =
      values['investigation-limit'] === undefined
        ? undefined
        : z
            .number()
            .int()
            .min(1)
            .max(256)
            .parse(Number(values['investigation-limit']));
    const expected = join(output, config.kind, id);
    const existing = await lstat(expected).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    const workers = values.workers === undefined ? 2 : Number(values.workers);
    let dir: string | undefined;
    try {
      ({ dir } = existing
        ? await resumeDurable(
            output,
            config.kind,
            id,
            undefined,
            config,
            ...(stop ? [stop] : []),
          )
        : stop
          ? await startDurable(input, workers, id, undefined, stop)
          : await startDurable(input, workers, id));
      if (values.source?.length)
        await main(
          [
            'lifecycle',
            '--run-dir',
            dir,
            '--repair-limit',
            '2',
            ...values.source.flatMap((path) => ['--source', path]),
          ],
          stop,
        );
      else if (stop || limit !== undefined)
        await investigate(dir, false, undefined, stop, limit);
      else await investigate(dir, false);
    } catch (error) {
      if (!dir) {
        try {
          if ((await lstat(join(expected, 'state.sqlite'))).isFile())
            console.log(await nightClerk(expected));
        } catch (reportError) {
          if ((reportError as NodeJS.ErrnoException).code !== 'ENOENT')
            console.error('Unable to generate partial matrix report');
        }
      }
      throw error;
    } finally {
      if (dir)
        console.log(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            runId: id,
            report: await nightClerk(dir),
          }),
        );
    }
    return;
  }
  if (action === 'warden' || action === 'lifecycle') {
    const { values } = parseArgs({
      args,
      options: {
        'run-dir': { type: 'string' },
        repair: { type: 'string' },
        config: { type: 'string' },
        id: { type: 'string' },
        source: { type: 'string', multiple: true },
        'sonar-task': { type: 'string' },
        'repair-limit': { type: 'string' },
      },
    });
    const requestedTask = values['sonar-task'];
    const host = process.env.SONAR_HOST_URL;
    const project = process.env.SONAR_PROJECT_KEY;
    if (requestedTask && (!host || !project))
      throw new Error(
        'Set SONAR_HOST_URL and SONAR_PROJECT_KEY for the submitted task',
      );
    const sonar =
      requestedTask && host && project
        ? { host, project, task: requestedTask }
        : undefined;
    if (action === 'warden' && values['run-dir'] && values.repair) {
      const result = await verifyRepair(
        values['run-dir'],
        values.repair,
        sonar,
      );
      console.log(
        JSON.stringify({ status: result.status, reason: result.reason }),
      );
      process.exitCode = result.status === 'VERIFIED' ? 0 : 1;
      return;
    }
    if (
      action === 'lifecycle' &&
      values.source?.length &&
      (values['run-dir'] || values.config)
    ) {
      const dir =
        values['run-dir'] ??
        (await startDurable(await readConfig(values.config!), 2, values.id))
          .dir;
      const report = stop
        ? await investigate(dir, false, undefined, stop)
        : await investigate(dir, false);
      const limit =
        values['repair-limit'] === undefined
          ? report.findings.length
          : z
              .number()
              .int()
              .min(1)
              .max(2)
              .parse(Number(values['repair-limit']));
      const candidates = await commitFixtureHandoff(dir, report, values.source);
      for (const finding of candidates.slice(0, limit)) {
        stop?.throwIfAborted();
        const scope = values.source;
        let candidate = await repair(dir, finding.id, { scope });
        let result =
          candidate.status === 'PENDING_VERIFICATION'
            ? await verifyRepair(dir, candidate.repairId)
            : undefined;
        if (result?.status === 'REJECTED' && result.remainingAttempts > 0) {
          stop?.throwIfAborted();
          candidate = await repair(dir, finding.id, {
            scope,
            retryRejected: true,
          });
          result =
            candidate.status === 'PENDING_VERIFICATION'
              ? await verifyRepair(dir, candidate.repairId)
              : undefined;
        }
        if (result) {
          console.log(
            JSON.stringify({
              repairId: candidate.repairId,
              status: result.status,
              reason: result.reason,
            }),
          );
          if (result.status !== 'VERIFIED') process.exitCode = 1;
        } else {
          console.log(
            JSON.stringify({
              repairId: candidate.repairId,
              status: candidate.status,
            }),
          );
          process.exitCode = 1;
        }
      }
      return;
    }
    throw new Error(
      'Usage: durable warden --run-dir PATH --repair ID [--sonar-task ID] | lifecycle --config FILE [--id UUID] --source FILE (or --run-dir PATH)',
    );
  }
  if (action === 'necromancer') {
    const { values } = parseArgs({
      args,
      options: {
        'run-dir': { type: 'string' },
        finding: { type: 'string' },
        source: { type: 'string', multiple: true },
        'timeout-seconds': { type: 'string' },
        provider: { type: 'string' },
      },
    });
    if (!values['run-dir'] || !values.finding || !values.source?.length)
      throw new Error(
        'Usage: durable necromancer --run-dir PATH --finding ID --source PATH [--source PATH] [--timeout-seconds SECONDS] [--provider PROFILE]',
      );
    const output = await repair(values['run-dir'], values.finding, {
      scope: values.source,
      ...(values['timeout-seconds']
        ? { timeout: Number(values['timeout-seconds']) }
        : {}),
      ...(values.provider ? { provider: values.provider } : {}),
    });
    console.log(
      JSON.stringify({
        repairId: output.repairId,
        status: output.status,
        changedFiles: output.changedFiles,
      }),
    );
    if (output.status === 'REQUIRES_REVIEW') process.exitCode = 1;
    return;
  }
  if (action === 'coroner') {
    const { values } = parseArgs({
      args,
      options: { 'run-dir': { type: 'string' }, gemini: { type: 'boolean' } },
    });
    if (!values['run-dir'])
      throw new Error('Usage: durable coroner --run-dir PATH [--gemini]');
    const report = await investigate(values['run-dir'], values.gemini ?? false);
    console.log(
      JSON.stringify({
        runId: report.runId,
        kind: report.kind,
        findings: report.findings.length,
        repairCandidates: report.findings.filter(
          ({ repairCandidate }) => repairCandidate,
        ).length,
      }),
    );
    return;
  }
  if (action === 'gemini-smoke') {
    const key = process.env.GEMINI_API_KEY;
    if (!key?.trim())
      throw new Error(
        'GEMINI_API_KEY is not set; use your local secret environment.',
      );
    const model = process.env.OMEGA_GOOGLE_MODEL || 'gemini-2.5-flash';
    if (!/^gemini-[a-z0-9.-]+$/.test(model))
      throw new Error(
        'OMEGA_GOOGLE_MODEL must be a Gemini model ID without a provider prefix.',
      );
    try {
      const response = await runAgent(
        {
          name: 'Gemini smoke',
          model: `google:${model}`,
          instructions: 'Reply with the single word OK.',
        },
        'OK',
        {
          providerDefaults: false,
          maxTurns: 1,
          run: { signal: AbortSignal.timeout(20_000) },
        },
      );
      if (
        typeof response.content !== 'string' ||
        !/^ok[.!]?$/i.test(response.content.trim())
      )
        throw new Error('Model did not complete');
    } catch {
      // Never forward provider errors, request objects or credentials to the terminal.
      throw new Error(
        'Authenticated Gemini smoke failed; check provider access, quota and model availability.',
      );
    }
    console.log(`Authenticated Gemini smoke passed (${model}).`);
    return;
  }
  const { values } = parseArgs({
    args,
    options: {
      config: { type: 'string' },
      workers: { type: 'string' },
      id: { type: 'string' },
      output: { type: 'string' },
      kind: { type: 'string' },
    },
  });
  let result;
  if (action === 'start' && values.config) {
    result = await startDurable(
      await readConfig(values.config),
      values.workers === undefined ? 2 : Number(values.workers),
      values.id,
    );
  } else if (action === 'resume' && values.output && values.kind && values.id) {
    result = await resumeDurable(values.output, values.kind, values.id);
  } else
    throw new Error(
      'Usage: durable start --config FILE [--workers 1-4] [--id UUID] | resume --output DIR --kind fixture|discovery --id UUID | gemini-smoke',
    );
  const { dir, report } = result;
  console.log(
    JSON.stringify({
      dir,
      runId: report.runId,
      results: report.results.length,
    }),
  );
  process.exitCode = report.results.some(
    ({ status }) => status === 'infrastructure_error' || status === 'timeout',
  )
    ? 2
    : report.results.some(({ status }) => status !== 'passed')
      ? 1
      : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error('Graceful stop requested'));
  const supervised = process.argv[2] === 'shift';
  if (supervised) {
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
  }
  main(undefined, supervised ? controller.signal : undefined)
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : 'Durable execution failed',
      );
      process.exitCode = controller.signal.aborted ? 130 : 2;
    })
    .finally(() => {
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
      if (controller.signal.aborted) process.exitCode = 130;
    });
}
