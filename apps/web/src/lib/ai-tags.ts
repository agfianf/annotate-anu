/** Answers of a vision language model as tag names. */

const MAX_TAG_LENGTH = 50

/** Names as they are compared and saved: each once, and none that is a sentence. */
export const toTags = (names: readonly string[]): string[] =>
  [...new Set(names.map(name => name.trim().toLowerCase()).filter(name => name && name.length < MAX_TAG_LENGTH))]
