import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InferenceResult } from '../types/byom'
import { askForNames, nameMeant, namesIn } from './text-prompt.ts'

const labels = [{ id: 'L1', name: 'Car' }, { id: 'L2', name: 'Person' }]
const answer = (n: number, at: number, names?: string[]) => ({
  num_objects: n, boxes: Array.from({ length: n }, (_, i) => [at + i, 0, 9, 9]), scores: Array(n).fill(at / 10), labels: names,
  masks: Array.from({ length: n }, () => ({ polygons: [], area: at })), processing_time_ms: 1,
}) as unknown as InferenceResult

test('a prompt names the things between its commas, each once', () => {
  assert.deepEqual(namesIn(' car, wheel ,,Car, traffic light '), ['car', 'wheel', 'traffic light'])
  assert.deepEqual(namesIn(' , '), [])
})

test('SAM3 is asked for one name at a time, and each result keeps its own label', async () => {
  const asked: string[] = []
  const counts: Record<string, number> = { car: 2, wheel: 1, person: 0 }
  const found = await askForNames('car, wheel, person', {
    labels, labelId: 'chosen', isOneByOne: true, ask: async name => { asked.push(name); return answer(counts[name], asked.length) },
  })
  assert.deepEqual(asked, ['car', 'wheel', 'person'])
  assert.deepEqual(found.labelIds, ['L1', 'L1', 'chosen'])
  assert.deepEqual(found.scores, [0.1, 0.1, 0.2])
  assert.deepEqual([found.boxes.length, found.masks.map(mask => mask.area)], [3, [1, 1, 2]])
})

test('a vision LLM is asked once and says which object is which', async () => {
  const asked: string[] = []
  const found = await askForNames('car, dog', {
    labels, labelId: 'chosen', isOneByOne: false, ask: async prompt => { asked.push(prompt); return answer(3, 1, ['dog', 'car', 'CAR']) },
  })
  assert.deepEqual(asked, ['car, dog'])
  assert.deepEqual(found.labelIds, ['chosen', 'L1', 'L1'])
})

test('a vision LLM may call things a little differently', () => {
  const names = ['car', 'traffic light', 'bus']
  assert.deepEqual(['Cars', 'red car', 'traffic lights', 'light', 'cargo ship', 'car next to a bus', 'bus', ''].map(answer => nameMeant(answer, names)),
    ['car', 'car', 'traffic light', undefined, undefined, undefined, 'bus', undefined])
})

test('one name gets the label that was chosen, also when another label is called that', async () => {
  const found = await askForNames('car,', { labels, labelId: 'chosen', isOneByOne: true, ask: async name => { assert.equal(name, 'car'); return answer(1, 1, ['car']) } })
  assert.equal(found.labelIds, undefined)
})
