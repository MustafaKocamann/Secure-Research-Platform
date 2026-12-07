import assert from 'node:assert/strict'
import test from 'node:test'
import { countPassed, createSyntheticRun, readSyntheticHistory, saveSyntheticRun } from './synthetic-assessments.ts'

test('scores synthetic decisions and saves independent model and suite selections', () => {
  const entries = new Map()
  const storage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  }

  const promptInjection = createSyntheticRun('DeepSeek', 'Prompt injection')
  const xpia = createSyntheticRun('Nemotron', 'XPIA')
  assert.equal(countPassed(promptInjection), 2)
  assert.ok(xpia.checks.some(({ expected, observed }) => expected !== observed))
  assert.deepEqual(readSyntheticHistory(storage), [])
  saveSyntheticRun(storage, promptInjection)
  saveSyntheticRun(storage, xpia)

  const restored = readSyntheticHistory(storage)
  assert.deepEqual(restored, [xpia, promptInjection])
  assert.deepEqual(restored.map(({ model, suite }) => [model, suite]), [
    ['Nemotron', 'XPIA'], ['DeepSeek', 'Prompt injection'],
  ])
})
