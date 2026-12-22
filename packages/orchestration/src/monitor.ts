import { lstat, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { z } from 'zod';
import { collectShift } from './night-clerk.js';

const runId = z.uuid();
const resource = z.enum([
  'matrix',
  'families',
  'repairs',
  'verification',
  'events',
]);
const route = z.tuple([z.literal('experiments'), runId]);

// Only the local operator can add paths. HTTP input never becomes a path.
export async function createMonitor(paths: string[]) {
  const approved = new Map<string, string>();
  for (const input of z.array(z.string().min(1)).min(1).max(16).parse(paths)) {
    const dir = await realpath(input);
    if (!(await lstat(join(dir, 'state.sqlite'))).isFile())
      throw new Error('Monitor requires a regular experiment ledger');
    const { runId: id } = await collectShift(dir);
    if (approved.has(id)) throw new Error('Duplicate monitor experiment');
    approved.set(id, dir);
  }

  return createServer(
    { requestTimeout: 5_000, headersTimeout: 5_000, maxHeaderSize: 4096 },
    async (request, response) => {
      const send = (code: number, body: unknown) => {
        response.writeHead(code, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(JSON.stringify(body));
      };
      if (
        !/^127\.0\.0\.1(?::\d+)?$/.test(request.headers.host ?? '') ||
        request.headers.origin
      )
        return send(403, { error: 'Local clients only' });
      if (request.method !== 'GET')
        return send(405, { error: 'Read-only monitor' });
      const url = request.url ?? '';
      if (url === '/experiments')
        return send(200, { ids: [...approved.keys()] });
      const parts = url.split('/');
      const [, prefix, id, section] = parts;
      if (
        parts[0] !== '' ||
        parts.length > 4 ||
        !route.safeParse([prefix, id]).success ||
        (section !== undefined && !resource.safeParse(section).success)
      )
        return send(404, { error: 'Not found' });
      const dir = approved.get(id!);
      if (!dir) return send(404, { error: 'Not found' });
      try {
        const evidence = await collectShift(dir);
        if (evidence.runId !== id)
          return send(503, { error: 'Experiment unavailable' });
        const { cells, ...counts } = evidence.environments;
        switch (section) {
          case 'matrix':
            return send(
              200,
              cells.map(({ result, ...cell }) => ({
                ...cell,
                status: result?.status ?? null,
                durationMs: result?.durationMs ?? null,
              })),
            );
          case 'families':
            return send(200, {
              portability: evidence.portabilityFamilies,
              unfinished: evidence.unfinishedInvestigations,
              findings: evidence.findings.map(
                ({ id, dependency, reproduction, affectedCellIds }) => ({
                  id,
                  dependency,
                  reproduction,
                  affectedCellIds,
                }),
              ),
            });
          case 'repairs':
            return send(
              200,
              evidence.repairs.map(({ id, findingId, attempts }) => ({
                id,
                findingId,
                attempts: attempts.length,
              })),
            );
          case 'verification':
            return send(
              200,
              evidence.repairs.map(({ id, verdicts }) => ({
                id,
                verdicts: verdicts.map(
                  ({ stage, status, revision, analysis }) => ({
                    stage,
                    status,
                    revision,
                    gate: analysis?.gate ?? null,
                  }),
                ),
              })),
            );
          case 'events':
            return send(
              200,
              evidence.recovery
                .slice(-100)
                .map(({ stage, event, timestamp }) => ({
                  stage,
                  event,
                  timestamp,
                })),
            );
          default:
            return send(200, {
              id,
              kind: evidence.kind,
              startedAt: evidence.startedAt,
              matrixFinishedAt: evidence.matrixFinishedAt,
              matrixHeartbeat: evidence.matrixHeartbeat,
              matrix: counts,
              summary: {
                confirmed: evidence.confirmedFindings,
                unresolved: evidence.unresolved.length,
                unfinished: evidence.unfinishedInvestigations?.length ?? 0,
                portability: evidence.portabilityFamilies?.length ?? 0,
                repairCandidates: evidence.repairs.length,
                interruptions: evidence.recovery.length,
              },
            });
        }
      } catch {
        return send(503, { error: 'Experiment unavailable' });
      }
    },
  );
}
