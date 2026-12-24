import { useQueries } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { PREVIEW_IDS, previewsQuery, type PreviewPicture } from '@/lib/previews'
import { NOTHING_SEEN, seeCards } from './projectList'

/** As many pictures as a cover has places. */
const COVER_PICTURES = 3

const NO_PICTURES: PreviewPicture[] = []

/**
 * Follows which cards are near the window and reads the pictures of those. Give every card `watch` as its ref and its id in `data-project`.
 * The pictures of a project are undefined while they load, and an empty list when it has none or the server cannot say.
 */
export function useCovers() {
  const [seen, setSeen] = useState(NOTHING_SEEN)
  const [observer] = useState(
    () =>
      new IntersectionObserver(
        (entries) => {
          const changes = entries.map(({ target, isIntersecting }) => ({ id: Number((target as HTMLElement).dataset.project), isNear: isIntersecting }))
          setSeen((before) => seeCards(before, changes, PREVIEW_IDS))
        },
        { rootMargin: '600px 0px' }
      )
  )
  const watch = useCallback(
    (card: HTMLElement | null) => {
      if (!card) return
      observer.observe(card)
      return () => observer.unobserve(card)
    },
    [observer]
  )

  const results = useQueries({ queries: seen.groups.map((ids) => previewsQuery('projects', ids, COVER_PICTURES)) })
  const pictures = new Map<number, PreviewPicture[]>()
  seen.groups.forEach((ids, index) => {
    const { data, errorUpdateCount } = results[index]
    if (!data && errorUpdateCount === 0) return
    for (const id of ids) pictures.set(id, data?.[id] ?? NO_PICTURES)
  })
  return { watch, near: seen.near, pictures }
}
