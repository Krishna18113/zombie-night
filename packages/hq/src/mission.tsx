import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  Atom,
  Check,
  ClipboardList,
  Crosshair,
  FlaskConical,
  Grid3X3,
  Layers3,
  ScanLine,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { ExperimentLink as Link } from './experiment-link.js';
import { useState } from 'react';
import type { Archive, Experiment } from './archive.js';
import { ExecutionProvenance } from './aftercare.js';
import {
  elapsedMatrixTime,
  formatDuration,
  longestVerifiedInterval,
} from './timeline.js';

const num = new Intl.NumberFormat('en-US');
const count = (value: number | null) =>
  value === null ? '—' : num.format(value);

function MatrixSignal({ experiment }: { experiment: Experiment }) {
  const probes = experiment.cells.filter((cell) => cell.id !== 'baseline');
  const zones = [...new Set(probes.map((cell) => cell.timezone))];
  const locales = [...new Set(probes.map((cell) => cell.locale))];
  const byEnvironment = new Map(
    probes.map((cell) => [`${cell.timezone}|${cell.locale}`, cell]),
  );
  const [zone, setZone] = useState(zones[0] ?? '');
  const [locale, setLocale] = useState(locales[0] ?? '');
  const selected = byEnvironment.get(`${zone}|${locale}`);
  if (!probes.length)
    return <p className="muted">No probe cells in this archive.</p>;
  return (
    <section className="panel matrix-panel" aria-labelledby="matrix-title">
      <div className="matrix-heading">
        <div>
          <div className="eyebrow">01 / Environment map</div>
          <h2 id="matrix-title">Matrix signal</h2>
          <p className="muted">
            {count(probes.length)} recorded probes across {zones.length}{' '}
            timezones and {locales.length} locales. Select a cell to inspect its
            result; scroll the map to see every locale.
          </p>
        </div>
        <div className="matrix-legend mono" aria-label="Matrix legend">
          <span>
            <i className="square pass" /> Passed
          </span>
          <span>
            <i className="square fail" /> Failed
          </span>
          <span>
            <i className="square unknown" /> Unknown
          </span>
        </div>
      </div>
      <div
        className="matrix-scroll"
        role="region"
        aria-label="Timezone and locale result matrix"
        tabIndex={0}
      >
        <table className="matrix-table">
          <thead>
            <tr>
              <th scope="col" className="matrix-corner">
                Timezone / Locale
              </th>
              {locales.map((item) => (
                <th scope="col" key={item} className="matrix-locale">
                  <span>{item}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {zones.map((item, rowIndex) => (
              <tr key={item}>
                <th scope="row" className="matrix-zone">
                  {item}
                </th>
                {locales.map((column, columnIndex) => {
                  const cell = byEnvironment.get(`${item}|${column}`);
                  const isSelected = zone === item && locale === column;
                  return (
                    <td key={column}>
                      <button
                        type="button"
                        className={`matrix-cell ${cell?.status ?? 'unknown'} ${isSelected ? 'selected' : ''}`}
                        aria-label={`${item}, ${column}: ${cell?.status.replaceAll('_', ' ') ?? 'not recorded'}`}
                        aria-pressed={isSelected}
                        tabIndex={isSelected ? 0 : -1}
                        data-row={rowIndex}
                        data-column={columnIndex}
                        title={`${item} / ${column}: ${cell?.status.replaceAll('_', ' ') ?? 'not recorded'}`}
                        onClick={() => {
                          setZone(item);
                          setLocale(column);
                        }}
                        onKeyDown={(event) => {
                          const move = {
                            ArrowUp: [-1, 0],
                            ArrowDown: [1, 0],
                            ArrowLeft: [0, -1],
                            ArrowRight: [0, 1],
                          }[event.key];
                          if (!move) return;
                          event.preventDefault();
                          const nextRow = Math.max(
                            0,
                            Math.min(zones.length - 1, rowIndex + move[0]!),
                          );
                          const nextColumn = Math.max(
                            0,
                            Math.min(
                              locales.length - 1,
                              columnIndex + move[1]!,
                            ),
                          );
                          setZone(zones[nextRow]!);
                          setLocale(locales[nextColumn]!);
                          event.currentTarget
                            .closest('table')
                            ?.querySelector<HTMLButtonElement>(
                              `[data-row="${nextRow}"][data-column="${nextColumn}"]`,
                            )
                            ?.focus();
                        }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="matrix-inspector" aria-live="polite">
        <div className="matrix-controls">
          <label>
            Timezone
            <select
              value={zone}
              onChange={(event) => setZone(event.target.value)}
            >
              {zones.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label>
            Locale
            <select
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
            >
              {locales.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          <span
            className={`matrix-result-dot ${selected?.status ?? 'unknown'}`}
          />
          <strong>
            {selected?.status.replaceAll('_', ' ') ?? 'Not recorded'}
          </strong>
          <span className="muted">
            {selected?.reason ?? 'No reason recorded'}
          </span>
        </p>
      </div>
    </section>
  );
}

export function Mission({
  experiment,
  archive,
}: {
  experiment: Experiment;
  archive?: Archive;
}) {
  const cells = experiment.cells.filter(({ status }) => status !== 'unknown');
  const passed = cells.filter(({ status }) => status === 'passed').length;
  const failed = cells.length - passed;
  const elapsed = elapsedMatrixTime(experiment);
  const { execution } = experiment;
  const launcherElapsed = execution
    ? elapsedMatrixTime({
        startedAt: execution.startedAt,
        matrixFinishedAt: execution.finishedAt,
      })
    : null;
  const continuous = longestVerifiedInterval(experiment.events);
  const interruptions = experiment.events.filter(({ event }) =>
    [
      'experiment_stopped',
      'experiment_restarting',
      'worker_interrupted',
      'worker_recovered',
      'investigation_restarted',
    ].includes(event),
  );
  const thresholdDuration = launcherElapsed ?? elapsed;
  const threshold =
    thresholdDuration === null
      ? 'Not recorded'
      : thresholdDuration >= 6 * 60 * 60 * 1000
        ? 'Met'
        : 'Not met';
  const launcherText = formatDuration(
    launcherElapsed === null ? null : Math.round(launcherElapsed / 1000) * 1000,
  );
  const verified = experiment.families.filter(
    (family) => family.category === 'Verified application defect',
  ).length;
  const unresolved = experiment.families.filter(
    (family) => family.category === 'Unresolved finding',
  ).length;
  const portable = experiment.families.filter(
    (family) => family.category === 'Test portability issue',
  ).length;
  const pending =
    experiment.planned === null
      ? null
      : Math.max(0, experiment.planned - cells.length);
  const completion = experiment.planned
    ? Math.min(100, Math.round((cells.length / experiment.planned) * 100))
    : null;
  const reportAvailable = experiment.reports.length > 0;
  const found = experiment.analysis?.committedCoronerFindings;
  const confirmed = experiment.analysis?.confirmedFindings;
  const readOnlyShift = execution?.repairScope === 'none';
  const repairDemo = readOnlyShift
    ? archive?.experiments.find(
        (item) =>
          item.kind === 'fixture' &&
          item.repairs.some(({ diff }) => Boolean(diff)),
      )
    : undefined;
  const verificationDemo = readOnlyShift
    ? archive?.experiments.find(
        (item) =>
          item.kind === 'fixture' &&
          item.events.some(({ source }) => source === 'Warden') &&
          item.repairs.some(({ before, after }) => before && after),
      )
    : undefined;
  const event = (name: string) =>
    experiment.events.some((entry) => entry.event === name);
  const crew = [
    {
      name: 'Gravedigger',
      role: 'Prepare the pinned experiment',
      icon: Crosshair,
      mascot: '/art/gravedigger.png',
      status: event('experiment_created')
        ? readOnlyShift
          ? 'Experiment initialized'
          : 'Run initialized'
        : 'Not recorded',
      active: event('experiment_created'),
    },
    {
      name: 'Shift Workers',
      role: 'Execute environment cells',
      icon: Grid3X3,
      mascot: '/art/shift-worker.png',
      status:
        readOnlyShift &&
        experiment.planned !== null &&
        experiment.matrixFinishedAt
          ? `${count(cells.length)}/${count(experiment.planned)} cells completed`
          : cells.length
            ? `${count(cells.length)} results`
            : 'No results',
      active: cells.length > 0,
    },
    {
      name: 'Coroner',
      role: 'Investigate assertion failures',
      icon: ScanLine,
      mascot: '/art/coroner.png',
      status:
        confirmed !== undefined
          ? `${count(confirmed)} confirmed findings`
          : found !== undefined
            ? `${count(found)} committed`
            : event('finding_committed')
              ? 'Findings recorded'
              : 'Not recorded',
      active: Boolean(found || event('finding_committed')),
    },
    {
      name: 'Necromancer',
      role: 'Propose authorized repairs',
      icon: Wrench,
      mascot: '/art/necromancer.png',
      status: experiment.repairs.length
        ? `${experiment.repairs.length} candidate`
        : readOnlyShift
          ? 'Standby, read-only shift'
          : 'No candidate recorded',
      active: experiment.repairs.length > 0,
      demonstration: repairDemo,
      capability: 'Repair capability',
    },
    {
      name: 'Warden',
      role: 'Independently verify repairs',
      icon: ShieldCheck,
      mascot: '/art/warden.png',
      status:
        experiment.repairs[0]?.status ??
        (readOnlyShift
          ? 'Standby, no repair submitted'
          : 'No verification recorded'),
      active: experiment.repairs.length > 0,
      demonstration: verificationDemo,
      capability: 'Independent verification capability',
    },
    {
      name: 'Night Clerk',
      role: 'Summarize persisted evidence',
      icon: ClipboardList,
      mascot: '/art/night-clerk.png',
      status:
        readOnlyShift && event('report_recorded')
          ? 'Morning Report generated'
          : reportAvailable
            ? 'Report available'
            : 'No report available',
      active: reportAvailable,
    },
  ];
  return (
    <div className="mission">
      <section className="mission-hero">
        <div className="hero-copy">
          <div className="eyebrow hero-signal">
            <span className="status-dot" /> Forensic command center{' '}
            <span className="hero-slash">/</span> 01
          </div>
          <h1>
            Mission Control<span>.</span>
          </h1>
          <p className="tagline">Some bugs only come out at night.</p>
          <p className="hero-description">
            GRAVEYARD SHIFT is an autonomous software investigation system that
            tests code across timezones and locales, reproduces hidden failures,
            proposes authorized repairs and independently verifies them. Find
            environment-dependent failures before they reach production.
          </p>
          <div className="hero-links">
            <Link to="/slab" className="mission-action">
              Open The Slab <ArrowRight size={15} />
            </Link>
            <Link to="/morning-report" className="secondary-link">
              Morning report <ArrowDownRight size={15} />
            </Link>
          </div>
        </div>
        <div className="hero-visual">
          <div className="crew-art" aria-hidden="true">
            <span className="crew-art-moon" />
            <span className="crew-art-star crew-art-star-one">✦</span>
            <span className="crew-art-star crew-art-star-two">✧</span>
            <img src="/art/night-crew.png" alt="" />
            <span className="crew-art-caption mono">
              THE NIGHT CREW / ON DUTY
            </span>
          </div>
        </div>
      </section>
      {readOnlyShift && confirmed !== undefined && (
        <p className="panel reviewer-banner">
          <strong>Overnight results:</strong> {count(cells.length)} environment
          cells completed · {launcherText} launcher elapsed · {count(passed)}{' '}
          passed ·{' '}
          {count(
            cells.filter(({ status }) => status === 'assertion_failure').length,
          )}{' '}
          with assertion failures · {count(portable)} confirmed test portability
          findings.
        </p>
      )}
      <section className="panel info-panel" aria-label="Explore the evidence">
        <h2>Explore the evidence</h2>
        <ol className="reviewer-links">
          <li>
            <Link className="secondary-link" to="/slab">
              Inspect the environment matrix
            </Link>
          </li>
          <li>
            <Link className="secondary-link" to="/morgue">
              Understand reproduced failures
            </Link>
          </li>
          {repairDemo && (
            <li>
              <Link
                className="secondary-link"
                to="/workshop"
                experimentId={repairDemo.id}
              >
                Inspect repair and verification
              </Link>
            </li>
          )}
          <li>
            <Link className="secondary-link" to="/night-log">
              Inspect execution timestamps
            </Link>{' '}
            ·{' '}
            <Link className="secondary-link" to="/morning-report">
              Read the Morning Report
            </Link>
          </li>
        </ol>
      </section>
      <MatrixSignal experiment={experiment} />
      <div className="section-head">
        <div>
          <div className="eyebrow">01 / Experiment telemetry</div>
          <h2>Run overview</h2>
        </div>
        <span className="chip">
          <span className="status-dot" />{' '}
          {experiment.matrixFinishedAt
            ? 'Matrix complete'
            : 'Incomplete archive'}
        </span>
      </div>
      <div className="metric-grid">
        <article className="panel metric">
          <span className="eyebrow">
            <FlaskConical size={15} /> Environments
          </span>
          <strong>{count(cells.length)}</strong>
          <span className="muted">
            {experiment.planned === null
              ? 'Plan size unavailable'
              : `${count(experiment.planned)} planned · ${count(pending)} pending`}
          </span>
        </article>
        <article className="panel metric">
          <span className="eyebrow">
            <Check size={15} /> Passed
          </span>
          <strong className="tone-success">{count(passed)}</strong>
          <span className="muted">Successful test executions</span>
        </article>
        <article className="panel metric">
          <span className="eyebrow">
            <Activity size={15} /> Failed
          </span>
          <strong className="tone-danger">{count(failed)}</strong>
          <span className="muted">Failed cells, not defect count</span>
        </article>
        <article className="panel metric">
          <span className="eyebrow">
            <Layers3 size={15} /> Completion
          </span>
          <strong>{completion === null ? '—' : `${completion}%`}</strong>
          {completion !== null && (
            <progress
              aria-label="Matrix completion"
              value={completion}
              max={100}
            />
          )}
        </article>
      </div>
      <div className="mission-detail">
        <section className="panel info-panel">
          <div className="eyebrow">02 / Execution clock</div>
          <h2>Duration evidence</h2>
          <dl className="fact-list">
            <div>
              <dt>Launcher elapsed</dt>
              <dd>{launcherText}</dd>
            </div>
            <div>
              <dt>Matrix elapsed</dt>
              <dd>{formatDuration(elapsed)}</dd>
            </div>
            <div>
              <dt>
                {execution
                  ? 'Matrix ledger start-to-finish span'
                  : 'Longest evidenced continuous interval'}
              </dt>
              <dd>{formatDuration(continuous)}</dd>
            </div>
            <div>
              <dt>Six-hour elapsed threshold</dt>
              <dd>
                {threshold}
                {threshold === 'Met' && interruptions.length > 0
                  ? ' (includes recorded interruptions)'
                  : ''}
              </dd>
            </div>
            <div>
              <dt>Recorded interruptions</dt>
              <dd>
                {interruptions.length
                  ? 'Stop, restart or recovery receipts present'
                  : experiment.matrixLedgerEvents !== undefined
                    ? 'None'
                    : 'No interruption receipts projected'}
              </dd>
            </div>
            <div>
              <dt>Matrix ledger events</dt>
              <dd>
                {experiment.matrixLedgerEvents === undefined
                  ? 'Not recorded'
                  : count(experiment.matrixLedgerEvents)}
              </dd>
            </div>
          </dl>
          <p className="muted">
            Persisted timestamps establish elapsed time, not independent proof
            of uninterrupted or unattended operation.
          </p>
          <Link className="secondary-link" to="/night-log">
            Inspect recovery boundaries <ArrowRight size={14} />
          </Link>
        </section>
        <section className="panel info-panel">
          <div className="eyebrow">03 / Coroner ledger</div>
          <h2>Failure investigation</h2>
          <dl className="fact-list">
            {experiment.analysis?.confirmedFindings !== undefined && (
              <div>
                <dt>Confirmed findings</dt>
                <dd>{count(experiment.analysis.confirmedFindings)}</dd>
              </div>
            )}
            <div>
              <dt>Original fingerprints</dt>
              <dd>
                {count(experiment.analysis?.assertionFingerprints ?? null)}
              </dd>
            </div>
            <div>
              <dt>Root-cause families</dt>
              <dd>
                {count(experiment.analysis ? experiment.families.length : null)}
              </dd>
            </div>
            <div>
              <dt>Test portability</dt>
              <dd>{count(experiment.analysis ? portable : null)}</dd>
            </div>
            <div>
              <dt>Verified application defects</dt>
              <dd>{count(experiment.analysis ? verified : null)}</dd>
            </div>
            <div>
              <dt>Unresolved findings</dt>
              <dd>{count(experiment.analysis ? unresolved : null)}</dd>
            </div>
          </dl>
          <Link className="secondary-link" to="/morgue">
            Inspect evidence <ArrowRight size={14} />
          </Link>
        </section>
      </div>
      <ExecutionProvenance experiment={experiment} />
      <section className="panel crew-panel">
        <div className="section-head">
          <div>
            <div className="eyebrow">04 / Agent lifecycle</div>
            <h2>The night crew</h2>
          </div>
          <span className="chip">
            <Atom size={16} /> Omega / orchestration
          </span>
        </div>
        <ol className="crew-list">
          {crew.map(
            (
              {
                name,
                role,
                status,
                icon: Icon,
                mascot,
                active,
                demonstration,
                capability,
              },
              i,
            ) => (
              <li key={name}>
                <div className="crew-index mono">
                  <Icon size={18} aria-hidden="true" />{' '}
                  {String(i + 1).padStart(2, '0')}
                </div>
                <div className="crew-portrait">
                  <img
                    src={mascot}
                    alt={`${name} zombie mascot`}
                    loading="lazy"
                  />
                </div>
                <strong>{name}</strong>
                <span className="muted">{role}</span>
                <span className={`crew-state mono ${active ? 'recorded' : ''}`}>
                  {status}
                </span>
                {demonstration && (
                  <span className="muted">
                    {capability} demonstrated in the{' '}
                    <Link
                      className="secondary-link"
                      to="/workshop"
                      experimentId={demonstration.id}
                    >
                      controlled repair experiment
                    </Link>
                    .
                  </span>
                )}
              </li>
            ),
          )}
        </ol>
        <p className="muted crew-note">
          {readOnlyShift &&
            'Read-only discovery shifts intentionally do not authorize source modifications. '}
          Statuses describe archived evidence, not current agent activity.
        </p>
      </section>
    </div>
  );
}
