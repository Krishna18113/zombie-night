import { z } from 'zod';

export const zones = [
  'UTC',
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'America/New_York',
  'Pacific/Kiritimati',
] as const;
export const locales = ['en-US', 'en-IN', 'de-DE', 'ja-JP'] as const;
const supportedZones = [
  ...zones,
  'Europe/London',
  'Europe/Berlin',
  'Australia/Lord_Howe',
  'America/St_Johns',
  'Africa/Casablanca',
  'Pacific/Auckland',
  'Pacific/Pago_Pago',
  'Pacific/Honolulu',
  'America/Anchorage',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Chicago',
  'America/Mexico_City',
  'America/Caracas',
  'America/Halifax',
  'America/Sao_Paulo',
  'Atlantic/Azores',
  'Europe/Moscow',
  'Africa/Johannesburg',
  'Asia/Tehran',
  'Asia/Dubai',
  'Asia/Kabul',
  'Asia/Yangon',
  'Asia/Bangkok',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Australia/Eucla',
  'Australia/Adelaide',
  'Australia/Brisbane',
  'Pacific/Chatham',
] as const;
const supportedLocales = [
  ...locales,
  'en-GB',
  'fr-FR',
  'ar-EG',
  'hi-IN',
  'zh-CN',
  'es-MX',
  'fr-CA',
  'pt-BR',
  'it-IT',
  'nl-NL',
  'sv-SE',
  'fi-FI',
  'pl-PL',
  'cs-CZ',
  'tr-TR',
  'el-GR',
  'ru-RU',
  'uk-UA',
  'he-IL',
  'fa-IR',
  'bn-BD',
  'th-TH',
  'vi-VN',
  'id-ID',
  'ko-KR',
  'zh-TW',
  'da-DK',
  'ro-RO',
  'hu-HU',
  'sw-KE',
] as const;
const unique = <T>(values: T[]) => new Set(values).size === values.length;
const text = z
  .string()
  .min(1)
  .refine((s) => !s.includes('\0'));
export const configSchema = z.strictObject({
  allowedRoot: text,
  target: text,
  output: text,
  image: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/)
    .default('node:22-bookworm'),
  command: z.tuple(
    [text],
    z.string().refine((s) => !s.includes('\0')),
  ),
  timeoutMs: z.number().int().min(1).max(3_600_000).default(120_000),
  kind: z.enum(['discovery', 'fixture']).default('discovery'),
  matrix: z
    .strictObject({
      zones: z
        .array(z.enum(supportedZones))
        .min(1)
        .max(supportedZones.length)
        .refine(unique),
      locales: z
        .array(z.enum(supportedLocales))
        .min(1)
        .max(supportedLocales.length)
        .refine(unique),
    })
    .optional(),
  baseline: z
    .strictObject({
      timezone: z.enum(supportedZones),
      locale: z.enum(supportedLocales),
    })
    .optional(),
  provenance: z
    .strictObject({
      repository: z.url({ protocol: /^https$/ }),
      revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
    })
    .optional(),
});
export type Config = z.output<typeof configSchema>;
export const cellSchema = z.object({
  id: z.string(),
  timezone: z.enum(supportedZones),
  locale: z.enum(supportedLocales),
});
export type Cell = z.infer<typeof cellSchema>;
export const observedSchema = z.object({
  timezone: z.string(),
  locale: z.string(),
});
export const resultSchema = z.object({
  cell: cellSchema,
  observed: observedSchema.nullable(),
  status: z.enum([
    'passed',
    'assertion_failure',
    'infrastructure_error',
    'timeout',
    'unclassified_failure',
  ]),
  reason: z.string(),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().nonnegative(),
  stdout: z.string(),
  stderr: z.string(),
  outputTruncated: z.boolean(),
});
export type Result = z.infer<typeof resultSchema>;
export const eventSchema = z.object({
  timestamp: z.iso.datetime(),
  runId: z.uuid(),
  event: z.enum([
    'run_started',
    'cell_started',
    'cell_finished',
    'run_finished',
    'run_aborted',
  ]),
  cellId: z.string().optional(),
  status: resultSchema.shape.status.optional(),
});
export type Event = z.infer<typeof eventSchema>;
export const reportSchema = z.object({
  runId: z.uuid(),
  kind: configSchema.shape.kind,
  target: z.string(),
  packageName: z.string().nullable(),
  image: z.string(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  results: z.array(resultSchema),
});
export type Report = z.infer<typeof reportSchema>;
