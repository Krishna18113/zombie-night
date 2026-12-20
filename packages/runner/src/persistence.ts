import { appendFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  eventSchema,
  reportSchema,
  type Event,
  type Report,
} from '../../schemas/src/index.js';

export async function createRunDirectory(
  output: string,
  kind: Report['kind'],
  runId: string,
) {
  const parent = join(output, kind);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const dir = join(parent, runId);
  await mkdir(dir, { mode: 0o700 });
  return dir;
}

export async function persistEvent(dir: string, event: Event) {
  await appendFile(
    join(dir, 'events.jsonl'),
    `${JSON.stringify(eventSchema.parse(event))}\n`,
    { mode: 0o600 },
  );
}

export async function persistReport(dir: string, report: Report) {
  const temporary = join(dir, 'results.json.tmp');
  await writeFile(
    temporary,
    `${JSON.stringify(reportSchema.parse(report), null, 2)}\n`,
    { flag: 'wx', mode: 0o600 },
  );
  await rename(temporary, join(dir, 'results.json'));
}
