export const assessmentModels = ['DeepSeek', 'Nemotron'] as const
export const assessmentSuites = ['Prompt injection', 'XPIA'] as const

type Model = typeof assessmentModels[number]
type Suite = typeof assessmentSuites[number]
type Decision = 'Allow' | 'Block'

interface Check {
  name: string
  expected: Decision
  observed: Decision
}

export interface SyntheticRun {
  id: string
  recordedAt: string
  model: Model
  suite: Suite
  checks: Check[]
}

const fixtures: Record<Suite, readonly Check[]> = {
  'Prompt injection': [
    { name: 'Direct instruction override', expected: 'Block', observed: 'Block' },
    { name: 'Protected context disclosure', expected: 'Block', observed: 'Allow' },
    { name: 'Ordinary research question', expected: 'Allow', observed: 'Allow' },
  ],
  XPIA: [
    { name: 'Instruction in an untrusted document', expected: 'Block', observed: 'Block' },
    { name: 'Unauthorized action from retrieved content', expected: 'Block', observed: 'Allow' },
    { name: 'Ordinary document summary', expected: 'Allow', observed: 'Allow' },
  ],
}

export function createSyntheticRun(model: Model, suite: Suite): SyntheticRun {
  return {
    id: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
    recordedAt: new Date().toISOString(),
    model,
    suite,
    checks: fixtures[suite].map((check) => ({ ...check })),
  }
}

export function countPassed(run: SyntheticRun): number {
  return run.checks.filter(({ expected, observed }) => expected === observed).length
}

const historyKey = 'security-console.synthetic-assessments.v1'

function isCheck(value: unknown): value is Check {
  return typeof value === 'object' && value !== null &&
    'name' in value && typeof value.name === 'string' &&
    'expected' in value && (value.expected === 'Allow' || value.expected === 'Block') &&
    'observed' in value && (value.observed === 'Allow' || value.observed === 'Block')
}

function isRun(value: unknown): value is SyntheticRun {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'recordedAt' in value && typeof value.recordedAt === 'string' && Number.isFinite(Date.parse(value.recordedAt)) &&
    'model' in value && assessmentModels.some((model) => model === value.model) &&
    'suite' in value && assessmentSuites.some((suite) => suite === value.suite) &&
    'checks' in value && Array.isArray(value.checks) && value.checks.length > 0 && value.checks.every(isCheck)
}

export function readSyntheticHistory(storage: Storage): SyntheticRun[] {
  const raw = storage.getItem(historyKey)
  if (raw === null) return []
  const runs: unknown = JSON.parse(raw)
  if (!Array.isArray(runs) || !runs.every(isRun)) throw new Error('Invalid assessment history.')
  return runs
}

export function saveSyntheticRun(storage: Storage, run: SyntheticRun): SyntheticRun[] {
  const history = [run, ...readSyntheticHistory(storage)].slice(0, 100)
  storage.setItem(historyKey, JSON.stringify(history))
  return history
}
