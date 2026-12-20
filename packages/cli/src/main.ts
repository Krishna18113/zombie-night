import { parseArgs } from 'node:util';
import { runExperiment } from '../../runner/src/experiment.js';

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'allowed-root': { type: 'string' },
      target: { type: 'string' },
      output: { type: 'string' },
      image: { type: 'string' },
      'timeout-ms': { type: 'string' },
      fixture: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'graveyard --allowed-root PATH --target PATH --output EXISTING_DIR [--image IMAGE] [--timeout-ms MS] [--fixture] -- EXECUTABLE [ARG ...]',
    );
    return;
  }
  const { dir, report } = await runExperiment({
    allowedRoot: values['allowed-root'],
    target: values.target,
    output: values.output,
    image: values.image,
    timeoutMs:
      values['timeout-ms'] === undefined
        ? undefined
        : Number(values['timeout-ms']),
    kind: values.fixture ? 'fixture' : 'discovery',
    command: positionals,
  });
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

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Experiment failed');
  process.exitCode = 2;
});
