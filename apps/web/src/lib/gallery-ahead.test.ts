import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withDimLevel, withHighlightToggled, withOverlaysToggled, type AnnotationDisplayState } from '../hooks/useExploreVisibility.ts'
import { keepWithin } from './keep-within.ts'
import { layoutGallery } from './justified-layout.ts'
import { selectThumbnailTier } from './thumbnail-tier.ts'

const images = Array.from({ length: 9 }, (_, i) => ({ id: String(i), width: 1920, height: 1080 }))
const tiers = (containerWidth: number, targetRowHeight: number, dpr = 1) =>
  layoutGallery(images, { containerWidth, targetRowHeight, spacing: 4 }).rows.map(({ height }) => selectThumbnailTier((height * 1920) / 1080, height, 1920, 1080, dpr))

test('the thumbnail follows from the size a tile really gets', () => {
  // Three in a row of 1,700 px are 564 px wide, but of 1,440 px only 477 px
  assert.equal(tiers(1700, 320)[0], '3x')
  assert.equal(tiers(1440, 300)[0], '2x')
  assert.equal(tiers(1440, 300, 2)[0], '4x')
  assert.deepEqual(layoutGallery(images, { containerWidth: 0, targetRowHeight: 300, spacing: 4 }).rows, [])
})

test('hiding the overlays and showing them again brings back what was shown', () => {
  const shown = (display: AnnotationDisplayState) => [display.showBboxes, display.showPolygons]
  for (const [showBboxes, showPolygons] of [[true, false], [false, true], [true, true]]) {
    const hidden = withOverlaysToggled({ showBboxes, showPolygons } as AnnotationDisplayState)
    assert.deepEqual(shown(hidden), [false, false])
    assert.deepEqual(shown(withOverlaysToggled(hidden)), [showBboxes, showPolygons])
  }
  assert.deepEqual(shown(withOverlaysToggled({ showBboxes: false, showPolygons: false } as AnnotationDisplayState)), [true, true])
})

test('the highlight brings hidden annotations back, and leaves them when it goes', () => {
  const look = ({ showBboxes, showPolygons, highlightMode }: AnnotationDisplayState) => [showBboxes, showPolygons, highlightMode]
  const hidden = withOverlaysToggled({ showBboxes: true, showPolygons: false, highlightMode: false } as AnnotationDisplayState)
  const lit = withHighlightToggled(hidden)
  assert.deepEqual(look(lit), [true, false, true])
  assert.deepEqual(look(withHighlightToggled(lit)), [true, false, false])
  // A level turns it on, and another one leaves it on
  const strong = withDimLevel(hidden, 'strong')
  assert.deepEqual([...look(strong), strong.dimLevel], [true, false, true, 'strong'])
  assert.deepEqual(look(withDimLevel(strong, 'light')), [true, false, true])
})

test('an answer is kept for new filters, but not for another project', () => {
  const answer = { filtered_images: 3 }
  assert.equal(keepWithin('1')(answer, { queryKey: ['sidebar-aggregations', '1', 'width>5'] }), answer)
  assert.equal(keepWithin('2')(answer, { queryKey: ['sidebar-aggregations', '1', ''] }), undefined)
  assert.equal(keepWithin('1')(undefined, undefined), undefined)
})
