import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export interface Execution {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  outputTruncated: boolean;
  error: string | null;
}

export function execute(
  file: string,
  args: string[],
  timeoutMs: number,
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<Execution> {
  const start = performance.now();
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      ...options,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let timedOut = false;
    let outputTruncated = false;
    let error: string | null = null;
    const out: Buffer[] = [],
      err: Buffer[] = [];
    function collect(chunks: Buffer[]) {
      let size = 0;
      return (chunk: Buffer) => {
        const data = chunk.subarray(0, Math.max(0, 1024 * 1024 - size));
        if (data.length < chunk.length) outputTruncated = true;
        if (data.length) chunks.push(data);
        size += data.length;
      };
    }
    child.stdout.on('data', collect(out));
    child.stderr.on('data', collect(err));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (cause) => {
      error = cause.message;
    });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolve({
        exitCode,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        durationMs: Math.round(performance.now() - start),
        timedOut,
        outputTruncated,
        error,
      });
    });
  });
}
