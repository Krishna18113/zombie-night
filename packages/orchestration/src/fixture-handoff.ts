import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import { hash, type coronerReportSchema } from './findings.js';
import { reproducingCell } from './repair-contract.js';
import { snapshotDigest } from './durable.js';
import { lockRun, planSchema, State } from './state.js';

const contract = {
  'invariant.test.cjs': '382dbbd35f915b044d122cdf57e4805cc11c133e',
  'package.json': '0b3a6fc49e0543d23470f18ce2e619ee3aa419ed',
};

async function fixtureBlob(path: string) {
  if (!(await lstat(path)).isFile()) return null;
  const bytes = Buffer.from(
    (await readFile(path, 'utf8')).replaceAll('\r\n', '\n'),
  );
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

// A reproduced assertion is not itself an application contract. The only
// automatic contract in this launcher is the checked-in UTC fixture invariant.
export async function commitFixtureHandoff(
  dir: string,
  report: z.infer<typeof coronerReportSchema>,
  scope: string[],
) {
  const db = new DatabaseSync(join(dir, 'state.sqlite'), { readOnly: true });
  let plan;
  try {
    plan = planSchema.parse(
      JSON.parse(
        String(
          db.prepare('SELECT value FROM values_store WHERE key=?').get('plan')
            ?.value,
        ),
      ),
    );
  } finally {
    db.close();
  }
  if (
    plan.config.kind !== 'fixture' ||
    plan.runId !== report.runId ||
    JSON.stringify(plan.config.command) !== JSON.stringify(['npm', 'test']) ||
    scope.length !== 1 ||
    scope[0] !== 'business-date.cjs'
  )
    throw new Error(
      'Automatic handoff requires the authorized UTC contract fixture scope',
    );
  const snapshot = join(dir, 'snapshot');
  if (plan.digest !== (await snapshotDigest(snapshot)))
    throw new Error('Fixture snapshot integrity check failed');
  for (const [name, expected] of Object.entries(contract)) {
    if ((await fixtureBlob(join(snapshot, name))) !== expected)
      throw new Error(
        'Fixture test contract does not match the reviewed invariant',
      );
  }
  const verified = report.findings.filter((finding) => {
    if (finding.evidence.test !== 'business day uses UTC') return false;
    try {
      reproducingCell(finding);
      return true;
    } catch {
      return false;
    }
  });
  const root = join(dir, 'fixture-handoff');
  await mkdir(root, { mode: 0o700, recursive: true });
  if (!(await lstat(root)).isDirectory())
    throw new Error('Invalid fixture handoff directory');
  const unlock = lockRun(root);
  try {
    const state = new State(root);
    try {
      const admission = {
        contract: 'business-day-utc-v1',
        scope,
        findingIds: verified.map(({ id }) => id),
      };
      const identity = hash({ plan: plan.digest, admission, verified });
      const previous = state.get('identity');
      if (previous && previous !== identity)
        throw new Error('Fixture handoff evidence changed on resume');
      if (!previous)
        state.transaction(() => {
          state.set('identity', identity);
          state.set('admission', admission);
          state.event('fixture_handoff_committed', admission);
        });
      return verified;
    } finally {
      state.db.close();
    }
  } finally {
    unlock();
  }
}
