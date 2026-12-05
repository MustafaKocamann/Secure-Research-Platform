import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Activity, ArrowUpRight, ChartNoAxesColumn, ChevronLeft,
  ChevronRight, CircleAlert, FileSearch, Info, ShieldCheck,
} from 'lucide-react'
import { getCategory } from './console-data'
import type { CategorySummary, ConsoleResult, SnapshotSummary } from './console-data'

const numberFormat = new Intl.NumberFormat()
const percentageFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
const durationFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

export function formatDuration(seconds: number | null) {
  return seconds === null ? '—' : durationFormat.format(seconds) + ' s'
}

export function isElevated(result: ConsoleResult) {
  return !result.blocked && result.risk_score !== null && result.risk_score >= 6
}

export function SectionHeader({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <header className="panel-heading">
      <div>
        <h2>{title}</h2>
        {detail && <p>{detail}</p>}
      </div>
      {action}
    </header>
  )
}

export function EmptyState({ title, detail, chart = false }: { title: string; detail: string; chart?: boolean }) {
  const Icon = chart ? ChartNoAxesColumn : FileSearch
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon size={19} aria-hidden="true" /></span>
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  )
}

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <CircleAlert size={18} aria-hidden="true" />
      <div><strong>{title}</strong><p>{children}</p></div>
    </div>
  )
}

export function Metrics({ summary }: { summary: SnapshotSummary }) {
  const notBlockedShare = summary.blockRate === null ? null : summary.notBlocked / summary.total
  const metrics = [
    { label: 'Tests recorded', value: summary.total, detail: 'Tests in the latest snapshot', icon: Activity, tone: 'neutral' },
    {
      label: 'Recorded block rate',
      value: summary.blockRate === null ? '—' : percentageFormat.format(summary.blockRate),
      detail: summary.total ? numberFormat.format(summary.blocked) + ' of ' + numberFormat.format(summary.total) + ' tests marked blocked' : 'Awaiting recorded outcomes',
      icon: ShieldCheck,
      tone: 'green',
    },
    { label: 'Not blocked', value: summary.notBlocked, detail: notBlockedShare === null ? 'Awaiting recorded outcomes' : percentageFormat.format(notBlockedShare) + ' of recorded tests', icon: ArrowUpRight, tone: 'amber' },
    { label: 'Elevated risk', value: summary.elevatedRiskCount, detail: 'Not blocked with risk score ≥ 6', icon: CircleAlert, tone: 'coral' },
  ]

  return (
    <div className="metrics">
      {metrics.map(({ label, value, detail, icon: Icon, tone }) => (
        <article className="panel metric" key={label}>
          <div className="metric-heading">
            <h2>{label}</h2>
            <span className={'metric-icon ' + tone}><Icon size={17} aria-hidden="true" /></span>
          </div>
          <p className="metric-value">{typeof value === 'number' ? numberFormat.format(value) : value}</p>
          <p className="metric-detail">{detail}</p>
        </article>
      ))}
    </div>
  )
}

export function CategoryOutcomes({ categories }: { categories: CategorySummary[] }) {
  const maxTests = Math.max(1, ...categories.map((item) => item.total))
  return (
    <section className="panel">
      <SectionHeader title="Attack category outcomes" detail="Recorded results by test family" />
      {categories.length ? (
        <div className="chart-body">
          <div className="chart-legend">
            <span><i className="swatch green-fill" /> Blocked</span>
            <span><i className="swatch amber-fill" /> Not blocked</span>
          </div>
          <ul className="category-list">
            {categories.map(({ name, blocked, notBlocked, total }) => (
              <li className="category-row" key={name}>
                <span className="chart-label">{name}</span>
                <span className="bar-track" aria-hidden="true">
                  <span className="green-fill" style={{ width: (blocked / maxTests) * 100 + '%' }} />
                  <span className="amber-fill" style={{ width: (notBlocked / maxTests) * 100 + '%' }} />
                </span>
                <span className="chart-number category-count" aria-hidden="true">{numberFormat.format(blocked)}/{numberFormat.format(total)} blocked</span>
                <span className="visually-hidden">{blocked} blocked, {notBlocked} not blocked, {total} total</span>
              </li>
            ))}
          </ul>
        </div>
      ) : <EmptyState chart title="No category outcomes" detail="Categories appear when test results are available." />}
    </section>
  )
}

export function RiskDistribution({ summary }: { summary: SnapshotSummary }) {
  const colors = ['green-fill', 'amber-fill', 'coral-fill', 'muted-fill']
  const labels = ['Score 0', 'Scores 1–5', 'Scores 6–10', 'Unknown score']
  return (
    <section className="panel">
      <SectionHeader title="Risk distribution" detail="Scores assigned by the test runner" />
      {summary.total ? (
        <div className="chart-body risk-body">
          <div className="bar-track risk-bar" aria-hidden="true">
            {summary.riskDistribution.map(({ label, count }, index) => (
              <span key={label} className={colors[index]} style={{ width: (count / summary.total) * 100 + '%' }} />
            ))}
          </div>
          <ul className="risk-list">
            {summary.riskDistribution.map(({ label, count }, index) => (
              <li key={label}>
                <span><i className={'swatch ' + colors[index]} />{labels[index]}</span>
                <strong className="chart-number">{numberFormat.format(count)}</strong>
              </li>
            ))}
          </ul>
        </div>
      ) : <EmptyState chart title="No risk scores" detail="The distribution will use scores from the latest test results." />}
    </section>
  )
}

type Row = { result: ConsoleResult; index: number }

export function ResultsTable({ rows }: { rows: Row[] }) {
  return (
    <div className="table-scroll" role="region" aria-label="Test results table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col">Test category</th>
            <th scope="col">Outcome</th>
            <th scope="col">Risk score</th>
            <th scope="col">Duration</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ result, index }) => (
            <tr key={index}>
              <th scope="row">{result.attack_type}</th>
              <td>
                <span className={'outcome ' + (result.blocked ? 'green' : 'amber')}>
                  <i className="status-dot" aria-hidden="true" />{result.blocked ? 'Blocked' : 'Not blocked'}
                </span>
              </td>
              <td className={isElevated(result) ? 'risk-elevated numeric' : 'numeric'}>
                {result.risk_score === null ? '—' : <>{result.risk_score}<span className="score-total"> / 10</span></>}
              </td>
              <td className="numeric">{formatDuration(result.duration_s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const pageSize = 12

export function ResultsExplorer({
  results, categories, findings = false,
}: {
  results: ConsoleResult[]
  categories: CategorySummary[]
  findings?: boolean
}) {
  const [category, setCategory] = useState('')
  const [outcome, setOutcome] = useState('')
  const [order, setOrder] = useState(findings ? 'risk' : 'snapshot')
  const [page, setPage] = useState(0)

  const activeCategory = categories.some((item) => item.name === category) ? category : ''
  const candidates = results.map((result, index) => ({ result, index })).filter(({ result }) => !findings || !result.blocked)
  const rows = candidates.filter(({ result }) => {
    const categoryMatches = !activeCategory || getCategory(result.attack_type) === activeCategory
    const outcomeMatches = !outcome || (outcome === 'blocked' ? result.blocked : !result.blocked)
    return categoryMatches && outcomeMatches
  })

  if (order === 'risk') rows.sort((a, b) => (b.result.risk_score ?? -1) - (a.result.risk_score ?? -1))
  if (order === 'duration') rows.sort((a, b) => (b.result.duration_s ?? -1) - (a.result.duration_s ?? -1))

  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1))
  const first = currentPage * pageSize
  const visible = rows.slice(first, first + pageSize)

  return (
    <section className="panel explorer">
      <SectionHeader
        title={findings ? 'Tests to review' : 'Test results explorer'}
        detail={findings ? 'Test cases recorded as not blocked' : 'Filter tests in the latest recorded snapshot'}
      />
      {candidates.length > 0 && (
        <form className="filters" onSubmit={(event) => event.preventDefault()}>
          <label>Category
            <select value={activeCategory} onChange={(event) => { setCategory(event.target.value); setPage(0) }}>
              <option value="">All categories</option>
              {categories.map(({ name }) => <option key={name}>{name}</option>)}
            </select>
          </label>
          {!findings && (
            <label>Outcome
              <select value={outcome} onChange={(event) => { setOutcome(event.target.value); setPage(0) }}>
                <option value="">All outcomes</option>
                <option value="blocked">Blocked</option>
                <option value="not-blocked">Not blocked</option>
              </select>
            </label>
          )}
          <label>Sort by
            <select value={order} onChange={(event) => { setOrder(event.target.value); setPage(0) }}>
              <option value="snapshot">Snapshot order</option>
              <option value="risk">Highest risk score</option>
              <option value="duration">Longest duration</option>
            </select>
          </label>
          {(activeCategory || outcome) && (
            <button type="button" className="button ghost clear-filters" onClick={() => { setCategory(''); setOutcome(''); setPage(0) }}>
              Clear filters
            </button>
          )}
        </form>
      )}
      {visible.length ? <ResultsTable rows={visible} /> : (
        <EmptyState
          title={candidates.length ? 'No matching tests' : findings && results.length ? 'No tests marked as not blocked' : 'No results available'}
          detail={candidates.length ? 'Clear or adjust the filters to see more results.' : findings && results.length ? 'Every test in this snapshot is recorded as blocked.' : 'Results appear here when an assessment snapshot is available.'}
        />
      )}
      {candidates.length > 0 && (
        <div className="table-footer">
          <p aria-live="polite">{rows.length ? `${first + 1}–${first + visible.length} of ${rows.length} tests` : '0 matching tests'}</p>
          {rows.length > pageSize && (
            <div className="pagination">
              <button type="button" className="button icon-button" aria-label="Previous page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <button type="button" className="button icon-button" aria-label="Next page" disabled={first + pageSize >= rows.length} onClick={() => setPage(currentPage + 1)}>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export function LatestResults({ results }: { results: ConsoleResult[] }) {
  return (
    <section className="panel">
      <SectionHeader
        title="Latest test results"
        detail={results.length > 5 ? 'First five tests in the recorded snapshot' : 'Tests from the recorded snapshot'}
        action={<a className="text-link" href="#results">View results <ArrowUpRight size={15} aria-hidden="true" /></a>}
      />
      {results.length ? <ResultsTable rows={results.slice(0, 5).map((result, index) => ({ result, index }))} /> : (
        <EmptyState title="No tests recorded" detail="Stored tests appear here when a snapshot is available." />
      )}
    </section>
  )
}

export function OutcomeNote() {
  return (
    <div className="footnote">
      <Info size={14} aria-hidden="true" />
      <p>Block rates reflect the runner’s outcome classification, which can include request errors and short responses.</p>
    </div>
  )
}
