// Opt-in real Docker acceptance for deliberately failing disposable tests.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { coronerReportSchema } from '../../../dist/orchestration/src/findings.js';

const output = resolve('runs');
await mkdir(output, { recursive: true });
const id = randomUUID();
const config = join(output, `coroner-${id}.json`);
const dir = join(output, 'fixture', id);
const target = resolve('fixtures/disposable-coroner/environment.test.cjs');
const original = await readFile(target);
await writeFile(
  config,
  JSON.stringify({
    allowedRoot: resolve('fixtures'),
    target: 'disposable-coroner',
    output,
    kind: 'fixture',
    command: ['npm', 'test'],
  }),
);
const cli = (...args) =>
  spawnSync(process.execPath, ['dist/orchestration/src/main.js', ...args], {
    encoding: 'utf8',
    timeout: 240_000,
  });
const start = cli('start', '--config', config, '--id', id);
assert.equal(start.status, 1, start.stderr);
const before = Date.now();
const result = cli('coroner', '--run-dir', dir);
assert.equal(result.status, 0, result.stderr);
const file = join(dir, 'coroner', 'findings.json');
const report = coronerReportSchema.parse(
  JSON.parse(await readFile(file, 'utf8')),
);
assert.equal(report.kind, 'fixture');
assert.deepEqual(report.findings.map(({ dependency }) => dependency).sort(), [
  'interaction',
  'locale',
  'timezone',
]);
assert(
  report.findings.every(
    ({ repairCandidate, reproduction }) =>
      repairCandidate && reproduction === 'confirmed',
  ),
);
assert.deepEqual(await readFile(target), original);
console.log(
  JSON.stringify({
    id,
    durationMs: Date.now() - before,
    findings: report.findings.map(
      ({ evidence, dependency, affectedCellIds }) => ({
        test: evidence.test,
        dependency,
        affected: affectedCellIds.length,
      }),
    ),
  }),
);
