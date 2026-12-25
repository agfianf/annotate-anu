import type { InferenceResult } from '../types/byom'

interface NamedLabel { id: string; name: string }

const plain = (text: string) => text.trim().toLowerCase()

/** The things a prompt asks for: “car, wheel” names two. */
export function namesIn(prompt: string): string[] {
  const names = new Map<string, string>()
  for (const part of prompt.split(',')) if (part.trim() && !names.has(plain(part))) names.set(plain(part), part.trim())
  return [...names.values()]
}

export const labelNamed = <L extends NamedLabel>(labels: readonly L[], name: string) => labels.find(label => plain(label.name) === plain(name))

/** The words of a name, without the s of a plural. */
const words = (name: string) => plain(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(word => word.length > 3 ? word.replace(/s$/, '') : word)

/** Which of the names a vision LLM means, which may answer “red cars” when asked for “car”. Undefined when it could be several or none. */
export function nameMeant(answer: string, names: readonly string[]): string | undefined {
  const exact = names.find(name => plain(name) === plain(answer))
  if (exact) return exact
  const said = words(answer)
  const meant = names.filter(name => words(name).length > 0 && words(name).every(word => said.includes(word)))
  return meant.length === 1 ? meant[0] : undefined
}

export type Named = Pick<InferenceResult, 'boxes' | 'masks' | 'scores'> & {
  /** The label of each object. Left out when all of them get the chosen one. */
  labelIds?: string[]
}

/**
 * Asks a model for everything a prompt names.
 *
 * SAM3 takes a prompt as the description of one kind of object, and most models do not say what they found, so they are asked once for each name. A vision LLM finds several at once and says which is which. Of several names, those that are the name of a label get that label, and the rest the chosen one. A single name always gets the chosen label.
 */
export async function askForNames(
  prompt: string, { labels, labelId, isOneByOne, ask }: { labels: readonly NamedLabel[]; labelId: string; isOneByOne: boolean; ask: (prompt: string) => Promise<InferenceResult> },
): Promise<Named> {
  const names = namesIn(prompt)
  if (names.length < 2) return ask(names[0] ?? prompt)
  const labelOf = (name: string) => labelNamed(labels, name)?.id ?? labelId
  if (!isOneByOne) {
    const { boxes, masks, scores, labels: found } = await ask(prompt)
    return { boxes, masks, scores, labelIds: boxes.map((_, i) => labelOf(nameMeant(found?.[i] ?? '', names) ?? '')) }
  }
  const all = { boxes: [], masks: [], scores: [], labelIds: [] } as Required<Named>
  for (const name of names) {
    const { boxes, masks, scores } = await ask(name)
    all.boxes.push(...boxes)
    all.masks.push(...masks)
    all.scores.push(...scores)
    all.labelIds.push(...boxes.map(() => labelOf(name)))
  }
  return all
}
