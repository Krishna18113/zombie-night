import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  FilterX,
  FlaskConical,
  Grid2X2,
  Search,
  ShieldAlert,
  Unplug,
  X,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useSearchParams } from 'react-router';
import { ExperimentLink as Link } from './experiment-link.js';
import {
  classifications,
  type Category,
  type Cell,
  type Experiment,
  type Family,
} from './archive';
import './investigations.css';

type ViewProps = { experiment: Experiment };
type Status = Cell['status'];

const outcomes = {
  passed: { label: 'Passed', mark: 'OK', tone: 'success', Icon: Check },
  assertion_failure: {
    label: 'Assertion failure',
    mark: 'ASRT',
    tone: 'danger',
    Icon: X,
  },
  infrastructure_error: {
    label: 'Infrastructure error',
    mark: 'INF',
    tone: 'warning',
    Icon: Unplug,
  },
  timeout: { label: 'Timeout', mark: 'TIME', tone: 'warning', Icon: Clock3 },
  unclassified_failure: {
    label: 'Unclassified failure',
    mark: 'FAIL',
    tone: 'danger',
    Icon: ShieldAlert,
  },
  unknown: { label: 'Unknown', mark: 'UNK', tone: 'muted', Icon: CircleHelp },
} satisfies Record<
  Status,
  { label: string; mark: string; tone: string; Icon: typeof Check }
>;
const statuses = Object.keys(outcomes) as Status[];
const categoryTones: Record<Category, string> = {
  'Verified application defect': 'danger',
  'Test portability issue': 'warning',
  'Expected environmental behavior': 'accent',
  'Infrastructure failure': 'warning',
  'Unresolved finding': 'muted',
};
const expectedBehavior = 'Expected environmental behavior';
const number = new Intl.NumberFormat();
const preciseNumber = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 3,
});

function duration(ms: number) {
  if (ms < 1000) return `${preciseNumber.format(ms)} ms`;
  if (ms < 60_000) return `${preciseNumber.format(ms / 1000)} s`;
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours ? `${hours} h ` : ''}${minutes} m ${seconds % 60} s`;
}

function Duration({ ms }: { ms: number | null }) {
  return ms === null ? (
    <span className="muted">Not recorded</span>
  ) : (
    <span className="mono" title={`${preciseNumber.format(ms)} ms`}>
      {duration(ms)}
    </span>
  );
}

function Outcome({ status }: { status: Status }) {
  const { label, Icon, tone } = outcomes[status];
  return (
    <span className="chip inv-outcome" data-tone={tone}>
      <Icon size={14} aria-hidden="true" /> {label}
    </span>
  );
}

function CategoryChip({ category }: { category: Category }) {
  return (
    <span className="chip inv-outcome" data-tone={categoryTones[category]}>
      {category}
    </span>
  );
}

function familyPath(id: string) {
  return `/morgue?${new URLSearchParams({ family: id })}`;
}

export function Slab({ experiment }: ViewProps) {
  return <SlabView key={experiment.id} experiment={experiment} />;
}

function SlabView({ experiment }: ViewProps) {
  const matrixTitle = useId();
  const matrixHeading = useRef<HTMLHeadingElement>(null);
  const matrixHelp = useId();
  const evidenceTitle = useId();
  const evidenceHeading = useRef<HTMLHeadingElement>(null);
  const openedFrom = useRef<HTMLButtonElement>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [locale, setLocale] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | ''>('');
  const [selected, setSelected] = useState<Cell | null>(null);
  const [focusedCell, setFocusedCell] = useState<string | null>(null);

  const { baseline, timezones, locales, byEnvironment, counts } =
    useMemo(() => {
      const baseline: Cell[] = [];
      const timezones = new Set<string>();
      const locales = new Set<string>();
      const byEnvironment = new Map<string, Map<string, Cell[]>>();
      const counts = new Map<Status, number>();
      for (const cell of experiment.cells) {
        if (cell.id === 'baseline') {
          baseline.push(cell);
          continue;
        }
        timezones.add(cell.timezone);
        locales.add(cell.locale);
        const row =
          byEnvironment.get(cell.timezone) ?? new Map<string, Cell[]>();
        const position = row.get(cell.locale) ?? [];
        position.push(cell);
        row.set(cell.locale, position);
        byEnvironment.set(cell.timezone, row);
        counts.set(cell.status, (counts.get(cell.status) ?? 0) + 1);
      }
      return {
        baseline,
        timezones: [...timezones],
        locales: [...locales],
        byEnvironment,
        counts,
      };
    }, [experiment.cells]);

  const visibleZones =
    timezone === null
      ? timezones
      : timezones.filter((zone) => zone === timezone);
  const visibleLocales =
    locale === null
      ? locales
      : locales.filter((language) => language === locale);
  const grid = visibleZones.map((zone) =>
    visibleLocales.map((language) => {
      const recorded = byEnvironment.get(zone)?.get(language) ?? [];
      return {
        recorded,
        visible: status
          ? recorded.filter((cell) => cell.status === status)
          : recorded,
      };
    }),
  );
  const visibleCells = grid.flatMap((row) =>
    row.flatMap(({ visible }) => visible),
  );
  const entryCell = visibleCells.some(({ id }) => id === focusedCell)
    ? focusedCell
    : visibleCells[0]?.id;
  const filtered = timezone !== null || locale !== null || status !== '';
  const start = experiment.startedAt;
  const finish = experiment.matrixFinishedAt;
  const elapsed =
    start && finish ? Date.parse(finish) - Date.parse(start) : null;
  const linkedFamilies = useMemo(
    () =>
      selected
        ? experiment.families.filter((family) =>
            family.affectedCellIds.includes(selected.id),
          )
        : [],
    [experiment.families, selected],
  );

  function openCell(cell: Cell, button: HTMLButtonElement) {
    openedFrom.current = button;
    setSelected(cell);
    // The inspector heading is always mounted, even before a cell is selected.
    window.requestAnimationFrame(() => evidenceHeading.current?.focus());
  }

  function moveCellFocus(event: KeyboardEvent<HTMLTableElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (
      !(event.target instanceof HTMLButtonElement) ||
      !event.target.hasAttribute('data-row')
    )
      return;
    const cells = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'button[data-row]',
      ),
    ];
    const current = cells.indexOf(event.target);
    const row = event.target.dataset.row;
    const column = event.target.dataset.column;
    const rowCells = cells.filter((cell) => cell.dataset.row === row);
    let target: HTMLButtonElement | undefined;
    switch (event.key) {
      case 'ArrowLeft':
        target = rowCells[rowCells.indexOf(event.target) - 1];
        break;
      case 'ArrowRight':
        target = rowCells[rowCells.indexOf(event.target) + 1];
        break;
      case 'ArrowUp':
        target = cells
          .slice(0, current)
          .reverse()
          .find(
            (cell) =>
              cell.dataset.column === column && cell.dataset.row !== row,
          );
        break;
      case 'ArrowDown':
        target = cells
          .slice(current + 1)
          .find(
            (cell) =>
              cell.dataset.column === column && cell.dataset.row !== row,
          );
        break;
      case 'Home':
        target = rowCells[0];
        break;
      case 'End':
        target = rowCells.at(-1);
        break;
      default:
        return;
    }
    event.preventDefault();
    target?.focus();
  }

  return (
    <div className="investigations">
      <header className="inv-page-heading">
        <div>
          <p className="eyebrow">
            <Grid2X2 size={15} aria-hidden="true" /> Environment matrix
          </p>
          <h1>Slab</h1>
          <p className="muted">
            Inspect archived test outcomes by timezone and locale, then trace
            failures to their evidence.
          </p>
        </div>
        <dl className="inv-heading-stats">
          <div>
            <dt>Cells in archive</dt>
            <dd>
              {number.format(experiment.cells.length)}
              {experiment.planned !== null && (
                <small> / {number.format(experiment.planned)} planned</small>
              )}
            </dd>
          </div>
          <div>
            <dt>Matrix elapsed</dt>
            <dd>
              <Duration
                ms={elapsed !== null && elapsed >= 0 ? elapsed : null}
              />
            </dd>
          </div>
        </dl>
      </header>

      <section className="panel inv-baseline" aria-label="Baseline control">
        <div className="inv-baseline-label">
          <div className="inv-icon-box">
            <FlaskConical size={20} aria-hidden="true" />
          </div>
          <div>
            <p className="eyebrow">Control</p>
            <h2>Baseline</h2>
          </div>
        </div>
        {baseline.length ? (
          <div className="inv-baseline-cells">
            {baseline.map((cell, index) => (
              <div className="inv-baseline-row" key={`${cell.id}-${index}`}>
                <span className="mono">
                  {cell.timezone} · {cell.locale}
                </span>
                <Outcome status={cell.status} />
                <Duration ms={cell.durationMs} />
                <button
                  className="inv-button"
                  type="button"
                  aria-controls={`${evidenceTitle}-panel`}
                  onClick={(event) => openCell(cell, event.currentTarget)}
                >
                  Inspect baseline{' '}
                  <ArrowDownRight size={15} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No baseline cell is recorded.</p>
        )}
      </section>

      <div className="inv-slab-layout">
        <section
          className="panel inv-matrix-panel"
          aria-labelledby={matrixTitle}
        >
          <div className="inv-panel-head">
            <div>
              <p className="eyebrow">Recorded environments</p>
              <h2 id={matrixTitle} ref={matrixHeading} tabIndex={-1}>
                Timezone × locale
              </h2>
            </div>
            <p className="mono muted inv-count" role="status">
              {number.format(visibleCells.length)} of{' '}
              {number.format(experiment.cells.length - baseline.length)} matrix
              cells
            </p>
          </div>
          <div className="inv-filters">
            <label>
              Timezone
              <select
                value={
                  timezone === null ? '' : String(timezones.indexOf(timezone))
                }
                onChange={(event) =>
                  setTimezone(
                    event.target.value === ''
                      ? null
                      : (timezones[Number(event.target.value)] ?? null),
                  )
                }
              >
                <option value="">All timezones</option>
                {timezones.map((zone, index) => (
                  <option value={index} key={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Locale
              <select
                value={locale === null ? '' : String(locales.indexOf(locale))}
                onChange={(event) =>
                  setLocale(
                    event.target.value === ''
                      ? null
                      : (locales[Number(event.target.value)] ?? null),
                  )
                }
              >
                <option value="">All locales</option>
                {locales.map((language, index) => (
                  <option value={index} key={language}>
                    {language}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Outcome
              <select
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as Status | '')
                }
              >
                <option value="">All outcomes</option>
                {statuses.map((value) => (
                  <option value={value} key={value}>
                    {outcomes[value].label}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="inv-button"
              type="button"
              disabled={!filtered}
              onClick={() => {
                setTimezone(null);
                setLocale(null);
                setStatus('');
              }}
            >
              <FilterX size={15} aria-hidden="true" /> Reset
            </button>
          </div>
          {timezones.length && locales.length ? (
            <>
              <p id={matrixHelp} className="muted inv-matrix-help">
                Scroll to see the full matrix. Use arrow keys to move between
                cells and Enter to inspect. Filters do not affect the baseline.
              </p>
              {!visibleCells.length && (
                <p className="inv-empty-inline">
                  No recorded cells match these filters.
                </p>
              )}
              <div
                className="table-scroll inv-matrix-scroll"
                role="region"
                aria-labelledby={matrixTitle}
                aria-describedby={matrixHelp}
                tabIndex={0}
              >
                <table
                  className="inv-matrix"
                  aria-labelledby={matrixTitle}
                  onKeyDown={moveCellFocus}
                >
                  <thead>
                    <tr>
                      <th scope="col" className="inv-zone-heading">
                        Timezone / locale
                      </th>
                      {visibleLocales.map((language) => (
                        <th scope="col" key={language}>
                          {language}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleZones.map((zone, row) => (
                      <tr key={zone}>
                        <th scope="row" className="inv-zone-heading">
                          {zone}
                        </th>
                        {grid[row]?.map(({ recorded, visible }, column) => (
                          <td key={visibleLocales[column]}>
                            {visible.length ? (
                              visible.map((cell, index) => {
                                const { label, mark, tone, Icon } =
                                  outcomes[cell.status];
                                return (
                                  <button
                                    key={`${cell.id}-${index}`}
                                    type="button"
                                    className="inv-matrix-cell mono"
                                    data-tone={tone}
                                    data-row={row}
                                    data-column={column}
                                    aria-label={`${zone}, ${cell.locale}: ${label}${cell.durationMs === null ? '' : `, ${duration(cell.durationMs)}`}`}
                                    title={`${cell.id} · ${label}${cell.durationMs === null ? '' : ` · ${duration(cell.durationMs)}`}`}
                                    aria-controls={`${evidenceTitle}-panel`}
                                    aria-pressed={selected === cell}
                                    tabIndex={cell.id === entryCell ? 0 : -1}
                                    onFocus={() => setFocusedCell(cell.id)}
                                    onClick={(event) =>
                                      openCell(cell, event.currentTarget)
                                    }
                                  >
                                    <Icon size={13} aria-hidden="true" />{' '}
                                    <span aria-hidden="true">{mark}</span>
                                  </button>
                                );
                              })
                            ) : (
                              <span
                                className="inv-matrix-gap"
                                title={
                                  recorded.length
                                    ? 'Excluded by outcome filter'
                                    : 'No record for this combination'
                                }
                              >
                                <span aria-hidden="true">
                                  {recorded.length ? '·' : '—'}
                                </span>
                                <span className="inv-visually-hidden">
                                  {recorded.length
                                    ? 'Excluded by outcome filter'
                                    : 'No record for this combination'}
                                </span>
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul
                className="inv-legend"
                aria-label="Matrix legend and unfiltered counts"
              >
                {statuses.map((value) => {
                  const { label, mark, tone, Icon } = outcomes[value];
                  return (
                    <li key={value}>
                      <span className="inv-legend-mark mono" data-tone={tone}>
                        <Icon size={12} aria-hidden="true" /> {mark}
                      </span>{' '}
                      {label}{' '}
                      <span className="mono muted">
                        {number.format(counts.get(value) ?? 0)}
                      </span>
                    </li>
                  );
                })}
                <li>
                  <span className="mono" aria-hidden="true">
                    —
                  </span>{' '}
                  No record
                </li>
                {status && (
                  <li>
                    <span className="mono" aria-hidden="true">
                      ·
                    </span>{' '}
                    Filtered out
                  </li>
                )}
              </ul>
            </>
          ) : (
            <p className="empty">
              No non-baseline cells are recorded for this experiment.
            </p>
          )}
        </section>

        <section
          className="panel inv-evidence"
          id={`${evidenceTitle}-panel`}
          aria-labelledby={evidenceTitle}
        >
          <p className="eyebrow">Evidence inspector</p>
          <h2 id={evidenceTitle} ref={evidenceHeading} tabIndex={-1}>
            Cell evidence
          </h2>
          {selected ? (
            <>
              <p className="mono inv-record-id">{selected.id}</p>
              <Outcome status={selected.status} />
              <dl className="inv-evidence-grid">
                <div>
                  <dt>Timezone</dt>
                  <dd className="mono">{selected.timezone}</dd>
                </div>
                <div>
                  <dt>Locale</dt>
                  <dd className="mono">{selected.locale}</dd>
                </div>
                <div>
                  <dt>Duration</dt>
                  <dd>
                    <Duration ms={selected.durationMs} />
                  </dd>
                </div>
              </dl>
              <h3>Recorded reason</h3>
              <p className="inv-reason">
                {selected.reason || 'No reason recorded.'}
              </p>
              {selected.uninvestigatedFingerprints !== undefined && (
                <p className="muted">
                  {number.format(selected.uninvestigatedFingerprints)} linked
                  assertion fingerprints were not investigated within the
                  budget.
                </p>
              )}
              <h3>
                Finding families{' '}
                <span className="mono muted">
                  ({number.format(linkedFamilies.length)})
                </span>
              </h3>
              {linkedFamilies.length ? (
                <ul className="inv-evidence-links">
                  {linkedFamilies.map((family) => (
                    <li key={family.id}>
                      <Link
                        className="inv-evidence-link"
                        to={familyPath(family.id)}
                      >
                        <span>
                          {family.test || family.suite || family.id}
                          <small>{family.category}</small>
                        </span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  No archived family lists this cell as affected.
                </p>
              )}
              <button
                className="inv-button inv-return"
                type="button"
                onClick={() => {
                  const origin = openedFrom.current;
                  if (origin?.isConnected) origin.focus();
                  else matrixHeading.current?.focus();
                }}
              >
                <ArrowUpLeft size={15} aria-hidden="true" /> Return to cell
              </button>
            </>
          ) : (
            <p className="inv-inspector-empty muted">
              Choose a matrix cell or inspect the baseline to see its archived
              outcome, duration, and linked families.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

const pageSize = 12;
const analysisStates = new Map([
  ['complete', { label: 'Archive inspection complete', tone: 'success' }],
  ['budget', { label: 'Inspection paused at budget', tone: 'warning' }],
  [
    'investigation_budget_exhausted',
    { label: 'Investigation budget reached', tone: 'warning' },
  ],
  ['signal', { label: 'Inspection interrupted', tone: 'warning' }],
]);
const dependencies = new Map([
  ['timezone', 'Timezone'],
  ['locale', 'Locale'],
  ['interaction', 'Timezone–locale interaction'],
  ['either_dimension', 'Either timezone or locale'],
  ['not_isolated', 'Not isolated'],
  ['inconclusive', 'Inconclusive'],
]);
const quotedValue = String.raw`(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")`;
const scalarValue = String.raw`(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?n?|true|false|null|undefined|NaN|Infinity|-Infinity)`;
const assertionValue = `(?:${quotedValue}|${scalarValue})`;
const equalityMessage = new RegExp(
  `^expected (${assertionValue}) to (?:be|(?:deeply )?equal) (${assertionValue})(?: // (?:Object\\.is|deep) equality)?$`,
);

function AssertionMessage({ message }: { message: string }) {
  // Vitest's wording puts the received value before the expected value.
  // Preserve the original representation (e.g. quoted strings vs. numbers).
  const equality = equalityMessage.exec(message);
  const labelled =
    /(?:^|\s)Expected:\s+([\s\S]+?)\s+(?:Received|Actual):\s+([\s\S]+)$/.exec(
      message,
    );
  const expected = equality?.[2] ?? labelled?.[1];
  const actual = equality?.[1] ?? labelled?.[2];
  return (
    <>
      {expected !== undefined && actual !== undefined && (
        <dl className="inv-assertion-values">
          <div data-tone="success">
            <dt>Expected</dt>
            <dd>
              <code dir="auto">{expected}</code>
            </dd>
          </div>
          <div data-tone="danger">
            <dt>Actual</dt>
            <dd>
              <code dir="auto">{actual}</code>
            </dd>
          </div>
        </dl>
      )}
      <p className="inv-field-label">Archived message</p>
      <p className="inv-message mono" dir="auto">
        {message || 'No message recorded.'}
      </p>
    </>
  );
}

function AnalysisSummary({ experiment }: ViewProps) {
  const analysis = experiment.analysis;
  const state = analysis ? analysisStates.get(analysis.stopReason) : undefined;
  return (
    <section
      className="panel inv-analysis"
      aria-label="Archive analysis status"
    >
      <div>
        <p className="eyebrow">Night Clerk inspection</p>
        <span
          className="chip inv-outcome"
          data-tone={analysis ? (state?.tone ?? 'warning') : 'muted'}
        >
          {analysis
            ? (state?.label ?? 'Inspection status reported')
            : 'No inspection report archived'}
        </span>
        {analysis && (
          <p className="muted inv-stop-reason">
            Stop reason: <code>{analysis.stopReason}</code>
          </p>
        )}
      </div>
      {analysis && (
        <dl className="inv-heading-stats">
          <div>
            <dt>Cells inspected</dt>
            <dd>{number.format(analysis.inspectedCells)}</dd>
          </div>
          <div>
            <dt>Assertion fingerprints</dt>
            <dd>{number.format(analysis.assertionFingerprints)}</dd>
          </div>
          <div>
            <dt>Committed Coroner findings</dt>
            <dd>{number.format(analysis.committedCoronerFindings)}</dd>
          </div>
          {analysis.uninvestigatedFingerprints !== undefined && (
            <div>
              <dt>Uninvestigated fingerprints</dt>
              <dd>{number.format(analysis.uninvestigatedFingerprints)}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

function CellIds({ ids }: { ids: string[] }) {
  return ids.length ? (
    <ul className="inv-cell-ids">
      {ids.map((id, index) => (
        <li key={`${id}-${index}`}>
          <code>{id}</code>
        </li>
      ))}
    </ul>
  ) : (
    <p className="muted">No cell IDs recorded.</p>
  );
}

function FamilyEvidence({
  family,
  cells,
}: {
  family: Family;
  cells: Map<string, Cell>;
}) {
  const { representatives, variants } = family;
  return (
    <div className="inv-family-evidence">
      <div className="inv-family-chips">
        <CategoryChip category={family.category} />
        {family.relatedBehavior && (
          <span
            className="chip inv-outcome"
            data-tone={categoryTones[family.relatedBehavior]}
          >
            Secondary: {family.relatedBehavior}
          </span>
        )}
      </div>
      <h3 className="inv-family-title">
        {family.test || family.suite || 'Untitled family'}
      </h3>
      {family.test && family.suite && (
        <p className="muted mono inv-suite">{family.suite}</p>
      )}
      <p className="mono inv-record-id">{family.id}</p>
      <div className="inv-basis">
        <p className="inv-field-label">Basis for classification</p>
        <p>{family.basis || 'No classification basis recorded.'}</p>
      </div>
      <dl className="inv-evidence-grid">
        <div>
          <dt>Timezones</dt>
          <dd className="mono">
            {family.timezones.join(', ') || 'Not recorded'}
          </dd>
        </div>
        <div>
          <dt>Locales</dt>
          <dd className="mono">
            {family.locales.join(', ') || 'Not recorded'}
          </dd>
        </div>
      </dl>
      {family.frames.length > 0 && (
        <div>
          <p className="inv-field-label">Stack frames</p>
          <ul className="inv-frames">
            {family.frames.map((frame, index) => (
              <li key={`${frame}-${index}`}>
                <code>{frame}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="inv-disclosure">
        <summary>
          Affected cells{' '}
          <span className="mono muted">
            {number.format(family.affectedCellIds.length)}
          </span>
        </summary>
        <div className="inv-disclosure-body">
          <CellIds ids={family.affectedCellIds} />
        </div>
      </details>
      <div className="inv-representatives">
        <h3>Representatives</h3>
        {representatives.length ? (
          <ul>
            {representatives.map((rep, index) => {
              const cell = cells.get(rep.cellId);
              return (
                <li key={`${rep.cellId}-${index}`}>
                  <div>
                    <strong>{rep.role}</strong>
                    {cell && <Outcome status={cell.status} />}
                  </div>
                  <p className="mono">{rep.cellId}</p>
                  <p className="muted">
                    Evidence: <code>{rep.evidence || 'Not recorded'}</code>
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">No representative cells recorded.</p>
        )}
      </div>
      <div className="inv-variants">
        <h3>
          Fingerprint variants{' '}
          <span className="mono muted">({number.format(variants.length)})</span>
        </h3>
        {variants.length ? (
          variants.map((variant, index) => (
            <details
              className="inv-disclosure"
              key={`${variant.fingerprint}-${index}`}
            >
              <summary>
                <span className="mono" title={variant.fingerprint}>
                  {variant.fingerprint.slice(0, 16)}
                  {variant.fingerprint.length > 16 ? '…' : ''}
                </span>
                <span
                  className="inv-variant-state"
                  data-tone={variant.coronerFindingId ? 'success' : 'muted'}
                >
                  {variant.coronerFindingId
                    ? 'Coroner committed'
                    : 'No committed finding'}
                </span>
              </summary>
              <div className="inv-disclosure-body">
                <p className="mono inv-record-id">{variant.fingerprint}</p>
                <AssertionMessage message={variant.message} />
                <dl className="inv-evidence-grid">
                  <div>
                    <dt>Coroner finding</dt>
                    <dd className="mono">
                      {variant.coronerFindingId ?? 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt>Coroner dependency</dt>
                    <dd>
                      {variant.coronerDependency === null
                        ? 'Not recorded'
                        : (dependencies.get(variant.coronerDependency) ??
                          variant.coronerDependency)}
                    </dd>
                  </div>
                </dl>
                <details className="inv-disclosure inv-inner-disclosure">
                  <summary>
                    Variant cells{' '}
                    <span className="mono muted">
                      {number.format(variant.cellIds.length)}
                    </span>
                  </summary>
                  <div className="inv-disclosure-body">
                    <CellIds ids={variant.cellIds} />
                  </div>
                </details>
              </div>
            </details>
          ))
        ) : (
          <p className="muted">No variants recorded.</p>
        )}
      </div>
    </div>
  );
}

export function Morgue({ experiment }: ViewProps) {
  return <MorgueView key={experiment.id} experiment={experiment} />;
}

function MorgueView({ experiment }: ViewProps) {
  const [params, setParams] = useSearchParams();
  const familyId = params.get('family');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [secondary, setSecondary] = useState(false);
  const [coroner, setCoroner] = useState('');
  const [page, setPage] = useState<{
    familyId: string | null;
    index: number;
  } | null>(null);
  const indexHeading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const openedFrom = useRef<HTMLAnchorElement>(null);
  const indexTitle = useId();
  const detailTitle = useId();
  const classTitle = useId();
  const { families } = experiment;
  const selected =
    familyId === null ? undefined : families.find(({ id }) => id === familyId);
  useEffect(() => {
    if (!selected) return;
    // Also reveal linked evidence when arriving directly on a narrow layout.
    const frame = window.requestAnimationFrame(() =>
      detailHeading.current?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [selected]);

  const { index, primaryCounts, secondaryCount } = useMemo(() => {
    const primaryCounts = new Map<Category, number>();
    let secondaryCount = 0;
    const index = families.map((family) => {
      primaryCounts.set(
        family.category,
        (primaryCounts.get(family.category) ?? 0) + 1,
      );
      if (family.relatedBehavior === expectedBehavior) secondaryCount++;
      const hasCommitted = family.variants.some((variant) =>
        Boolean(variant.coronerFindingId),
      );
      const text = [
        family.id,
        family.suite,
        family.test,
        family.category,
        family.relatedBehavior,
        family.basis,
        ...family.frames,
        ...family.timezones,
        ...family.locales,
        ...family.affectedCellIds,
        ...family.variants.flatMap((variant) => [
          variant.fingerprint,
          variant.message,
          variant.coronerFindingId,
          variant.coronerDependency,
        ]),
        ...family.representatives.flatMap((rep) => [
          rep.cellId,
          rep.role,
          rep.evidence,
        ]),
      ]
        .join('\n')
        .toLowerCase();
      return { family, text, hasCommitted };
    });
    return { index, primaryCounts, secondaryCount };
  }, [families]);
  const cells = useMemo(
    () => new Map(experiment.cells.map((cell) => [cell.id, cell])),
    [experiment.cells],
  );
  const term = query.trim().toLowerCase();
  const matches = index.filter(
    ({ family, text, hasCommitted }) =>
      (!category || family.category === category) &&
      (!secondary || family.relatedBehavior === expectedBehavior) &&
      (!coroner || hasCommitted === (coroner === 'committed')) &&
      (!term || text.includes(term)),
  );
  const selectedIndex = selected
    ? matches.findIndex(({ family }) => family === selected)
    : -1;
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(
    page?.familyId === familyId
      ? page.index
      : Math.floor(Math.max(0, selectedIndex) / pageSize),
    pageCount - 1,
  );
  const offset = currentPage * pageSize;
  const entries = matches.slice(offset, offset + pageSize);
  const filtered = Boolean(query || category || secondary || coroner);
  const gotoPage = (index: number) => setPage({ familyId, index });

  return (
    <div className="investigations">
      <header className="inv-page-heading">
        <div>
          <p className="eyebrow">
            <Search size={15} aria-hidden="true" /> Finding archive
          </p>
          <h1>Morgue</h1>
          <p className="muted">
            Review archived failure families, assertion evidence, controls, and
            committed Coroner findings.
          </p>
        </div>
      </header>
      <AnalysisSummary experiment={experiment} />

      <section
        className="panel inv-classification"
        aria-labelledby={classTitle}
      >
        <div className="inv-panel-head">
          <div>
            <p className="eyebrow">Archive classification</p>
            <h2 id={classTitle}>Primary breakdown</h2>
          </div>
          <p className="muted inv-count">
            {number.format(families.length)} total families
          </p>
        </div>
        <div
          className="inv-categories"
          role="group"
          aria-label="Filter by primary classification"
        >
          {classifications.map((value) => (
            <button
              className="inv-category"
              type="button"
              data-tone={categoryTones[value]}
              aria-pressed={category === value}
              key={value}
              onClick={() => {
                setCategory(category === value ? '' : value);
                gotoPage(0);
              }}
            >
              <span>{value}</span>
              <strong className="mono">
                {number.format(primaryCounts.get(value) ?? 0)}
              </strong>
            </button>
          ))}
        </div>
        <div className="inv-secondary">
          <button
            type="button"
            className="inv-button"
            aria-pressed={secondary}
            onClick={() => {
              setSecondary(!secondary);
              gotoPage(0);
            }}
          >
            {expectedBehavior}:{' '}
            <strong className="mono">{number.format(secondaryCount)}</strong>
          </button>
          <p className="muted">
            Secondary label, not counted as additional families.
          </p>
        </div>
      </section>

      <div className="inv-morgue-layout">
        <section
          className="panel inv-family-index"
          aria-labelledby={indexTitle}
        >
          <div className="inv-panel-head">
            <div>
              <p className="eyebrow">Case index</p>
              <h2 id={indexTitle} ref={indexHeading} tabIndex={-1}>
                Finding families
              </h2>
            </div>
            <p className="mono muted inv-count" role="status">
              {number.format(matches.length)} of{' '}
              {number.format(families.length)} families
            </p>
          </div>
          <div className="inv-filters inv-family-filters">
            <label className="inv-search">
              Search families
              <input
                type="search"
                value={query}
                placeholder="Test, fingerprint, cell ID…"
                onChange={(event) => {
                  setQuery(event.target.value);
                  gotoPage(0);
                }}
              />
            </label>
            <label>
              Primary classification
              <select
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value as Category | '');
                  gotoPage(0);
                }}
              >
                <option value="">All classifications</option>
                {classifications.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Coroner coverage
              <select
                value={coroner}
                onChange={(event) => {
                  setCoroner(event.target.value);
                  gotoPage(0);
                }}
              >
                <option value="">All families</option>
                <option value="committed">Has a committed finding</option>
                <option value="missing">No committed findings</option>
              </select>
            </label>
            <button
              className="inv-button"
              type="button"
              disabled={!filtered}
              onClick={() => {
                setQuery('');
                setCategory('');
                setSecondary(false);
                setCoroner('');
                gotoPage(0);
              }}
            >
              <FilterX size={15} aria-hidden="true" /> Reset
            </button>
          </div>
          {secondary && (
            <p className="inv-filter-note mono">
              Filter active: secondary expected behavior
            </p>
          )}
          {entries.length ? (
            <>
              <ul className="inv-families">
                {entries.map(({ family }) => (
                  <li key={family.id}>
                    <Link
                      to={familyPath(family.id)}
                      className="inv-family-link"
                      aria-current={selected === family ? 'true' : undefined}
                      preventScrollReset
                      onClick={(event) => {
                        if (
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        )
                          return;
                        openedFrom.current = event.currentTarget;
                        if (selected === family) detailHeading.current?.focus();
                      }}
                    >
                      <span className="inv-family-meta">
                        <CategoryChip category={family.category} />
                        <span className="mono muted">
                          {number.format(family.affectedCellIds.length)} cells
                        </span>
                      </span>
                      <span className="inv-family-label">
                        <strong>
                          {family.test || family.suite || 'Untitled family'}
                        </strong>
                        <ChevronRight size={17} aria-hidden="true" />
                      </span>
                      <span className="mono muted inv-family-subtitle">
                        {family.test && family.suite ? family.suite : family.id}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <nav className="inv-pagination" aria-label="Finding family pages">
                <button
                  className="inv-button"
                  type="button"
                  disabled={currentPage === 0}
                  onClick={() => gotoPage(currentPage - 1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" /> Previous
                </button>
                <p className="mono muted" role="status">
                  Page {number.format(currentPage + 1)} of{' '}
                  {number.format(pageCount)}
                  <small>
                    {' '}
                    · {number.format(offset + 1)}–
                    {number.format(offset + entries.length)}
                  </small>
                </p>
                <button
                  className="inv-button"
                  type="button"
                  disabled={currentPage + 1 >= pageCount}
                  onClick={() => gotoPage(currentPage + 1)}
                >
                  Next <ChevronRight size={16} aria-hidden="true" />
                </button>
              </nav>
            </>
          ) : (
            <p className="empty">
              {families.length
                ? 'No families match the current filters.'
                : 'No finding families are recorded for this experiment.'}
            </p>
          )}
        </section>

        <section
          className="panel inv-evidence inv-morgue-evidence"
          aria-labelledby={detailTitle}
        >
          <p className="eyebrow">Evidence file</p>
          <h2 id={detailTitle} ref={detailHeading} tabIndex={-1}>
            Family evidence
          </h2>
          {selected ? (
            <>
              {selectedIndex < 0 && (
                <p className="inv-empty-inline">
                  This open family does not match the current filters.
                </p>
              )}
              <FamilyEvidence
                key={selected.id}
                family={selected}
                cells={cells}
              />
              <button
                className="inv-button inv-return"
                type="button"
                onClick={() => {
                  const origin = openedFrom.current;
                  if (
                    origin?.isConnected &&
                    origin.getAttribute('aria-current')
                  )
                    origin.focus();
                  else indexHeading.current?.focus();
                }}
              >
                <ArrowUpLeft size={15} aria-hidden="true" /> Return to index
              </button>
            </>
          ) : familyId !== null ? (
            <div className="inv-inspector-empty">
              <p>The requested family is not in this experiment’s archive.</p>
              <button
                className="inv-button"
                type="button"
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.delete('family');
                  setParams(next, { replace: true, preventScrollReset: true });
                  indexHeading.current?.focus();
                }}
              >
                Dismiss unavailable family
              </button>
            </div>
          ) : (
            <p className="inv-inspector-empty muted">
              Choose a family to inspect its classification, affected cells,
              representatives, and fingerprint variants.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
