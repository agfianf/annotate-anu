import type { Photo } from './photos'

export interface Answer {
  /** The photos that fit, by number. */
  photos: number[]
  /** What the prompt bar says about them. */
  says: string
}

/** The words that the prompt bar offers. Each is from another field. */
export const WORDS = ['vehicle', 'animal', 'cell', 'tool', 'product'] as const

const plain = (text: string) => text.trim().toLowerCase().replace(/^(an?|the|every|all) /, '')
const one = (text: string) => (text.length > 3 && text.endsWith('s') && !text.endsWith('ss') ? text.slice(0, -1) : text)
const some = (count: number, name: string) => `${count} ${name}${count === 1 ? '' : 's'}`

/**
 * What the photos have for a word. A word that SAM3 was asked beforehand answers with how many it found; the name of a
 * single kind of thing, or a tag, answers with photos.
 */
export function search(photos: Photo[], text: string): Answer | null {
  const query = one(plain(text))
  if (query.length < 2) return null
  const numbers = (fits: (photo: Photo) => boolean) => photos.flatMap((photo, i) => (fits(photo) ? [i] : []))
  const asked = numbers(photo => photo.word === query)
  if (asked.length) return { photos: asked, says: `${asked.reduce((sum, i) => sum + photos[i].found, 0)} found` }
  const starts = (name: string) => name.split(/[ ,-]+/).some(part => part.startsWith(query)) || name.startsWith(query)
  const things = numbers(photo => starts(photo.thing) || (!!photo.word && photo.word.startsWith(query)))
  const found = things.length ? things : numbers(photo => photo.tags.some(starts))
  return { photos: found, says: some(found.length, 'photo') }
}

/** How many photos there are for each step of brightness, and which. */
export function byLight(photos: Photo[], steps = 8) {
  const low = Math.min(...photos.map(photo => photo.light))
  const high = Math.max(...photos.map(photo => photo.light))
  const bins = Array.from({ length: steps }, (_, i) => ({ from: low + ((high - low) * i) / steps, to: low + ((high - low) * (i + 1)) / steps, photos: [] as number[] }))
  photos.forEach((photo, i) => bins[Math.min(steps - 1, Math.floor(((photo.light - low) / (high - low)) * steps))].photos.push(i))
  return bins
}
