import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstSuggestion, questionsOf, sureText, withAnswer, withoutSuggestion, type ClassQuestion } from './image-classes.ts'

const suggestion = (id: string, tag_id: string) => ({ id, tag_id, model_id: 'm', model_name: 'M', confidence: 0.9 })
const question = (id: string, suggestions: ClassQuestion['suggestions'] = []): ClassQuestion => ({ id, name: id, choices: [], answer: null, suggestions })

test('an answer settles what was suggested for its question only', () => {
  const before = [question('a', [suggestion('1', 'x')]), question('b', [suggestion('2', 'y')])]
  const [a, b] = withAnswer(before, 'a', 'z')
  assert.equal(a.answer?.tag_id, 'z')
  assert.deepEqual(a.suggestions, [])
  assert.equal(b, before[1])
})

test('taking an answer away leaves the suggestions', () => {
  const [a] = withAnswer([{ ...question('a', [suggestion('1', 'x')]), answer: { tag_id: 'z', by: null, model_name: null, confidence: null } }], 'a', null)
  assert.equal(a.answer, null)
  assert.equal(a.suggestions.length, 1)
})

test('suggestions are decided about from the top', () => {
  const questions = [question('a'), question('b', [suggestion('1', 'x'), suggestion('2', 'y')])]
  assert.equal(firstSuggestion(questions)?.suggestion.id, '1')
  assert.equal(firstSuggestion(withoutSuggestion(questions, '1'))?.suggestion.id, '2')
  assert.equal(firstSuggestion(undefined), null)
})

test('a percentage is rounded down, so that 100% means it', () => {
  assert.equal(sureText(0.999), '99%')
  assert.equal(sureText(0.29), '29%')
  assert.equal(sureText(1), '100%')
  assert.equal(sureText(null), '')
})

test('the tags that belong to no category are no question', () => {
  const category = { project_id: 1, color: '#000000', sidebar_order: 0, created_by: null, created_at: null }
  const found = questionsOf([
    { ...category, id: null, name: 'uncategorized', display_name: null },
    { ...category, id: 'u', name: 'uncategorized', display_name: 'Uncategorized' },
    { ...category, id: 'r', name: 'ripeness', display_name: 'Ripeness' },
  ])
  assert.deepEqual(found, [{ id: 'r', name: 'Ripeness', tags: [] }])
})
