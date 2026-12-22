import type { Experiment } from './archive.js';

export type TimelineEvent = Experiment['events'][number];

type EndEvidence =
  'experiment_finished' | 'experiment_stopped' | 'last_observation';

export type VerifiedInterval = {
  startedAt: string;
  endedAt: string;
  durationMs: number;
  endEvidence: EndEvidence;
};

export function chronologicalEvents(events: readonly TimelineEvent[]) {
  // The stable sort preserves ledger order for receipts in the same millisecond.
  return [...events].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
  );
}

export function isMatrixEvent(event: TimelineEvent) {
  return event.source.toLowerCase() === 'matrix';
}

const matrixActivity = new Set([
  'checkpoint',
  'worker_started',
  'worker_retry',
  'worker_committed',
]);

/**
 * Only the primary matrix ledger can establish a continuous interval. A start
 * or restart opens an invocation, and an observed stop or finish closes it.
 * A restart without a stop (e.g. a hard kill) closes the earlier invocation at
 * its last observed activity, never at the later restart. Checkpoints are
 * activity, not launches. Later investigation/report receipts do not extend it.
 */
export function verifiedMatrixIntervals(
  events: readonly TimelineEvent[],
): VerifiedInterval[] {
  const intervals: VerifiedInterval[] = [];
  let active:
    { startedAt: string; lastSeen: string; recovering: boolean } | undefined;
  function close(endedAt: string, endEvidence: EndEvidence) {
    if (!active) return;
    const durationMs = Date.parse(endedAt) - Date.parse(active.startedAt);
    if (durationMs > 0)
      intervals.push({
        startedAt: active.startedAt,
        endedAt,
        durationMs,
        endEvidence,
      });
    active = undefined;
  }

  for (const row of chronologicalEvents(events.filter(isMatrixEvent))) {
    const { event, timestamp } = row;
    if (event === 'experiment_started' || event === 'experiment_restarting') {
      if (active) close(active.lastSeen, 'last_observation');
      active = {
        startedAt: timestamp,
        lastSeen: timestamp,
        recovering: event === 'experiment_restarting',
      };
    } else if (
      event === 'experiment_stopped' ||
      event === 'experiment_finished'
    ) {
      close(timestamp, event);
    } else if (active && matrixActivity.has(event)) {
      active.lastSeen = timestamp;
      active.recovering = false;
    } else if (
      active &&
      (event === 'worker_recovered' || event === 'worker_interrupted')
    ) {
      // A cleanup receipt during restart startup belongs to the new invocation.
      // Elsewhere it exposes a continuity break without a matching launch.
      if (active.recovering) active.lastSeen = timestamp;
      else close(active.lastSeen, 'last_observation');
    }
  }
  if (active) close(active.lastSeen, 'last_observation');
  return intervals;
}

/** Duration in milliseconds, or null when no positive span is evidenced. */
export function longestVerifiedInterval(
  events: Experiment['events'],
): number | null {
  return verifiedMatrixIntervals(events).reduce<number | null>(
    (longest, interval) => Math.max(longest ?? 0, interval.durationMs),
    null,
  );
}

export function elapsedMatrixTime({
  startedAt,
  matrixFinishedAt,
}: Pick<Experiment, 'startedAt' | 'matrixFinishedAt'>): number | null {
  if (!startedAt || !matrixFinishedAt) return null;
  const durationMs = Date.parse(matrixFinishedAt) - Date.parse(startedAt);
  return Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}

export function formatDuration(durationMs: number | null) {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0)
    return 'Not recorded';
  if (durationMs > 0 && durationMs < 1000) return '<1s';
  const seconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [
    hours ? `${hours}h` : '',
    minutes ? `${minutes}m` : '',
    `${seconds % 60}s`,
  ]
    .filter(Boolean)
    .join(' ');
}
