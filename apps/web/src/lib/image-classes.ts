/** The class of a whole image. A question is a tag category, its tags are the possible answers, and an image has one answer per question. */

import type { TagCategory } from './data-management-client'

export interface ClassQuestion {
  id: string
  name: string
  choices: { id: string; name: string; color: string }[]
  answer: { tag_id: string; by: string | null; model_name: string | null; confidence: number | null } | null
  /** Open ones that differ from the answer, the surest first. */
  suggestions: ClassSuggestion[]
}

export interface ClassSuggestion {
  id: string
  tag_id: string
  model_id: string
  model_name: string
  confidence: number | null
}

/** What became of the answer of a model. */
export interface ClassificationOutcome {
  outcome: 'suggested' | 'known' | 'decided_before' | 'no_question' | 'no_tag'
  question: string | null
  questions: ClassQuestion[]
}

/** In whole percent, rounded down as everywhere else. */
export const sureText = (confidence: number | null) => confidence === null ? '' : `${Math.floor(confidence * 100 + 1e-6)}%`

/** What a category can be used for: any but the one that holds what belongs to none. */
export const questionsOf = (categories: readonly TagCategory[]) =>
  categories.flatMap(category => category.id !== null && category.name !== 'uncategorized' ? [{ id: category.id, name: category.display_name || category.name, tags: category.tags ?? [] }] : [])

/** Shown at once, before the server has answered. */
export const withAnswer = (questions: readonly ClassQuestion[], questionId: string, tagId: string | null): ClassQuestion[] =>
  questions.map(question => question.id !== questionId ? question : {
    ...question,
    // Who and how sure comes with the answer of the server
    answer: tagId === null ? null : { tag_id: tagId, by: null, model_name: null, confidence: null },
    // Taking the answer away says nothing about what models suggest
    suggestions: tagId === null ? question.suggestions : [],
  })

export const withoutSuggestion = (questions: readonly ClassQuestion[], suggestionId: string): ClassQuestion[] =>
  questions.map(question => ({ ...question, suggestions: question.suggestions.filter(({ id }) => id !== suggestionId) }))

/** The next one to decide about, from the top. */
export function firstSuggestion(questions: readonly ClassQuestion[] | undefined) {
  for (const question of questions ?? []) if (question.suggestions[0]) return { question, suggestion: question.suggestions[0] }
  return null
}

/** What the panel of the model says below its answer. */
export function outcomeText({ outcome, question }: Pick<ClassificationOutcome, 'outcome' | 'question'>): string {
  if (outcome === 'suggested') return `Suggested for “${question}”. It counts once somebody accepts it, on the right.`
  if (outcome === 'known') return `The image has this answer for “${question}” already.`
  if (outcome === 'decided_before') return `Somebody has decided against this for “${question}” before, so it is not suggested again.`
  if (outcome === 'no_tag') return `This class has no tag in “${question}”, so it is not suggested.`
  return 'This project has not said what this model answers, so the result is not kept.'
}
