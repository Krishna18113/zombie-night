import { useEffect, useState } from 'react';
import { z } from 'zod';

const count = z.number().int().nonnegative();
const list = z.object({ ids: z.array(z.uuid()).max(16) });
const detail = z.object({
  id: z.uuid(),
  matrixFinishedAt: z.iso.datetime().nullable(),
  matrixHeartbeat: z.iso.datetime().nullable(),
  matrix: z.object({ planned: count, completed: count, failed: count }),
  summary: z.object({
    confirmed: count,
    unresolved: count,
    unfinished: count,
    portability: count,
    repairCandidates: count,
    interruptions: count,
  }),
});

async function read(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`/shift-monitor/experiments${path}`, {
    signal,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Monitor unavailable');
  return response.json() as Promise<unknown>;
}

export function LiveMonitor() {
  const [rows, setRows] = useState<z.infer<typeof detail>[]>([]);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const signal = AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(4000),
        ]);
        const { ids } = list.parse(await read('', signal));
        const next = [];
        for (const id of ids)
          next.push(detail.parse(await read(`/${id}`, signal)));
        if (controller.signal.aborted) return;
        setRows(next);
        setOffline(false);
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      }
      if (!controller.signal.aborted)
        timer = setTimeout(() => void poll(), 5000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  return (
    <section className="panel" aria-label="Local live monitoring">
      <h2>Local live monitoring</h2>
      <p className="muted">
        Read-only matrix and investigation evidence. Archive views below are
        unchanged.
      </p>
      {offline && (
        <p role="status">
          Monitor unavailable. Any displayed values are stale.
        </p>
      )}
      {!offline && !rows.length && (
        <p role="status">Waiting for approved experiment evidence.</p>
      )}
      {rows.map((row) => (
        <article key={row.id}>
          <h3 className="mono">{row.id}</h3>
          <p>
            {row.matrix.completed} / {row.matrix.planned} cells committed ·{' '}
            {row.matrix.failed} failed
          </p>
          <p>
            {row.matrixFinishedAt
              ? 'Matrix complete'
              : row.matrixHeartbeat
                ? 'Last matrix heartbeat: '
                : 'No matrix heartbeat recorded'}
            {!row.matrixFinishedAt && row.matrixHeartbeat && (
              <time dateTime={row.matrixHeartbeat}>{row.matrixHeartbeat}</time>
            )}
          </p>
          <p>
            {row.summary.confirmed} confirmed reproductions ·{' '}
            {row.summary.portability} portability families ·{' '}
            {row.summary.unresolved} unresolved · {row.summary.unfinished}{' '}
            unfinished · {row.summary.repairCandidates} repair records ·{' '}
            {row.summary.interruptions} recovery or interruption events
          </p>
        </article>
      ))}
    </section>
  );
}
