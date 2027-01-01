import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AnnotationDisplayState } from '../hooks/useExploreVisibility'
import { LOOKS, lookOf } from './explore-looks.ts'

const display: AnnotationDisplayState = {
  strokeWidth: 'normal',
  strokeOpacity: 'solid',
  fillOpacity: 'none',
  showLabels: false,
  showConfidence: false,
  showBboxes: true,
  showPolygons: true,
  highlightMode: false,
  dimLevel: 'medium',
}

test('the page starts with Outline, and no two looks are the same', () => {
  assert.equal(lookOf(display)?.name, 'Outline')
  for (const named of LOOKS) assert.equal(lookOf(named.look), named)
})

test('what a look does not set does not change which one it is', () => {
  assert.equal(lookOf({ ...display, showBboxes: false, highlightMode: true, dimLevel: 'strong' } as AnnotationDisplayState)?.name, 'Outline')
})

test('what was set by hand is no ready-made look', () => {
  assert.equal(lookOf({ ...display, strokeOpacity: 'medium' }), undefined)
  assert.equal(lookOf({ ...display, showLabels: true }), undefined)
})
