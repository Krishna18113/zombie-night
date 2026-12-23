import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ChevronsLeft,
  ChevronsRight,
  Clock3,
  FileText,
  ShieldCheck,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { ExperimentLink as Link } from './experiment-link.js';
import { classifications, type Experiment } from './archive.js';
import {
  chronologicalEvents,
  elapsedMatrixTime,
  formatDuration,
  isMatrixEvent,
  longestVerifiedInterval,
  verifiedMatrixIntervals,
  type TimelineEvent,
} from './timeline.js';
import './aftercare.css';

type ViewProps = { experiment: Experiment };
type Repair = Experiment['repairs'][number];
const number = new Intl.NumberFormat('en-US');
const count = (n: number) => number.format(n);
const humanize = (value: string) => value.toLowerCase().replaceAll('_', ' ');

function ViewHeading({
  code,
  title,
  children,
  badge,
}: {
  code: string;
  title: string;
  children: ReactNode;
  badge: string;
}) {
  return (
    <header className="aftercare-heading panel">
      <div>
        <div className="eyebrow">{code}</div>
        <h1>
          {title}
          <span aria-hidden="true">.</span>
        </h1>
        <p className="muted">{children}</p>
      </div>
      <span className="chip">{badge}</span>
    </header>
  );
}

function SectionHeading({ code, title }: { code: string; title: string }) {
  return (
    <div className="aftercare-section-title">
      <div className="eyebrow">{code}</div>
      <h2>{title}</h2>
    </div>
  );
}

function Diff({ diff }: { diff: string }) {
  return (
    <div
      className="aftercare-diff-scroll"
      tabIndex={0}
      role="region"
      aria-label="Candidate patch diff"
    >
      <pre className="aftercare-diff mono">
        <code>
          {diff
            .replace(/\r?\n$/, '')
            .split(/\r?\n/)
            .map((line, i) => {
              const kind =
                /^(diff |index |--- |\+\+\+ |new file|deleted file|rename )/.test(
                  line,
                )
                  ? 'meta'
                  : line.startsWith('@@')
                    ? 'hunk'
                    : line.startsWith('+')
                      ? 'add'
                      : line.startsWith('-')
                        ? 'remove'
                        : 'context';
              return (
                <span className={`aftercare-diff-${kind}`} key={i}>
                  {line}
                  {'\n'}
                </span>
              );
            })}
        </code>
      </pre>
    </div>
  );
}

function Probe({ label, result }: { label: string; result: Repair['before'] }) {
  return (
    <div className="aftercare-probe">
      <dt className="eyebrow">{label}</dt>
      <dd>
        {result ? (
          <>
            <span
              className={`chip ${result.status === 'passed' ? 'aftercare-success' : result.status === 'assertion_failure' ? 'aftercare-danger' : 'aftercare-warning'}`}
            >
              {humanize(result.status)}
            </span>
            <span className="mono muted">
              {formatDuration(result.durationMs)}
            </span>
            <p className="muted">{result.reason}</p>
          </>
        ) : (
          <span className="muted">Not recorded</span>
        )}
      </dd>
    </div>
  );
}

function RepairCard({ repair, index }: { repair: Repair; index: number }) {
  const gateMatches = Boolean(
    repair.revision && repair.sonar?.revision === repair.revision,
  );
  const gatePasses = gateMatches && repair.sonar?.gate === 'OK';
  // A contradictory archive cannot establish verification; retain the recorded verdict below.
  const withheld = repair.status === 'VERIFIED' && !gatePasses;
  const verdict = withheld ? 'NEEDS_REVIEW' : repair.status;
  return (
    <article className="panel aftercare-panel aftercare-repair">
      <header className="aftercare-split">
        <SectionHeading
          code={`Candidate / ${String(index + 1).padStart(2, '0')}`}
          title="Candidate patch"
        />
        <span
          className={`chip mono ${verdict === 'NEEDS_REVIEW' ? 'aftercare-warning' : verdict === 'VERIFIED' ? 'aftercare-success' : verdict === 'REJECTED' ? 'aftercare-danger' : ''}`}
        >
          <ShieldCheck size={15} aria-hidden="true" />
          {verdict}
        </span>
      </header>
      <dl className="aftercare-identifiers">
        <div>
          <dt className="eyebrow">Repair ID</dt>
          <dd className="mono">{repair.id}</dd>
        </div>
        <div>
          <dt className="eyebrow">Finding ID</dt>
          <dd className="mono">{repair.findingId}</dd>
        </div>
        <div>
          <dt className="eyebrow">Candidate revision</dt>
          <dd className="mono">{repair.revision || 'Not recorded'}</dd>
        </div>
        <div>
          <dt className="eyebrow">Original failing test</dt>
          <dd>{repair.originalTest || 'Not recorded'}</dd>
        </div>
      </dl>
      <div className="aftercare-repair-grid">
        <section className="aftercare-inset">
          <h3>Archived diff</h3>
          {repair.diff ? (
            <Diff diff={repair.diff} />
          ) : (
            <p className="empty">No candidate diff was projected.</p>
          )}
        </section>
        <section className="aftercare-inset">
          <h3>Warden verification</h3>
          <p>
            {withheld
              ? 'Needs review: the archive does not contain a passing gate for this candidate revision.'
              : repair.reason}
          </p>
          {withheld && (
            <p className="muted">
              Recorded Warden verdict: <code>{repair.status}</code> —{' '}
              {repair.reason}
            </p>
          )}
          <dl className="aftercare-probes">
            <Probe label="Before / original" result={repair.before} />
            <Probe label="After / candidate" result={repair.after} />
          </dl>
          <div className="aftercare-gate">
            <strong>SonarQube quality gate</strong>
            {repair.sonar ? (
              <>
                <span
                  className={`mono ${gatePasses ? 'aftercare-success' : 'aftercare-warning'}`}
                >
                  {repair.sonar.gate} ·{' '}
                  {gateMatches
                    ? 'Candidate revision'
                    : 'Revision mismatch or missing'}
                </span>
                <code className="mono muted">{repair.sonar.revision}</code>
              </>
            ) : (
              <span className="aftercare-warning">
                No revision-bound gate recorded.
              </span>
            )}
          </div>
        </section>
      </div>
      <dl className="aftercare-identifiers">
        <div>
          <dt className="eyebrow">Regression locations</dt>
          <dd>
            {repair.regressionLocations.length ? (
              <ul className="aftercare-plain-list mono">
                {repair.regressionLocations.map((path, i) => (
                  <li key={i}>{path}</li>
                ))}
              </ul>
            ) : (
              'Not recorded'
            )}
          </dd>
        </div>
        <div>
          <dt className="eyebrow">Affected matrix cells</dt>
          <dd>
            {repair.affectedCellIds.length ? (
              <ul className="aftercare-chip-list">
                {repair.affectedCellIds.map((id, i) => (
                  <li className="chip mono" key={i}>
                    {id}
                  </li>
                ))}
              </ul>
            ) : (
              'None listed in the archive'
            )}
          </dd>
        </div>
      </dl>
    </article>
  );
}

export function Workshop({ experiment }: ViewProps) {
  const warden = chronologicalEvents(
    experiment.events.filter(
      (event) => event.source.toLowerCase() === 'warden',
    ),
  );
  return (
    <div className="aftercare">
      <ViewHeading
        code="04 / Repair evidence"
        title="The Workshop"
        badge={
          experiment.kind === 'fixture'
            ? 'Controlled fixture'
            : 'Discovery archive'
        }
      >
        Inspect the retained candidate patch and Warden’s independent checks.
        This archive cannot apply or publish a repair.
      </ViewHeading>
      {experiment.kind === 'fixture' && experiment.repairMatrix && (
        <section className="panel aftercare-panel">
          <h2>What this repair demonstration shows</h2>
          <p>
            The controlled fixture tests a Tirion-generated candidate patch
            across {count(experiment.cells.length)} environment cells. Warden
            independently reran the regression and matrix.
          </p>
          <dl className="aftercare-facts">
            <Fact label="Previously failing cells passed">
              {count(experiment.repairMatrix.fixed)}
            </Fact>
            <Fact label="Previously passing cells still passed">
              {count(experiment.repairMatrix.stillPassing)}
            </Fact>
            <Fact label="New failures">
              {count(experiment.repairMatrix.introduced)}
            </Fact>
          </dl>
          {experiment.repairs.some(
            ({ status, sonar, before, after }) =>
              status === 'NEEDS_REVIEW' &&
              !sonar &&
              before?.status === 'assertion_failure' &&
              after?.status === 'passed',
          ) && (
            <p>
              Independent behavioral verification succeeded. Final acceptance
              remains <strong>NEEDS_REVIEW</strong> because no revision-bound
              SonarQube gate was recorded.
            </p>
          )}
        </section>
      )}
      {experiment.repairs.length ? (
        experiment.repairs.map((repair, index) => (
          <RepairCard key={repair.id} repair={repair} index={index} />
        ))
      ) : (
        <section className="panel empty">
          <h2>No repair candidate recorded</h2>
          <p className="muted">
            {experiment.execution?.repairScope === 'none'
              ? 'Read-only shift: no repairs were authorized. Select the controlled fixture to inspect the Tirion patch and Warden evidence.'
              : 'The selected archive contains no projected patch or Warden verdict.'}
          </p>
          <Link to="/morgue" className="aftercare-link">
            Inspect findings <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </section>
      )}
      {warden.length > 0 && (
        <section className="panel aftercare-panel">
          <SectionHeading code="Verification ledger" title="Warden receipts" />
          <ReceiptList events={warden} />
        </section>
      )}
    </div>
  );
}

const matrixLabels = new Map([
  ['experiment_created', 'Matrix created'],
  ['experiment_started', 'Matrix start'],
  ['experiment_restarting', 'Matrix restart'],
  ['experiment_stopped', 'Matrix stop'],
  ['experiment_finished', 'Matrix finished'],
  ['checkpoint', 'Matrix checkpoint'],
  ['worker_recovered', 'Interrupted worker recovered'],
  ['worker_interrupted', 'Interrupted worker attempt'],
]);
const recoveryTypes = new Set([
  'experiment_restarting',
  'experiment_stopped',
  'worker_recovered',
  'worker_interrupted',
]);
const isCoronerRestart = ({ event, source }: TimelineEvent) =>
  source.toLowerCase() === 'coroner' && event === 'investigation_restarted';
const isRecoveryEvent = (event: TimelineEvent) =>
  (isMatrixEvent(event) && recoveryTypes.has(event.event)) ||
  isCoronerRestart(event);
const eventLabel = (event: TimelineEvent) =>
  (isMatrixEvent(event) ? matrixLabels.get(event.event) : undefined) ??
  (isCoronerRestart(event) ? 'Coroner relaunch' : humanize(event.event));

const localClock = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  timeZoneName: 'short',
  hourCycle: 'h23',
});
type Clock = 'UTC' | 'Local';
function Timestamp({ value, clock = 'UTC' }: { value: string; clock?: Clock }) {
  const date = new Date(value);
  const utc = date.toISOString().replace('T', ' ').replace('Z', ' UTC');
  return (
    <time
      className="mono"
      dateTime={value}
      title={clock === 'Local' ? utc : undefined}
    >
      {clock === 'UTC' ? utc : localClock.format(date)}
    </time>
  );
}

function ReceiptList({ events }: { events: readonly TimelineEvent[] }) {
  return (
    <ol className="aftercare-receipts">
      {events.map((event, i) => {
        const warning =
          isRecoveryEvent(event) || event.event === 'NEEDS_REVIEW';
        return (
          <li
            key={i}
            className={warning ? 'aftercare-receipt-warning' : undefined}
          >
            <Timestamp value={event.timestamp} />
            <strong className={warning ? 'aftercare-warning' : undefined}>
              {eventLabel(event)}
            </strong>
            {event.detail && <span className="muted">{event.detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function TimingEvidence({ experiment }: ViewProps) {
  const longest = useMemo(
    () => longestVerifiedInterval(experiment.events),
    [experiment.events],
  );
  return (
    <div className="aftercare-timing">
      <div>
        <span className="eyebrow">Actual matrix elapsed</span>
        <strong>{formatDuration(elapsedMatrixTime(experiment))}</strong>
        <p className="muted">
          Wall time between the archived matrix start and finish, including any
          stops.
        </p>
      </div>
      <div>
        <span className="eyebrow">
          {experiment.execution
            ? 'Matrix ledger start-to-finish span'
            : 'Longest verified interval'}
        </span>
        <strong>{formatDuration(longest)}</strong>
        <p className="muted">
          The ledger records invocation boundaries, not independent process or
          operator telemetry. No six-hour unattended qualification is claimed.
        </p>
      </div>
    </div>
  );
}

const intervalEnd = {
  experiment_finished: 'Recorded matrix finish',
  experiment_stopped: 'Recorded matrix stop',
  last_observation: 'Last observed matrix activity',
};

function IntervalReceipts({
  events,
  clock,
}: {
  events: Experiment['events'];
  clock: Clock;
}) {
  const intervals = useMemo(() => verifiedMatrixIntervals(events), [events]);
  if (!intervals.length) return null;
  return (
    <details className="aftercare-intervals">
      <summary>View interval boundaries ({count(intervals.length)})</summary>
      <div
        className="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Verified matrix interval boundaries"
      >
        <table className="aftercare-table">
          <thead>
            <tr>
              <th scope="col">Invocation start ({clock})</th>
              <th scope="col">Evidence ends ({clock})</th>
              <th scope="col">Duration</th>
              <th scope="col">End evidence</th>
            </tr>
          </thead>
          <tbody>
            {intervals.map((interval, i) => (
              <tr key={i}>
                <td>
                  <Timestamp value={interval.startedAt} clock={clock} />
                </td>
                <td>
                  <Timestamp value={interval.endedAt} clock={clock} />
                </td>
                <td className="mono">{formatDuration(interval.durationMs)}</td>
                <td className="muted">{intervalEnd[interval.endEvidence]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const PAGE_SIZE = 25;

export function NightLog({ experiment }: ViewProps) {
  return <NightLogLedger key={experiment.id} experiment={experiment} />;
}

function NightLogLedger({ experiment }: ViewProps) {
  const [clock, setClock] = useState<Clock>('UTC');
  const [source, setSource] = useState<string | null>(null);
  const [eventType, setEventType] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const ordered = useMemo(
    () => chronologicalEvents(experiment.events),
    [experiment.events],
  );
  const sources = [...new Set(ordered.map((event) => event.source))].sort(
    (a, b) => a.localeCompare(b, 'en'),
  );
  const fromSource =
    source === null
      ? ordered
      : ordered.filter((event) => event.source === source);
  const eventOptions = [
    ...new Map(
      fromSource.map((event) => [
        event.event,
        source === null ? humanize(event.event) : eventLabel(event),
      ]),
    ),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const query = search.trim().toLowerCase();
  const visible = fromSource.filter(
    (event) =>
      (eventType === null || event.event === eventType) &&
      (!query ||
        `${event.source} ${event.event} ${eventLabel(event)} ${event.detail}`
          .toLowerCase()
          .includes(query)),
  );
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const offset = (current - 1) * PAGE_SIZE;
  const rows = visible.slice(offset, offset + PAGE_SIZE);
  return (
    <div className="aftercare">
      <ViewHeading
        code="05 / Event ledger"
        title="Night Log"
        badge={`${count(ordered.length)} archived events`}
      >
        Read the projected receipts in chronological order. A checkpoint saves
        progress; a matrix restart starts a new execution interval.
      </ViewHeading>
      <section className="panel aftercare-panel">
        <SectionHeading code="01 / Clock analysis" title="Execution timing" />
        <TimingEvidence experiment={experiment} />
        <IntervalReceipts events={experiment.events} clock={clock} />
      </section>
      <section className="panel aftercare-panel">
        <header className="aftercare-split">
          <SectionHeading
            code="02 / Receipts · oldest first"
            title="Event timeline"
          />
          <div
            className="aftercare-clock"
            role="group"
            aria-label="Timeline time zone"
          >
            <Clock3 size={16} aria-hidden="true" />
            {(['UTC', 'Local'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={clock === option}
                onClick={() => setClock(option)}
              >
                {option}
              </button>
            ))}
          </div>
        </header>
        {ordered.length > 0 && (
          <div className="aftercare-filters">
            <label>
              <span className="eyebrow">Source</span>
              <select
                value={source ?? ''}
                onChange={(e) => {
                  setSource(e.target.value || null);
                  setEventType(null);
                  setPage(1);
                }}
              >
                <option value="">All sources</option>
                {sources.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="eyebrow">Event type</span>
              <select
                value={eventType ?? ''}
                onChange={(e) => {
                  setEventType(e.target.value || null);
                  setPage(1);
                }}
              >
                <option value="">All event types</option>
                {eventOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="eyebrow">Search receipts</span>
              <input
                type="search"
                value={search}
                placeholder="Cell, event or detail…"
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </label>
          </div>
        )}
        {rows.length ? (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Timeline receipts"
          >
            <table className="aftercare-table">
              <thead>
                <tr>
                  <th scope="col">Timestamp ({clock})</th>
                  <th scope="col">Source</th>
                  <th scope="col">Event</th>
                  <th scope="col">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((event, i) => (
                  <tr key={offset + i}>
                    <td>
                      <Timestamp value={event.timestamp} clock={clock} />
                    </td>
                    <td>
                      <span className="chip mono">{event.source}</span>
                    </td>
                    <th
                      scope="row"
                      className={
                        isRecoveryEvent(event) ? 'aftercare-warning' : undefined
                      }
                    >
                      {eventLabel(event)}
                    </th>
                    <td className="muted">{event.detail || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty" role="status">
            {ordered.length
              ? 'No receipts match these filters.'
              : 'No timeline receipts were projected for this experiment.'}
          </p>
        )}
        {visible.length > 0 && (
          <div className="aftercare-pagination">
            <span className="mono muted" role="status">
              {count(offset + 1)}–{count(offset + rows.length)} of{' '}
              {count(visible.length)} events · Page {count(current)} of{' '}
              {count(pageCount)}
            </span>
            <div>
              <button
                type="button"
                aria-label="First page"
                onClick={() => setPage(1)}
                disabled={current === 1}
              >
                <ChevronsLeft size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setPage(current - 1)}
                disabled={current === 1}
              >
                <ArrowLeft size={14} aria-hidden="true" /> Previous
              </button>
              <button
                type="button"
                onClick={() => setPage(current + 1)}
                disabled={current === pageCount}
              >
                Next <ArrowRight size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Last page"
                onClick={() => setPage(pageCount)}
                disabled={current === pageCount}
              >
                <ChevronsRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="mono">{children}</dd>
    </div>
  );
}

function Classifications({ experiment }: ViewProps) {
  return (
    <section className="panel aftercare-panel">
      <SectionHeading code="02 / Findings" title="Failure classifications" />
      {experiment.families.length || experiment.analysis ? (
        <>
          <p className="muted">
            {count(experiment.families.length)} projected families. Related
            behavior is a secondary label, not another failure family.
          </p>
          <dl className="aftercare-facts">
            {classifications.map((category) => {
              const primary = experiment.families.filter(
                (family) => family.category === category,
              ).length;
              const related = experiment.families.filter(
                (family) => family.relatedBehavior === category,
              ).length;
              return (
                <Fact key={category} label={category}>
                  {count(primary)}
                  {related > 0 && (
                    <span className="muted"> · {count(related)} related</span>
                  )}
                </Fact>
              );
            })}
          </dl>
          <Link className="aftercare-link" to="/morgue">
            Review family evidence <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </>
      ) : (
        <p className="empty">No classification summary was projected.</p>
      )}
    </section>
  );
}

function RecoverySummary({ experiment }: ViewProps) {
  const recovery = chronologicalEvents(
    experiment.events.filter(isRecoveryEvent),
  );
  return (
    <section className="panel aftercare-panel">
      <SectionHeading
        code="03 / Continuity audit"
        title="Execution & recovery"
      />
      <TimingEvidence experiment={experiment} />
      {recovery.length ? (
        <>
          <dl className="aftercare-facts">
            <Fact label="Matrix stops">
              {count(
                recovery.filter((event) => event.event === 'experiment_stopped')
                  .length,
              )}
            </Fact>
            <Fact label="Matrix restarts">
              {count(
                recovery.filter(
                  (event) => event.event === 'experiment_restarting',
                ).length,
              )}
            </Fact>
            <Fact label="Interrupted workers recovered">
              {count(
                recovery.filter((event) => event.event === 'worker_recovered')
                  .length,
              )}
            </Fact>
            <Fact label="Coroner relaunches">
              {count(recovery.filter(isCoronerRestart).length)}
            </Fact>
          </dl>
          <ReceiptList events={recovery.slice(0, 6)} />
          {recovery.length > 6 && (
            <p className="muted">
              Showing the first 6 of {count(recovery.length)} recovery receipts.
            </p>
          )}
        </>
      ) : (
        <p className="muted">
          No matrix interruptions, worker recoveries or Coroner relaunches were
          projected.
        </p>
      )}
      <Link className="aftercare-link" to="/night-log">
        Open the event ledger <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </section>
  );
}

function ReportSnapshots({ experiment }: ViewProps) {
  return (
    <section className="panel aftercare-panel">
      <SectionHeading code="04 / Saved artifacts" title="Report snapshots" />
      {experiment.reports.length ? (
        <>
          <p className="muted">
            These read-only summaries contain the evidence selected for this
            archive, not raw run files.
          </p>
          <ul className="aftercare-snapshots">
            {experiment.reports.map((report) => (
              <li key={report.file}>
                <a
                  href={import.meta.env.BASE_URL + 'evidence/' + report.file}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${report.format} snapshot (opens in a new tab)`}
                >
                  <FileText size={19} aria-hidden="true" />
                  <strong>{report.format}</strong>
                  <span className="mono muted">{report.file}</span>
                  <ArrowDownRight size={17} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="empty">
          No safe report snapshots were projected for this experiment.
        </p>
      )}
    </section>
  );
}

const percent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 1,
});

export function ExecutionProvenance({ experiment }: ViewProps) {
  const execution = experiment.execution;
  if (!execution) return null;
  return (
    <section className="panel aftercare-panel">
      <SectionHeading code="Archive evidence" title="Execution provenance" />
      <dl className="aftercare-identifiers">
        <Fact label="Experiment ID">
          <code>{experiment.id}</code>
        </Fact>
        <Fact label="Target version">{execution.targetVersion}</Fact>
        <Fact label="Upstream revision">
          <code>{experiment.revision}</code>
        </Fact>
        <Fact label="Runner execution revision">
          <code>{execution.revision}</code>
        </Fact>
        <Fact label="Dashboard build commit">
          <code>{import.meta.env.VITE_APP_REVISION || 'Not recorded'}</code>
        </Fact>
        <Fact label="Launcher start / finish (UTC)">
          <Timestamp value={execution.startedAt} /> /{' '}
          <Timestamp value={execution.finishedAt} />
        </Fact>
        <Fact label="Execution mode">
          Docker · {execution.workers} worker(s)
        </Fact>
        <Fact label="Investigation / repair policy">
          {execution.investigationLimit} findings · read-only
        </Fact>
        <Fact label="Process result">
          Completed successfully · exit {execution.exitCode}
        </Fact>
      </dl>
    </section>
  );
}

export function MorningReport({ experiment }: ViewProps) {
  const recorded = experiment.cells.filter((cell) => cell.status !== 'unknown');
  const observedZones = new Set(recorded.map((cell) => cell.timezone)).size;
  const observedLocales = new Set(recorded.map((cell) => cell.locale)).size;
  const passed = recorded.filter((cell) => cell.status === 'passed').length;
  const { analysis, planned } = experiment;
  return (
    <div className="aftercare">
      <ViewHeading
        code="06 / Night Clerk briefing"
        title="Morning Report"
        badge={
          experiment.kind === 'fixture'
            ? 'Controlled fixture'
            : 'Discovery archive'
        }
      >
        {experiment.label} · Archived matrix results, failure classifications,
        recovery receipts and report snapshots.
      </ViewHeading>
      <div className="aftercare-report-grid">
        <section className="panel aftercare-panel">
          <SectionHeading
            code="01 / Archive coverage"
            title="Matrix & analysis"
          />
          <div className="aftercare-coverage">
            <div className="aftercare-split">
              <span className="eyebrow">Committed matrix results</span>
              <strong>
                {count(recorded.length)}
                {planned !== null && (
                  <span className="muted"> / {count(planned)}</span>
                )}
              </strong>
            </div>
            {planned !== null && planned > 0 && recorded.length <= planned ? (
              <>
                <progress
                  aria-label="Matrix coverage"
                  value={recorded.length}
                  max={planned}
                />
                <p className="muted">
                  {percent.format(recorded.length / planned)} of planned cells
                  recorded
                </p>
              </>
            ) : (
              <p className="muted">
                {planned === null
                  ? 'Plan size not recorded'
                  : recorded.length > planned
                    ? 'More results than planned cells are listed'
                    : 'No cells planned'}
              </p>
            )}
          </div>
          <dl className="aftercare-facts">
            <Fact label="Passing cells">
              <span className="aftercare-success">{count(passed)}</span>
            </Fact>
            <Fact label="Failed cells">
              <span
                className={
                  recorded.length > passed ? 'aftercare-danger' : undefined
                }
              >
                {count(recorded.length - passed)}
              </span>
            </Fact>
            <Fact label="Recorded environments">
              {count(observedZones)} zones · {count(observedLocales)} locales
            </Fact>
          </dl>
          {analysis ? (
            <dl className="aftercare-facts">
              <Fact label="Cells inspected">
                {count(analysis.inspectedCells)}
              </Fact>
              <Fact label="Assertion fingerprints">
                {count(analysis.assertionFingerprints)}
              </Fact>
              <Fact label="Committed Coroner findings">
                {count(analysis.committedCoronerFindings)}
              </Fact>
              <Fact label="Analysis stop reason">
                {humanize(analysis.stopReason)}
              </Fact>
              {analysis.uninvestigatedFingerprints !== undefined && (
                <Fact label="Uninvestigated fingerprints">
                  {count(analysis.uninvestigatedFingerprints)}
                </Fact>
              )}
            </dl>
          ) : (
            <p className="muted">No archive analysis summary was projected.</p>
          )}
          <Link className="aftercare-link" to="/slab">
            Inspect matrix cells <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </section>
        <Classifications experiment={experiment} />
      </div>
      {experiment.execution && <ExecutionProvenance experiment={experiment} />}
      <RecoverySummary experiment={experiment} />
      <ReportSnapshots experiment={experiment} />
    </div>
  );
}
