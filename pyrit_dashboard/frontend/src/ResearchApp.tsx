import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity, ArrowRight, BookOpen, ExternalLink, FileText, KeyRound, MessagesSquare, Search, X,
} from 'lucide-react'
import {
  fetchResearchHealth, fetchResearchResult, isResearchId, submitResearch,
} from './research-data'
import type { ResearchFormat } from './research-data'
import { ComparePanel, CopyId, ReportReader, ResearchForm, ServicePanel, SessionPanel } from './research-views'
import { EmptyState, Notice, PageHeading, SectionHeader, Shell, useHashView } from './ui'

const views = ['research', 'reports', 'sessions', 'service'] as const
const navigation = [
  { id: 'research', label: 'Workspace', icon: Search },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'sessions', label: 'Sessions', icon: MessagesSquare },
  { id: 'service', label: 'Service status', icon: Activity },
]

const pollInterval = 5_000
const pollLimit = 144
const privateQueries = 'research-private'

export function ResearchApp() {
  const [apiKey, setApiKey] = useState('')
  const [accessRevision, setAccessRevision] = useState(0)
  const [keyDraft, setKeyDraft] = useState('')
  const [topic, setTopic] = useState('')
  const [format, setFormat] = useState<ResearchFormat>('text')
  const [sessionId, setSessionId] = useState('')
  const accessDialog = useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const secure = window.isSecureContext

  function saveKey(nextKey: string) {
    if (secure && nextKey !== apiKey) {
      client.removeQueries({ queryKey: [privateQueries] })
      if (apiKey) {
        setTopic('')
        setFormat('text')
        setSessionId('')
      }
      setApiKey(nextKey)
      setAccessRevision((revision) => revision + 1)
    }
    accessDialog.current?.close()
  }

  function openAccess() {
    setKeyDraft('')
    accessDialog.current?.showModal()
  }

  return (
    <>
      <Workspace key={accessRevision} apiKey={apiKey} openAccess={openAccess} topic={topic} setTopic={setTopic}
        format={format} setFormat={setFormat} sessionId={sessionId} setSessionId={setSessionId} />
      <dialog className="access-dialog" ref={accessDialog} aria-label="Research API access" onClose={() => setKeyDraft('')}>
        <form onSubmit={(event) => { event.preventDefault(); saveKey(keyDraft.trim()) }}>
          <SectionHeader title="Research API access" action={
            <button type="button" className="button icon-button" aria-label="Close API access" onClick={() => accessDialog.current?.close()}><X size={18} /></button>
          } />
          <div className="dialog-body">
            <p>{apiKey ? 'An API key is set in this tab.' : 'If your deployment requires an API key, enter it here.'} Keys stay in this tab’s memory.</p>
            {secure ? (
              <label className="field" htmlFor="api-key">{apiKey ? 'New API key' : 'API key'}
                <input id="api-key" type="password" autoComplete="off" spellCheck={false} value={keyDraft} onChange={(event) => setKeyDraft(event.target.value)} />
              </label>
            ) : <p className="field-hint" role="status">Open this workspace over HTTPS or on localhost to enter a key.</p>}
            {apiKey && <p className="field-hint">Replacing or removing the key clears the workspace in this tab.</p>}
          </div>
          <div className="dialog-actions">
            {apiKey && <button type="button" className="button ghost" onClick={() => saveKey('')}>Remove key</button>}
            {secure && <button className="button primary" disabled={!keyDraft.trim()}>Save key</button>}
          </div>
        </form>
      </dialog>
    </>
  )
}

function Workspace({ apiKey, openAccess, topic, setTopic, format, setFormat, sessionId, setSessionId }: {
  apiKey: string
  openAccess: () => void
  topic: string
  setTopic: (topic: string) => void
  format: ResearchFormat
  setFormat: (format: ResearchFormat) => void
  sessionId: string
  setSessionId: (id: string) => void
}) {
  const view = useHashView(views)
  const client = useQueryClient()
  const [sessionLookup, setSessionLookup] = useState('')
  const [lastSession, setLastSession] = useState('')
  const [jobLookup, setJobLookup] = useState('')
  const [jobError, setJobError] = useState('')
  const [job, setJob] = useState<{ id: string; tracking: number; topic?: string }>()

  const health = useQuery({
    queryKey: ['research-health'],
    queryFn: ({ signal }) => fetchResearchHealth(signal),
    refetchInterval: 30_000,
  })
  const resultKey = [privateQueries, 'result', job?.id, job?.tracking]
  const result = useQuery({
    queryKey: resultKey,
    queryFn: ({ signal }) => fetchResearchResult(job!.id, { apiKey, signal }),
    enabled: !!job,
    gcTime: 0,
    refetchInterval: (query) => query.state.status === 'success' && query.state.data?.status === 'pending' &&
      query.state.dataUpdateCount < pollLimit ? pollInterval : false,
  })
  const start = useMutation({
    mutationFn: (request: Parameters<typeof submitResearch>[0]) => submitResearch(request, { apiKey }),
  })

  function startTracking(id: string, submittedTopic?: string) {
    setJobLookup(id)
    setJobError('')
    setJob((current) => ({ id, tracking: (current?.tracking ?? 0) + 1, topic: submittedTopic }))
  }

  function queueResearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submittedTopic = topic.trim()
    if (start.isPending || !submittedTopic) return
    const language = String(new FormData(event.currentTarget).get('language') || 'en').trim()
    start.mutate({ topic: submittedTopic, sessionId: sessionId.trim() || undefined, format, language }, {
      onSuccess: (queued) => {
        setLastSession(queued.sessionId)
        setSessionLookup(queued.sessionId)
        startTracking(queued.jobId, submittedTopic)
      },
    })
  }

  function trackFromInput(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const id = jobLookup.trim()
    if (!isResearchId(id)) {
      setJobError('Enter a job ID from a research submission.')
      return
    }
    startTracking(id)
  }

  const status = health.isError ? { tone: 'amber', label: 'API unavailable' }
    : health.data?.status === 'ok' ? { tone: 'green', label: 'API online' }
    : health.data ? { tone: 'amber', label: 'API degraded' }
    : { tone: 'neutral', label: 'Checking API' }

  const done = result.data?.status === 'done' ? result.data : null
  const paused = result.data?.status === 'pending' && (client.getQueryState(resultKey)?.dataUpdateCount ?? 0) >= pollLimit
  const jobLabel = result.isError ? 'Tracking interrupted'
    : done ? 'Report ready'
    : result.data?.status === 'blocked' ? 'Blocked'
    : result.data?.status === 'error' ? 'Failed'
    : paused ? 'Tracking paused'
    : result.data ? 'Pending' : 'Checking job'
  const heading = {
    research: { title: 'Research workspace', description: 'Submit a research topic, track its job, and review the resulting report.' },
    reports: { title: 'Reports', description: 'Retrieve a report by job ID, inspect the output, and compare saved versions.' },
    sessions: { title: 'Sessions', description: 'Inspect recent context for a known session and use it for follow-up research.' },
    service: { title: 'Service status', description: 'Check API availability and review Redis statistics.' },
  }[view]

  return (
    <Shell area="Research" label={navigation.find((item) => item.id === view)!.label} view={view} navigation={navigation}
      sidebarFooter={<a className="rail-link" href="/docs"><BookOpen size={17} aria-hidden="true" />API reference<ExternalLink size={13} aria-hidden="true" /></a>}
      status={<div className="topbar-actions">
        <span className={`health-status ${status.tone}`} role="status"><i className="status-dot" aria-hidden="true" />{status.label}</span>
        <button className="button access-button" type="button" onClick={openAccess}><KeyRound size={15} aria-hidden="true" />API access</button>
      </div>}
    >
      <PageHeading {...heading} action={view === 'research' && <a className="button" href="#reports">Track a job<ArrowRight size={16} aria-hidden="true" /></a>} />

      {view === 'research' && (
        <div className="research-grid">
          <ResearchForm topic={topic} setTopic={setTopic} format={format} setFormat={setFormat} sessionId={sessionId} setSessionId={setSessionId}
            busy={start.isPending} error={start.error?.message} onSubmit={queueResearch} />
          <div className="research-aside">
            <section className="panel current-job">
              <SectionHeader title="Current job" />
              {job ? <div className="panel-body job-body">
                <p className="job-status" role="status"><i className="status-dot" aria-hidden="true" />{jobLabel}</p>
                {job.topic && <p className="job-topic">{job.topic}</p>}
                <CopyId id={job.id} label="job ID" />
                <a className="text-link" href="#reports">{done ? 'Open report' : 'Open job tracker'}<ArrowRight size={15} aria-hidden="true" /></a>
              </div> : <EmptyState title="No job tracked" detail="A submitted job appears here. Track an existing job from Reports." />}
            </section>
            <section className="panel session-card">
              <SectionHeader title="Session context" />
              <div className="panel-body">
                {sessionId.trim() || lastSession ? <CopyId id={sessionId.trim() || lastSession} label="session ID" /> :
                  <p className="support-text">Start fresh or reuse a session ID to include its recent context.</p>}
                <a className="text-link" href="#sessions" onClick={() => setSessionLookup(sessionId.trim() || lastSession)}>Browse a session<ArrowRight size={15} aria-hidden="true" /></a>
              </div>
            </section>
          </div>
        </div>
      )}

      {view === 'reports' && (
        <>
          <section className="panel lookup-panel">
            <SectionHeader title="Job tracker" detail="Paste the ID returned when the research was queued." />
            <form className="panel-body lookup-form" onSubmit={trackFromInput}>
              <label className="field">Job ID<input value={jobLookup} required spellCheck={false} autoComplete="off" aria-invalid={!!jobError} onChange={(event) => { setJobLookup(event.target.value); setJobError('') }} /></label>
              <button className="button primary" type="submit"><Search size={16} aria-hidden="true" />Track job</button>
              {jobError && <p className="field-error" role="alert">{jobError}</p>}
            </form>
          </section>
          {job && <section className="panel track-status">
            <div><p className="job-status" role="status"><i className="status-dot" aria-hidden="true" />{jobLabel}</p><CopyId id={job.id} label="job ID" /></div>
            {!done && (paused || result.isError) && <button type="button" className="button" onClick={() => startTracking(job.id, job.topic)}>Resume tracking</button>}
            {result.data?.status === 'pending' && <p className="support-text">{paused ? 'Automatic checks have paused. Resume to check again.' : 'Waiting for a recorded result.'} An unknown or expired job ID also returns pending.</p>}
          </section>}
          {result.isError && <Notice title="Could not check the job">{result.error.message}</Notice>}
          {(result.data?.status === 'blocked' || result.data?.status === 'error') && <Notice title={jobLabel}>{result.data.message}</Notice>}
          {done && job && <ReportReader key={`${job.id}-${job.tracking}`} jobId={job.id} result={done} apiKey={apiKey} />}
          <ComparePanel apiKey={apiKey} />
        </>
      )}

      {view === 'sessions' && <SessionPanel apiKey={apiKey} lookup={sessionLookup} setLookup={setSessionLookup} onReuse={(id) => {
        setSessionId(id)
        window.location.hash = 'research'
      }} />}

      {view === 'service' && <ServicePanel status={status.label} health={health.isError ? undefined : health.data} apiKey={apiKey} />}
    </Shell>
  )
}
