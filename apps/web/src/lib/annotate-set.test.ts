import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

const memory = new Map<string, string>()
/** For all values together, as in a browser. */
let room = Infinity
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      const others = [...memory].filter(([other]) => other !== key).reduce((sum, [, { length }]) => sum + length, 0)
      if (others + value.length > room) throw new Error('QuotaExceededError')
      memory.set(key, value)
    },
    removeItem: (key: string) => void memory.delete(key),
    key: (i: number) => [...memory.keys()][i] ?? null,
    get length() { return memory.size },
  },
})
const { addedTo, archiveSet, daysLeftOf, deleteSet, keepOpened, keepSet, leftOutWords, MOST_IMAGES_IN_SET, nameOf, newSet, openedOf, projectOfSet, reasonOf, restoreSet, setById, setsOfProject, withMore } = await import('./annotate-set.ts')

const DAY = 24 * 60 * 60_000
const origin = { projectId: '12', name: 'Polygon size 23 to 108 px', why: 'Polygon size 23 to 108 px', explore: { tab: 'explore', view: 'abc' } }
const found = (ids: string[], matches: Record<string, string[]> = {}, more: Partial<{ total: number; without_job: number }> = {}) => ({
  images: ids.map(id => ({ id, matches: matches[id] ?? [] })), total: more.total ?? ids.length, skipped: { without_job: more.without_job ?? 0 },
})

beforeEach(() => {
  memory.clear()
  room = Infinity
})

test('a set is found again by its id and by its project, with its order and its matches', () => {
  const set = newSet(origin, found(['b', 'a'], { a: ['m1', 'm2'] }))
  keepSet(set)
  assert.equal(projectOfSet(set.id), '12')
  assert.deepEqual(setById(set.id), set)
  assert.deepEqual(setsOfProject('12')[0].entries, [{ jobImageId: 'b', matches: [] }, { jobImageId: 'a', matches: ['m1', 'm2'] }])
  assert.equal(setsOfProject('12'), setsOfProject('12'), 'the same list until it changes')
  assert.deepEqual(setsOfProject('1'), [])
})

test('a project has several sets, the newest first', () => {
  const now = Date.now()
  const first = newSet(origin, found(['a']), now - 1000)
  const second = newSet({ ...origin, name: '2 selected images' }, found(['b', 'c']), now)
  const other = newSet({ ...origin, projectId: '1' }, found(['d']), now)
  for (const set of [second, other, first]) keepSet(set)
  assert.deepEqual(setsOfProject('12'), [second, first])
  deleteSet(second.id)
  assert.deepEqual(setsOfProject('12'), [first])
  assert.equal(setById(second.id), null)
  assert.deepEqual(setsOfProject('1'), [other])
})

test('the one set that a project had before is carried over, with what was opened', () => {
  const set = newSet(origin, found(['a', 'b']))
  memory.set('annotate-set:12', JSON.stringify(set))
  memory.set('annotate-set-opened:12', JSON.stringify({ id: set.id, images: ['a'] }))
  assert.deepEqual(setById(set.id), set)
  assert.deepEqual(setsOfProject('12'), [set])
  assert.deepEqual(openedOf(set.id), ['a'])
  assert.deepEqual([...memory.keys()].sort(), [`annotate-set-opened:${set.id}`, `annotate-set:${set.id}`])
})

test('after 14 days a set is gone, and the next one clears it away', () => {
  const now = Date.now()
  const old = newSet(origin, found(['a']), now - 14 * DAY)
  keepSet(old, now - 14 * DAY)
  keepOpened(old.id, ['a'])
  assert.deepEqual(setsOfProject('12', now), [])
  const next = newSet({ ...origin, projectId: '13' }, found(['a']), now)
  keepSet(next, now)
  assert.deepEqual([...memory.keys()], [`annotate-set:${next.id}`])
})

test('in the archive a set is kept, and brought back it has 14 days again', () => {
  const now = Date.now()
  const set = newSet(origin, found(['a']), now - 13 * DAY)
  keepSet(set, now)
  archiveSet(set.id, now)
  assert.equal(setById(set.id, now + 100 * DAY)?.archivedAt, now)
  restoreSet(set.id, now + 100 * DAY)
  const back = setById(set.id, now + 100 * DAY)!
  assert.equal(back.archivedAt, undefined)
  assert.equal(daysLeftOf(back, now + 100 * DAY), 14)
  assert.equal(setById(set.id, now + 114 * DAY), null)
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
  assert.deepEqual(addedTo(set, more), { images: 1, objects: 2, first: 'c' })
  assert.deepEqual(addedTo(more, withMore(more, { why: 'car' }, found(['a'], { a: ['m1'] }))), { images: 0, objects: 0, first: null })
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

test('without room for it, a set stays as it was', () => {
  const set = newSet(origin, found(['a'], { a: ['m1'] }))
  keepSet(set)
  const stored = memory.get(`annotate-set:${set.id}`)
  room = stored!.length + 20
  assert.throws(() => keepSet(withMore(set, { why: '' }, found(['b'], { b: Array.from({ length: 100 }, (_, i) => `match-${i}`) }))))
  assert.equal(memory.get(`annotate-set:${set.id}`), stored)
})

test('a full browser can still put a set away', () => {
  const ids = ['image-number-one', 'image-number-two']
  const set = newSet(origin, found(ids, { [ids[0]]: ['m1'] }))
  keepSet(set)
  keepOpened(set.id, ids)
  room = [...memory.values()].join('').length
  archiveSet(set.id)
  assert.ok(setById(set.id)?.archivedAt)
  assert.deepEqual(setById(set.id)?.entries, set.entries)
})

test('which images were opened goes with the set', () => {
  const set = newSet(origin, found(['a', 'b']))
  keepSet(set)
  keepOpened(set.id, ['a'])
  assert.deepEqual(openedOf(set.id), ['a'])
  deleteSet(set.id)
  keepOpened(set.id, ['a', 'b'])
  assert.deepEqual([...memory.keys()], [])
})

test('the days that are left count down to the last one', () => {
  const now = Date.now()
  for (const [age, left] of [[0, 14], [0.5, 14], [1, 13], [13.9, 1]]) assert.equal(daysLeftOf({ createdAt: now - age * DAY }, now), left)
})

test('what is no set any more is no set', () => {
  memory.set('annotate-set:12', '{"entries":')
  memory.set('annotate-set:p12-abc', '{"entries":')
  assert.deepEqual(setsOfProject('12'), [])
  assert.equal(setById('nonsense'), null)
})
