import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { loadVisibility } from './useExploreVisibility.ts'

const stored = new Map<string, string>()
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
beforeEach(() => {
  stored.clear()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null } })
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const save = (version: number, metadata: Record<string, { visible: boolean; color: string }>) => stored.set('explore-visibility-1', JSON.stringify({ version, metadata }))

test('no file names lie on the images at first', () => {
  assert.equal(loadVisibility('1').metadata.filename.visible, false)
})

test('a file name that was stored as shown by default is hidden once, and other choices stay', () => {
  save(2, { filename: { visible: true, color: '#123456' }, width: { visible: true, color: '#654321' } })
  const { metadata } = loadVisibility('1')
  assert.deepEqual(metadata.filename, { visible: false, color: '#123456' })
  assert.deepEqual(metadata.width, { visible: true, color: '#654321' })
})

test('whoever shows the file names again keeps them', () => {
  save(3, { filename: { visible: true, color: '#123456' } })
  assert.equal(loadVisibility('1').metadata.filename.visible, true)
})
