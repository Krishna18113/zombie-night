import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { archiveSchema, defaultExperiment } from '../src/archive.js';
import { Mission } from '../src/mission.js';
import { Workspace } from '../src/main.js';
import { Morgue, Slab } from '../src/investigations.js';
import { MorningReport, NightLog, Workshop } from '../src/aftercare.js';

const bundled = () =>
  archiveSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../public/evidence/archive.json', import.meta.url),
        'utf8',
      ),
    ),
  );

it('opens the archived overnight run and retains navigation without a live service', () => {
  const archive = bundled();
  const render = (route: string) =>
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: [route] },
        createElement(Workspace, { archive }),
      ),
    );
  const mission = render('/');
  expect(mission).toContain('Archived');
  expect(mission).toContain('Shift completed successfully');
  expect(mission).toContain('7h 28m 22s');
  expect(mission).toContain('7h 10m 34s');
  expect(mission).toContain(
    'value="4702f3a7-ec55-4479-bd54-c18f112f893b" selected',
  );
  expect(mission).toContain('aria-label="Main navigation"');
  expect(mission).not.toContain('Local live monitoring');
  expect(render('/slab')).toContain('841');
  expect(render('/morgue')).toContain('Investigation budget reached');
  expect(render('/workshop')).toContain('no repairs were authorized');
  expect(render('/night-log')).toContain('successful process completion');
  expect(render('/morning-report')).toContain('Uninvestigated fingerprints');
  expect(render('/not-an-operation')).toContain('Return to Mission Control');
});

it('chooses the newest proven launcher completion and retains the legacy default for old archives', () => {
  const archive = bundled();
  const [original, previous, fixture, latest] = archive.experiments;
  expect(
    defaultExperiment({
      ...archive,
      experiments: [original!, previous!, fixture!],
    }),
  ).toBe(previous);
  const newer = {
    ...latest!,
    id: original!.id,
    execution: { ...latest!.execution!, finishedAt: '2026-12-24T00:00:00Z' },
  };
  expect(
    defaultExperiment({ ...archive, experiments: [latest!, previous!, newer] }),
  ).toBe(newer);
  expect(defaultExperiment({ ...archive, experiments: [newer, latest!] })).toBe(
    newer,
  );
});

it('preserves the pinned overnight matrix, fingerprints, families and every affected cell', () => {
  const run = bundled().experiments.find(
    ({ id }) => id === '34df4ada-6957-4ae4-a132-ec26c1b776d2',
  )!;
  expect(run.cells).toHaveLength(1051);
  const probes = run.cells.filter(({ id }) => id !== 'baseline');
  expect(new Set(probes.map(({ timezone }) => timezone)).size).toBe(35);
  expect(new Set(probes.map(({ locale }) => locale)).size).toBe(30);
  expect(
    new Set(probes.map(({ timezone, locale }) => `${timezone}/${locale}`)).size,
  ).toBe(1050);
  expect(run.cells.filter(({ status }) => status === 'passed')).toHaveLength(
    36,
  );
  const failures = new Set(
    run.cells
      .filter(({ status }) => status === 'assertion_failure')
      .map(({ id }) => id),
  );
  expect(failures.size).toBe(1015);
  expect(run.analysis).toMatchObject({
    assertionFingerprints: 2111,
    committedCoronerFindings: 172,
  });
  expect(run.families).toHaveLength(1165);
  expect(
    run.families.filter(
      ({ category }) => category === 'Test portability issue',
    ),
  ).toHaveLength(36);
  expect(
    run.families.filter(({ category }) => category === 'Unresolved finding'),
  ).toHaveLength(1129);
  expect(
    run.families.filter(
      ({ category }) => category === 'Verified application defect',
    ),
  ).toHaveLength(0);
  const linked = new Set<string>();
  const fingerprints = new Set<string>();
  for (const family of run.families) {
    expect(family.representatives.length).toBeGreaterThan(0);
    const memberCells = new Set(
      family.variants.flatMap(({ cellIds, fingerprint }) => {
        fingerprints.add(fingerprint);
        return cellIds;
      }),
    );
    expect(memberCells).toEqual(new Set(family.affectedCellIds));
    memberCells.forEach((cell) => linked.add(cell));
  }
  expect(linked).toEqual(failures);
  expect(fingerprints.size).toBe(2111);
  expect(run.repairs).toHaveLength(0);
});

it('validates archive identity and avoids exposing raw execution fields', () => {
  const archive = bundled();
  const fixture = archive.experiments.find(({ kind }) => kind === 'fixture')!;
  const repair = fixture.repairs[0]!;
  expect(repair.status).toBe('NEEDS_REVIEW');
  expect(repair.sonar).toBeNull();
  expect(repair.before?.status).toBe('assertion_failure');
  expect(repair.after?.status).toBe('passed');
  expect(repair.diff).toContain('diff --git');
  const contents = readFileSync(
    new URL('../public/evidence/archive.json', import.meta.url),
    'utf8',
  );
  expect(contents).not.toMatch(/"(?:stdout|stderr|token|credentials)"\s*:/i);
  expect(archiveSchema.safeParse({ ...archive, version: 999 }).success).toBe(
    false,
  );
  expect(
    archiveSchema.safeParse({ ...archive, experiments: [fixture, fixture] })
      .success,
  ).toBe(false);
});

it.each([Mission, Slab, Morgue, Workshop, NightLog, MorningReport])(
  'renders %s offline from evidence',
  (Page) => {
    const experiment = bundled().experiments[0]!;
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        undefined,
        createElement(Page, { experiment }),
      ),
    );
    expect(html).toContain('<h1');
    expect(html.length).toBeGreaterThan(100);
  },
);
