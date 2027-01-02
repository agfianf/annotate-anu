import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelCapabilities, RegisteredModel } from '../types/byom.ts'
import { setupOf } from '../components/models/kinds.ts'
import { COORDINATE_FORMATS, answersQuestions, coordinatesAfter, coordinatesOf, detectProvider, givesOnlyBoxes, kindOf } from './vision-models.ts'

const NOTHING: ModelCapabilities = { supports_text_prompt: false, supports_bbox_prompt: false, supports_auto_detect: false, supports_class_filter: false, supports_classification: false, output_types: ['bbox'] }
const model = (change: Partial<RegisteredModel>) => ({ endpoint_url: 'https://models.example.com', capabilities: NOTHING, ...change })

const VISION_LLM = setupOf('visionLlm', { modelName: 'm', coordinates: 'xyxy_1000' }).capabilities!
const MOONDREAM: ModelCapabilities = { ...NOTHING, supports_query: true, supports_detect: true, supports_segment: true, supports_ocr: true }

test('a vision LLM is never taken for Moondream, which has another API', () => {
  const capabilities = VISION_LLM
  assert.equal(detectProvider(model({ api_format: 'openai_chat', capabilities })), 'vision-llm')
  assert.equal(detectProvider(model({ api_format: 'openai_chat', capabilities, endpoint_url: 'http://moondream-on-vllm:8000/v1' })), 'vision-llm')
})

test('other models are told apart as before', () => {
  assert.equal(detectProvider(model({ endpoint_url: 'https://api.moondream.ai/v1' })), 'moondream')
  assert.equal(detectProvider(model({ api_format: 'multipart', capabilities: { ...NOTHING, supports_detect: true } })), 'moondream')
  assert.equal(detectProvider(model({ api_format: 'multipart' })), 'byom')
  assert.equal(detectProvider(model({ api_format: 'standard', endpoint_url: 'http://not-moondream:8000' })), 'byom')
  assert.equal(detectProvider(model({ capabilities: null })), 'byom')
})

test('only models that answer questions are offered for tagging', () => {
  assert.equal(answersQuestions({ provider: 'vision-llm', capabilities: VISION_LLM }), true)
  assert.equal(answersQuestions({ provider: 'vision-llm', capabilities: { ...VISION_LLM, supports_query: false } }), false)
  assert.equal(answersQuestions({ provider: 'moondream', capabilities: MOONDREAM }), true)
  assert.equal(answersQuestions({ provider: 'moondream', capabilities: { ...NOTHING, supports_detect: true } }), false)
  // Registered before its abilities were stored
  assert.equal(answersQuestions({ provider: 'moondream', capabilities: NOTHING }), true)
  assert.equal(answersQuestions({ provider: 'byom', capabilities: { ...NOTHING, supports_auto_detect: true } }), false)
})

test('a model without outlines is asked for boxes', () => {
  assert.equal(givesOnlyBoxes({ capabilities: VISION_LLM }), true)
  assert.equal(givesOnlyBoxes({ capabilities: { ...NOTHING, output_types: ['polygon'] } }), false)
  assert.equal(givesOnlyBoxes({ capabilities: { ...NOTHING, output_types: ['bbox', 'mask'] } }), false)
})

test('the way to give positions follows from the name of a known model', () => {
  for (const [name, format] of [
    ['gemini-3.8-flash', 'yxyx_1000'], ['models/gemini-3.8-flash', 'yxyx_1000'],
    ['claude-opus-5-6', 'xyxy_pixels'], ['qwen2.5vl:7b', 'xyxy_pixels'], ['Qwen/Qwen2.5-VL-7B-Instruct', 'xyxy_pixels'],
    ['Qwen/Qwen3-VL-8B-Instruct', 'xyxy_1000'], ['qwen3-vl:8b', 'xyxy_1000'], ['gpt-5.4-mini', 'xyxy_1000'],
    // As OpenRouter calls them
    ['google/gemini-4-carbon', 'yxyx_1000'], ['anthropic/claude-opus-5.6', 'xyxy_pixels'], ['openai/gpt-6.2-sol', 'xyxy_1000'], ['qwen/qwen2.5-vl-72b-instruct', 'xyxy_pixels'],
    ['llava', undefined], ['', undefined],
  ] as const) assert.equal(coordinatesOf(name), format, name)
  assert.ok(COORDINATE_FORMATS.some(({ value }) => value === coordinatesAfter('', '')))
})

test('the setting of one family does not stay for a model of another', () => {
  assert.equal(coordinatesAfter('', 'gemini-3.8-flash', 'xyxy_1000'), 'yxyx_1000')
  assert.equal(coordinatesAfter('gemini-3.8-flash', 'llava', 'yxyx_1000'), 'xyxy_1000')
  assert.equal(coordinatesAfter('claude-opus-5-6', '', 'xyxy_pixels'), 'xyxy_1000')
  assert.equal(coordinatesAfter('claude-opus-5-6', 'gemini-3.8-flash', 'xyxy_pixels'), 'yxyx_1000')
})

test('what was chosen by hand stays while the family does', () => {
  assert.equal(coordinatesAfter('gemini-3', 'gemini-3.8-flash', 'xyxy_1'), 'xyxy_1')
  assert.equal(coordinatesAfter('llava', 'llava-next', 'xyxy_1'), 'xyxy_1')
})

test('the kind of a model follows from what it finds, and for SAM3 and vision LLMs from how it is asked', () => {
  const kind = (change: Partial<ModelCapabilities>, provider: 'sam3' | 'byom' | 'moondream' | 'vision-llm' = 'byom') => kindOf({ provider, capabilities: { ...NOTHING, ...change } })
  assert.equal(kind({ supports_auto_detect: true }), 'detection')
  assert.equal(kind({ supports_auto_detect: true, output_types: ['bbox', 'polygon'] }), 'segmentation')
  assert.equal(kind({ supports_classification: true, output_types: [] }), 'classification')
  // A YOLO classifier is registered with boxes as its output, which it never gives
  assert.equal(kind({ supports_classification: true }), 'classification')
  assert.equal(kind({ supports_classification: true, supports_auto_detect: true }), 'detection')
  assert.equal(kind({ supports_text_prompt: true, output_types: ['polygon'] }, 'sam3'), 'sam3')
  // SAM3 on another server is asked like any registered model, and is SAM3 all the same
  assert.equal(kindOf({ provider: 'byom', api_format: 'sam3', capabilities: { ...NOTHING, supports_text_prompt: true, output_types: ['polygon'] } }), 'sam3')
  assert.equal(kind({ supports_text_prompt: true }, 'vision-llm'), 'vision-llm')
  assert.equal(kind({ supports_segment: true }, 'moondream'), 'vision-llm')
})
