import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { submitWardenScan, wardenScanConfig } from '../src/warden-scan.js';

it('uses an explicit isolated project and reuses its revision-specific scanner receipt', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'warden-scan-'));
  try {
    expect(wardenScanConfig({})).toBeUndefined();
    const config = {
      scanner: join(directory, 'trusted-scanner'),
      organization: 'org',
      project: 'isolated',
    };
    const revision = 'a'.repeat(64);
    const run = vi.fn(async (_file: string, args: string[]) => {
      const prefix = '-Dsonar.scanner.metadataFilePath=';
      const metadata = args
        .find((arg) => arg.startsWith(prefix))!
        .slice(prefix.length);
      await writeFile(
        metadata,
        'projectKey=isolated\nserverUrl=https://sonarcloud.io\nceTaskId=analysis-task\n',
      );
      return {
        exitCode: 1,
        error: null,
        stdout: '',
        stderr: '',
        durationMs: 1,
        timedOut: false,
        outputTruncated: false,
      };
    });
    await expect(
      submitWardenScan(
        directory,
        revision,
        { ...config, project: 'Krishna18113_zombie-night' },
        run,
      ),
    ).rejects.toThrow('dedicated');
    const task = {
      project: 'isolated',
      host: 'https://sonarcloud.io',
      task: 'analysis-task',
    };
    expect(await submitWardenScan(directory, revision, config, run)).toEqual(
      task,
    );
    expect(await submitWardenScan(directory, revision, config, run)).toEqual(
      task,
    );
    expect(run).toHaveBeenCalledExactlyOnceWith(
      config.scanner,
      expect.arrayContaining([
        '-Dsonar.sources=integrity',
        `-Dsonar.scm.revision=${revision}`,
        '-Dsonar.projectKey=isolated',
      ]),
      300_000,
      { cwd: directory },
    );
    await expect(
      submitWardenScan(
        directory,
        revision,
        { ...config, project: 'another' },
        run,
      ),
    ).rejects.toThrow('Unexpected Warden scan project');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
