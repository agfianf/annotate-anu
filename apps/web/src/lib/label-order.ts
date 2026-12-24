import type { Label } from '../types/annotations'

/** Labels in the order they were made. The digit keys follow it, so that a new label never changes what the others mean. */
export const inOrderMade = (labels: readonly Label[]): Label[] =>
  [...labels].sort((a, b) => a.createdAt - b.createdAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
