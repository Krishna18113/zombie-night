import { describe, expect, it } from 'vitest';
import {
  chronologicalEvents,
  elapsedMatrixTime,
  longestVerifiedInterval,
  verifiedMatrixIntervals,
  type TimelineEvent,
} from '../src/timeline.js';

const hour = 60 * 60 * 1000;
const row = (
  time: string,
  event: string,
  source = 'matrix',
): TimelineEvent => ({
  timestamp: `2026-12-21T${time}`,
  event,
  source,
  detail: '',
});

describe('verified matrix intervals', () => {
  it('measures the primary matrix between recorded start and finish', () => {
    const events = [
      row('00:00:00Z', 'experiment_created'),
      row('01:00:00Z', 'experiment_started'),
      row('02:00:00Z', 'checkpoint'),
      row('03:00:00Z', 'worker_retry'),
      row('04:00:00Z', 'checkpoint'),
      row('05:00:00Z', 'experiment_finished'),
      row('07:00:00Z', 'report_generated', 'night-clerk'),
    ];
    expect(longestVerifiedInterval(events)).toBe(4 * hour);
    expect(verifiedMatrixIntervals(events)).toEqual([
      {
        startedAt: '2026-12-21T01:00:00Z',
        endedAt: '2026-12-21T05:00:00Z',
        durationMs: 4 * hour,
        endEvidence: 'experiment_finished',
      },
    ]);
  });

  it('keeps wall-clock elapsed separate from the longest single invocation', () => {
    const events = [
      row('00:00:00Z', 'experiment_started'),
      row('02:00:00Z', 'experiment_stopped'),
      row('05:00:00Z', 'experiment_restarting'),
      row('05:05:00Z', 'worker_recovered'),
      row('05:06:00Z', 'worker_recovered'),
      row('06:00:00Z', 'checkpoint'),
      row('08:00:00Z', 'experiment_finished'),
    ];
    expect(
      verifiedMatrixIntervals(events).map(({ durationMs }) => durationMs),
    ).toEqual([2 * hour, 3 * hour]);
    expect(longestVerifiedInterval(events)).toBe(3 * hour);
    expect(
      elapsedMatrixTime({
        startedAt: events[0]!.timestamp,
        matrixFinishedAt: events.at(-1)!.timestamp,
      }),
    ).toBe(8 * hour);
  });

  it('does not bridge a restart without a recorded stop', () => {
    const events = [
      row('00:00:00Z', 'experiment_started'),
      row('00:20:00Z', 'worker_committed'),
      row('02:00:00Z', 'experiment_restarting'),
      row('02:30:00Z', 'experiment_finished'),
    ];
    expect(
      verifiedMatrixIntervals(events).map(({ durationMs, endEvidence }) => [
        durationMs,
        endEvidence,
      ]),
    ).toEqual([
      [20 * 60 * 1000, 'last_observation'],
      [30 * 60 * 1000, 'experiment_finished'],
    ]);
  });

  it('excludes checkpoints and reused event IDs from other sources', () => {
    const events = [
      row('00:00:00Z', 'experiment_started'),
      row('01:00:00Z', 'checkpoint'),
      row('08:00:00Z', 'experiment_started', 'warden'),
      row('09:00:00Z', 'checkpoint', 'coroner'),
      row('16:00:00Z', 'experiment_finished', 'warden'),
      row('17:00:00Z', 'report_generated', 'night-clerk'),
    ];
    expect(longestVerifiedInterval(events)).toBe(hour);
  });

  it('treats recovery without a corresponding launch as a break, not as continued work', () => {
    const events = [
      row('00:00:00Z', 'experiment_started'),
      row('01:00:00Z', 'worker_committed'),
      row('03:00:00Z', 'worker_recovered'),
      row('04:00:00Z', 'experiment_finished'),
    ];
    expect(longestVerifiedInterval(events)).toBe(hour);
  });

  it('returns null without positive-duration evidence anchored to a launch', () => {
    expect(longestVerifiedInterval([])).toBeNull();
    expect(
      longestVerifiedInterval([
        row('00:00:00Z', 'experiment_created'),
        row('01:00:00Z', 'checkpoint'),
        row('07:00:00Z', 'experiment_finished'),
      ]),
    ).toBeNull();
    expect(
      longestVerifiedInterval([
        row('00:00:00Z', 'experiment_started'),
        row('00:00:00Z', 'checkpoint'),
      ]),
    ).toBeNull();
    expect(
      elapsedMatrixTime({ startedAt: null, matrixFinishedAt: null }),
    ).toBeNull();
  });

  it('sorts absolute instants without modifying input and preserves same-time receipt order', () => {
    const start = row('06:00:00+05:30', 'experiment_started');
    const checkpoint = row('00:30:00Z', 'checkpoint');
    const finish = row('01:30:00Z', 'experiment_finished');
    const events = [finish, start, checkpoint];
    expect(chronologicalEvents(events)).toEqual([start, checkpoint, finish]);
    expect(longestVerifiedInterval(events)).toBe(hour);
    expect(events).toEqual([finish, start, checkpoint]);
  });
});
