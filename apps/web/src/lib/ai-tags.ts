/** Answers of a vision language model as tag names. */

const MAX_TAG_LENGTH = 50

/** Names as they are compared and saved: each once, and none that is a sentence. */
export const toTags = (names: readonly string[]): string[] =>
  [...new Set(names.map(name => name.trim().toLowerCase()).filter(name => name && name.length < MAX_TAG_LENGTH))]

/** The names in an answer, which is a JSON list or, with less obedient models, prose with commas. */
export function readTags(answer: string): string[] {
  let names: unknown
  try {
    names = JSON.parse(answer)
  } catch {
    names = undefined
  }
  return toTags(Array.isArray(names) ? names.map(String) : answer.replace(/[[\]"']/g, '').split(/[,\n]/))
}
