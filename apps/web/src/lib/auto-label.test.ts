import assert from 'node:assert/strict'
import test from 'node:test'
import type { RegisteredModel } from '../types/byom'
import { durationText, imagesText, leftText, matchingClasses, namedLabels, renamed, repeated, rowsFor, runModels, stateText, trialOf } from './auto-label.ts'
import type { AutoLabelRun, FoundShape } from './auto-label-client'

const labels = ['Car', 'Van', 'Side mirror'].map((name, i) => ({ id: `l${i}`, name, color: `#00000${i}` }))

const model = (over: Partial<RegisteredModel>, can: object | null = {}): RegisteredModel => ({
  id: 'm', name: 'Finder', endpoint_url: 'http://x', description: null, is_active: true, is_healthy: true, last_health_check: null, created_at: '', updated_at: '',
  capabilities: can && { supports_text_prompt: false, supports_bbox_prompt: false, supports_auto_detect: true, supports_class_filter: false, supports_classification: false, output_types: ['bbox'], ...can },
  ...over,
} as RegisteredModel)

test('only models that find objects by themselves are offered', () => {
  const found = runModels([
    model({ id: 'boxes' }, { classes: ['car', 'dog'] }),
    model({ id: 'out' , is_healthy: false }, { output_types: ['polygon'], classes: ['car'] }),
    model({ id: 'llm', api_format: 'openai_chat' }, { supports_text_prompt: true }),
    model({ id: 'moon', endpoint_url: 'http://moondream' }),
    model({ id: 'classifier' }, { supports_auto_detect: false, supports_classification: true }),
    model({ id: 'off', is_active: false }),
    model({ id: 'unknown' }, null),
  ], null)
  assert.deepEqual(found.map(({ id, detail, isReady }) => [id, detail, isReady]), [
    ['sam3', 'Finds and outlines what you name', true], ['boxes', 'Boxes, 2 classes', true], ['out', 'Outlines, 1 class', false],
  ])
})

test('a project limited to some models offers only those', () => {
  assert.deepEqual(runModels([model({ id: 'a' }), model({ id: 'b' })], ['b']).map(({ id }) => id), ['b'])
  assert.equal(runModels([], []).length, 1)
})

test('a name gets the label with the same name, unless another was chosen', () => {
  const row = { key: 0, name: '', labelId: '' }
  assert.equal(renamed(row, 'van', labels).labelId, 'l1')
  assert.equal(renamed({ ...row, name: 'car', labelId: 'l0' }, 'van', labels).labelId, 'l1')
  // Chosen by hand: a pickup is a car here
  assert.equal(renamed({ ...row, name: 'pickup', labelId: 'l0' }, 'van', labels).labelId, 'l0')
  assert.equal(renamed({ ...row, name: 'car', labelId: 'l0' }, 'cars', labels).labelId, 'l0')
})

test('classes that are named like a label are used', () => {
  assert.deepEqual(matchingClasses(['car', 'dog', 'side mirror'], labels), { car: 'l0', 'side mirror': 'l2' })
})

test('empty lines, lines without a label and repeated names are not asked for', () => {
  const rows = [['car ', 'l0'], ['', 'l1'], ['van', ''], ['CAR', 'l1']].map(([name, labelId], key) => ({ key, name, labelId }))
  assert.deepEqual(namedLabels(rows), [{ name: 'car', label_id: 'l0' }])
  assert.deepEqual([...repeated(rows)], [3])
  assert.deepEqual(rowsFor(labels).map(({ name }) => name), ['Car', 'Van', 'Side mirror'])
})

test('the slider leaves out what the model is less sure of', () => {
  const at = { x_min: 0, y_min: 0, x_max: 1, y_max: 1, polygon: null }
  const shapes: FoundShape[] = [
    { ...at, name: 'car', confidence: 0.9 }, { ...at, name: 'car', confidence: 0.29 }, { ...at, name: 'van', confidence: null, polygon: [[0, 0], [1, 0], [1, 1]] }, { ...at, name: 'gone', confidence: 1 },
  ]
  const names = [{ name: 'Car', label_id: 'l0' }, { name: 'van', label_id: 'l1' }]
  const sample = { id: 'i', filename: 'a.jpg', width: 10, height: 10, thumbnail_url: null }
  const strict = trialOf(sample, shapes, names, labels, 80)
  assert.deepEqual([strict.found, strict.below, strict.labels.map(({ label, count }) => [label.name, count])], [2, 1, [['Car', 1], ['Van', 1]]])
  assert.equal(strict.picture.annotation_summary?.polygons?.length, 1)
  // 0.29 times 100 is a hair below 29
  assert.equal(trialOf(sample, shapes, names, labels, 29).found, 3)
})

test('times in words', () => {
  assert.deepEqual([10, 60, 2280, 3 * 3600, 90 * 3600].map(durationText), ['less than a minute', 'about 1 minute', 'about 38 minutes', 'about 3 hours', 'about 4 days'])
  assert.deepEqual([20, 1140, 7200].map(leftText), ['Under 1 min left', '19 min left', '2 h left'])
})

test('a run says which images and how far it is', () => {
  const run = { which: 'tasks', task_count: 3, images: { total: 800, done: 794, failed: 6 }, status: 'done' } as AutoLabelRun
  assert.equal(imagesText(run), '800 images in 3 tasks')
  assert.equal(imagesText({ ...run, which: 'all', images: { total: 1, done: 0, failed: 0 } }), '1 image, the whole project')
  assert.equal(stateText(run), '6 left out')
  assert.equal(stateText({ ...run, status: 'waiting', ahead: 0 }), 'Next in line')
  assert.equal(stateText({ ...run, status: 'waiting', ahead: 2 }), '2 runs first')
  assert.equal(stateText({ ...run, status: 'stopped', stopped_by: 'Mira' }), 'Stopped by Mira')
})
