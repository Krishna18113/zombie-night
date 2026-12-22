import {
  locales,
  observedSchema,
  zones,
  type Cell,
  type Config,
} from '../../schemas/src/index.js';

export const baseline: Cell = {
  id: 'baseline',
  timezone: 'UTC',
  locale: 'en-US',
};
export function matrix(selection?: Config['matrix']): Cell[] {
  return (selection?.zones ?? zones).flatMap((timezone) =>
    (selection?.locales ?? locales).map((locale) => ({
      id: `${timezone.replace('/', '-')}_${locale}`,
      timezone,
      locale,
    })),
  );
}

export const probePrefix = 'GRAVEYARD_ENV ';
export function verifyEnvironment(cell: Cell, stdout: string) {
  const line = stdout
    .split(/\r?\n/)
    .find((value) => value.startsWith(probePrefix));
  if (!line) return { observed: null, verified: false };
  try {
    const observed = observedSchema.parse(
      JSON.parse(line.slice(probePrefix.length)),
    );
    const canonical = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
    return {
      observed,
      verified:
        canonical(cell.timezone) === canonical(observed.timezone) &&
        Intl.getCanonicalLocales(observed.locale)[0] === cell.locale,
    };
  } catch {
    return { observed: null, verified: false };
  }
}
