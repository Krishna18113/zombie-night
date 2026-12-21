import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import type { AgentWorkflowCheckpoint } from '@future-agi/omega-core/workflow';
import { z } from 'zod';
import {
  cellSchema,
  configSchema,
  resultSchema,
  type Result,
} from '../../schemas/src/index.js';

export const planSchema = z.object({
  version: z.literal(1),
  runId: z.uuid(),
  config: configSchema,
  target: z.string(),
  image: z.string(),
  packageName: z.string().nullable(),
  workers: z.number().int().min(1).max(4),
  digest: z.string(),
  executionMode: z.enum(['docker', 'custom_executor']).optional(),
  cells: z
    .array(cellSchema)
    .min(2)
    .max(1191)
    .refine(
      (cells) => new Set(cells.map(({ id }) => id)).size === cells.length,
    ),
  startedAt: z.iso.datetime(),
});
export type Plan = z.infer<typeof planSchema>;
type Detail = Record<string, string | number | boolean | string[]>;

export class State {
  readonly db: DatabaseSync;

  constructor(dir: string) {
    this.db = new DatabaseSync(join(dir, 'state.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS values_store (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS results (cell TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS attempts (cell TEXT NOT NULL, number INTEGER NOT NULL, container TEXT NOT NULL,
        state TEXT NOT NULL, retry_at INTEGER, PRIMARY KEY(cell, number));
      CREATE UNIQUE INDEX IF NOT EXISTS active_cell ON attempts(cell) WHERE state = 'running';
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, value TEXT NOT NULL);`);
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  get(key: string): unknown {
    const row = this.db
      .prepare('SELECT value FROM values_store WHERE key = ?')
      .get(key);
    return row ? JSON.parse(String(row.value)) : undefined;
  }

  set(key: string, value: unknown) {
    this.db
      .prepare(
        'INSERT INTO values_store VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, JSON.stringify(value));
  }

  event(event: string, detail: Detail = {}) {
    this.db.prepare('INSERT INTO events(value) VALUES (?)').run(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        event,
        ...detail,
      }),
    );
  }

  checkpoint(value: AgentWorkflowCheckpoint) {
    this.transaction(() => {
      this.set('checkpoint', value);
      this.event('checkpoint', {
        phase: value.phase,
        next: [...value.nextNodeIds],
      });
    });
  }

  result(id: string): Result | undefined {
    const row = this.db
      .prepare('SELECT value FROM results WHERE cell = ?')
      .get(id);
    return row ? resultSchema.parse(JSON.parse(String(row.value))) : undefined;
  }

  claim(cell: string, container: string) {
    return this.transaction(() => {
      if (this.result(cell)) return undefined;
      const row = this.db
        .prepare(
          'SELECT coalesce(max(number), 0) AS n FROM attempts WHERE cell = ?',
        )
        .get(cell);
      const attempt = Number(row?.n) + 1;
      this.db
        .prepare("INSERT INTO attempts VALUES (?, ?, ?, 'running', NULL)")
        .run(cell, attempt, container);
      this.event('worker_started', { cell, attempt, container });
      return attempt;
    });
  }

  active() {
    return this.db
      .prepare(
        "SELECT cell, number, container FROM attempts WHERE state = 'running' ORDER BY cell",
      )
      .all()
      .map((row) => ({
        cell: String(row.cell),
        attempt: Number(row.number),
        container: String(row.container),
      }));
  }

  history(cell: string) {
    const row = this.db
      .prepare(
        "SELECT count(*) AS retries, max(retry_at) AS retry_at FROM attempts WHERE cell = ? AND state = 'retry'",
      )
      .get(cell);
    return { retries: Number(row?.retries), retryAt: Number(row?.retry_at) };
  }

  settle(
    cell: string,
    attempt: number,
    status: 'retry' | 'interrupted' | 'committed',
    result?: Result,
    retryAt?: number,
  ) {
    this.transaction(() => {
      const updated = this.db
        .prepare(
          "UPDATE attempts SET state = ?, retry_at = ? WHERE cell = ? AND number = ? AND state = 'running'",
        )
        .run(status, retryAt ?? null, cell, attempt);
      if (updated.changes !== 1)
        throw new Error('Cell claim is no longer owned');
      if (status === 'committed') {
        const value = resultSchema.parse(result);
        if (value.cell.id !== cell)
          throw new Error('Cell result identity mismatch');
        this.db
          .prepare('INSERT INTO results VALUES (?, ?)')
          .run(cell, JSON.stringify(value));
      }
      this.event(
        status === 'interrupted'
          ? 'worker_recovered'
          : status === 'retry'
            ? 'worker_retry'
            : 'worker_committed',
        {
          cell,
          attempt,
          ...(result ? { status: result.status } : {}),
          ...(retryAt ? { retryAt } : {}),
        },
      );
    });
  }

  jsonl(runId: string) {
    return (
      this.db
        .prepare('SELECT seq, value FROM events ORDER BY seq')
        .all()
        .map(({ seq, value }) =>
          JSON.stringify({ seq, runId, ...JSON.parse(String(value)) }),
        )
        .join('\n') + '\n'
    );
  }
}

// Separate database: holding the write lock does not block result/checkpoint commits.
// SQLite releases this OS-backed lock when the owning process dies.
export function lockRun(dir: string) {
  const db = new DatabaseSync(join(dir, 'owner.sqlite'));
  try {
    db.exec('BEGIN IMMEDIATE');
    return () => db.close();
  } catch (error) {
    db.close();
    throw error;
  }
}
