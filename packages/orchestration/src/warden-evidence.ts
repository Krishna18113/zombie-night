import { z } from 'zod';
import type { Result } from '../../schemas/src/index.js';
import { assertions, hash } from './findings.js';

export function compareMatrix(
  original: Result[],
  patched: Result[],
  fingerprint: string,
) {
  if (
    original.length !== patched.length ||
    original.some((row, i) => hash(row.cell) !== hash(patched[i]?.cell))
  )
    throw new Error('Matrix configuration changed');
  const comparison = {
    fixed: [] as string[],
    stillPassing: [] as string[],
    introduced: [] as string[],
    unresolved: [] as string[],
    unrelated: [] as string[],
    infrastructure: [] as string[],
  };
  original.forEach((before, i) => {
    const after = patched[i]!;
    const id = before.cell.id;
    const old = assertions(before).map((e) => e.fingerprint);
    const next = assertions(after).map((e) => e.fingerprint);
    if (
      [before, after].some(({ status }) =>
        ['timeout', 'infrastructure_error', 'unclassified_failure'].includes(
          status,
        ),
      ) ||
      (after.status === 'assertion_failure' && !next.length)
    )
      comparison.infrastructure.push(id);
    if (after.status === 'passed')
      (before.status === 'passed'
        ? comparison.stillPassing
        : comparison.fixed
      ).push(id);
    if (
      (before.status === 'passed' && after.status !== 'passed') ||
      next.some((key) => !old.includes(key))
    )
      comparison.introduced.push(id);
    if (next.includes(fingerprint)) comparison.unresolved.push(id);
    if (next.some((key) => key !== fingerprint && old.includes(key)))
      comparison.unrelated.push(id);
  });
  return comparison;
}

export const sonarEvidence = z.object({
  project: z.string(),
  revision: z.string(),
  taskId: z.string(),
  analysisId: z.string(),
  gate: z.string(),
  conditions: z.array(z.unknown()),
  issues: z.array(z.unknown()),
  url: z.url(),
  timestamp: z.iso.datetime({ offset: true }),
});
export type SonarEvidence = z.infer<typeof sonarEvidence>;
export function verdict(
  regression: boolean,
  matrix: ReturnType<typeof compareMatrix>,
  sonar: SonarEvidence | null,
  revision: string,
) {
  if (!regression)
    return {
      status: 'REJECTED',
      reason:
        'Independent regression did not fail by matching assertion before and pass after',
    } as const;
  if (matrix.infrastructure.length)
    return {
      status: 'NEEDS_REVIEW',
      reason: 'Matrix contains indeterminate execution or environment evidence',
    } as const;
  if (matrix.introduced.length || matrix.unresolved.length)
    return {
      status: 'REJECTED',
      reason: 'Matrix introduced failures or retained the target finding',
    } as const;
  if (
    !sonar ||
    sonar.revision !== revision ||
    !['OK', 'ERROR'].includes(sonar.gate)
  )
    return {
      status: 'NEEDS_REVIEW',
      reason: 'No completed Sonar gate tied to this patch',
    } as const;
  return sonar.gate === 'OK'
    ? ({
        status: 'VERIFIED',
        reason:
          'Independent regression, matrix and revision-bound Sonar gate passed',
      } as const)
    : ({ status: 'REJECTED', reason: 'Sonar quality gate failed' } as const);
}

export async function readSonarTask(
  host: string,
  token: string,
  taskId: string,
  project: string,
  revision: string,
): Promise<SonarEvidence | null> {
  const origin = new URL(host);
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('Use an HTTPS Sonar origin');
  async function get<T>(
    path: string,
    params: Record<string, string>,
    schema: z.ZodType<T>,
  ) {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(params).toString();
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok)
      throw new Error(`Sonar API returned HTTP ${response.status}`);
    return schema.parse(await response.json());
  }
  const { task } = await get(
    '/api/ce/task',
    { id: taskId },
    z.object({
      task: z.object({
        id: z.string(),
        componentKey: z.string(),
        status: z.string(),
        analysisId: z.string().optional(),
      }),
    }),
  );
  if (
    task.id !== taskId ||
    task.componentKey !== project ||
    task.status !== 'SUCCESS' ||
    !task.analysisId
  )
    return null;
  const { analyses } = await get(
    '/api/project_analyses/search',
    { project, ps: '100' },
    z.object({
      analyses: z.array(
        z.object({
          key: z.string(),
          revision: z.string().optional(),
          date: z.string(),
        }),
      ),
    }),
  );
  const analysis = analyses.find(({ key }) => key === task.analysisId);
  if (!analysis || analysis.revision !== revision) return null;
  const { projectStatus } = await get(
    '/api/qualitygates/project_status',
    { analysisId: task.analysisId },
    z.object({
      projectStatus: z.object({
        status: z.string(),
        conditions: z.array(z.unknown()).default([]),
      }),
    }),
  );
  const { issues } = await get(
    '/api/issues/search',
    { componentKeys: project, inNewCodePeriod: 'true', ps: '100' },
    z.object({ issues: z.array(z.unknown()) }),
  );
  return sonarEvidence.parse({
    project,
    revision,
    taskId,
    analysisId: task.analysisId,
    gate: projectStatus.status,
    conditions: projectStatus.conditions,
    issues,
    url: new URL(`/dashboard?id=${encodeURIComponent(project)}`, origin).href,
    timestamp: new Date(analysis.date).toISOString(),
  });
}
