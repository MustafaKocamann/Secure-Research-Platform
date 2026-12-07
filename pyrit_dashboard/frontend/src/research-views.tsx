import { useState } from 'react'
import type { FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArrowRight, Braces, Check, ChevronDown, Clipboard, Download, FileText, LibraryBig, Search, Sparkles,
} from 'lucide-react'
import {
  fetchResearchDiff, fetchResearchEvaluation, fetchResearchPdf, fetchResearchSession, fetchResearchStats,
  isResearchSessionId,
} from './research-data'
import type { ResearchFormat, ResearchHealth, ResearchResult } from './research-data'
import { EmptyState, Notice, SectionHeader } from './ui'

const formats = [
  { id: 'text', label: 'Text', icon: FileText },
  { id: 'pdf', label: 'PDF', icon: LibraryBig },
  { id: 'json', label: 'JSON', icon: Braces },
] as const

export function ResearchForm({ topic, setTopic, format, setFormat, sessionId, setSessionId, busy, error, onSubmit }: {
  topic: string
  setTopic: (value: string) => void
  format: ResearchFormat
  setFormat: (value: ResearchFormat) => void
  sessionId: string
  setSessionId: (value: string) => void
  busy: boolean
  error?: string
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <section className="panel research-form">
      <SectionHeader title="New research" detail="Describe what the report should investigate." />
      <form onSubmit={onSubmit}>
        <div className="panel-body form-stack">
          <label className="field">Research topic
            <textarea value={topic} onChange={(event) => setTopic(event.target.value)} required rows={5} maxLength={2000}
              placeholder="e.g. Summarize current methods for measuring model calibration." />
          </label>
          <label className="field">Report language code
            <input name="language" defaultValue="en" pattern="[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}"
              autoComplete="off" spellCheck={false} aria-describedby="report-language-hint" />
            <span id="report-language-hint" className="support-text">Use a code such as en, tr, or de.</span>
          </label>
          <fieldset className="format-field">
            <legend>Output format</legend>
            <div className="format-options">
              {formats.map(({ id, label, icon: Icon }) => (
                <label className="format-option" key={id}>
                  <input type="radio" name="output-format" value={id} checked={id === format} onChange={() => setFormat(id)} />
                  <span><Icon size={17} aria-hidden="true" />{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <details className="optional-session" open={sessionId ? true : undefined}>
            <summary>Reuse a session <span>Optional</span><ChevronDown size={16} aria-hidden="true" /></summary>
            <label className="field">Session ID
              <input value={sessionId} onChange={(event) => setSessionId(event.target.value)} autoComplete="off" spellCheck={false} />
            </label>
          </details>
          {error && <Notice title="Research could not be queued">{error}</Notice>}
        </div>
        <footer className="form-footer">
          <p>Input is screened before the job is queued.</p>
          <button className="button primary" disabled={busy || !topic.trim()} type="submit">{busy ? 'Queuing…' : 'Start research'}<ArrowRight size={17} aria-hidden="true" /></button>
        </footer>
      </form>
    </section>
  )
}

export function CopyId({ id, label }: { id: string; label: string }) {
  const [copied, setCopied] = useState('')
  const [failed, setFailed] = useState(false)

  return (
    <div className="copy-id">
      <code>{id}</code>
      {navigator.clipboard && <button type="button" className="button icon-button" aria-label={`Copy ${label}`} onClick={async () => {
        try {
          await navigator.clipboard.writeText(id)
          setCopied(id)
          setFailed(false)
        } catch {
          setFailed(true)
        }
      }}>{copied === id ? <Check size={15} aria-hidden="true" /> : <Clipboard size={15} aria-hidden="true" />}</button>}
      <span className="visually-hidden" role="status">{copied === id && `${label} copied`}{failed && 'Select the ID to copy it.'}</span>
    </div>
  )
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

const scoreFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })

export function ReportReader({ jobId, result, apiKey }: {
  jobId: string
  result: Extract<ResearchResult, { status: 'done' }>
  apiKey: string
}) {
  const pdf = useMutation({ mutationFn: () => fetchResearchPdf(jobId, { apiKey }) })
  const evaluation = useMutation({ mutationFn: () => fetchResearchEvaluation(jobId, { apiKey }) })
  const scores = evaluation.data?.scores
  const structured = result.structured

  return (
    <div className="research-grid report-grid">
      <div className="research-aside">
        <section className="panel report-panel">
          <SectionHeader title={result.sources_only ? 'Source excerpts' : 'Research report'} />
          <div className="panel-body report-body">
            <h3>{result.topic}</h3>
            {!result.sources_only && result.requested_language && result.language !== result.requested_language &&
              <Notice title="Translation unavailable">The report is shown in English.</Notice>}
            <pre className="report-text">{result.report}</pre>
          </div>
        </section>
        {result.verification && <section className="panel">
          <SectionHeader title="Source verification" />
          <div className="panel-body form-stack">
            {result.verification.status === 'unavailable'
              ? <p>Source verification is unavailable for this report.</p>
              : <p>{scoreFormat.format(result.verification.score * 100)}% of reviewed claims supported.{' '}
                {result.verification.verified ? 'Verified against excerpts.' : 'Verification incomplete.'}</p>}
            {!!result.sources?.length && <ol>
              {result.sources.map((source) => <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
              </li>)}
            </ol>}
            {!!result.verification.claims.length && <details>
              <summary>Reviewed claims</summary>
              <ul>{result.verification.claims.map(({ claim, status, evidence }) => <li key={claim}>
                <strong>{status}</strong> {claim}
                {evidence.map(({ source, quote }, index) => <blockquote key={index}>[{source}] {quote}</blockquote>)}
              </li>)}</ul>
            </details>}
          </div>
        </section>}
        <section className="panel">
          <SectionHeader title="Version comparison" detail="Changes from the previous report for this topic" />
          {result.diff ? <pre className="diff-text">{result.diff}</pre> :
            <EmptyState title="No previous report" detail="A comparison appears when the service returns an earlier version for this topic." />}
        </section>
      </div>
      <div className="research-aside">
        <section className="panel">
          <SectionHeader title="Export report" />
          <div className="panel-body export-actions">
            <button type="button" className="button" disabled={pdf.isPending} onClick={() => {
              pdf.mutate(undefined, { onSuccess: (blob) => download(blob, `${jobId}.pdf`) })
            }}><Download size={16} aria-hidden="true" />{pdf.isPending ? 'Preparing PDF…' : 'Download PDF'}</button>
            <button type="button" className="button" onClick={() => download(new Blob([result.report], { type: 'text/plain;charset=utf-8' }), `${jobId}.txt`)}><Download size={16} aria-hidden="true" />Download text</button>
            {structured && <button type="button" className="button" onClick={() => {
              const { jobId: job_id, createdAt: created_at, topic, report } = structured
              const { language, requested_language, sources_only, sources, verification } = result
              download(new Blob([JSON.stringify({ job_id, topic, created_at, report, language, requested_language, sources_only, sources, verification }, null, 2)], { type: 'application/json' }), `${jobId}.json`)
            }}><Download size={16} aria-hidden="true" />Download JSON</button>}
            {pdf.isError && <Notice title="PDF unavailable">{pdf.error.message}</Notice>}
          </div>
        </section>
        {!result.sources_only && <section className="panel">
          <SectionHeader title="Report quality" detail="Scores from the research service’s LLM judges" />
          {scores && <dl className="details score-list">
            {[
              ['Relevance', scores.relevance], ['Completeness', scores.completeness],
              ['Hallucination risk', scores.hallucinationRisk], ['Overall quality', scores.overallQuality],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{scoreFormat.format(Number(value) * 10)} / 10</dd></div>)}
          </dl>}
          <div className="panel-body form-stack compact">
            {evaluation.isError && <Notice title="Evaluation unavailable">{evaluation.error.message}</Notice>}
            <button type="button" className="button" disabled={evaluation.isPending} onClick={() => evaluation.mutate()}>
              <Sparkles size={16} aria-hidden="true" />{evaluation.isPending ? 'Evaluating…' : scores ? 'Re-evaluate report' : 'Evaluate report'}
            </button>
          </div>
        </section>}
      </div>
    </div>
  )
}

export function ComparePanel({ apiKey }: { apiKey: string }) {
  const [topic, setTopic] = useState('')
  const [submitted, setSubmitted] = useState<{ topic: string; attempt: number }>()
  const comparison = useQuery({
    queryKey: ['research-private', 'diff', submitted],
    queryFn: ({ signal }) => fetchResearchDiff(submitted!.topic, { apiKey, signal }),
    enabled: !!submitted,
    gcTime: 0,
  })

  return (
    <section className="panel lookup-panel">
      <SectionHeader title="Compare by topic" detail="Look up the latest version difference for an exact topic." />
      <form className="panel-body lookup-form" onSubmit={(event) => {
        event.preventDefault()
        if (topic.trim()) setSubmitted((previous) => ({ topic: topic.trim(), attempt: (previous?.attempt ?? 0) + 1 }))
      }}>
        <label className="field">Topic<input value={topic} required onChange={(event) => setTopic(event.target.value)} /></label>
        <button type="submit" disabled={comparison.isFetching} className="button"><Search size={16} aria-hidden="true" />{comparison.isFetching ? 'Comparing…' : 'Compare versions'}</button>
      </form>
      {comparison.isError && <div className="panel-body"><Notice title="Comparison unavailable">{comparison.error.message}</Notice></div>}
      {comparison.data && <pre className="diff-text" aria-label={`Version comparison for ${comparison.data.topic}`}>{comparison.data.diff}</pre>}
    </section>
  )
}

export function SessionPanel({ apiKey, lookup, setLookup, onReuse }: {
  apiKey: string
  lookup: string
  setLookup: (value: string) => void
  onReuse: (id: string) => void
}) {
  const [submitted, setSubmitted] = useState<{ id: string; attempt: number }>()
  const [inputError, setInputError] = useState('')
  const session = useQuery({
    queryKey: ['research-private', 'session', submitted],
    queryFn: ({ signal }) => fetchResearchSession(submitted!.id, { apiKey, signal }),
    enabled: !!submitted,
    gcTime: 0,
  })

  return (
    <>
      <section className="panel lookup-panel">
        <SectionHeader title="Find a session" />
        <form className="panel-body lookup-form" onSubmit={(event) => {
          event.preventDefault()
          const id = lookup.trim()
          if (!isResearchSessionId(id)) { setInputError('Enter a valid session ID.'); return }
          setSubmitted((previous) => ({ id, attempt: (previous?.attempt ?? 0) + 1 }))
        }}>
          <label className="field">Session ID<input value={lookup} required spellCheck={false} autoComplete="off" aria-invalid={!!inputError} onChange={(event) => { setLookup(event.target.value); setInputError('') }} /></label>
          <button type="submit" disabled={session.isFetching} className="button primary"><Search size={16} aria-hidden="true" />{session.isFetching ? 'Loading…' : 'Load session'}</button>
          {inputError && <p className="field-error" role="alert">{inputError}</p>}
        </form>
      </section>
      {session.isError && <Notice title="Session unavailable">{session.error.message}</Notice>}
      {session.data && (
        <section className="panel">
          <SectionHeader title="Recent context" action={<button type="button" className="button" onClick={() => onReuse(session.data.sessionId)}>Use session<ArrowRight size={16} aria-hidden="true" /></button>} />
          <div className="panel-body session-content"><CopyId id={session.data.sessionId} label="session ID" /></div>
          {session.data.messages.length ? <ol className="message-list">{session.data.messages.map(({ role, content }, index) => (
            <li key={index}><h3>{role === 'user' ? 'Research topic' : 'Report excerpt'}</h3><p>{content}</p></li>
          ))}</ol> : <EmptyState title="No recent messages" detail="The session may be new or its stored context may have expired." />}
        </section>
      )}
    </>
  )
}

export function ServicePanel({ status, health, apiKey }: { status: string; health?: ResearchHealth; apiKey: string }) {
  const stats = useQuery({
    queryKey: ['research-private', 'stats'],
    queryFn: ({ signal }) => fetchResearchStats({ apiKey, signal }),
    gcTime: 0,
  })
  const number = new Intl.NumberFormat()

  return (
    <div className="split-grid even">
      <section className="panel">
        <SectionHeader title="Research API" detail="Health endpoint and Redis connectivity" />
        <dl className="details">
          <div><dt>Service</dt><dd>{status}</dd></div>
          <div><dt>Redis</dt><dd>{health?.redis === 'ok' ? 'Reachable' : health?.redis === 'error' ? 'Unreachable' : 'Unavailable'}</dd></div>
        </dl>
      </section>
      <section className="panel">
        <SectionHeader title="Redis statistics" />
        {stats.isPending && <p className="panel-body support-text" role="status">Loading Redis statistics…</p>}
        {stats.isError && <div className="panel-body form-stack compact">
          <Notice title="Statistics unavailable">{stats.error.message}</Notice>
          <button type="button" className="button" onClick={() => void stats.refetch()} disabled={stats.isFetching}>Retry</button>
        </div>}
        {stats.data && <dl className="details">
          <div><dt>Total keys</dt><dd>{number.format(stats.data.totalKeys)}</dd></div>
          <div><dt>Cache entries</dt><dd>{number.format(stats.data.cacheEntries)}</dd></div>
          <div><dt>Active sessions</dt><dd>{number.format(stats.data.activeSessions)}</dd></div>
          <div><dt>Connected clients</dt><dd>{number.format(stats.data.connectedClients)}</dd></div>
          <div><dt>Memory used</dt><dd>{number.format(stats.data.memoryUsedMb)} MB</dd></div>
          <div><dt>Uptime</dt><dd>{number.format(stats.data.uptimeHours)} h</dd></div>
        </dl>}
      </section>
    </div>
  )
}
