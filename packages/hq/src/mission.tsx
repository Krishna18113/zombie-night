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
import { Link } from 'react-router';
import type { Experiment } from './archive.js';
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
  const col = new Map(locales.map((locale, i) => [locale, i]));
  const row = new Map(zones.map((zone, i) => [zone, i]));
  if (!probes.length)
    return <p className="muted">No probe cells in this archive.</p>;
  return (
    <svg
      className="matrix-signal"
      role="img"
      aria-label={`${probes.length} recorded matrix probes across ${zones.length} timezones and ${locales.length} locales`}
      viewBox={`0 0 ${locales.length * 10} ${zones.length * 6}`}
      preserveAspectRatio="xMidYMid meet"
    >
      {probes.map((cell) => (
        <rect
          key={cell.id}
          x={(col.get(cell.locale) ?? 0) * 10}
          y={(row.get(cell.timezone) ?? 0) * 6}
          width="8"
          height="4"
          rx=".8"
          className={
            cell.status === 'passed'
              ? 'signal-pass'
              : cell.status === 'unknown'
                ? 'signal-unknown'
                : 'signal-fail'
          }
        />
      ))}
    </svg>
  );
}

export function Mission({ experiment }: { experiment: Experiment }) {
  const cells = experiment.cells.filter(({ status }) => status !== 'unknown');
  const passed = cells.filter(({ status }) => status === 'passed').length;
  const failed = cells.length - passed;
  const elapsed = elapsedMatrixTime(experiment);
  const continuous = longestVerifiedInterval(experiment.events);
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
  const event = (name: string) =>
    experiment.events.some((entry) => entry.event === name);
  const crew = [
    {
      name: 'Gravedigger',
      role: 'Prepare the pinned experiment',
      icon: Crosshair,
      status: event('experiment_created') ? 'Run initialized' : 'Not recorded',
      active: event('experiment_created'),
    },
    {
      name: 'Shift Workers',
      role: 'Execute environment cells',
      icon: Grid3X3,
      status: cells.length ? `${count(cells.length)} results` : 'No results',
      active: cells.length > 0,
    },
    {
      name: 'Coroner',
      role: 'Investigate assertion failures',
      icon: ScanLine,
      status:
        found !== undefined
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
      status: experiment.repairs.length
        ? `${experiment.repairs.length} candidate`
        : 'No candidate recorded',
      active: experiment.repairs.length > 0,
    },
    {
      name: 'Warden',
      role: 'Independently verify repairs',
      icon: ShieldCheck,
      status: experiment.repairs[0]?.status ?? 'No verification recorded',
      active: experiment.repairs.length > 0,
    },
    {
      name: 'Night Clerk',
      role: 'Summarize persisted evidence',
      icon: ClipboardList,
      status: reportAvailable ? 'Report available' : 'No report available',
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
            Autonomous environmental testing, failure investigation and
            remediation. Powered by Omega, Tirion and SonarQube.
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
          <div className="visual-label mono">
            <span>
              <Activity size={14} /> MATRIX SIGNAL
            </span>
            <span>ARCHIVE / {experiment.id.slice(0, 8)}</span>
          </div>
          <MatrixSignal experiment={experiment} />
          <div className="visual-label mono">
            <span>
              <i className="square pass" /> PASS <i className="square fail" />{' '}
              FAIL
            </span>
            <span>RECORDED CELLS ONLY</span>
          </div>
        </div>
      </section>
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
              <dt>Matrix elapsed</dt>
              <dd>{formatDuration(elapsed)}</dd>
            </div>
            <div>
              <dt>Longest evidenced continuous interval</dt>
              <dd>{formatDuration(continuous)}</dd>
            </div>
            <div>
              <dt>Six-hour qualification</dt>
              <dd>Not claimed</dd>
            </div>
          </dl>
          <Link className="secondary-link" to="/night-log">
            Inspect recovery boundaries <ArrowRight size={14} />
          </Link>
        </section>
        <section className="panel info-panel">
          <div className="eyebrow">03 / Coroner ledger</div>
          <h2>Failure investigation</h2>
          <dl className="fact-list">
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
          {crew.map(({ name, role, status, icon: Icon, active }, i) => (
            <li key={name}>
              <div className="crew-index mono">
                <Icon size={18} aria-hidden="true" />{' '}
                {String(i + 1).padStart(2, '0')}
              </div>
              <strong>{name}</strong>
              <span className="muted">{role}</span>
              <span className={`crew-state mono ${active ? 'recorded' : ''}`}>
                {status}
              </span>
            </li>
          ))}
        </ol>
        <p className="muted crew-note">
          Statuses describe archived evidence, not current agent activity.
        </p>
      </section>
    </div>
  );
}
