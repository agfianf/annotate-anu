import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    removeItem: (key: string) => void memory.delete(key),
    key: (i: number) => [...memory.keys()][i] ?? null,
    get length() { return memory.size },
  },
})
const { browserSets, forgetBrowserSet } = await import('./browser-sets.ts')

const DAY = 24 * 60 * 60_000
const now = Date.now()
const stored = (more: object) => JSON.stringify({ id: 'p12-a', projectId: '12', name: 'car', why: 'car', createdAt: now, added: 0, explore: { view: 'abc' }, entries: [{ jobImageId: 'b', matches: [] }, { jobImageId: 'a', matches: ['m1'] }], ...more })

beforeEach(() => memory.clear())

test('sets that were only in this browser are found with all that the server needs', () => {
  memory.set('annotate-set:p12-a', stored({}))
  memory.set('annotate-set-opened:p12-a', '["a"]')
  memory.set('annotate-set:p12-b', stored({ name: 'older', createdAt: now - DAY, archivedAt: now }))
  const [older, set] = browserSets('12')
  assert.deepEqual(set, { key: 'annotate-set:p12-a', name: 'car', why: 'car', explore: { view: 'abc' }, isArchived: false, imageIds: ['b', 'a'], matches: { a: ['m1'] }, opened: ['a'] })
  assert.deepEqual([older.name, older.isArchived], ['older', true])
  assert.deepEqual(browserSets('1'), [])
  forgetBrowserSet(set)
  assert.deepEqual([...memory.keys()], ['annotate-set:p12-b'])
})

test('a set that grew is moved with every reason and with its whole name, as long as the server takes', () => {
  memory.set('annotate-set:p12-a', stored({ added: 2, entries: [{ jobImageId: 'a', matches: ['m1'] }, { jobImageId: 'b', matches: ['m2'], why: 'person' }, { jobImageId: 'c', matches: [], why: 'bus' }, { jobImageId: 'd', matches: ['m3'], why: 'car or person' }] }))
  memory.set('annotate-set:p12-b', stored({ createdAt: now + 1, name: 'x'.repeat(3000), why: 'y'.repeat(3000) }))
  const [grown, long] = browserSets('12')
  assert.deepEqual([grown.name, grown.why], ['car, and 2 more', 'car or person'])
  assert.deepEqual([long.name.length, long.why.length], [2000, 2000])
})

test('what is too old or no set is left out', () => {
  memory.set('annotate-set:p12-a', stored({ createdAt: now - 15 * DAY }))
  memory.set('annotate-set:p12-b', '{"entries":')
  memory.set('annotate-set:p12-c', stored({ entries: [] }))
  assert.deepEqual(browserSets('12'), [])
  memory.set('annotate-set:p12-d', stored({ createdAt: now - 15 * DAY, restoredAt: now }))
  memory.set('annotate-set:p12-e', stored({ createdAt: now - 99 * DAY, archivedAt: now - 90 * DAY }))
  assert.equal(browserSets('12').length, 2)
})
