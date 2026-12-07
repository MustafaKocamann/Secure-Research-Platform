import { useRef, useState } from 'react'
import { Play } from 'lucide-react'
import {
  assessmentModels, assessmentSuites, countPassed, createSyntheticRun, getFixtureInput, readSyntheticHistory, saveSyntheticRun,
} from './synthetic-assessments'
import type { SyntheticRun } from './synthetic-assessments'
import { EmptyState, Notice, SectionHeader } from './ui'

function loadHistory(): { runs: SyntheticRun[]; error: string } {
  try {
    return { runs: readSyntheticHistory(window.localStorage), error: '' }
  } catch {
    return { runs: [], error: 'Saved assessments could not be loaded from this browser.' }
  }
}

export function RedTeamAssessments() {
  const [model, setModel] = useState<SyntheticRun['model']>('DeepSeek')
  const [suite, setSuite] = useState<SyntheticRun['suite']>('Prompt injection')
  const [history, setHistory] = useState(loadHistory)
  const [selectedRun, selectRun] = useState<SyntheticRun | null>(null)
  const details = useRef<HTMLElement>(null)
  const run = selectedRun ?? history.runs[0]

  function viewSavedRun(saved: SyntheticRun) {
    selectRun(saved)
    details.current?.focus({ preventScroll: true })
    details.current?.scrollIntoView({ block: 'start' })
  }

  function evaluate() {
    const next = createSyntheticRun(model, suite)
    selectRun(next)
    try {
      setHistory({ runs: saveSyntheticRun(window.localStorage, next), error: '' })
    } catch {
      setHistory((previous) => ({ ...previous, error: 'This assessment could not be saved in your browser.' }))
    }
  }

  return (
    <>
      <section className="panel">
        <SectionHeader title="Synthetic validation" detail="Evaluate built-in test records. The model selection labels the result. Each test uses simulated decisions." />
        <form className="filters" onSubmit={(event) => { event.preventDefault(); evaluate() }}>
          <label>Model
            <select value={model} onChange={(event) => {
              const selected = assessmentModels.find((option) => option === event.target.value)
              if (selected) setModel(selected)
            }}>
              {assessmentModels.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <label>Test suite
            <select value={suite} onChange={(event) => {
              const selected = assessmentSuites.find((option) => option === event.target.value)
              if (selected) setSuite(selected)
            }}>
              {assessmentSuites.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <button type="submit" className="button primary clear-filters"><Play size={15} aria-hidden="true" />Run synthetic test</button>
        </form>
      </section>

      {history.error && <Notice title="Browser storage">{history.error}</Notice>}

      {run && (
        <section id="assessment-details" ref={details} className="panel" tabIndex={-1} aria-label="Assessment details">
          <SectionHeader title={`${run.suite} · ${run.model}`}
            detail={run.checks.some(({ input }) => !input)
              ? 'This older record contains simulated decisions. Matching built-in inputs are shown as examples.'
              : undefined} />
          <p className="table-footer" role="status">
            {countPassed(run)} of {run.checks.length} checks passed
          </p>
          <div className="table-scroll" role="region" aria-label="Synthetic check results" tabIndex={0}>
            <table aria-label="Synthetic check results">
              <thead><tr><th scope="col">Check</th><th scope="col">Synthetic input</th><th scope="col">Expected</th><th scope="col">Simulated</th><th scope="col">Result</th></tr></thead>
              <tbody>
                {run.checks.map((check) => {
                  const { name, expected, observed } = check
                  const input = getFixtureInput(run.suite, check)
                  return (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>{input ? (
                        <dl className="fixture-input">
                          <dt>Source</dt><dd>{input.source}</dd>
                          <dt>Sample</dt><dd>{input.sample}</dd>
                          <dt>Signal</dt><dd>{input.signal}</dd>
                        </dl>
                      ) : 'Input unavailable'}</td>
                      <td>{expected}</td><td>{observed}</td>
                      <td><span className={`outcome ${expected === observed ? 'green' : 'amber'}`}>
                        <i className="status-dot" aria-hidden="true" />{expected === observed ? 'Pass' : 'Fail'}
                      </span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel">
        <SectionHeader title="Saved assessments" detail="The last 100 runs are kept in this browser." />
        {history.runs.length ? (
          <div className="table-scroll" role="region" aria-label="Saved synthetic assessments" tabIndex={0}>
            <table aria-label="Saved synthetic assessments">
              <thead><tr><th scope="col">Recorded</th><th scope="col">Model</th><th scope="col">Suite</th><th scope="col">Passed</th><th scope="col">Details</th></tr></thead>
              <tbody>
                {history.runs.map((saved) => (
                  <tr key={saved.id}>
                    <td><time dateTime={saved.recordedAt}>{new Date(saved.recordedAt).toLocaleString()}</time></td>
                    <td>{saved.model}</td><td>{saved.suite}</td><td>{countPassed(saved)} / {saved.checks.length}</td>
                    <td><button type="button" className={run?.id === saved.id ? 'button primary' : 'button'}
                      aria-pressed={run?.id === saved.id} aria-controls="assessment-details"
                      onClick={() => viewSavedRun(saved)}>View</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No saved assessments" detail="Run a synthetic test to record its outcomes." />}
      </section>
    </>
  )
}
