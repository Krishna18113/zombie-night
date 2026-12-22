import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import {
  projectEvents,
  snapshots,
  validateLinks,
} from '../scripts/export-archive.mjs';

const evidence = (name) =>
  readFile(new URL(`../public/evidence/${name}`, import.meta.url), 'utf8');
const { experiments } = JSON.parse(await evidence('archive.json'));
const event = (seq, name, facts = {}) => ({
  seq,
  event: name,
  timestamp: new Date(Date.UTC(2026, 0, 1) + seq * 1000).toISOString(),
  ...facts,
});

it('separates external recovery, durable checkpoints, and report receipts', () => {
  const run = { id: experiments[1].id };
  const primary = {
    cells: [{ id: 'baseline' }],
    rows: [
      event(1, 'experiment_created'),
      event(2, 'experiment_started'),
      event(3, 'checkpoint'),
      event(4, 'worker_committed'),
      event(5, 'experiment_stopped'),
      event(6, 'experiment_restarting', {
        committed: ['baseline'],
        active: [],
      }),
      event(7, 'worker_recovered'),
      event(8, 'worker_interrupted'),
      event(9, 'worker_retry'),
      event(10, 'experiment_finished'),
      event(11, 'checkpoint', { phase: 'finished' }),
    ],
  };
  const commits = [
    event(370, 'finding_committed'),
    event(500, 'finding_committed'),
  ];
  const rows = [
    event(300, 'checkpoint'),
    commits[0],
    event(379, 'checkpoint'),
    event(380, 'reproduction_started'),
    commits[1],
    event(1033, 'checkpoint'),
    event(1035, 'reproduction_committed'),
    event(1036, 'reproduction_started'),
  ];
  const reports = {
    rows: [
      event(600, 'checkpoint', { phase: 'finished' }),
      event(1040, 'checkpoint', { phase: 'finished' }),
    ],
    reportedAt: event(1041, '').timestamp,
  };
  const results = projectEvents(run, primary, { rows, commits }, reports, null);
  expect(
    results
      .filter(
        ({ event }) =>
          event.endsWith('restarting') || event.endsWith('restarted'),
      )
      .map(({ source }) => source),
  ).toEqual(['Matrix', 'Coroner']);
  expect(
    results
      .filter(({ event }) => event === 'checkpoint')
      .every(({ detail }) => detail.includes('not a restart')),
  ).toBe(true);
  expect(results.at(-1)).toMatchObject({
    source: 'Night Clerk',
    event: 'report_recorded',
  });
  expect(() =>
    projectEvents(
      run,
      primary,
      { rows: rows.filter(({ seq }) => seq !== 1035), commits },
      reports,
      null,
    ),
  ).toThrow('milestone is missing');
});

it('does not project a candidate awaiting a Sonar gate as accepted', () => {
  const run = { id: experiments[2].id };
  const fixture = {
    necromancer: [
      event(1, 'regression_committed', { side: 'before' }),
      event(2, 'regression_committed', { side: 'after' }),
      event(3, 'repair_attempt_committed'),
    ],
    warden: [event(4, 'VERIFYING'), event(5, 'NEEDS_REVIEW')],
  };
  const project = () =>
    projectEvents(
      run,
      { rows: [], cells: [] },
      { rows: [], commits: [] },
      null,
      fixture,
    );
  expect(project().map(({ event }) => event)).toEqual([
    'regression_committed',
    'regression_committed',
    'repair_attempt_committed',
    'VERIFYING',
    'NEEDS_REVIEW',
  ]);
  expect(project().at(-1).detail).toContain('No completed Sonar gate');
  fixture.necromancer[0].side = 'invalid';
  expect(project).toThrow('regression side');
});

it.each(experiments.map((experiment) => [experiment.label, experiment]))(
  'renders the preserved %s reports byte for byte',
  async (_, experiment) => {
    validateLinks(experiment.cells, experiment.families);
    const json = experiment.reports.find(({ format }) => format === 'JSON');
    const published = JSON.parse(await evidence(json.file));
    const files = snapshots({
      experiment,
      confirmedCoronerFindings: published.analysis.confirmedCoronerFindings,
      verification: published.repairs[0]?.matrix ?? null,
    });
    for (const [name, text] of files) expect(text).toBe(await evidence(name));
    const html = files.find(([name]) => name.endsWith('.html'))[1];
    expect(html).toContain(
      "default-src 'none'; style-src 'self'; base-uri 'none'",
    );
    expect(html).toContain('href="report.css"');
    expect(html).not.toContain('unsafe-inline');
  },
);

it('escapes untrusted labels and rejects invalid family references', () => {
  const experiment = experiments.at(-1);
  const [, html] = snapshots({
    experiment: { ...experiment, label: '<script>"&</script>', repairs: [] },
    confirmedCoronerFindings: 1,
    verification: null,
  }).find(([name]) => name.endsWith('.html'));
  expect(html).toContain('&lt;script&gt;&quot;&amp;&lt;/script&gt;');
  expect(html).not.toContain('<script>');
  const family = experiment.families[0];
  expect(() => validateLinks(experiment.cells, [family, family])).toThrow(
    'Duplicate family IDs',
  );
  expect(() =>
    validateLinks(experiment.cells, [
      { ...family, affectedCellIds: ['unrecorded'] },
    ]),
  ).toThrow('unknown or passing cell');
  expect(() =>
    validateLinks(experiment.cells, [{ ...family, locales: [] }]),
  ).toThrow('environment groups');
  expect(() => validateLinks(experiment.cells, [])).toThrow(
    'do not cover every archived failing matrix cell',
  );
});
