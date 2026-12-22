import { z } from 'zod';

export const classifications = [
  'Verified application defect',
  'Test portability issue',
  'Expected environmental behavior',
  'Infrastructure failure',
  'Unresolved finding',
] as const;
export const cellStatus = z.enum([
  'passed',
  'assertion_failure',
  'infrastructure_error',
  'timeout',
  'unclassified_failure',
  'unknown',
]);
const date = z.iso.datetime({ offset: true });
export const cellSchema = z.object({
  id: z.string(),
  timezone: z.string(),
  locale: z.string(),
  status: cellStatus,
  durationMs: z.number().nonnegative().nullable(),
  reason: z.string().nullable(),
});
export const familySchema = z.object({
  id: z.string(),
  category: z.enum(classifications),
  relatedBehavior: z.enum(classifications).nullable(),
  suite: z.string().nullable(),
  test: z.string().nullable(),
  frames: z.array(z.string()),
  basis: z.string(),
  affectedCellIds: z.array(z.string()),
  timezones: z.array(z.string()),
  locales: z.array(z.string()),
  variants: z.array(
    z.object({
      fingerprint: z.string(),
      message: z.string(),
      cellIds: z.array(z.string()),
      coronerFindingId: z.string().nullable(),
      coronerDependency: z.string().nullable(),
    }),
  ),
  representatives: z.array(
    z.object({ role: z.string(), cellId: z.string(), evidence: z.string() }),
  ),
});
const eventSchema = z.object({
  timestamp: date,
  event: z.string(),
  source: z.string(),
  detail: z.string(),
});
const testOutcome = z.object({
  status: z.string(),
  durationMs: z.number(),
  reason: z.string(),
});
const repairSchema = z.object({
  id: z.string(),
  findingId: z.string(),
  originalTest: z.string().nullable(),
  status: z.string(),
  reason: z.string(),
  revision: z.string().nullable(),
  diff: z.string().nullable(),
  regressionLocations: z.array(z.string()),
  affectedCellIds: z.array(z.string()),
  before: testOutcome.nullable(),
  after: testOutcome.nullable(),
  sonar: z.object({ gate: z.string(), revision: z.string() }).nullable(),
});
export const experimentSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  kind: z.enum(['fixture', 'discovery']),
  repository: z.string().nullable(),
  revision: z.string().nullable(),
  startedAt: date.nullable(),
  matrixFinishedAt: date.nullable(),
  updatedAt: date.nullable(),
  planned: z.number().int().nonnegative().nullable(),
  cells: z.array(cellSchema),
  analysis: z
    .object({
      inspectedCells: z.number().int().nonnegative(),
      assertionFingerprints: z.number().int().nonnegative(),
      committedCoronerFindings: z.number().int().nonnegative(),
      stopReason: z.string(),
    })
    .nullable(),
  families: z.array(familySchema),
  events: z.array(eventSchema),
  repairs: z.array(repairSchema),
  reports: z.array(
    z.object({
      format: z.enum(['Markdown', 'JSON', 'HTML']),
      file: z.string().regex(/^[\w.-]+\.(?:md|json|html)$/),
    }),
  ),
});
export const archiveSchema = z
  .object({
    version: z.literal(1),
    experiments: z.array(experimentSchema).min(1),
  })
  .superRefine(({ experiments }, ctx) => {
    const experimentIds = new Set<string>();
    experiments.forEach((experiment, index) => {
      const duplicate = (field: string, message: string) =>
        ctx.addIssue({
          code: 'custom',
          path: ['experiments', index, field],
          message,
        });
      if (experimentIds.has(experiment.id))
        duplicate('id', 'Duplicate experiment ID');
      experimentIds.add(experiment.id);
      if (
        new Set(experiment.cells.map(({ id }) => id)).size !==
        experiment.cells.length
      )
        duplicate('cells', 'Duplicate cell ID');
      if (
        new Set(experiment.families.map(({ id }) => id)).size !==
        experiment.families.length
      )
        duplicate('families', 'Duplicate family ID');
    });
  });
export type Archive = z.infer<typeof archiveSchema>;
export type Experiment = z.infer<typeof experimentSchema>;
export type Cell = z.infer<typeof cellSchema>;
export type Family = z.infer<typeof familySchema>;
export type Category = (typeof classifications)[number];
