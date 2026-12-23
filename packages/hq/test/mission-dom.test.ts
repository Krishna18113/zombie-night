// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archiveSchema } from '../src/archive.js';
import { Mission } from '../src/mission.js';

const fixture = archiveSchema.parse(
  JSON.parse(readFileSync('packages/hq/public/evidence/archive.json', 'utf8')),
).experiments[2]!;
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
