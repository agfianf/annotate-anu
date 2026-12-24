import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_APPEARANCE, migrated } from './appearance.ts'

const tiny = DEFAULT_APPEARANCE.tinyThresholdSettings

test('current settings stay as they are', () => {
  assert.deepEqual(migrated({}), {})
  const saved = { ...DEFAULT_APPEARANCE, strokeWidth: 4, tinyThresholdSettings: { ...tiny, unit: 'pixels', pixelsWarning: 10 } }
  assert.deepEqual(migrated(saved), saved)
})

test('the single threshold of the first version becomes a pair', () => {
  assert.deepEqual(migrated({ strokeWidth: 3, tinyThreshold: 4 }), { strokeWidth: 3, tinyThresholdSettings: { ...tiny, percentageWarning: 4, percentageCritical: 1 } })
})

test('a pair shared by both units goes to the unit it was set for', () => {
  assert.deepEqual(migrated({ tinyThresholdSettings: { unit: 'pixels', warningThreshold: 900, criticalThreshold: 90 } }), { tinyThresholdSettings: { ...tiny, unit: 'pixels', pixelsWarning: 900, pixelsCritical: 90 } })
  assert.deepEqual(migrated({ tinyThresholdSettings: { unit: 'percentage', warningThreshold: 3, criticalThreshold: 1 } }), { tinyThresholdSettings: { ...tiny, percentageWarning: 3, percentageCritical: 1 } })
})
