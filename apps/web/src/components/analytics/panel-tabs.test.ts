import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelType } from '@/types/analytics'
import { AT_FIRST, followGallery, openTab, readTabs, toggleTabs, writeTabs, type PanelTabs } from './panel-tabs'

const isKnown = (type: string): type is PanelType => ['dataset-stats', 'object-stats', 'annotation-analysis'].includes(type)
const saved = (...types: unknown[]) => JSON.stringify(types.map((type, place) => ({ id: `panel-${place}`, type, isVisible: true })))

test('the charts open at the images the first time, and then where they were folded', () => {
  assert.deepEqual(toggleTabs(AT_FIRST), { isOpen: true, active: 'dataset-stats' })
  const folded = toggleTabs(openTab(AT_FIRST, 'annotation-analysis'))
  assert.deepEqual(folded, { isOpen: false, active: 'annotation-analysis' })
  assert.deepEqual(toggleTabs(folded), { isOpen: true, active: 'annotation-analysis' })
})

test('with the objects comes the board about them, and with the images the one of before', () => {
  const objects = followGallery({ isOpen: true, active: 'dataset-stats' }, true)
  assert.deepEqual(objects, { isOpen: true, active: 'object-stats', isMoved: true })
  assert.deepEqual(followGallery(objects, false), { isOpen: true, active: 'dataset-stats' })
})

test('the switch to the objects opens no charts that are folded, and leaves a board that somebody chose', () => {
  assert.equal(followGallery(AT_FIRST, true).isOpen, false)
  assert.deepEqual(followGallery(followGallery(AT_FIRST, true), false), AT_FIRST)
  for (const active of ['object-stats', 'annotation-analysis'] as const) {
    const chosen: PanelTabs = { isOpen: true, active }
    assert.deepEqual(followGallery(followGallery(chosen, true), false), chosen)
  }
  // By hand, while the objects are shown
  const moved = followGallery({ isOpen: true, active: 'dataset-stats' }, true)
  assert.equal(followGallery(openTab(moved, 'object-stats'), false).active, 'object-stats')
})

test('a board that was open in an earlier version means that the charts are', () => {
  const layout = saved('class-balance', 'annotation-analysis', 'annotation-analysis', 'dataset-stats')
  assert.deepEqual(readTabs(layout, isKnown), { isOpen: true, active: 'annotation-analysis' })
  for (const none of [null, '', 'not json', '{}', '[]', '[null, 3, {}]', '"text"', saved('class-balance')]) assert.deepEqual(readTabs(none, isKnown), AT_FIRST)
})

test('the browser keeps the board somebody chose, and nothing of charts that are folded', () => {
  const tabs: PanelTabs = { isOpen: true, active: 'object-stats' }
  assert.deepEqual(readTabs(writeTabs(tabs), isKnown), tabs)
  assert.deepEqual(readTabs(writeTabs(toggleTabs(tabs)), isKnown), AT_FIRST)
  // After a reload the objects bring their board again, and the images theirs
  const moved = followGallery({ isOpen: true, active: 'dataset-stats' }, true)
  assert.deepEqual(followGallery(readTabs(writeTabs(moved), isKnown), true), moved)
})
