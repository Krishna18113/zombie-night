// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archiveSchema } from '../src/archive.js';
import { Morgue, Slab } from '../src/investigations.js';
import { Workshop } from '../src/aftercare.js';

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
