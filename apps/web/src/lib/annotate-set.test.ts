import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

const memory = new Map<string, string>()
let room = Infinity
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > room) throw new Error('QuotaExceededError')
      memory.set(key, value)
    },
    removeItem: (key: string) => void memory.delete(key),
    key: (i: number) => [...memory.keys()][i] ?? null,
    get length() { return memory.size },
  },
})
const ofTab = new Map<string, string>()
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: { getItem: (key: string) => ofTab.get(key) ?? null, setItem: (key: string, value: string) => void ofTab.set(key, value), removeItem: (key: string) => void ofTab.delete(key) },
})
const { daysLeftOf, dropSet, keepInTab, keepOpened, keepSet, leftOutWords, MOST_IMAGES_IN_SET, nameOf, newSet, openedOf, projectOfSet, reasonOf, setById, setOfProject, withMore } = await import('./annotate-set.ts')

const DAY = 24 * 60 * 60_000
const origin = { projectId: '12', name: 'Polygon size 23 to 108 px', why: 'Polygon size 23 to 108 px', explore: { tab: 'explore', view: 'abc' } }
const found = (ids: string[], matches: Record<string, string[]> = {}, more: Partial<{ total: number; without_job: number }> = {}) => ({
  images: ids.map(id => ({ id, matches: matches[id] ?? [] })), total: more.total ?? ids.length, skipped: { without_job: more.without_job ?? 0 },
})

beforeEach(() => {
  memory.clear()
  ofTab.clear()
  room = Infinity
})

test('a set is found again by its id and by its project, with its order and its matches', () => {
  const set = newSet(origin, found(['b', 'a'], { a: ['m1', 'm2'] }))
  keepSet(set)
  assert.equal(projectOfSet(set.id), '12')
  assert.deepEqual(setById(set.id), set)
  assert.deepEqual(setOfProject('12')?.entries, [{ jobImageId: 'b', matches: [] }, { jobImageId: 'a', matches: ['m1', 'm2'] }])
  assert.equal(setOfProject('12'), setOfProject('12'), 'the same object until it changes')
  assert.equal(setOfProject('1'), null)
})

test('a project has one set, so a new one takes the place of the one before', () => {
  const first = newSet(origin, found(['a']))
  const second = newSet({ ...origin, name: '2 selected images' }, found(['b', 'c']))
  keepSet(first)
  keepSet(second)
  assert.equal(setById(first.id), null)
  assert.equal(setById(second.id)?.name, '2 selected images')
})

test('after 14 days a set is gone, and the next one clears it away', () => {
  const now = Date.now()
  keepSet(newSet(origin, found(['a']), now - 14 * DAY), now - 14 * DAY)
  assert.equal(setOfProject('12', now), null)
  keepSet(newSet({ ...origin, projectId: '13' }, found(['a']), now), now)
  assert.deepEqual([...memory.keys()], ['annotate-set:13'])
})

test('more images come at the end, and none is there twice', () => {
  const set = newSet(origin, found(['a', 'b'], { a: ['m1'] }))
  const more = withMore(set, { why: 'car' }, found(['b', 'c', 'a'], { a: ['m1', 'm2'], b: ['m3'], c: ['m4'] }))
  assert.deepEqual(more.entries, [
    { jobImageId: 'a', matches: ['m1', 'm2'], why: 'Polygon size 23 to 108 px or car' },
    { jobImageId: 'b', matches: ['m3'], why: 'car' },
    { jobImageId: 'c', matches: ['m4'], why: 'car' },
  ])
  assert.equal(more.id, set.id)
  assert.equal(nameOf(more), 'Polygon size 23 to 108 px, and 1 more')
  assert.equal(reasonOf(set, set.entries[0]), 'Polygon size 23 to 108 px')
  assert.deepEqual(set.entries.length, 2, 'the set before is left as it was')
})

test('a full set takes no more, and says so', () => {
  const full = newSet(origin, found(Array.from({ length: MOST_IMAGES_IN_SET - 1 }, (_, i) => `i${i}`), {}, { total: MOST_IMAGES_IN_SET + 9, without_job: 1 }))
  const more = withMore(full, { why: '' }, found(['x', 'y', 'z']))
  assert.equal(more.entries.length, MOST_IMAGES_IN_SET)
  assert.deepEqual(more.leftOut, { withoutJob: 1, overLimit: 12 })
  assert.equal(leftOutWords(more.leftOut), '1 image is in no job, so nobody can annotate it yet. 12 images are left out, because a set holds 2,000 at most.')
  assert.equal(leftOutWords({ withoutJob: 0, overLimit: 0 }), null)
  assert.equal(leftOutWords({ withoutJob: 0, overLimit: 0 }, 2), '2 images are not in the project any more.')
})

test('without room for the matches, the images are kept', () => {
  room = 500
  const set = newSet(origin, found(['a'], { a: Array.from({ length: 100 }, (_, i) => `match-${i}`) }))
  keepSet(set)
  assert.deepEqual(setById(set.id)?.entries, [{ jobImageId: 'a', matches: [] }])
})

test('a tab keeps its set after a new one was made, until it is finished', () => {
  const first = newSet(origin, found(['a']))
  const second = newSet(origin, found(['b']))
  keepSet(first)
  keepInTab(first)
  keepSet(second)
  assert.deepEqual(setById(first.id), first)
  dropSet(first)
  assert.equal(setById(first.id), null)
  assert.deepEqual(setById(second.id), second, 'the new one is left alone')
  dropSet(second)
  assert.equal(setOfProject('12'), null)
})

test('which images were opened is known for the current set only', () => {
  const first = newSet(origin, found(['a', 'b']))
  const second = newSet(origin, found(['b']))
  keepSet(first)
  keepOpened(first, ['a'])
  assert.deepEqual(openedOf(first), ['a'])
  keepSet(second)
  keepOpened(first, ['a', 'b'])
  assert.deepEqual(openedOf(second), [])
  keepOpened(second, ['b'])
  dropSet(second)
  assert.deepEqual([...memory.keys()], [])
})

test('the days that are left count down to the last one', () => {
  const now = Date.now()
  for (const [age, left] of [[0, 14], [0.5, 14], [1, 13], [13.9, 1]]) assert.equal(daysLeftOf({ createdAt: now - age * DAY }, now), left)
})

test('what is no set any more is no set', () => {
  memory.set('annotate-set:12', '{"entries":')
  assert.equal(setOfProject('12'), null)
  assert.equal(setById('nonsense'), null)
})
