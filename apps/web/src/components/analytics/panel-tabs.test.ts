import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelType } from '@/types/analytics'
import { closeTab, followGallery, openTab, readTabs, writeTabs, type PanelTabs } from './panel-tabs'

const isKnown = (type: string): type is PanelType => ['dataset-stats', 'annotation-analysis'].includes(type)
const saved = (...types: unknown[]) => JSON.stringify(types.map((type, place) => ({ id: `panel-${place}`, type, isVisible: true })))

test('a board that is open already comes to the front', () => {
  let tabs = openTab({ open: [], active: null }, 'dataset-stats')
  tabs = openTab(tabs, 'annotation-analysis')
  assert.deepEqual(openTab(tabs, 'dataset-stats'), { open: ['dataset-stats', 'annotation-analysis'], active: 'dataset-stats' })
})

test('closing the board in front shows the other one, and closing the other one changes nothing', () => {
  const tabs = { open: ['dataset-stats', 'annotation-analysis'] as PanelType[], active: 'dataset-stats' as PanelType }
  assert.deepEqual(closeTab(tabs, 'dataset-stats'), { open: ['annotation-analysis'], active: 'annotation-analysis' })
  assert.deepEqual(closeTab(tabs, 'annotation-analysis'), { open: ['dataset-stats'], active: 'dataset-stats' })
  assert.deepEqual(closeTab({ open: ['dataset-stats'], active: 'dataset-stats' }, 'dataset-stats'), { open: [], active: null })
})

test('with the objects comes the board about them, and with the images the one of before', () => {
  const images: PanelTabs = { open: ['dataset-stats'], active: 'dataset-stats' }
  const objects = followGallery(images, true)
  assert.deepEqual(objects, { open: ['dataset-stats', 'annotation-analysis'], active: 'annotation-analysis', isMoved: true })
  assert.deepEqual(followGallery(objects, false), { open: ['dataset-stats', 'annotation-analysis'], active: 'dataset-stats' })
})

test('the switch to the objects opens no charts where there were none, and leaves a board that somebody chose', () => {
  const none: PanelTabs = { open: [], active: null }
  assert.deepEqual(followGallery(followGallery(none, true), false), none)
  const chosen: PanelTabs = { open: ['dataset-stats', 'annotation-analysis'], active: 'annotation-analysis' }
  assert.deepEqual(followGallery(followGallery(chosen, true), false), chosen)
  const moved = followGallery({ ...chosen, active: 'dataset-stats' }, true)
  // Each by hand, while the objects are shown
  assert.equal(followGallery(openTab(moved, 'annotation-analysis'), false).active, 'annotation-analysis')
  assert.deepEqual(followGallery(closeTab(moved, 'dataset-stats'), false), { open: ['annotation-analysis'], active: 'annotation-analysis' })
  assert.deepEqual(followGallery(closeTab(moved, 'annotation-analysis'), false), { open: ['dataset-stats'], active: 'dataset-stats' })
})

test('a layout from before keeps each board once and forgets what is gone', () => {
  const layout = saved('annotation-analysis', 'annotation-analysis', 'class-balance', 'dataset-stats', 'annotation-analysis')
  assert.deepEqual(readTabs(layout, isKnown), { open: ['annotation-analysis', 'dataset-stats'], active: 'annotation-analysis' })
  for (const broken of [null, '', 'not json', '{}', '[null, 3, {}]', '"text"']) assert.deepEqual(readTabs(broken, isKnown), { open: [], active: null })
  const tabs = readTabs(layout, isKnown)
  assert.deepEqual(readTabs(writeTabs(tabs), isKnown), tabs)
})
