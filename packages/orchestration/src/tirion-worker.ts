import { execute } from '../../runner/src/process.js';
import {
  receiptSchema,
  validateProposal,
  type Proposal,
  type Receipt,
} from './repair-contract.js';

export interface Worker {
  generate(
    directory: string,
    prompt: string,
    scope: string[],
    timeoutSeconds: number,
    provider?: string,
  ): Promise<{ proposal?: Proposal; receipt: Receipt }>;
}

const schema = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['edits', 'regression', 'explanation'],
  properties: {
    edits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'content'],
        properties: { path: { type: 'string' }, content: { type: 'string' } },
      },
    },
    regression: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'content', 'testName'],
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        testName: { type: 'string' },
      },
    },
    explanation: { type: 'string' },
  },
});

export function tirionArgs(
  directory: string,
  prompt: string,
  timeoutSeconds: number,
  provider?: string,
) {
  return [
    '--cd',
    directory,
    '--mode',
    'build',
    '--build-base-model',
    'gpt-6.2-sol',
    ...(provider ? ['--build-provider-profile', provider] : []),
    '--access',
    'workspace',
    '--shell-sandbox',
    'required',
    '--deny-tool',
    '*',
    '--no-subagents',
    '--no-memory-auto-save',
    '--prompt-permission-mode',
    'fail-on-ask',
    '--ephemeral',
    '--max-model-requests',
    '2',
    '--max-output-tokens',
    '6000',
    '--timeout',
    String(timeoutSeconds),
    '--format',
    'text',
    '--output-schema',
    schema,
    '--output-schema-retries',
    '0',
    '--prompt',
    prompt,
  ];
}

export class TirionWorker implements Worker {
  async generate(
    directory: string,
    prompt: string,
    scope: string[],
    timeoutSeconds: number,
    provider?: string,
  ) {
    const env = { ...process.env };
    for (const name of Object.keys(env))
      if (/^SONAR(?:QUBE)?_TOKEN$/i.test(name)) delete env[name];
    const result = await execute(
      'tirion',
      tirionArgs(directory, prompt, timeoutSeconds, provider),
      (timeoutSeconds + 15) * 1000,
      { env },
    );
    const metadata = {
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: result.timedOut || result.exitCode === 143,
      model: 'gpt-6.2-sol',
      expenditureUsd: null,
    };
    if (result.exitCode !== 0 || result.outputTruncated || result.error)
      return {
        receipt: receiptSchema.parse({
          ...metadata,
          disposition: 'tool_failed',
        }),
      };
    try {
      return {
        receipt: receiptSchema.parse({ ...metadata, disposition: 'completed' }),
        proposal: validateProposal(result.stdout, scope),
      };
    } catch {
      return {
        receipt: receiptSchema.parse({
          ...metadata,
          disposition: 'invalid_output',
        }),
      };
    }
  }
}
