// Opt-in: real Docker and authenticated Tirion against a disposable Git repository only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { handoffSchema } from '../../../dist/orchestration/src/repair-contract.js';

const id = randomUUID();
const output = resolve('runs');
const target = join(output, `necromancer-source-${id}`);
await mkdir(output, { recursive: true });
await cp(resolve('fixtures/disposable-necromancer'), target, {
  recursive: true,
});
const original = await readFile(join(target, 'business-date.cjs'));
const git = (...args) => {
  const result = spawnSync('git', ['-C', target, ...args], {
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
git('init');
git('add', '--', 'business-date.cjs', 'invariant.test.cjs', 'package.json');
git(
  '-c',
  'user.name=Fixture',
  '-c',
  'user.email=fixture@example.test',
  '-c',
  'commit.gpgsign=false',
  'commit',
  '-m',
  'Disposable UTC defect',
);
const revision = git('rev-parse', 'HEAD');
const config = join(output, `necromancer-${id}.json`);
await writeFile(
  config,
  JSON.stringify({
    kind: 'fixture',
    allowedRoot: output,
    target,
    output,
    command: ['npm', 'test'],
  }),
);
const cli = (...args) =>
  spawnSync(process.execPath, ['dist/orchestration/src/main.js', ...args], {
    encoding: 'utf8',
    timeout: 300_000,
  });
const experiment = cli('start', '--config', config, '--id', id);
assert.equal(experiment.status, 1, experiment.stderr);
const runDir = join(output, 'fixture', id);
const coroner = cli('coroner', '--run-dir', runDir);
assert.equal(coroner.status, 0, coroner.stderr);
const { findings } = JSON.parse(
  await readFile(join(runDir, 'coroner', 'findings.json'), 'utf8'),
);
assert.equal(findings.length, 1);
assert.equal(findings[0].repairCandidate, true);
const start = Date.now();
const outcome = cli(
  'necromancer',
  '--run-dir',
  runDir,
  '--finding',
  findings[0].id,
  '--source',
  'business-date.cjs',
);
assert([0, 1].includes(outcome.status), outcome.stderr);
const { repairId } = JSON.parse(outcome.stdout.trim());
const handoff = handoffSchema.parse(
  JSON.parse(await readFile(join(runDir, repairId, 'handoff.json'), 'utf8')),
);
assert.equal(git('status', '--porcelain'), '');
assert.deepEqual(await readFile(join(target, 'business-date.cjs')), original);
assert.equal(handoff.originalRevision, revision);
console.log(
  JSON.stringify({
    id,
    repairId,
    durationMs: Date.now() - start,
    status: handoff.status,
    receipts: handoff.receipts,
    before: handoff.before?.status,
    after: handoff.after?.status,
    files: handoff.changedFiles,
  }),
);
assert.equal(handoff.status, 'PENDING_VERIFICATION');
assert.equal(handoff.before.status, 'assertion_failure');
assert.equal(handoff.after.status, 'passed');
