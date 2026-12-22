import {
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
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
import { coronerReportSchema, findingSchema, hash } from './findings.js';
import { receiptSchema } from './repair-contract.js';
import { lockRun, planSchema, State } from './state.js';
import { sonarEvidence } from './warden-evidence.js';

const eventSchema = z
  .object({ event: z.string(), timestamp: z.iso.datetime() })
  .passthrough();
const verdictSchema = z.object({
  revision: z.string(),
  status: z.enum(['VERIFIED', 'REJECTED', 'NEEDS_REVIEW']),
  reason: z.string(),
  analysis: sonarEvidence.nullable(),
});
const decode = (value: unknown): unknown =>
  JSON.parse(String(value)) as unknown;
function ledger<T>(path: string, read: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}
async function exists(path: string) {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
function values(db: DatabaseSync, pattern: string) {
  return db
    .prepare('SELECT key,value FROM values_store WHERE key GLOB ? ORDER BY key')
    .all(pattern)
    .map(({ key, value }) => [String(key), decode(value)] as const);
}
function events(db: DatabaseSync, stage: string) {
  return db
    .prepare('SELECT value FROM events ORDER BY seq')
    .all()
    .map(({ value }) => eventSchema.parse(decode(value)))
    .filter(({ event }) =>
      /recover|interrupt|retry|cancel|stopped/i.test(event),
    )
    .map((event) => ({ stage, ...event }));
}

export async function collectShift(directory: string) {
  const base = ledger(join(directory, 'state.sqlite'), (db) => {
    const plan = planSchema.parse(values(db, 'plan')[0]?.[1]);
    const finishedAt =
      z.iso.datetime().optional().parse(values(db, 'finishedAt')[0]?.[1]) ??
      null;
    const attempts = db
      .prepare('SELECT cell, number, state FROM attempts ORDER BY cell, number')
      .all();
    const cells = plan.cells.map((cell) => {
      const row = db
        .prepare('SELECT value FROM results WHERE cell=?')
        .get(cell.id);
      const result = row
        ? z
            .object({
              status: z.string(),
              durationMs: z.number(),
              reason: z.string(),
            })
            .parse(decode(row.value))
        : null;
      return {
        ...cell,
        attempts: attempts.filter((attempt) => attempt.cell === cell.id).length,
        result,
      };
    });
    const matrixHeartbeat =
      z.iso.datetime().nullish().parse(values(db, 'matrixHeartbeat')[0]?.[1]) ??
      null;
    return {
      plan,
      finishedAt,
      matrixHeartbeat,
      cells,
      recovery: events(db, 'workers'),
    };
  });
  const coroner = join(directory, 'coroner', 'state.sqlite');
  let unfinishedInvestigations: z.infer<
    typeof coronerReportSchema.shape.unfinished
  > = [];
  let portabilityFamilies: z.infer<
    typeof coronerReportSchema.shape.portabilityFamilies
  > = [];
  const findings = (await exists(coroner))
    ? ledger(coroner, (db) => {
        base.recovery.push(...events(db, 'coroner'));
        portabilityFamilies =
          coronerReportSchema.shape.portabilityFamilies.parse(
            values(db, 'portabilityFamilies')[0]?.[1],
          ) ?? [];
        unfinishedInvestigations =
          coronerReportSchema.shape.unfinished.parse(
            values(db, 'unfinished')[0]?.[1],
          ) ?? [];
        return values(db, 'finding-*')
          .filter(([key]) => /^finding-[a-f0-9]{32}$/.test(key))
          .map(([, value]) => findingSchema.parse(value))
          .map((finding) => ({
            id: finding.id,
            dependency: finding.dependency,
            reproduction: finding.reproduction,
            affectedCellIds: finding.affectedCellIds,
            evidence: finding.evidence,
            model: finding.model,
            attempts: finding.attempts.map(({ cell, matches, result }) => ({
              cell,
              matches,
              status: result.status,
              reason: result.reason,
            })),
          }));
      })
    : [];
  const repairs: Array<{
    id: string;
    findingId: string | null;
    originalRevision: string | null;
    attempts: Array<
      z.infer<typeof receiptSchema> & { attempt: string | undefined }
    >;
    verdicts: Array<z.infer<typeof verdictSchema> & { stage: string }>;
  }> = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^repair-[a-f0-9]{32}$/.test(entry.name))
      continue;
    const path = join(directory, entry.name);
    const dbPath = join(path, 'state.sqlite');
    if (!(await exists(dbPath))) continue;
    const data = ledger(dbPath, (db) => ({
      findingId:
        z
          .string()
          .optional()
          .parse(
            values(db, 'evidence').map(
              ([, value]) =>
                z.object({ findingId: z.string() }).parse(value).findingId,
            )[0],
          ) ?? null,
      originalRevision:
        z.string().optional().parse(values(db, 'revision')[0]?.[1]) ?? null,
      attempts: values(db, 'attempt-?:receipt').map(([key, value]) => ({
        attempt: key.split(':')[0],
        ...receiptSchema.parse(value),
      })),
      recovery: events(db, entry.name),
    }));
    const verdicts: Array<z.infer<typeof verdictSchema> & { stage: string }> =
      [];
    for (const stage of ['warden', 'w2']) {
      const verification = join(path, stage, 'state.sqlite');
      if (!(await exists(verification))) continue;
      ledger(verification, (db) => {
        base.recovery.push(...events(db, `${entry.name}/${stage}`));
        const record = values(db, 'verdict')[0];
        if (record) verdicts.push({ stage, ...verdictSchema.parse(record[1]) });
      });
    }
    base.recovery.push(...data.recovery);
    repairs.push({
      id: entry.name,
      findingId: data.findingId,
      originalRevision: data.originalRevision,
      attempts: data.attempts,
      verdicts,
    });
  }
  const cells = base.cells;
  const confirmed = findings.filter(
    ({ reproduction }) => reproduction === 'confirmed',
  );
  const unresolved = confirmed
    .filter(
      ({ id }) =>
        !repairs.some(
          ({ findingId, verdicts }) =>
            findingId === id && verdicts.at(-1)?.status === 'VERIFIED',
        ),
    )
    .map(({ id }) => id);
  const charges = repairs.flatMap(({ attempts }) =>
    attempts.flatMap(({ expenditureUsd }) =>
      expenditureUsd === null ? [] : [expenditureUsd],
    ),
  );
  return {
    runId: base.plan.runId,
    kind: base.plan.config.kind,
    executionMode: base.plan.executionMode ?? 'unknown',
    evidenceOrigin:
      base.plan.config.kind === 'fixture'
        ? 'fixture; not a discovery'
        : base.plan.executionMode === 'docker' && base.plan.config.provenance
          ? 'pinned repository evaluated in Docker'
          : 'discovery configuration; execution or provenance not independently established',
    target: {
      path: base.plan.target,
      packageName: base.plan.packageName,
      image: base.plan.image,
      snapshotDigest: base.plan.digest,
      repository: base.plan.config.provenance?.repository ?? null,
      revision: base.plan.config.provenance?.revision ?? null,
    },
    startedAt: base.plan.startedAt,
    matrixFinishedAt: base.finishedAt,
    matrixHeartbeat: base.matrixHeartbeat,
    matrixElapsedMs: base.finishedAt
      ? Date.parse(base.finishedAt) - Date.parse(base.plan.startedAt)
      : null,
    environments: {
      planned: cells.length,
      attempted: cells.filter(({ attempts }) => attempts > 0).length,
      completed: cells.filter(({ result }) => result !== null).length,
      passed: cells.filter(({ result }) => result?.status === 'passed').length,
      failed: cells.filter(({ result }) => result && result.status !== 'passed')
        .length,
      cells,
    },
    confirmedFindings: confirmed.length,
    unfinishedInvestigations,
    portabilityFamilies,
    findings,
    repairs,
    unresolved,
    recovery: base.recovery.sort((left, right) =>
      left.timestamp.localeCompare(right.timestamp),
    ),
    model: {
      tirionAttempts: repairs.reduce(
        (total, { attempts }) => total + attempts.length,
        0,
      ),
      recordedCharges: charges.length,
      recordedUsd: charges.length
        ? charges.reduce((total, charge) => total + charge, 0)
        : null,
      geminiTokenUsage: null,
    },
    review: [
      'Independently review unresolved findings and all patches before publication.',
      'An absent revision-bound passing Sonar gate is not verification.',
    ],
  };
}

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export async function nightClerk(runDir: string) {
  const directory = await realpath(runDir);
  const root = join(directory, 'night-clerk');
  await mkdir(root, { recursive: true });
  if (!(await lstat(root)).isDirectory())
    throw new Error('Invalid Night Clerk directory');
  const unlock = lockRun(root);
  try {
    const state = new State(root);
    try {
      const evidence = await collectShift(directory);
      const identity = hash(evidence);
      if (state.get('reportIdentity') !== identity) {
        state.transaction(() => {
          state.set('reportIdentity', identity);
          state.set('endedAt', new Date().toISOString());
          state.set('checkpoint', null);
        });
      }
      const emit = tool({
        name: 'write_morning_report',
        description: 'Render persisted shift evidence',
        inputSchema: { type: 'object', properties: {} },
        async execute() {
          const endedAt = z.iso.datetime().parse(state.get('endedAt'));
          const report = {
            ...evidence,
            endedAt,
            totalElapsedMs:
              Date.parse(endedAt) - Date.parse(evidence.startedAt),
          };
          const json = JSON.stringify(report, null, 2);
          const summary = `Run ${report.runId} (${report.evidenceOrigin})\n\nCells: ${report.environments.completed}/${report.environments.planned}; ${report.environments.passed} passed, ${report.environments.failed} failed. Confirmed findings: ${report.confirmedFindings}.`;
          const markdown = `# The Night Clerk\n\n${summary}\n\n\`\`\`json\n${json.replaceAll('`', '\\u0060')}\n\`\`\`\n`;
          const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>The Night Clerk</title><h1>The Night Clerk</h1><p>${escapeHtml(summary)}</p><pre>${escapeHtml(json)}</pre></html>\n`;
          for (const [name, content] of [
            ['morning.json', `${json}\n`],
            ['morning.md', markdown],
            ['morning.html', html],
          ] as const) {
            const output = join(root, name);
            await writeFile(`${output}.tmp`, content, { mode: 0o600 });
            await rename(`${output}.tmp`, output);
          }
          return { runId: report.runId };
        },
      });
      const { workflow } = defineWorkflow({
        id: 'night-clerk-v1',
        name: 'The Night Clerk',
        steps: [toolStep('report', emit, { arguments: {} })],
      });
      const runner = new AgentWorkflowRunner({
        runtime: createOmega({ tools: [emit] }).runtime,
        durability: 'sync',
        onCheckpoint: (checkpoint) => state.checkpoint(checkpoint),
      });
      const checkpoint = state.get('checkpoint') as
        AgentWorkflowCheckpoint | undefined;
      if (checkpoint?.phase !== 'finished') {
        const input = { input: {} };
        const result = checkpoint
          ? await runner.resume(workflow, input, { checkpoint })
          : await runner.run(workflow, input);
        if (result.status !== 'succeeded')
          throw new Error(
            `Night Clerk report failed: ${result.steps.find((step) => step.error)?.error ?? result.status}`,
          );
      }
      return root;
    } finally {
      state.db.close();
    }
  } finally {
    unlock();
  }
}
