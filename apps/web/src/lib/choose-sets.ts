/** Which temporary sets somebody may choose, to archive or delete them together. The server decides who may: whoever made a set, or a maintainer. */

import type { SetInfo } from './api-client.ts'

type Managed = Pick<SetInfo, 'id' | 'can_manage'>

export const manageable = <T extends Managed>(sets: readonly T[]): T[] => sets.filter(({ can_manage }) => can_manage)

/** Those of the chosen ones that are still there and still theirs. Somebody else may have deleted one meanwhile. */
export const chosenOf = <T extends Managed>(sets: readonly T[], chosenIds: ReadonlySet<string>): T[] => manageable(sets).filter(({ id }) => chosenIds.has(id))

/** The checkbox at the head of a part of the list. It stands for those of the part that the person may choose. */
export function headOf(part: readonly Managed[], chosenIds: ReadonlySet<string>): { isOff: boolean; isAll: boolean; isSome: boolean } {
  const all = manageable(part).length, chosen = chosenOf(part, chosenIds).length
  return { isOff: all === 0, isAll: all > 0 && chosen === all, isSome: chosen > 0 && chosen < all }
}

/** What emptying the archive deletes for this person, and what it is called for them. Null when nothing in it is theirs to delete. */
export function emptyingOf<T extends Managed>(archived: readonly T[]): { sets: T[]; words: string } | null {
  const sets = manageable(archived)
  return sets.length > 0 ? { sets, words: sets.length === archived.length ? 'Delete whole archive' : 'Delete all of yours' } : null
}

/** Where the bar moves them. As long as one is open it archives, and then only the open ones. */
export function moveOf<T extends Pick<SetInfo, 'archived_at'>>(chosen: readonly T[]): { sets: T[]; isArchiving: boolean } {
  const open = chosen.filter(({ archived_at }) => archived_at === null)
  return open.length > 0 ? { sets: open, isArchiving: true } : { sets: [...chosen], isArchiving: false }
}

/** What did not work when several were archived or brought back. */
export function stayedWords(stayed: number, asked: number, isArchiving: boolean): string {
  const where = isArchiving ? 'not archived' : 'still in the archive'
  if (asked === 1) return `The set is ${where}.`
  if (stayed === asked) return isArchiving ? `None of the ${asked.toLocaleString()} sets is archived.` : `All ${asked.toLocaleString()} sets are ${where}.`
  return `${stayed.toLocaleString()} of the ${asked.toLocaleString()} sets ${stayed === 1 ? 'is' : 'are'} ${where}.`
}
