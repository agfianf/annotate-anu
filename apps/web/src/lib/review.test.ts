import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InfiniteData } from '@tanstack/react-query'
import type { ExploreResponse, ReviewVerdict, SharedImage } from './data-management-client.ts'
import { inRequests, sweptVerdicts, withCounts, withVerdicts } from './review.ts'

const image = (id: string, review_state: ReviewVerdict | null = null) => ({ id, review_state }) as SharedImage
const pages = (...lists: SharedImage[][]) => ({ pages: lists.map((images) => ({ images })), pageParams: [] }) as unknown as InfiniteData<ExploreResponse>

test('a verdict changes only the image it is about, and the page that holds it', () => {
  const before = pages([image('a'), image('b', 'good')], [image('c')])
  const after = withVerdicts(before, new Map([['a', 'needs_fix'], ['b', 'good']]))!
  assert.equal(after.pages[0].images[0].review_state, 'needs_fix')
  assert.equal(after.pages[0].images[1], before.pages[0].images[1])
  assert.equal(after.pages[1], before.pages[1])
  assert.equal(withVerdicts(before, new Map([['b', 'good'], ['elsewhere', null]])), before)
})

test('a sweep marks what is new and takes back what it went over again', () => {
  const images = [image('a'), image('b', 'needs_fix'), image('c', 'good'), image('d', 'needs_fix')]
  assert.deepEqual([...sweptVerdicts(images, new Set(['a', 'c', 'd']))], [['a', 'needs_fix'], ['b', null], ['c', 'needs_fix']])
})

test('the counts follow at once', () => {
  const images = [image('a'), image('b', 'needs_fix'), image('c', 'good')]
  const verdicts = new Map<string, ReviewVerdict | null>([['a', 'good'], ['b', null], ['c', 'good']])
  assert.deepEqual(withCounts({ good: 1, needs_fix: 1, unreviewed: 8 }, images, verdicts), { good: 2, needs_fix: 0, unreviewed: 8 })
})

test('many images go in several requests', () => {
  const ids = Array.from({ length: 1201 }, (_, index) => String(index))
  const requests = inRequests(ids)
  assert.deepEqual(requests.map(({ length }) => length), [500, 500, 201])
  assert.deepEqual(requests.flat(), ids)
})
