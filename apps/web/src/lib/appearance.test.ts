import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_APPEARANCE, PRESETS, lookOf, migrated, ownLookOf, presetOf, withLook } from './appearance.ts'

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

test('the page starts with a preset, and no two presets are the same', () => {
  assert.equal(presetOf(DEFAULT_APPEARANCE)?.name, 'Outline')
  for (const preset of PRESETS) assert.equal(presetOf(preset.look), preset)
})

test('a preset changes only the look, and gives back what was set by hand', () => {
  const mine = { ...DEFAULT_APPEARANCE, strokeWidth: 3.3, showRectangles: false, highlightMode: true }
  assert.equal(presetOf(mine), undefined)
  let now = mine
  for (const preset of PRESETS) {
    now = withLook(now, preset.look)
    assert.equal(presetOf(now), preset)
    assert.deepEqual([now.showRectangles, now.highlightMode, now.tinyThresholdSettings], [false, true, tiny])
  }
  assert.deepEqual(ownLookOf(now), lookOf(mine))
  assert.deepEqual(lookOf(withLook(now, ownLookOf(now)!)), lookOf(mine))
})

test('without anything set by hand there is no look of its own', () => {
  assert.equal(ownLookOf(withLook(DEFAULT_APPEARANCE, PRESETS[3].look)), undefined)
})
