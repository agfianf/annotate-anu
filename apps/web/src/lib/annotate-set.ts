/**
 * Sets: images out of any tasks and jobs of a project, put together in Explore to be annotated in one go. The server keeps them, and everybody in the project sees them. Their annotations are those of the jobs, so a fix is a fix in the job.
 *
 * Who is in a set is settled when it is made, and which shapes matched too. An image that is fixed would otherwise vanish from under the person who fixes it.
 */

import { plural } from './plural.ts'
import type { SetAdded, SetInfo } from './api-client.ts'

/** As many as the server puts into one set. */
export const MOST_IMAGES_IN_SET = 2000
/** As many chosen boxes and polygons as it takes. */
export const MOST_OBJECTS_IN_SET = 5000
/** How many sets a project can have, with those in the archive, unless a maintainer chose another number, and the highest one to choose. */
export const USUAL_SETS = 200
export const MOST_SETS = 1000
/** As long a name as the server takes. */
const MOST_LETTERS = 2000

/** In the address of its page, with the project, so that an address whose set is gone still leads back there. It begins with a letter, because the router reads a number as a number. */
export const addressOfSet = ({ project_id, id }: Pick<SetInfo, 'project_id' | 'id'>): string => `p${project_id}-${id}`

export const projectOfSet = (address: string): string | null => /^p(\d+)-./.exec(address)?.[1] ?? null

/** Its id on the server. Null for an address of before, when a set was only in the browser it was made in. */
export const idOfSet = (address: string): string | null => /^p\d+-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(address)?.[1] ?? null

export const shortened = (words: string): string => (words.length > MOST_LETTERS ? `${words.slice(0, MOST_LETTERS - 1)}…` : words)

export const nameOf = ({ name, added_count }: Pick<SetInfo, 'name' | 'added_count'>): string => (added_count > 0 ? `${name}, and ${added_count.toLocaleString()} more` : name)

export const madeBy = ({ is_mine, made_by }: Pick<SetInfo, 'is_mine' | 'made_by'>): string => (is_mine ? 'you' : made_by ?? 'somebody who left')

/** Until it goes to the archive, if nobody opens it, in whole days that have begun. */
export const daysLeftOf = (keptUntil: string, now = Date.now()): number => Math.max(1, Math.ceil((Date.parse(keptUntil) - now) / (24 * 60 * 60_000)))

/** Which images are missing and why, or null when none is. */
export function leftOutWords({ without_job, over_limit }: SetAdded['left_out'], gone = 0): string | null {
  const parts = [
    without_job > 0 && `${plural(without_job, 'image')} ${without_job === 1 ? 'is' : 'are'} in no job, so nobody can annotate ${without_job === 1 ? 'it' : 'them'} yet`,
    over_limit > 0 && `${plural(over_limit, 'image')} ${over_limit === 1 ? 'is' : 'are'} left out, because a set holds ${MOST_IMAGES_IN_SET.toLocaleString()} at most`,
    gone > 0 && `${plural(gone, 'image')} ${gone === 1 ? 'is' : 'are'} not in the project any more`,
  ].filter(Boolean)
  return parts.length > 0 ? `${parts.join('. ')}.` : null
}

/** What "Add to set" did, in words. */
export function addedWords({ set, images, objects, known, left_out: { without_job, over_limit } }: SetAdded): string {
  const size = set.image_count.toLocaleString()
  const marked = objects > 0 ? `. ${plural(objects, 'object')} marked` : ''
  const done = images > 0 ? `${plural(images, 'image')} added, ${size} in the set` : over_limit > 0 && objects === 0 ? `The set is full with ${size} images, so nothing was added` : `Already in the set: ${plural(known, 'image')}${marked}`
  return [
    done,
    over_limit > 0 && (images > 0 || objects > 0) && `${plural(over_limit, 'image')} left out: a set holds ${MOST_IMAGES_IN_SET.toLocaleString()}`,
    without_job > 0 && `${plural(without_job, 'image')} left out: in no job yet`,
  ].filter(Boolean).join('. ')
}
