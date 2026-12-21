import { lstat, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { execute } from '../../runner/src/process.js';

const cloud = 'https://sonarcloud.io';
const configSchema = z.object({
  scanner: z
    .string()
    .refine(isAbsolute, 'Use an absolute scanner executable path'),
  organization: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  project: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]+$/)
    .refine(
      (key) => key.toLowerCase() !== 'krishna18113_zombie-night',
      'Use a dedicated Warden project, not the main project',
    ),
});

export function wardenScanConfig(env: NodeJS.ProcessEnv) {
  if (!env.WARDEN_SONAR_SCANNER) return undefined;
  return configSchema.parse({
    scanner: env.WARDEN_SONAR_SCANNER,
    organization: env.WARDEN_SONAR_ORGANIZATION,
    project: env.WARDEN_SONAR_PROJECT,
  });
}

export async function submitWardenScan(
  directory: string,
  revision: string,
  config: z.infer<typeof configSchema>,
  run = execute,
) {
  z.string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(revision);
  const { scanner, organization, project } = configSchema.parse(config);
  const scanDir = join(directory, `scan-${revision}`);
  await mkdir(scanDir, { recursive: true, mode: 0o700 });
  if (!(await lstat(scanDir)).isDirectory())
    throw new Error('Invalid Warden scan directory');
  const metadata = join(scanDir, 'report-task.txt');
  async function receipt() {
    const raw = await readFile(metadata, 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      },
    );
    if (raw === null) return null;
    const lines = raw.split(/\r?\n/);
    const value = (key: string) => {
      const prefix = `${key}=`;
      const matches = lines.filter((line) => line.startsWith(prefix));
      return matches.length === 1
        ? matches[0]!.slice(prefix.length)
        : undefined;
    };
    if (
      value('projectKey') !== project ||
      value('serverUrl')?.replace(/\/$/, '') !== cloud
    )
      throw new Error('Unexpected Warden scan project or server');
    const task = z
      .string()
      .regex(/^[a-zA-Z0-9_-]+$/)
      .parse(value('ceTaskId'));
    return { host: cloud, project, task };
  }
  const existing = await receipt();
  if (existing) return existing;
  // The verified candidate is data under integrity/, not the scanner working directory.
  // Use only a trusted scanner installation; never execute candidate build or test hooks here.
  const result = await run(
    scanner,
    [
      `-Dsonar.host.url=${cloud}`,
      `-Dsonar.organization=${organization}`,
      `-Dsonar.projectKey=${project}`,
      `-Dsonar.scm.revision=${revision}`,
      '-Dsonar.sources=integrity',
      `-Dsonar.working.directory=${join(scanDir, 'work')}`,
      `-Dsonar.scanner.metadataFilePath=${metadata}`,
      '-Dsonar.qualitygate.wait=true',
      '-Dsonar.qualitygate.timeout=180',
    ],
    300_000,
    { cwd: directory },
  );
  const submitted = await receipt();
  if (!submitted || result.error)
    throw new Error('Warden scanner did not produce a valid task receipt');
  // A nonzero exit may mean the gate failed; the CE task's analysis-specific gate is authoritative.
  return submitted;
}
