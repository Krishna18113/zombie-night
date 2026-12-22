// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archiveSchema } from '../src/archive.js';
import { Morgue, Slab } from '../src/investigations.js';
import { MorningReport, NightLog, Workshop } from '../src/aftercare.js';

const { experiments } = archiveSchema.parse(
  JSON.parse(readFileSync('packages/hq/public/evidence/archive.json', 'utf8')),
);
const experiment = experiments[2]!;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function mount(path: string, evidence = experiment) {
  await act(() =>
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [path] },
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/slab',
            element: createElement(Slab, { experiment: evidence }),
          }),
          createElement(Route, {
            path: '/morgue',
            element: createElement(Morgue, { experiment: evidence }),
          }),
          createElement(Route, {
            path: '/night-log',
            element: createElement(NightLog, { experiment: evidence }),
          }),
          createElement(Route, {
            path: '/morning-report',
            element: createElement(MorningReport, { experiment: evidence }),
          }),
        ),
      ),
    ),
  );
}
it('reports verified candidates only with matching gates and shows incomplete evidence honestly', async () => {
  const original = experiment.repairs[0]!;
  const revision = original.revision!;
  await act(() =>
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(Workshop, {
          experiment: {
            ...experiment,
            repairs: [
              {
                ...original,
                id: 'accepted',
                status: 'VERIFIED',
                sonar: { revision, gate: 'OK' },
              },
              {
                ...original,
                id: 'rejected',
                status: 'REJECTED',
                sonar: { revision, gate: 'ERROR' },
              },
              {
                ...original,
                id: 'unsubstantiated',
                status: 'VERIFIED',
                sonar: { revision: 'other', gate: 'OK' },
              },
              {
                ...original,
                id: 'unfinished',
                status: 'NEEDS_REVIEW',
                sonar: null,
                diff: null,
                before: null,
                after: null,
                regressionLocations: [],
                affectedCellIds: [],
              },
            ],
          },
        }),
      ),
    ),
  );
  const cards = [...host.querySelectorAll('.aftercare-repair')];
  expect(cards).toHaveLength(4);
  expect(cards[0]?.querySelector('header .chip')?.textContent).toContain(
    'VERIFIED',
  );
  expect(cards[1]?.querySelector('header .chip')?.textContent).toContain(
    'REJECTED',
  );
  expect(cards[2]?.querySelector('header .chip')?.textContent).toContain(
    'NEEDS_REVIEW',
  );
  expect(cards[2]?.textContent).toContain('Revision mismatch or missing');
  expect(cards[3]?.textContent).toContain('No revision-bound gate recorded');
  expect(cards[3]?.textContent).toContain('No candidate diff was projected');
  await act(() =>
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(Workshop, { experiment: { ...experiment, repairs: [] } }),
      ),
    ),
  );
  expect(host.textContent).toContain('No repair candidate recorded');
});

function select(label: string) {
  return [...host.querySelectorAll('label')]
    .find((node) => node.textContent?.startsWith(label))!
    .querySelector('select')!;
}
async function choose(control: HTMLSelectElement, value: string) {
  await act(() => {
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function click(control: HTMLElement) {
  await act(() => control.click());
}
function button(text: string) {
  return [...host.querySelectorAll('button')].find(
    (node) => node.textContent?.trim() === text,
  )!;
}

it('filters the matrix, inspects a failure, and follows its archived family link', async () => {
  await mount('/slab');
  const family = experiment.families[0]!;
  const cell = experiment.cells.find(
    ({ id }) => id === family.affectedCellIds[0],
  )!;
  const timezone = select('Timezone');
  const locale = select('Locale');
  await choose(
    timezone,
    [...timezone.options].find(({ text }) => text === cell.timezone)!.value,
  );
  await choose(
    locale,
    [...locale.options].find(({ text }) => text === cell.locale)!.value,
  );
  expect(host.querySelector('[role=status]')?.textContent).toContain('1 of');
  await choose(select('Outcome'), 'passed');
  expect(host.querySelector('[role=status]')?.textContent).toContain('0 of');
  await choose(select('Outcome'), cell.status);
  const probe = host.querySelector<HTMLButtonElement>('button[data-row]')!;
  await click(probe);
  expect(host.querySelector('.inv-record-id')?.textContent).toBe(cell.id);
  await click(button('Return to cell'));
  expect(document.activeElement).toBe(probe);
  await click(button('Reset'));
  expect(timezone.value).toBe('');
  await click(host.querySelector<HTMLAnchorElement>('.inv-evidence-link')!);
  expect(host.querySelector('h1')?.textContent).toBe('Morgue');
  expect(host.querySelector('.inv-family-title')?.textContent).toContain(
    family.test,
  );
});

it('dismisses an unavailable family and returns focus to the index', async () => {
  await mount('/morgue?family=missing');
  expect(host.textContent).toContain(
    'The requested family is not in this experiment',
  );
  await click(button('Dismiss unavailable family'));
  expect(host.textContent).toContain('Choose a family to inspect');
  expect(document.activeElement).toBe(
    host
      .querySelector('.inv-families')
      ?.closest('section')
      ?.querySelector('h2'),
  );
});

it('preserves an open family across filters and returns focus to the visible index', async () => {
  await mount('/morgue');
  const link = host.querySelector<HTMLAnchorElement>('.inv-family-link')!;
  await click(link);
  const title = host.querySelector('.inv-family-title')?.textContent;
  expect(title).toBeTruthy();
  await click(button('Return to index'));
  expect(document.activeElement).toBe(link);
  const classification = select('Primary classification');
  const other = [...classification.options].find(
    ({ value }) => value && value !== experiment.families[0]!.category,
  )!;
  await choose(classification, other.value);
  expect(host.textContent).toContain(
    'This open family does not match the current filters',
  );
  expect(host.querySelector('.inv-family-title')?.textContent).toBe(title);
  await click(button('Return to index'));
  expect(document.activeElement?.tagName).toBe('H2');
  expect(document.activeElement).not.toBe(link);
});

it('distinguishes unresolved findings from missing Coroner evidence and empty filters', async () => {
  const overnight = experiments[1]!;
  const unresolved = overnight.families.find(
    (family) =>
      family.category === 'Unresolved finding' &&
      family.variants.every((variant) => !variant.coronerFindingId),
  )!;
  await mount('/morgue', {
    ...overnight,
    families: [unresolved, ...experiment.families],
  });
  await choose(select('Primary classification'), 'Unresolved finding');
  await choose(select('Coroner coverage'), 'missing');
  expect(host.querySelector('[role=status]')?.textContent).toContain('1 of 2');
  await click(host.querySelector<HTMLAnchorElement>('.inv-family-link')!);
  expect(host.querySelector('.inv-family-title')?.textContent).toContain(
    unresolved.test,
  );
  await choose(select('Coroner coverage'), 'committed');
  expect(host.querySelector('[role=status]')?.textContent).toContain('0 of 2');
  expect(host.querySelector('.inv-family-link')).toBeNull();
  await click(button('Reset'));
  expect(host.querySelectorAll('.inv-family-link')).toHaveLength(2);
});

async function search(value: string) {
  const input = host.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('navigates sparse matrix cells by keyboard and returns to the heading when filters hide the inspected cell', async () => {
  const cells = [
    { id: 'utc-en', timezone: 'UTC', locale: 'en-US' },
    { id: 'utc-de', timezone: 'UTC', locale: 'de-DE' },
    { id: 'tokyo-de', timezone: 'Asia/Tokyo', locale: 'de-DE' },
  ].map((cell) => ({
    ...cell,
    durationMs: null,
    reason: '',
    status: 'unknown' as const,
  }));
  await mount('/slab', {
    ...experiment,
    cells,
    families: [],
    planned: null,
    matrixFinishedAt: null,
  });
  function cell(row: number, column: number) {
    return host.querySelector<HTMLButtonElement>(
      `button[data-row="${row}"][data-column="${column}"]`,
    )!;
  }
  const buttons = [
    ...host.querySelectorAll<HTMLButtonElement>('button[data-row]'),
  ];
  const dense = buttons.find(
    (b) =>
      buttons.filter((other) => other.dataset.row === b.dataset.row).length ===
      2,
  )!;
  const row = Number(dense.dataset.row);
  const rowButtons = buttons.filter((b) => Number(b.dataset.row) === row);
  const [first, last] = rowButtons as [HTMLButtonElement, HTMLButtonElement];
  async function key(key: string, init: KeyboardEventInit = {}) {
    await act(() =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      ),
    );
  }
  await act(() => first.focus());
  await key('ArrowRight', { shiftKey: true });
  expect(document.activeElement).toBe(first);
  await key('ArrowRight');
  expect(document.activeElement).toBe(last);
  await key('ArrowLeft');
  expect(document.activeElement).toBe(first);
  await key('End');
  expect(document.activeElement).toBe(last);
  await key('Home');
  expect(document.activeElement).toBe(first);
  await key('Tab');
  expect(document.activeElement).toBe(first);
  const sparse = buttons.find((b) => Number(b.dataset.row) !== row)!;
  const aligned = cell(row, Number(sparse.dataset.column));
  const top = row < Number(sparse.dataset.row) ? aligned : sparse;
  const bottom = top === sparse ? aligned : sparse;
  await act(() => top.focus());
  await key('ArrowDown');
  expect(document.activeElement).toBe(bottom);
  await key('ArrowUp');
  expect(document.activeElement).toBe(top);
  await click(top);
  expect(document.activeElement?.textContent).toBe('Cell evidence');
  expect(host.textContent).toContain('No baseline cell is recorded');
  expect(host.textContent).toContain('No reason recorded');
  expect(host.textContent).toContain('No archived family lists this cell');
  await choose(select('Outcome'), 'passed');
  await click(button('Return to cell'));
  expect(document.activeElement?.tagName).toBe('H2');
  expect(document.activeElement?.textContent).not.toBe('Cell evidence');
});

it('pages through families, searches by fingerprint, and combines the two classification filters', async () => {
  const overnight = experiments[1]!;
  const related = overnight.families.find((family) => family.relatedBehavior)!;
  const other = overnight.families
    .filter((family) => !family.relatedBehavior)
    .slice(0, 40);
  await mount('/morgue', { ...overnight, families: [related, ...other] });
  const pages = host.querySelector('nav[aria-label="Finding family pages"]')!;
  await click(button('Next'));
  expect(pages.textContent).toContain('Page 2 of');
  await click(button('Previous'));
  expect(pages.textContent).toContain('Page 1 of');
  await search(related.variants[0]!.fingerprint.toUpperCase());
  expect(host.querySelectorAll('.inv-family-link')).toHaveLength(1);
  await click(button('Reset'));
  const classification = [
    ...host.querySelectorAll<HTMLButtonElement>('.inv-category'),
  ].find((node) => node.textContent?.startsWith(related.category))!;
  await click(classification);
  expect(classification.getAttribute('aria-pressed')).toBe('true');
  await click(classification);
  expect(classification.getAttribute('aria-pressed')).toBe('false');
  const secondary = host.querySelector<HTMLButtonElement>(
    '.inv-secondary button',
  )!;
  await click(secondary);
  expect(host.textContent).toContain(
    'Filter active: secondary expected behavior',
  );
  const link = host.querySelector<HTMLAnchorElement>('.inv-family-link')!;
  await click(link);
  await click(link);
  expect(document.activeElement?.textContent).toBe('Family evidence');
  expect(host.querySelector('.inv-family-title')?.textContent).toContain(
    related.test,
  );
});

it('navigates from the morning briefing to paginated and filterable recovery receipts', async () => {
  const overnight = experiments[1]!;
  await mount('/morning-report', {
    ...overnight,
    events: [
      ...overnight.events,
      ...Array.from({ length: 12 }, (_, index) => ({
        timestamp: new Date(Date.UTC(2026, 11, 22, 0, index)).toISOString(),
        source: 'Matrix',
        event: 'worker_recovered',
        detail: '',
      })),
    ],
  });
  expect(host.textContent).toMatch(
    /Showing the first 6 of \d+ recovery receipts/,
  );
  const snapshot = host.querySelector<HTMLAnchorElement>(
    '.aftercare-snapshots a',
  )!;
  expect(snapshot.getAttribute('href')).toContain('/evidence/');
  expect(snapshot.rel).toBe('noopener noreferrer');
  await click(host.querySelector<HTMLAnchorElement>('a[href="/night-log"]')!);
  const status = () => host.querySelector('[role=status]')?.textContent;
  expect(status()).toContain('Page 1 of');
  await click(button('Next'));
  expect(status()).toContain('Page 2 of');
  await click(button('Previous'));
  expect(status()).toContain('Page 1 of');
  await click(
    host.querySelector<HTMLButtonElement>('[aria-label="Last page"]')!,
  );
  expect(button('Next').disabled).toBe(true);
  await click(
    host.querySelector<HTMLButtonElement>('[aria-label="First page"]')!,
  );
  expect(button('Previous').disabled).toBe(true);
  await click(button('Local'));
  expect(host.textContent).toContain('Timestamp (Local)');
  expect(host.querySelector('tbody time')?.getAttribute('title')).toMatch(
    /UTC$/,
  );
  await choose(select('Source'), 'Matrix');
  await choose(select('Event type'), 'experiment_restarting');
  expect(
    host.querySelector('[aria-label="Timeline receipts"] tbody')?.textContent,
  ).toContain('Matrix restart');
  await choose(select('Source'), 'Coroner');
  expect(select('Event type').value).toBe('');
  await search(' EXTERNAL CORONER RELAUNCH ');
  expect(
    host.querySelector('[aria-label="Timeline receipts"] tbody')?.textContent,
  ).toContain('Coroner relaunch');
  await search('no-matching-receipt');
  expect(status()).toContain('No receipts match these filters');
});

it('does not invent coverage, classification or snapshot evidence for a partial report', async () => {
  const partial = {
    ...experiment,
    cells: [],
    events: [],
    families: [],
    reports: [],
    analysis: null,
    planned: null,
  };
  await mount('/morning-report', partial);
  expect(host.querySelector('progress')).toBeNull();
  expect(host.textContent).toContain('Plan size not recorded');
  expect(host.textContent).toContain('No classification summary was projected');
  expect(host.textContent).toContain('No safe report snapshots were projected');
  await click(host.querySelector<HTMLAnchorElement>('a[href="/night-log"]')!);
  expect(host.querySelector('[role=status]')?.textContent).toContain(
    'No timeline receipts were projected',
  );
  expect(host.querySelector('select')).toBeNull();
});
