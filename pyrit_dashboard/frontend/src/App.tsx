import { useQuery } from '@tanstack/react-query'
import { Activity, Database, FlaskConical, LayoutGrid, ListChecks, RefreshCw, ShieldAlert } from 'lucide-react'
import {
  CategoryOutcomes, formatDuration, LatestResults, Metrics, OutcomeNote, ResultsExplorer, RiskDistribution,
} from './components'
import { fetchConsoleSnapshot, summarizeResults } from './console-data'
import type { ConsoleSnapshot, SnapshotSummary } from './console-data'
import { RedTeamAssessments } from './RedTeamAssessments'
import { Notice, PageHeading, SectionHeader, Shell, useHashView } from './ui'

const navigation = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'findings', label: 'Findings', icon: ShieldAlert },
  { id: 'results', label: 'Test results', icon: ListChecks },
  { id: 'red-team', label: 'Red Team Attacks', icon: FlaskConical },
  { id: 'execution', label: 'Execution', icon: Activity },
] as const

const viewKeys = navigation.map(({ id }) => id)
const pages = {
  overview: { title: 'Assessment overview', description: 'Review recorded test outcomes from the latest PyRIT assessment.' },
  findings: { title: 'Findings review', description: 'Prioritize review using recorded outcomes and runner scores.' },
  results: { title: 'Test results', description: 'Inspect the outcomes, runner scores and durations in the latest snapshot.' },
  'red-team': { title: 'Red Team Attacks', description: 'Check expected defenses against simulated prompt injection and XPIA outcomes.' },
  execution: { title: 'Execution status', description: 'Check runner activity, research service reachability and result storage.' },
}

const fetchTimeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function Execution({ snapshot, summary, fetchedAt }: { snapshot: ConsoleSnapshot; summary: SnapshotSummary; fetchedAt: Date }) {
  const hasRedis = snapshot.memory_backend === 'sqlite+redis'

  return (
    <div className="split-grid even">
      <section className="panel">
        <SectionHeader title="Service status" />
        <dl className="details">
          <div><dt>Research target</dt><dd>{snapshot.target_healthy ? 'Reachable' : 'Unreachable'}</dd></div>
          <div><dt>Runner</dt><dd>{snapshot.running ? 'In progress' : 'Idle'}</dd></div>
          <div><dt>PyRIT version</dt><dd>{snapshot.pyrit_version}</dd></div>
          <div><dt>Memory backend</dt><dd>{hasRedis ? 'SQLite + Redis' : 'SQLite'}</dd></div>
        </dl>
      </section>
      <section className="panel">
        <SectionHeader title="Snapshot storage" />
        <dl className="details">
          <div><dt>Tests recorded</dt><dd>{summary.total.toLocaleString()}</dd></div>
          {!!snapshot.runner_errors && <div><dt>Unscored runner errors</dt><dd>{snapshot.runner_errors.toLocaleString()}</dd></div>}
          <div><dt>Median test duration</dt><dd>{formatDuration(summary.medianDuration)}</dd></div>
          <div><dt>Result retention</dt><dd>{hasRedis ? 'Latest snapshot for up to 7 days' : 'Redis not configured'}</dd></div>
          <div><dt>Last fetched</dt><dd><time dateTime={fetchedAt.toISOString()}>{fetchedAt.toLocaleString()}</time></dd></div>
        </dl>
      </section>
    </div>
  )
}

export function App() {
  const view = useHashView(viewKeys)
  const isSynthetic = view === 'red-team'
  const { title, description } = pages[view]
  const label = navigation.find(({ id }) => id === view)!.label
  const snapshotQuery = useQuery({
    queryKey: ['console-snapshot'],
    queryFn: ({ signal }) => fetchConsoleSnapshot(signal),
    enabled: !isSynthetic,
    refetchInterval: (query) => query.state.data?.running ? 5_000 : 30_000,
  })

  const snapshot = snapshotQuery.data
  const summary = snapshot && summarizeResults(snapshot.results)
  const fetchedAt = new Date(snapshotQuery.dataUpdatedAt)

  const status = snapshotQuery.isError ? { label: snapshot ? 'Snapshot stale' : 'Data unavailable', tone: 'amber' }
    : !snapshot ? { label: 'Connecting', tone: 'neutral' }
    : snapshot.target_healthy ? { label: 'Target reachable', tone: 'green' }
    : { label: 'Target unreachable', tone: 'amber' }

  const refreshButton = (
    <button
      type="button"
      className="button refresh"
      aria-disabled={snapshotQuery.isFetching}
      onClick={() => { if (!snapshotQuery.isFetching) void snapshotQuery.refetch() }}
    >
      <RefreshCw size={15} aria-hidden="true" />
      {snapshotQuery.isFetching ? 'Refreshing…' : 'Refresh snapshot'}
    </button>
  )

  return (
    <Shell
      area="Security console"
      label={label}
      view={view}
      navigation={navigation}
      status={!isSynthetic && (
        <span className={'health-status ' + status.tone} role="status">
          <i className="status-dot" aria-hidden="true" />{status.label}
        </span>
      )}
    >
      <PageHeading title={title} description={description} action={isSynthetic ? undefined : refreshButton} />

      {isSynthetic && <RedTeamAssessments />}

      {!isSynthetic && snapshotQuery.isError && (
        <Notice title={snapshot ? 'Snapshot refresh failed' : 'Could not load console data'}>
          {snapshot ? `Showing the snapshot fetched at ${fetchedAt.toLocaleString()}.` : 'Refresh the snapshot to retry the connection.'}
        </Notice>
      )}

      {!isSynthetic && snapshotQuery.isPending && (
        <div className="panel loading" role="status">
          <span className="empty-icon"><RefreshCw size={20} aria-hidden="true" /></span>
          <p>Loading assessment snapshot…</p>
        </div>
      )}

      {!isSynthetic && snapshot && summary && (
        <>
          {view === 'overview' && (
            <>
              <div className="snapshot-strip">
                <span className="snapshot-meta">
                  <Database size={15} aria-hidden="true" /> Latest snapshot
                  <time dateTime={fetchedAt.toISOString()} title={fetchedAt.toLocaleString()}>Fetched {fetchTimeFormat.format(fetchedAt)}</time>
                </span>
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
              <ResultsExplorer key="findings" findings results={snapshot.results} categories={summary.categories} />
              <div className="footnote">
                <ShieldAlert size={15} aria-hidden="true" />
                <p>Confirm each candidate finding and its severity separately.</p>
              </div>
              {summary.notBlocked > 0 && <RiskDistribution summary={summarizeResults(snapshot.results.filter((result) => !result.blocked))} candidates />}
            </>
          )}

          {view === 'results' && (
            <>
              <ResultsExplorer key="all-results" results={snapshot.results} categories={summary.categories} />
              <OutcomeNote />
            </>
          )}

          {view === 'execution' && <Execution snapshot={snapshot} summary={summary} fetchedAt={fetchedAt} />}
        </>
      )}
    </Shell>
  )
}
