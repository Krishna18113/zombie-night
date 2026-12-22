import { afterEach, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  LiveMonitor,
  LiveMonitorPanel,
  readLiveExperiments,
  startLivePolling,
} from '../src/live-monitor.js';

const id = '71824188-87df-4ccf-8c10-910de52ff8a9';
const row: ComponentProps<typeof LiveMonitorPanel>['rows'][number] = {
  id,
  matrixFinishedAt: null,
  matrixHeartbeat: '2026-12-21T01:00:10.000Z',
  matrix: { planned: 2, completed: 1, failed: 0 },
  summary: {
    confirmed: 0,
    unresolved: 0,
    unfinished: 1,
    portability: 0,
    repairCandidates: 0,
    interruptions: 0,
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('renders waiting, heartbeat, complete, and stale evidence states without a backend', () => {
  expect(renderToStaticMarkup(createElement(LiveMonitor))).toContain(
    'Waiting for approved experiment evidence',
  );
  const render = (rows: (typeof row)[], offline: boolean) =>
    renderToStaticMarkup(createElement(LiveMonitorPanel, { rows, offline }));
  expect(render([row], false)).toContain('Last matrix heartbeat:');
  expect(
    render([{ ...row, matrixFinishedAt: '2026-12-21T01:00:10.000Z' }], false),
  ).toContain('Matrix complete');
  expect(render([row], true)).toContain('Any displayed values are stale');
  expect(render([{ ...row, matrixHeartbeat: null }], false)).toContain(
    'No matrix heartbeat recorded',
  );
  expect(render([], true)).not.toContain('Waiting for approved');
});

it('retains last good evidence across disconnects, recovers, and cancels scheduled polling', async () => {
  vi.useFakeTimers();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ids: [id] }))
    .mockResolvedValueOnce(Response.json(row))
    .mockRejectedValueOnce(new TypeError('disconnected'))
    .mockResolvedValueOnce(Response.json({ ids: [] }));
  vi.stubGlobal('fetch', fetch);
  const rows = vi.fn();
  const offline = vi.fn();
  const stop = startLivePolling(rows, offline);
  await vi.advanceTimersByTimeAsync(0);
  expect(rows).toHaveBeenLastCalledWith([row]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(offline).toHaveBeenLastCalledWith(true);
  expect(rows).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(rows).toHaveBeenLastCalledWith([]);
  expect(offline).toHaveBeenLastCalledWith(false);
  stop();
  await vi.advanceTimersByTimeAsync(10000);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('aborts in-flight requests during cleanup without publishing late results or errors', async () => {
  vi.useFakeTimers();
  let resolveResponse!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveResponse = resolve;
  });
  const fetch = vi.fn(() => pending);
  vi.stubGlobal('fetch', fetch);
  const rows = vi.fn();
  const offline = vi.fn();
  const stop = startLivePolling(rows, offline);
  stop();
  resolveResponse(Response.json({ ids: [] }));
  await vi.advanceTimersByTimeAsync(10000);
  expect(rows).not.toHaveBeenCalled();
  expect(offline).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    '/shift-monitor/experiments',
    expect.objectContaining({
      signal: expect.objectContaining({ aborted: true }),
    }),
  );
});

it('loads only listed UUIDs from the same origin, carries cancellation, and strips unexpected fields', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ids: [id] }))
    .mockResolvedValueOnce(
      Response.json({ ...row, privateLog: 'not displayable' }),
    );
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  await expect(readLiveExperiments(signal)).resolves.toEqual([row]);
  expect(fetch.mock.calls).toEqual([
    ['/shift-monitor/experiments', { signal, cache: 'no-store' }],
    [`/shift-monitor/experiments/${id}`, { signal, cache: 'no-store' }],
  ]);
});

it('rejects path-like IDs before requesting details and rejects mismatched records', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ids: ['../raw'] }));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  await expect(readLiveExperiments(signal)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch
    .mockResolvedValueOnce(Response.json({ ids: [id] }))
    .mockResolvedValueOnce(
      Response.json({ ...row, id: '44016295-781f-45f5-b2fa-acfabaaab773' }),
    );
  await expect(readLiveExperiments(signal)).rejects.toThrow(
    'different experiment',
  );
});

it('propagates HTTP and schema failures instead of treating them as empty evidence', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  await expect(readLiveExperiments(signal)).rejects.toThrow(
    'Monitor unavailable',
  );
  fetch
    .mockResolvedValueOnce(Response.json({ ids: [id] }))
    .mockResolvedValueOnce(
      Response.json({ ...row, matrix: { ...row.matrix, completed: -1 } }),
    );
  await expect(readLiveExperiments(signal)).rejects.toThrow();
});
