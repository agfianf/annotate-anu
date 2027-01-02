import { useEffect } from 'react'
import { DEPLOYMENT } from '@/lib/deployment'

/** In front, as a narrow tab shows only the start */
const named = (title: string) => (DEPLOYMENT ? `${DEPLOYMENT} · ${title}` : title)
const APP = named('AnnotateANU')

/**
 * Names the browser tab after the page. Call it once per page, above any early return.
 * @param parts - what kind of page it is first, because a narrow tab shows only the start; then what it is about, which may not be loaded yet
 */
export function usePageTitle(...parts: (string | null | undefined)[]) {
  const page = parts.filter(Boolean).join(' · ')
  const title = page ? named(page) : APP
  useEffect(() => {
    document.title = title
    // For what comes next and has no name of its own, such as a page that failed
    return () => { document.title = APP }
  }, [title])
}
