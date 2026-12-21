import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { configSchema } from '../../schemas/src/index.js';
import { matrix } from '../../runner/src/environment.js';
import { planSchema } from '../src/state.js';

it('accepts the overnight plan with supported, unique settings outside the original probe', async () => {
  const config = configSchema.parse(
    JSON.parse(
      await readFile(
        new URL('../../../docs/date-fns-overnight.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const cells = matrix(config.matrix);
  expect(cells).toHaveLength(1050);
  expect(planSchema.shape.cells.parse(cells)).toHaveLength(1050);
  const earlier = new Set(matrix().map(({ id }) => id));
  expect(cells.some(({ id }) => earlier.has(id))).toBe(false);
  const canonical = cells.map(({ timezone, locale }) => {
    const resolved = new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
    }).resolvedOptions();
    expect(resolved.locale).toBe(locale);
    return `${resolved.timeZone}:${resolved.locale}`;
  });
  expect(new Set(canonical).size).toBe(cells.length);
});
