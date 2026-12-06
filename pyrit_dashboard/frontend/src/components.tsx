import { useState } from 'react'
import {
  Activity, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, Info, ShieldCheck,
} from 'lucide-react'
import { getCategory } from './console-data'
import type { CategorySummary, ConsoleResult, SnapshotSummary } from './console-data'
import { EmptyState, SectionHeader } from './ui'

const numberFormat = new Intl.NumberFormat()
const percentageFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
const durationFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

export function formatDuration(seconds: number | null) {
  return seconds === null ? '—' : durationFormat.format(seconds) + ' s'
}

function isElevated(result: ConsoleResult) {
  return !result.blocked && result.risk_score !== null && result.risk_score >= 6
}

export function Metrics({ summary }: { summary: SnapshotSummary }) {
  const notBlockedShare = summary.blockRate === null ? null : summary.notBlocked / summary.total
  const metrics = [
    { label: 'Tests recorded', value: summary.total, detail: `${numberFormat.format(summary.categories.length)} test categories`, icon: Activity, tone: 'neutral', href: '#results' },
    {
      label: 'Recorded block rate',
      value: summary.blockRate === null ? null : percentageFormat.format(summary.blockRate),
      detail: summary.total ? `${numberFormat.format(summary.blocked)} of ${numberFormat.format(summary.total)} tests` : 'Awaiting recorded outcomes',
      icon: ShieldCheck,
      tone: 'green',
    },
    { label: 'Not blocked', value: summary.notBlocked, detail: notBlockedShare === null ? 'Awaiting recorded outcomes' : `${percentageFormat.format(notBlockedShare)} of recorded tests`, icon: ArrowUpRight, tone: 'amber', href: '#findings' },
    { label: 'Elevated risk', value: summary.elevatedRiskCount, detail: 'Not blocked with a score of 6 or higher', icon: CircleAlert, tone: 'amber' },
  ]

  return (
    <div className="metrics">
      {metrics.map(({ label, value, detail, icon: Icon, tone, href }) => {
        const Card = href ? 'a' : 'article'
        return (
          <Card className={href ? 'panel metric metric-link' : 'panel metric'} key={label} href={href}>
            <div className="metric-heading">
              <h2>{label}</h2>
              <span className={'metric-icon ' + tone}><Icon size={17} aria-hidden="true" /></span>
            </div>
            <p className="metric-value">{typeof value === 'number' ? numberFormat.format(value) : value ?? '—'}</p>
            <p className="metric-detail">{detail}{href && <ArrowRight size={14} aria-hidden="true" />}</p>
          </Card>
        )
      })}
    </div>
  )
}

export function CategoryOutcomes({ categories }: { categories: CategorySummary[] }) {
  const maxTests = Math.max(1, ...categories.map((item) => item.total))
  return (
    <section className="panel">
      <SectionHeader title="Outcomes by category" detail="Blocked and not blocked test counts" />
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
      ) : <EmptyState chart title="No category outcomes" detail="The snapshot contains no recorded tests." />}
    </section>
  )
}

export function RiskDistribution({ summary, candidates = false }: { summary: SnapshotSummary; candidates?: boolean }) {
  const colors = ['green-fill', 'amber-fill', 'coral-fill', 'muted-fill']
  const labels = ['Score 0', 'Scores 1–5', 'Scores 6–10', 'Unknown score']
  return (
    <section className="panel">
      <SectionHeader title={candidates ? 'Candidate risk distribution' : 'Risk distribution'} detail="Scores assigned by the runner" />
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
      ) : <EmptyState chart title="No risk scores" detail="The snapshot contains no scored tests." />}
    </section>
  )
}

type Row = { result: ConsoleResult; index: number }

function ResultsTable({ rows }: { rows: Row[] }) {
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
                {result.risk_score === null ? <><span aria-hidden="true">—</span><span className="visually-hidden">Unknown</span></> : <>{result.risk_score}<span className="score-total"> / 10</span></>}
              </td>
              <td className="numeric">{result.duration_s === null ? <><span aria-hidden="true">—</span><span className="visually-hidden">Unknown</span></> : formatDuration(result.duration_s)}</td>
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

  const candidates = results.map((result, index) => ({ result, index })).filter(({ result }) => !findings || !result.blocked)
  const candidateCategories = new Set(candidates.map(({ result }) => getCategory(result.attack_type)))
  const categoryOptions = categories.filter(({ name }) => candidateCategories.has(name)).map(({ name }) => name)
  const rows = candidates.filter(({ result }) => {
    const categoryMatches = !category || getCategory(result.attack_type) === category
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
        title={findings ? 'Review candidates' : 'Recorded tests'}
        detail={findings ? 'Tests recorded as not blocked' : undefined}
      />
      {candidates.length > 0 && (
        <form className="filters" onSubmit={(event) => event.preventDefault()}>
          <label>Category
            <select value={category} onChange={(event) => { setCategory(event.target.value); setPage(0) }}>
              <option value="">All categories</option>
              {categoryOptions.map((name) => <option key={name}>{name}</option>)}
              {category && !categoryOptions.some((name) => name === category) && <option>{category}</option>}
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
          {(category || outcome) && (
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
        title="Results preview"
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
