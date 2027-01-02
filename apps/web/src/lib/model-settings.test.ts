import assert from 'node:assert/strict'
import test from 'node:test'
import type { AvailableModel, ModelCapabilities } from '../types/byom'
import { classesText, classesToStore, classLabelsOf, isSettable, maskStartText, settable, shapeOf, startText } from './model-settings.ts'

const labels = ['Ripe', 'Leaf'].map((name, i) => ({ id: `l${i}`, name, color: '#000000' }))
const CLASSES = ['ripe', 'unripe', 'leaf']

const model = (can: Partial<ModelCapabilities>, provider: AvailableModel['provider'] = 'byom') => ({
  provider,
  capabilities: { supports_text_prompt: false, supports_bbox_prompt: false, supports_auto_detect: false, supports_class_filter: false, supports_classification: false, output_types: ['bbox'], ...can } as ModelCapabilities,
})
const SAM3 = model({ supports_text_prompt: true, supports_bbox_prompt: true, output_types: ['polygon'] }, 'sam3')

test('a class gets the label that was set, or the one of the same name', () => {
  assert.deepEqual(classLabelsOf(CLASSES, labels, {}), { ripe: 'l0', leaf: 'l1' })
  assert.deepEqual(classLabelsOf(CLASSES, labels, { classes: { unripe: 'l0', leaf: null } }), { ripe: 'l0', unripe: 'l0' })
})

test('a label that was deleted counts as never set, and a class the model lost is forgotten', () => {
  assert.deepEqual(classLabelsOf(CLASSES, labels, { classes: { unripe: 'gone', ripe: 'gone', branch: 'l0' } }), { ripe: 'l0', leaf: 'l1' })
})

test('only what does not follow its name is stored, so that a label made later finds its class', () => {
  assert.equal(classesToStore(CLASSES, labels, { ripe: 'l0', leaf: 'l1' }), null)
  const stored = classesToStore(CLASSES, labels, { ripe: 'l1', unripe: 'l0' })
  assert.deepEqual(stored, { ripe: 'l1', unripe: 'l0', leaf: null })
  assert.deepEqual(classLabelsOf(CLASSES, labels, { classes: stored }), { ripe: 'l1', unripe: 'l0' })
  const later = [...labels, { id: 'l2', name: 'Unripe', color: '#000000' }]
  assert.equal(classLabelsOf(CLASSES, later, { classes: null }).unripe, 'l2')
})

test('a model can be set as far as it can do something with it', () => {
  assert.deepEqual(settable(SAM3), { classes: false, percent: true, shape: true, outline: true, question: false })
  assert.deepEqual(settable(model({ supports_auto_detect: true, classes: CLASSES })), { classes: true, percent: true, shape: false, outline: false, question: false })
  assert.deepEqual(settable(model({ supports_classification: true, classes: CLASSES })), { classes: false, percent: false, shape: false, outline: false, question: true })
  assert.equal(isSettable(model({ supports_text_prompt: true }, 'vision-llm')), false)
  assert.equal(isSettable(model({ supports_detect: true, supports_segment: true }, 'moondream')), false)
})

test('a model that gives only boxes draws boxes, whatever was set', () => {
  assert.equal(shapeOf(model({}), { shape: 'polygon' }), 'bbox')
  assert.equal(shapeOf(SAM3, {}), 'polygon')
  assert.equal(shapeOf(SAM3, { shape: 'bbox' }), 'bbox')
})

test('in words', () => {
  assert.equal(startText(SAM3), '25% for words, 50% for boxes and 80% for auto-label')
  assert.equal(maskStartText(SAM3), '25% for words, 50% for boxes and 50% for auto-label')
  assert.equal(startText(model({ supports_auto_detect: true })), '50% on the annotation page and 80% for auto-label')
  assert.equal(classesText(CLASSES, { ripe: 'l0' }), '1 of 3 classes has a label')
  assert.equal(classesText(CLASSES, {}), 'No class has a label yet')
})
