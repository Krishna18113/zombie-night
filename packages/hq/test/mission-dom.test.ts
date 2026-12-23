// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archiveSchema } from '../src/archive.js';
import { Mission } from '../src/mission.js';
import { Workspace } from '../src/main.js';

const archive = archiveSchema.parse(
  JSON.parse(readFileSync('packages/hq/public/evidence/archive.json', 'utf8')),
);
const fixture = archive.experiments[2]!;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(experiment = fixture) {
  await act(() =>
    root.render(
      createElement(MemoryRouter, null, createElement(Mission, { experiment })),
    ),
  );
}

async function choose(label: string, value: string) {
  const control = [...host.querySelectorAll('.matrix-controls label')]
    .find((node) => node.textContent?.startsWith(label))!
    .querySelector('select')!;
  await act(() => {
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('opens a direct hash route, changes every experiment and navigates all dashboard sections', async () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.replaceState(null, '', '#/workshop');
  try {
    await act(() =>
      root.render(
        createElement(HashRouter, null, createElement(Workspace, { archive })),
      ),
    );
    expect(host.querySelector('h1')?.textContent).toContain('The Workshop');
    expect(host.textContent).toContain('Read-only shift');
    const selector = host.querySelector<HTMLSelectElement>('#experiment')!;
    expect(selector.value).toBe(archive.experiments.at(-1)?.id);
    for (const experiment of archive.experiments) {
      await act(() => {
        selector.value = experiment.id;
        selector.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(selector.value).toBe(experiment.id);
      expect(host.textContent).toContain(
        experiment.kind === 'fixture'
          ? 'Candidate patch'
          : 'No repair candidate recorded',
      );
    }
    const pages = [
      'Mission Control',
      'Slab',
      'Morgue',
      'The Workshop',
      'Night Log',
      'Morning Report',
    ];
    const links = host.querySelectorAll<HTMLAnchorElement>('nav a');
    for (const [index, link] of links.entries()) {
      await act(() => link.click());
      expect(host.querySelector('h1')?.textContent).toContain(pages[index]);
      expect(window.location.hash).toBe(link.hash);
    }
  } finally {
    await act(() => root.render(null));
    window.history.replaceState(null, '', '/');
    scroll.mockRestore();
  }
});

it.each([3, 4])(
  'shows read-only lifecycle and opens the verified archive evidence from crew card %i',
  async (index) => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      await act(() =>
        root.render(
          createElement(
            MemoryRouter,
            null,
            createElement(Workspace, { archive }),
          ),
        ),
      );
      const crew = [...host.querySelectorAll('.crew-list li')];
      expect(
        crew.map((card) => card.querySelector('.crew-state')?.textContent),
      ).toEqual([
        'Experiment initialized',
        '841/841 cells completed',
        '16 confirmed findings',
        'Standby, read-only shift',
        'Standby, no repair submitted',
        'Morning Report generated',
      ]);
      expect(
        crew
          .slice(3, 5)
          .every((card) => !card.querySelector('.crew-state.recorded')),
      ).toBe(true);
      expect(host.querySelector('.crew-note')?.textContent).toContain(
        'intentionally do not authorize source modifications',
      );
      expect(crew[3]?.textContent).toContain('Repair capability demonstrated');
      expect(crew[4]?.textContent).toContain(
        'Independent verification capability demonstrated',
      );
      await act(() => crew[index]!.querySelector('a')!.click());
      expect(host.querySelector<HTMLSelectElement>('#experiment')?.value).toBe(
        fixture.id,
      );
      expect(host.querySelector('h1')?.textContent).toContain('The Workshop');
      expect(host.textContent).toContain('NEEDS_REVIEW');
      expect(host.textContent).toContain('No revision-bound gate recorded.');
    } finally {
      await act(() => root.render(null));
      scroll.mockRestore();
    }
  },
);

it('does not claim capabilities without the corresponding archived evidence', async () => {
  const experiment = archive.experiments.at(-1)!;
  const withoutWarden = { ...fixture, events: [] };
  const render = (candidate: typeof fixture) =>
    act(() =>
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(Mission, {
            experiment,
            archive: { ...archive, experiments: [experiment, candidate] },
          }),
        ),
      ),
    );
  await render(withoutWarden);
  expect(host.querySelectorAll('.crew-list a')).toHaveLength(1);
  expect(
    host.querySelector('.crew-list a')?.parentElement?.textContent,
  ).toContain('Repair capability');
  expect(host.querySelector('.crew-list')?.textContent).not.toContain(
    'Independent verification capability',
  );
  await render({ ...withoutWarden, repairs: [] });
  expect(host.querySelectorAll('.crew-list a')).toHaveLength(0);
});

function HistoryControls() {
  const navigate = useNavigate();
  return createElement(
    'div',
    null,
    ...[-1, 1].map((delta) =>
      createElement(
        'button',
        {
          key: delta,
          'data-history': delta,
          onClick: () => void navigate(delta),
        },
        String(delta),
      ),
    ),
  );
}

it('preserves reviewer selection and route on return and history navigation', async () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const prior = archive.experiments[1]!;
  const selected = () =>
    host.querySelector<HTMLSelectElement>('#experiment')?.value;
  const click = async (selector: string) =>
    act(() => host.querySelector<HTMLElement>(selector)!.click());
  try {
    await act(() =>
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: [`/?experiment=${prior.id}`] },
          createElement(Workspace, { archive }),
          createElement(HistoryControls),
        ),
      ),
    );
    expect(selected()).toBe(prior.id);
    expect(host.textContent).toContain('Six-hour elapsed thresholdNot met');
    expect(host.textContent).toContain(
      'Stop, restart or recovery receipts present',
    );
    // Start on Mission Control for a historical run, then choose the fixture using the existing selector.
    await act(() => {
      const select = host.querySelector<HTMLSelectElement>('#experiment')!;
      select.value = fixture.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).toContain('Back to previous experiment');
    await click('nav a[href^="/workshop"]');
    expect(host.textContent).toContain('Previously failing cells passed');
    await click('.reviewer-banner a');
    expect(selected()).toBe(prior.id);
    expect(host.querySelector('h1')?.textContent).toContain('Mission Control');
    await click('[data-history="-1"]');
    expect(selected()).toBe(fixture.id);
    expect(host.querySelector('h1')?.textContent).toContain('The Workshop');
    await click('[data-history="1"]');
    expect(selected()).toBe(prior.id);
    expect(host.querySelector('h1')?.textContent).toContain('Mission Control');
  } finally {
    scroll.mockRestore();
  }
});

it('returns a direct fixture link to the overnight default and exposes reviewer exploration links', async () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    await act(() =>
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: [`/workshop?experiment=${fixture.id}`] },
          createElement(Workspace, { archive }),
        ),
      ),
    );
    expect(host.textContent).toContain(
      'These 21 cells belong to a separate fixture',
    );
    await act(() =>
      host.querySelector<HTMLAnchorElement>('.reviewer-banner a')!.click(),
    );
    expect(host.querySelector<HTMLSelectElement>('#experiment')?.value).toBe(
      archive.experiments.at(-1)?.id,
    );
    const clock = [...host.querySelectorAll('dl')].find((item) =>
      item.textContent?.includes('Six-hour elapsed threshold'),
    );
    for (const datum of ['7h 28m 22s', '7h 10m 34s', 'Met', 'None', '2,529'])
      expect(clock?.textContent).toContain(datum);
    const links = [
      ...host.querySelectorAll<HTMLAnchorElement>(
        '[aria-label="Explore the evidence"] a',
      ),
    ];
    expect(links.map((link) => link.pathname)).toEqual([
      '/slab',
      '/morgue',
      '/workshop',
      '/night-log',
      '/morning-report',
    ]);
    await act(() => links[2]!.click());
    expect(host.querySelector<HTMLSelectElement>('#experiment')?.value).toBe(
      fixture.id,
    );
    expect(host.textContent).toContain('NEEDS_REVIEW');
  } finally {
    scroll.mockRestore();
  }
});

it('renders six distinct agent portraits and archived lifecycle statuses', async () => {
  await mount();
  const crew = [...host.querySelectorAll('.crew-list li')];
  expect(crew).toHaveLength(6);
  expect(
    crew.map((item) => item.querySelector('img')?.getAttribute('src')),
  ).toEqual([
    '/art/gravedigger.png',
    '/art/shift-worker.png',
    '/art/coroner.png',
    '/art/necromancer.png',
    '/art/warden.png',
    '/art/night-clerk.png',
  ]);
  expect(crew[0]?.textContent).toContain('Run initialized');
  expect(crew[3]?.textContent).toContain('1 candidate');
  expect(crew[5]?.textContent).toContain('Report available');
  expect(host.querySelector('.matrix-panel')?.textContent).toContain(
    '20 recorded probes across 5 timezones and 4 locales',
  );
});

it('inspects selected cells using the grid, keyboard, and selectors', async () => {
  await mount();
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('.matrix-cell')];
  expect(buttons).toHaveLength(20);
  expect(buttons[0]?.getAttribute('aria-pressed')).toBe('true');
  await act(() => buttons[1]!.click());
  expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('.matrix-inspector strong')?.textContent).toBe(
    'passed',
  );
  await act(() => {
    buttons[1]!.focus();
    buttons[1]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(buttons[5]);
  expect(buttons[5]?.getAttribute('aria-pressed')).toBe('true');
  const target = fixture.cells.find(
    (cell) => cell.id !== 'baseline' && cell.status !== 'passed',
  )!;
  await choose('Timezone', target.timezone);
  await choose('Locale', target.locale);
  expect(host.querySelector('.matrix-inspector strong')?.textContent).toBe(
    target.status.replaceAll('_', ' '),
  );
  expect(host.querySelector('.matrix-inspector')?.textContent).toContain(
    target.reason,
  );
});

it('reports missing cells and incomplete lifecycle evidence honestly', async () => {
  const cell = fixture.cells.find(({ id }) => id !== 'baseline')!;
  await mount({
    ...fixture,
    planned: null,
    matrixFinishedAt: null,
    cells: [
      cell,
      {
        ...cell,
        id: 'other',
        timezone: 'Asia/Kolkata',
        locale: 'fr-FR',
        status: 'unknown',
      },
    ],
    analysis: null,
    families: [],
    events: [],
    repairs: [],
    reports: [],
  });
  expect(host.textContent).toContain('Incomplete archive');
  expect(host.querySelector('.mission-detail')?.textContent).toContain(
    'Six-hour elapsed thresholdNot recorded',
  );
  expect(host.textContent).toContain('Plan size unavailable');
  expect(host.textContent).toContain('No candidate recorded');
  expect(host.textContent).toContain('No report available');
  expect(host.querySelector('progress')).toBeNull();
  expect(host.querySelector('.metric-grid')?.textContent).toContain('1');
  await choose('Locale', 'fr-FR');
  expect(host.querySelector('.matrix-inspector strong')?.textContent).toBe(
    'Not recorded',
  );
  expect(host.querySelector('.matrix-inspector')?.textContent).toContain(
    'No reason recorded',
  );
  await choose('Timezone', 'Asia/Kolkata');
  expect(host.querySelector('.matrix-inspector strong')?.textContent).toBe(
    'unknown',
  );
  await mount({ ...fixture, cells: [], planned: 0 });
  expect(host.textContent).toContain('No probe cells in this archive.');
});
