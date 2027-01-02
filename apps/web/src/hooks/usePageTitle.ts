import { useEffect } from 'react'

const APP = 'AnnotateANU'

/**
 * Names the browser tab after the page. Call it once per page, above any early return.
 * @param parts - what kind of page it is first, because a narrow tab shows only the start; then what it is about, which may not be loaded yet
 */
export function usePageTitle(...parts: (string | null | undefined)[]) {
  const title = parts.filter(Boolean).join(' · ') || APP
  useEffect(() => {
    document.title = title
    // For what comes next and has no name of its own, such as a page that failed
    return () => { document.title = APP }
  }, [title])
}
