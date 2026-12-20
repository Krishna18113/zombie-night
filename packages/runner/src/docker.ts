import { randomUUID } from 'node:crypto';
import type { Cell, Config } from '../../schemas/src/index.js';
import { probePrefix } from './environment.js';
import { execute, type Execution } from './process.js';

const launcher = `
const { cpSync, mkdirSync, existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const [expectedZone, expectedLocale, command, ...args] = process.argv.slice(1);
const { timeZone: timezone, locale } = new Intl.DateTimeFormat().resolvedOptions();
console.log(${JSON.stringify(probePrefix)} + JSON.stringify({ timezone, locale }));
const canonical = (timeZone) => new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
if (canonical(expectedZone) !== canonical(timezone) || locale !== expectedLocale) process.exit(1);
try {
  mkdirSync('/work/project');
  cpSync('/input', '/work/project', { recursive: true });
  if (existsSync('/opt/target-deps/node_modules')) {
    cpSync('/opt/target-deps/node_modules', '/work/project/node_modules', { recursive: true, verbatimSymlinks: true });
  }
  const child = spawnSync(command, args, { cwd: '/work/project', stdio: 'inherit', shell: false });
  if (child.error || child.signal) throw new Error(child.error?.message ?? child.signal);
  process.exitCode = child.status;
} catch (error) {
  console.error('GRAVEYARD_EXEC_ERROR ' + error.message);
  process.exitCode = 1;
}
`;

export interface Executor {
  prepare(image: string): Promise<string>;
  run(
    image: string,
    snapshot: string,
    cell: Cell,
    config: Config,
  ): Promise<Execution>;
}

export class DockerExecutor implements Executor {
  async prepare(image: string): Promise<string> {
    const result = await execute(
      'docker',
      ['image', 'inspect', '--format', '{{.Id}} {{.Os}}', image],
      15_000,
    );
    const match = /^(sha256:[a-f0-9]{64}) linux$/.exec(result.stdout.trim());
    if (result.exitCode !== 0 || !match?.[1])
      throw new Error(
        `A local Linux Docker image is required: ${result.error ?? (result.stderr.trim() || image)}`,
      );
    return match[1];
  }

  async run(
    image: string,
    snapshot: string,
    cell: Cell,
    config: Config,
    durableName?: string,
  ): Promise<Execution> {
    if (/[",\r\n]/.test(snapshot))
      throw new Error('Docker snapshot path contains unsupported characters');
    const name = durableName ?? `graveyard-${randomUUID()}`;
    const lang = `${cell.locale.replace('-', '_')}.UTF-8`;
    const args = [
      durableName ? 'create' : 'run',
      '--pull=never',
      '--name',
      name,
      ...(durableName ? [] : ['--rm']),
      '--network=none',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--pids-limit=256',
      '--memory=2g',
      '--cpus=2',
      '--user=1000:1000',
      '--tmpfs=/work:rw,exec,nosuid,nodev,size=1g,mode=1777',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=256m,mode=1777',
      '--mount',
      `type=bind,source=${snapshot},target=/input,readonly`,
      '--env',
      `TZ=${cell.timezone}`,
      '--env',
      `LANG=${lang}`,
      '--env',
      `LC_ALL=${lang}`,
      '--env',
      'HOME=/tmp',
      '--entrypoint=node',
      image,
      '-e',
      launcher,
      '--',
      cell.timezone,
      cell.locale,
      ...config.command,
    ];
    if (durableName) {
      const created = await execute('docker', args, 15_000);
      try {
        if (created.exitCode !== 0) return created;
        const id = created.stdout.trim();
        if (!/^[a-f0-9]{64}$/.test(id))
          throw new Error('Docker did not return a container ID');
        return await execute(
          'docker',
          ['start', '--attach', id],
          config.timeoutMs,
        );
      } finally {
        await this.removeContainer(name);
      }
    }
    const result = await execute('docker', args, config.timeoutMs);
    if (result.timedOut || result.exitCode === null)
      await this.removeContainer(name);
    return result;
  }

  async removeContainer(name: string) {
    const cleanup = await execute(
      'docker',
      ['container', 'rm', '-f', name],
      15_000,
    );
    if (
      cleanup.exitCode !== 0 &&
      !cleanup.stderr.includes('No such container')
    ) {
      throw new Error(
        `Container cleanup could not be confirmed for ${name}: ${cleanup.error ?? cleanup.stderr.trim()}`,
      );
    }
  }
}
