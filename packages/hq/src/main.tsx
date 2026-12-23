import {
  Activity,
  Archive as ArchiveIcon,
  Atom,
  BookOpen,
  ChevronDown,
  ClipboardList,
  FlaskConical,
  Grid3X3,
  Layers3,
  Menu,
  ScanLine,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  HashRouter,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { archiveSchema, defaultExperiment, type Archive } from './archive.js';
import { Mission } from './mission.js';
import { LiveMonitor } from './live-monitor.js';
import { Morgue, Slab } from './investigations.js';
import { MorningReport, NightLog, Workshop } from './aftercare.js';
import { experimentPath } from './experiment-link.js';
import './style.css';

const descriptions = [
  'Overview & results',
  'Environment test matrix',
  'Failure & root-cause analysis',
  'AI repair & verification',
  'Execution timeline',
  'Final results & evidence',
];
const pages = [
  { path: '/', title: 'Mission Control', icon: Activity, view: Mission },
  { path: '/slab', title: 'The Slab', icon: Grid3X3, view: Slab },
  { path: '/morgue', title: 'The Morgue', icon: ScanLine, view: Morgue },
  { path: '/workshop', title: 'The Workshop', icon: Wrench, view: Workshop },
  {
    path: '/night-log',
    title: 'Night Log',
    icon: ClipboardList,
    view: NightLog,
  },
  {
    path: '/morning-report',
    title: 'Morning Report',
    icon: BookOpen,
    view: MorningReport,
  },
];

export function Workspace({ archive }: { archive: Archive }) {
  const [menu, setMenu] = useState(false);
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const selection = new URLSearchParams(search).get('experiment');
  const latest = defaultExperiment(archive);
  const experiment =
    archive.experiments.find((item) => item.id === selection) ?? latest;
  const returnTo =
    typeof state?.returnTo === 'string' &&
    pages.some(({ path }) => path === state.returnTo.split('?')[0])
      ? state.returnTo
      : experimentPath('/', latest.id);
  const returnId = new URLSearchParams(returnTo.split('?')[1]).get(
    'experiment',
  );
  useEffect(() => {
    document.title = `${pages.find((p) => p.path === pathname)?.title ?? 'Archive'} · ZOMBIE HQ`;
    window.scrollTo(0, 0);
  }, [pathname]);
  const select = (id: string) => {
    const fixture = archive.experiments.some(
      (item) => item.id === id && item.kind === 'fixture',
    );
    void navigate(experimentPath(pathname, id), {
      state: fixture ? { returnTo: pathname + search } : null,
    });
    setMenu(false);
  };
  return (
    <div className="workspace">
      <a
        className="skip-link"
        href="#workspace-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('workspace-content')?.focus();
        }}
      >
        Skip to content
      </a>
      <aside
        className={`sidebar ${menu ? 'is-open' : ''}`}
        aria-label="Workspace sidebar"
      >
        <NavLink
          className="brand"
          to={experimentPath('/', selection)}
          state={state}
          onClick={() => setMenu(false)}
        >
          <span className="brand-icon">
            <Layers3 size={22} aria-hidden="true" />
          </span>
          <span>
            <strong>
              ZOMBIE<span> HQ</span>
            </strong>
            <small>GRAVEYARD SHIFT</small>
          </span>
        </NavLink>
        <div className="nav-caption mono">
          <span>01 /</span> Operations
        </div>
        <nav aria-label="Main navigation">
          {pages.map(({ path, title, icon: Icon }, index) => (
            <NavLink
              key={path}
              end={path === '/'}
              to={experimentPath(path, selection)}
              state={state}
              onClick={() => setMenu(false)}
            >
              <Icon size={17} aria-hidden="true" />
              <span>
                {title}
                <small className="nav-description">{descriptions[index]}</small>
              </span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="engine">
            <Atom size={19} aria-hidden="true" />
            <div>
              <b>Omega</b>
              <small>Orchestration layer</small>
            </div>
          </div>
          <div className="edition mono">
            <span className="status-dot" /> ARCHIVE EDITION <span>07</span>
          </div>
        </div>
      </aside>
      <div className="work-area">
        <header className="topbar">
          <button
            className="menu-button"
            type="button"
            onClick={() => setMenu(!menu)}
            aria-expanded={menu}
            aria-label={menu ? 'Close navigation' : 'Open navigation'}
          >
            {menu ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="run-select">
            <label htmlFor="experiment" className="eyebrow">
              <FlaskConical size={13} aria-hidden="true" /> Experiment
            </label>
            <div className="select-wrap">
              <select
                id="experiment"
                value={experiment.id}
                onChange={(event) => select(event.target.value)}
              >
                {archive.experiments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </div>
          </div>
          <div className="target-meta">
            <span className="eyebrow">Pinned target</span>
            <span className="mono" title={experiment.repository ?? undefined}>
              {experiment.repository
                ?.replace(/^https:\/\/github\.com\//, '')
                .replace(/\.git$/, '') ??
                (experiment.kind === 'fixture'
                  ? 'Controlled fixture'
                  : 'Not recorded')}
              {experiment.revision && (
                <code title={experiment.revision}>
                  {experiment.revision.slice(0, 8)}
                </code>
              )}
            </span>
          </div>
          <div className="top-status">
            <span className="chip archive-chip">
              <ArchiveIcon size={13} aria-hidden="true" /> Archived
            </span>
            <span className="mono top-completion">
              {experiment.matrixFinishedAt
                ? experiment.execution
                  ? 'Shift completed successfully'
                  : 'Matrix complete'
                : 'Incomplete evidence'}
            </span>
          </div>
          <div className="updated">
            <span className="eyebrow">Last evidence</span>
            <time className="mono" dateTime={experiment.updatedAt ?? undefined}>
              {experiment.updatedAt
                ? `${experiment.updatedAt.slice(0, 16).replace('T', ' ')}Z`
                : 'Not recorded'}
            </time>
          </div>
        </header>
        <main className="content" id="workspace-content" tabIndex={-1}>
          {experiment.kind === 'fixture' && (
            <section
              className="panel reviewer-banner"
              aria-label="Controlled repair experiment"
            >
              <div>
                <strong>Controlled repair experiment</strong>
                <p className="muted">
                  These {experiment.cells.length} cells belong to a separate
                  fixture for repair generation and independent verification,
                  not the overnight investigation.
                </p>
              </div>
              <NavLink className="mission-action" to={returnTo}>
                {!returnId || returnId === latest.id
                  ? 'Back to overnight experiment'
                  : 'Back to previous experiment'}
              </NavLink>
            </section>
          )}
          {pathname === '/' &&
            import.meta.env.DEV &&
            import.meta.env.VITE_LOCAL_MONITOR === '1' && <LiveMonitor />}
          <Routes>
            {pages.map(({ path, view: View }) => (
              <Route
                key={path}
                path={path}
                element={
                  View === Mission ? (
                    <Mission
                      key={experiment.id}
                      experiment={experiment}
                      archive={archive}
                    />
                  ) : (
                    <View key={experiment.id} experiment={experiment} />
                  )
                }
              />
            ))}
            <Route
              path="*"
              element={
                <section className="panel empty">
                  <h1>Page not found</h1>
                  <NavLink to="/">Return to Mission Control</NavLink>
                </section>
              }
            />
          </Routes>
          <footer className="workspace-footer mono">
            <span>ZOMBIE HQ / GRAVEYARD SHIFT</span>
            <span>READ-ONLY · OMEGA / TIRION / SONARQUBE</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

function App() {
  const [archive, setArchive] = useState<Archive | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `${import.meta.env.BASE_URL}evidence/archive.json`,
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error('Archive is unavailable');
        const result = archiveSchema.parse(await response.json());
        if (!controller.signal.aborted) setArchive(result);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    })();
    return () => controller.abort();
  }, [retry]);
  if (archive)
    return (
      <HashRouter>
        <Workspace archive={archive} />
      </HashRouter>
    );
  return (
    <main className="launch-state">
      <div className="panel">
        <span className="eyebrow">ZOMBIE HQ / Archive</span>
        <h1>{error ? 'Archive unavailable' : 'Opening archived evidence'}</h1>
        <p role={error ? 'alert' : 'status'}>
          {error
            ? 'The archive file is missing or invalid. Check the static evidence bundle and try again.'
            : 'Validating experiment records…'}
        </p>
        {error && (
          <button
            type="button"
            onClick={() => {
              setError(false);
              setRetry(retry + 1);
            }}
          >
            Retry
          </button>
        )}
      </div>
    </main>
  );
}

const container =
  typeof document === 'undefined' ? null : document.getElementById('root');
if (container) createRoot(container).render(<App />);
