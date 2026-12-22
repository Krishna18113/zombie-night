import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  cellSchema,
  resultSchema,
  type Result,
} from '../../schemas/src/index.js';

import { jestAssertions } from '../../runner/src/result.js';

export const evidenceSchema = z.object({
  suite: z.string().nullable(),
  test: z.string().nullable(),
  error: z.string(),
  message: z.string(),
  frames: z.array(z.string()),
  files: z.array(z.string()),
  fingerprint: z.string(),
});
export const analysisSchema = z.strictObject({
  hypothesis: z.string().min(1).max(2400),
  supportingEvidence: z.array(z.string().min(1).max(1200)).min(1).max(8),
  sourceLocations: z
    .array(
      z.object({
        file: z.string().min(1).max(300),
        line: z.number().int().positive(),
      }),
    )
    .max(8),
  confidence: z.enum(['low', 'medium', 'high']),
  repairStrategy: z.string().min(1).max(2400),
  regressionTest: z.string().min(1).max(2400),
  uncertainties: z.array(z.string().min(1).max(1200)).max(8),
});
export const diagnosticSchema = z.object({
  category: z.enum([
    'assertion_failure',
    'infrastructure_failure',
    'timeout',
    'environment_mismatch',
    'unclassified_failure',
    'potentially_flaky',
  ]),
  result: resultSchema,
  findingId: z.string().optional(),
});
export const attemptSchema = z.object({
  cell: cellSchema,
  result: resultSchema,
  matches: z.boolean(),
});
export const findingSchema = z.object({
  id: z.string(),
  fingerprint: z.string(),
  affectedCellIds: z.array(z.string()),
  evidence: evidenceSchema,
  representative: resultSchema,
  patterns: z.array(z.object({ timezone: z.string(), locale: z.string() })),
  reproduction: z.enum(['confirmed', 'not_reproduced', 'inconclusive']),
  dependency: z.enum([
    'timezone',
    'locale',
    'interaction',
    'either_dimension',
    'not_isolated',
    'inconclusive',
  ]),
  attempts: z.array(attemptSchema).max(4),
  repairCandidate: z.boolean(),
  model: z.enum(['not_requested', 'accepted', 'rejected']),
  analysis: analysisSchema.nullable(),
});
export const coronerReportSchema = z.object({
  runId: z.uuid(),
  kind: z.enum(['fixture', 'discovery']),
  findings: z.array(findingSchema),
  diagnostics: z.array(diagnosticSchema),
  portabilityFamilies: z
    .array(
      z.object({
        id: z.string(),
        classification: z.literal('Test portability issue'),
        expectedBehavior: z.literal('Expected environmental behavior'),
        variants: z.array(
          z.object({
            fingerprint: z.string(),
            affectedCellIds: z.array(z.string()),
          }),
        ),
      }),
    )
    .optional(),
  unfinished: z
    .array(
      z.object({
        fingerprint: z.string(),
        affectedCellIds: z.array(z.string()),
        reason: z.literal('investigation_budget_exhausted'),
      }),
    )
    .optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;
export type Finding = z.infer<typeof findingSchema>;
export type Attempt = z.infer<typeof attemptSchema>;
export const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function normalize(text: string) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\\/g, '/')
    .replace(
      /\b\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)\b/g,
      '<timestamp>',
    )
    .replace(
      /\bgraveyard-[a-f0-9]{8}-[a-f0-9-]{27}(?:-[\w-]+)?/gi,
      '<container>',
    )
    .replace(/\b[a-f0-9]{64}\b/gi, '<container-id>')
    .replace(/\b0x[a-f0-9]+\b/gi, '<address>')
    .replace(
      /(?:[A-Za-z]:)?\/(?:tmp|var\/tmp)\/[^\s"'():]+/g,
      '<temporary-path>',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

export function compareText(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function assertions(result: Result): Evidence[] {
  if (result.status !== 'assertion_failure') return [];
  const text = `${result.stdout}\n${result.stderr}`
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\\/g, '/');
  const chunks: string[][] = [[]];
  for (const line of text.split('\n')) {
    const trimmed = line.trimStart();
    if (
      /^not ok \d+ - /.test(trimmed) ||
      (/^(?:FAIL|×)\s/.test(trimmed) && trimmed.includes(' > '))
    )
      chunks.push([]);
    chunks.at(-1)!.push(line);
  }
  const resultEvidence = new Map<string, Evidence>();
  for (const { suite, test, matcher } of jestAssertions(text)) {
    const fields = {
      suite: normalize(suite),
      test: normalize(test),
      error: 'JestAssertion',
      message: normalize(matcher),
      frames: [],
      files: [suite],
    };
    const fingerprint = hash(fields);
    resultEvidence.set(fingerprint, { ...fields, fingerprint });
  }
  for (const lines of chunks) {
    const trimmed = lines.map((line) => line.trimStart());
    const assertion = trimmed
      .map(
        (line) =>
          /^(AssertionError(?:\s*\[ERR_ASSERTION\])?|\[ERR_ASSERTION\]):(.*)/.exec(
            line,
          ) ?? /\bcode:\s*['"]ERR_ASSERTION['"]/.exec(line),
      )
      .find(Boolean);
    if (!assertion) continue;
    const title = trimmed
      .map((line) => /^(?:not ok \d+ - |(?:FAIL|×)\s+)(.+)/.exec(line)?.[1])
      .find(Boolean);
    const chunk = lines.join('\n');
    const frames = [
      ...new Set(
        [
          ...chunk.matchAll(
            /(?:\/work\/project\/|(?:^|[\s(])\.\/)([\w./@+-]+\.[cm]?[jt]sx?):(\d+):\d+/gm,
          ),
        ]
          .filter((match) => !match[1]?.includes('node_modules/'))
          .map((match) => `${match[1]}:${match[2]}`),
      ),
    ].slice(0, 5);
    const pathHint = trimmed
      .map(
        (line) =>
          /^location:\s*['"]\/work\/project\/([\w./@+-]+\.[cm]?[jt]sx?):\d+/.exec(
            line,
          )?.[1],
      )
      .find(Boolean);
    const files = [
      ...new Set([
        ...frames.map((frame) => frame.split(':')[0]!),
        ...(pathHint ? [pathHint] : []),
      ]),
    ];
    const message = normalize(
      assertion[2]?.trim() ||
        trimmed
          .find((line) => line.startsWith('error:'))
          ?.slice('error:'.length) ||
        '',
    );
    if (!message && !title && !frames.length) continue;
    const parts = title?.split(' > ');
    const suite =
      normalize(
        parts && parts.length > 1
          ? parts.slice(0, -1).join(' > ')
          : (files[0] ?? ''),
      ) || null;
    const test = normalize(parts?.at(-1) ?? '') || null;
    const fields = {
      suite,
      test,
      error: 'AssertionError',
      message,
      frames,
      files,
    };
    // Insufficient identity never groups across cells or qualifies as a confirmed finding.
    const fingerprint = hash({
      ...fields,
      scope: test || frames.length ? null : result.cell.id,
    });
    resultEvidence.set(fingerprint, { ...fields, fingerprint });
  }
  return [...resultEvidence.values()];
}

export function diagnostic(
  result: Result,
): z.infer<typeof diagnosticSchema> | undefined {
  switch (result.status) {
    case 'passed':
      return;
    case 'assertion_failure':
      return { result, category: 'assertion_failure' };
    case 'timeout':
      return { result, category: 'timeout' };
    case 'unclassified_failure':
      return { result, category: 'unclassified_failure' };
    default:
      return {
        result,
        category:
          result.observed &&
          result.reason === 'Node runtime environment missing or mismatched'
            ? 'environment_mismatch'
            : 'infrastructure_failure',
      };
  }
}

export function passedTest(result: Result, evidence: Evidence) {
  if (result.status === 'passed') return true;
  if (
    result.status !== 'assertion_failure' ||
    !evidence.test ||
    result.outputTruncated
  )
    return false;
  return result.stdout.split('\n').some((line) => {
    const match = /^ok \d+ - (.+)/.exec(line.trimStart());
    return match !== null && normalize(match[1] ?? '') === evidence.test;
  });
}

export function dependency(
  attempts: Attempt[],
  originalBaseline: Result | undefined,
  evidence: Evidence,
) {
  const [same, timezone, locale, baseline] = attempts;
  if (
    !same?.matches ||
    originalBaseline?.status !== 'passed' ||
    baseline?.result.status !== 'passed'
  )
    return 'inconclusive';
  const control = (attempt: Attempt | undefined) =>
    attempt?.matches
      ? 'fails'
      : attempt && passedTest(attempt.result, evidence)
        ? 'passes'
        : null;
  const tz = control(timezone),
    lang = control(locale);
  if (!tz || !lang) return 'inconclusive';
  if (tz === 'fails' && lang === 'fails') return 'either_dimension';
  if (tz === 'fails') return 'timezone';
  if (lang === 'fails') return 'locale';
  return 'interaction';
}
