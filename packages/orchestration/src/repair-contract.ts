import { z } from 'zod';
import { resultSchema } from '../../schemas/src/index.js';
import { assertions, type Finding } from './findings.js';

export const sourcePath = z
  .string()
  .max(180)
  .regex(/^(?:[\w-]+\/)*[\w-]+\.[cm]?[jt]sx?$/)
  .refine(
    (path) =>
      !/(?:^|\/)(?:tests?|fixtures|node_modules|dist|config|scripts|auth|security|crypto|secrets?|credentials?)(?:\/|\.)|(?:config|sonar|auth|security|crypto|secret|credential)/i.test(
        path,
      ),
  );
const testPath = z
  .string()
  .regex(/^graveyard-regression-[a-z0-9-]{1,50}\.test\.cjs$/);
const body = z.string().min(1).max(12_000);
export const proposalSchema = z.strictObject({
  edits: z
    .array(z.strictObject({ path: sourcePath, content: body }))
    .min(1)
    .max(3),
  regression: z.strictObject({
    path: testPath,
    content: body,
    testName: z.string().min(1).max(150),
  }),
  explanation: z.string().min(1).max(1200),
});
export type Proposal = z.infer<typeof proposalSchema>;
export const receiptSchema = z.object({
  exitCode: z.number().int().nullable(),
  durationMs: z.number().nonnegative(),
  timedOut: z.boolean(),
  disposition: z.enum([
    'completed',
    'tool_failed',
    'invalid_output',
    'interrupted',
  ]),
  model: z.literal('gpt-6.2-sol'),
  expenditureUsd: z.number().nonnegative().nullable(),
});
export type Receipt = z.infer<typeof receiptSchema>;
export const handoffSchema = z.object({
  repairId: z.string(),
  findingId: z.string(),
  kind: z.enum(['fixture', 'discovery']),
  originalRevision: z.string().regex(/^[a-f0-9]{40,64}$/),
  attemptId: z.string(),
  changedFiles: z.array(z.string()),
  regressionLocations: z.array(z.string()),
  patchHash: z.string().nullable(),
  affectedCellIds: z.array(z.string()),
  status: z.enum(['PENDING_VERIFICATION', 'REQUIRES_REVIEW']),
  verificationRequirements: z.array(z.string()),
  receipts: z.array(receiptSchema).max(2),
  before: resultSchema.nullable(),
  after: resultSchema.nullable(),
});

// Nothing written to repair artifacts should look like a recognized credential.
export function rejectSensitive(value: string) {
  if (
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AIza[\w-]{30,}|gh[pousr]_[\w]{25,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16})\b|\b(?:api[_-]?key|client[_-]?secret|password|token)\s*[:=]\s*['"][^'"\n]{8,}['"]/i.test(
      value,
    )
  )
    throw new Error(
      'Potential credential detected; repair stopped without storing the content',
    );
}

export function validateProposal(text: string, allowed: readonly string[]) {
  rejectSensitive(text);
  const proposal = proposalSchema.parse(JSON.parse(text));
  const touched = proposal.edits.map(({ path }) => path);
  if (
    touched.some((path) => !allowed.includes(path)) ||
    new Set(touched).size !== touched.length
  )
    throw new Error('Proposal exceeds the authorized source scope');
  return proposal;
}

export function reproducingCell(finding: Finding) {
  if (
    !finding.repairCandidate ||
    finding.reproduction !== 'confirmed' ||
    finding.representative.status !== 'assertion_failure' ||
    !['timezone', 'locale', 'interaction', 'either_dimension'].includes(
      finding.dependency,
    )
  )
    throw new Error('Finding is not an isolated reproducible assertion');
  const index =
    finding.dependency === 'timezone' ||
    finding.dependency === 'either_dimension'
      ? 1
      : finding.dependency === 'locale'
        ? 2
        : 0;
  const attempt = finding.attempts[index];
  if (
    !attempt?.matches ||
    !assertions(attempt.result).some(
      ({ fingerprint }) => fingerprint === finding.fingerprint,
    )
  )
    throw new Error('Confirmed replay evidence is missing');
  if (
    /\b(?:authentication|authorization|credential|exploit|injection|cryptograph\w*|vulnerabilit\w*)\b/i.test(
      [
        finding.evidence.test,
        finding.evidence.message,
        ...finding.evidence.files,
      ].join(' '),
    )
  )
    throw new Error(
      'Security-sensitive findings are outside automatic repair scope',
    );
  return attempt.cell;
}
