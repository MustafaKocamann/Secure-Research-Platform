import { useEffect, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity, Database, Fingerprint, Gauge, History, LayoutGrid, ListChecks, RefreshCw, Shield,
  ShieldAlert, TrendingUp,
} from 'lucide-react'
import {
  CategoryOutcomes, formatDuration, LatestResults, Metrics, Notice, OutcomeNote,
  ResultsExplorer, RiskDistribution, SectionHeader,
} from './components'
import { fetchConsoleSnapshot, summarizeResults } from './console-data'
import type { ConsoleSnapshot, SnapshotSummary } from './console-data'

const views = {
  overview: { label: 'Overview', title: 'Security overview', description: 'Inspect the latest AI security assessment and its recorded outcomes.', icon: LayoutGrid },
  findings: { label: 'Findings', title: 'Findings review', description: 'Prioritize tests by the risk scores assigned by the runner.', icon: ShieldAlert },
  results: { label: 'Test results', title: 'Test results', description: 'Explore recorded outcomes, risk scores and test durations.', icon: ListChecks },
  execution: { label: 'Execution', title: 'Execution status', description: 'Monitor the PyRIT runner, research target and snapshot availability.', icon: Activity },
}

type View = keyof typeof views
const viewKeys = Object.keys(views) as View[]

function subscribeToLocation(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function currentView(): View {
  const hash = window.location.hash.slice(1)
  return viewKeys.find((view) => view === hash) ?? 'overview'
}

function Sidebar({ view }: { view: View }) {
  return (
    <aside className="sidebar">
      <a className="brand" href="#overview">
        <span className="brand-emblem"><Shield size={22} strokeWidth={1.8} aria-hidden="true" /></span>
        <span><strong>Red Team Console</strong><small>Secure Research Platform</small></span>
      </a>
      <nav aria-label="Workspace" className="navigation">
        {viewKeys.map((key) => {
          const { icon: Icon, label } = views[key]
          return (
            <a href={'#' + key} key={key} aria-current={view === key ? 'page' : undefined}>
              <Icon size={17} strokeWidth={1.8} aria-hidden="true" />{label}
            </a>
          )
        })}
      </nav>
      <div className="sidebar-footer">
        <span className="engine-icon"><Fingerprint size={18} aria-hidden="true" /></span>
        <span><strong>PyRIT</strong><small>Assessment engine</small></span>
      </div>
    </aside>
  )
}

function Execution({ snapshot, summary }: { snapshot: ConsoleSnapshot; summary: SnapshotSummary }) {
  const integrations = [
    { title: 'Campaigns', detail: 'Campaign records and schedules are unavailable in the dashboard API.', icon: ListChecks },
    { title: 'Execution history', detail: 'The service retains one result snapshot when Redis is configured.', icon: History },
    { title: 'Trends and regression', detail: 'Comparisons require dated runs and a reference baseline.', icon: TrendingUp },
    { title: 'Guardrail performance', detail: 'Policy, evaluation stage and block reason are unavailable in the recorded outcomes.', icon: Shield },
  ]
  return (
    <>
      <div className="split-grid even">
        <section className="panel">
          <SectionHeader title="Service status" detail="Latest observation from the dashboard API" />
          <dl className="details">
            <div><dt>Research target</dt><dd>{snapshot.target_healthy ? 'Reachable' : 'Unreachable'}</dd></div>
            <div><dt>Execution reported</dt><dd>{snapshot.running ? 'In progress' : 'Idle'}</dd></div>
            <div><dt>Reported PyRIT version</dt><dd>{snapshot.pyrit_version}</dd></div>
            <div><dt>Memory backend</dt><dd>{snapshot.memory_backend === 'sqlite+redis' ? 'SQLite + Redis' : 'SQLite'}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <SectionHeader title="Recorded snapshot" detail="Result availability and test timings" />
          <dl className="details">
            <div><dt>Snapshot data</dt><dd>{summary.total ? 'Available' : 'No tests recorded'}</dd></div>
            <div><dt>Median test duration</dt><dd>{formatDuration(summary.medianDuration)}</dd></div>
            <div><dt>Result persistence</dt><dd>{snapshot.memory_backend === 'sqlite+redis' ? 'Latest set · up to 7 days' : 'Redis not configured'}</dd></div>
          </dl>
        </section>
      </div>
      <section className="panel">
        <SectionHeader title="Telemetry availability" detail="Data sources for longer-term security monitoring" />
        <ul className="integrations">
          {integrations.map(({ title, detail, icon: Icon }) => (
            <li key={title}>
              <span className="empty-icon"><Icon size={17} aria-hidden="true" /></span>
              <div><strong>{title}</strong><p>{detail}</p></div>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

export function App() {
  const view = useSyncExternalStore(subscribeToLocation, currentView)
  const snapshotQuery = useQuery({
    queryKey: ['console-snapshot'],
    queryFn: ({ signal }) => fetchConsoleSnapshot(signal),
    refetchInterval: (query) => query.state.data?.running ? 5_000 : 30_000,
  })
  const { title, description, label } = views[view]
  const snapshot = snapshotQuery.data
  const summary = snapshot && summarizeResults(snapshot.results)

  useEffect(() => {
    document.title = label + ' · Red Team Console'
    window.scrollTo(0, 0)
  }, [label])

  const status = snapshotQuery.isError ? { label: 'Data unavailable', tone: 'amber' }
    : !snapshot ? { label: 'Connecting', tone: 'neutral' }
    : snapshot.target_healthy ? { label: 'Target reachable', tone: 'green' }
    : { label: 'Target unreachable', tone: 'amber' }

  const refreshButton = (
    <button
      type="button"
      className="button refresh"
      disabled={snapshotQuery.isFetching}
      onClick={() => void snapshotQuery.refetch()}
    >
      <RefreshCw size={15} aria-hidden="true" />
      {snapshotQuery.isFetching ? 'Refreshing…' : 'Refresh'}
    </button>
  )

  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById('main-content')?.focus()
        }}
      >Skip to content</a>
      <Sidebar view={view} />
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Red Team Console</span><span aria-hidden="true">/</span><strong>{label}</strong>
          </div>
          <span className={'health-status ' + status.tone} role="status">
            <i className="status-dot" aria-hidden="true" />{status.label}
          </span>
        </header>

        <main className="content" id="main-content" tabIndex={-1}>
          <header className="page-heading">
            <div><h1>{title}</h1><p>{description}</p></div>
            {refreshButton}
          </header>

          {snapshotQuery.isError && (
            <Notice title={snapshot ? 'Could not refresh the snapshot' : 'Could not load console data'}>
              {snapshot ? 'Showing the most recent data received by this browser.' : 'Refresh to retry the connection to the dashboard API.'}
            </Notice>
          )}

          {snapshotQuery.isPending && (
            <div className="panel loading" role="status">
              <span className="empty-icon"><RefreshCw size={20} aria-hidden="true" /></span>
              <p>Loading security assessment…</p>
            </div>
          )}

          {snapshot && summary && (
            <>
              {view === 'overview' && (
                <>
                  <div className="snapshot-strip">
                    <span><Database size={15} aria-hidden="true" /> Latest snapshot</span>
                    <a href="#execution" className="snapshot-state">
                      <i className={'status-dot ' + (snapshot.running ? 'amber' : 'neutral')} aria-hidden="true" />
                      {snapshot.running ? 'Execution in progress' : 'Runner idle'}
                    </a>
                  </div>
                  <Metrics summary={summary} />
                  <div className="split-grid">
                    <CategoryOutcomes categories={summary.categories} />
                    <RiskDistribution summary={summary} />
                  </div>
                  <LatestResults results={snapshot.results} />
                  <OutcomeNote />
                </>
              )}

              {view === 'findings' && (
                <>
                  <div className="inline-note">
                    <ShieldAlert size={17} aria-hidden="true" />
                    <p>Review candidates come from runner scores. Verified findings and severity ratings require separate validation.</p>
                  </div>
                  <RiskDistribution summary={summary} />
                  <ResultsExplorer key="findings" findings results={snapshot.results} categories={summary.categories} />
                </>
              )}

              {view === 'results' && (
                <>
                  <ResultsExplorer key="all-results" results={snapshot.results} categories={summary.categories} />
                  <OutcomeNote />
                </>
              )}

              {view === 'execution' && <Execution snapshot={snapshot} summary={summary} />}

              <footer className="content-footer">
                <Gauge size={14} aria-hidden="true" />
                <span>Last fetched {new Date(snapshotQuery.dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </footer>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
