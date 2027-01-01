import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addedWords, addressOfSet, daysLeftOf, idOfSet, leftOutWords, madeBy, nameOf, projectOfSet, shortened } from './annotate-set.ts'
import type { SetAdded } from './api-client.ts'

const DAY = 24 * 60 * 60_000
const id = '0f8fad5b-d9cb-469f-a165-70867728950e'

test('the address of a set names its project and its id', () => {
  const address = addressOfSet({ project_id: 12, id })
  assert.equal(projectOfSet(address), '12')
  assert.equal(idOfSet(address), id)
})

test('the address of a set that was only in a browser still leads to its project', () => {
  assert.equal(projectOfSet('p12-m5x9abc'), '12')
  assert.equal(idOfSet('p12-m5x9abc'), null)
  for (const address of ['nonsense', '', 'p12', `12-${id}`]) assert.deepEqual([projectOfSet(address), idOfSet(address)], [null, null])
})

test('the days that are left count down to the last one', () => {
  const now = Date.now()
  for (const [days, left] of [[14, 14], [13.5, 14], [13, 13], [0.1, 1], [-1, 1]]) assert.equal(daysLeftOf(new Date(now + days * DAY).toISOString(), now), left)
})

test('a name says how many came later, and is as long as the server takes', () => {
  assert.equal(nameOf({ name: 'car', added_count: 0 }), 'car')
  assert.equal(nameOf({ name: 'car', added_count: 1200 }), 'car, and 1,200 more')
  assert.equal(shortened('car'), 'car')
  assert.equal(shortened('x'.repeat(3000)).length, 2000)
  assert.deepEqual([{ is_mine: true, made_by: 'Ana' }, { is_mine: false, made_by: 'Ana' }, { is_mine: false, made_by: null }].map(madeBy), ['you', 'Ana', 'somebody who left'])
})

test('which images are missing, and why', () => {
  assert.equal(leftOutWords({ without_job: 1, over_limit: 12 }), '1 image is in no job, so nobody can annotate it yet. 12 images are left out, because a set holds 2,000 at most.')
  assert.equal(leftOutWords({ without_job: 0, over_limit: 0 }), null)
  assert.equal(leftOutWords({ without_job: 0, over_limit: 0 }, 2), '2 images are not in the project any more.')
})

test('what an addition did', () => {
  const said = ({ size = 5, without_job = 0, over_limit = 0, ...more }: Partial<SetAdded['left_out'] & { size: number; images: number; objects: number; known: number }>) =>
    addedWords({ images: 0, objects: 0, known: 0, ...more, set: { image_count: size }, left_out: { without_job, over_limit } } as SetAdded)
  assert.equal(said({ images: 2 }), '2 images added, 5 in the set')
  assert.equal(said({ known: 1 }), 'Already in the set: 1 image')
  assert.equal(said({ known: 1, objects: 3 }), 'Already in the set: 1 image. 3 objects marked')
  assert.equal(said({ size: 2000, images: 10, over_limit: 40, without_job: 1 }), '10 images added, 2,000 in the set. 40 images left out: a set holds 2,000. 1 image left out: in no job yet')
  assert.equal(said({ size: 2000, over_limit: 3 }), 'The set is full with 2,000 images, so nothing was added')
})
