import { useEffect, useState, type RefObject } from 'react'

/** Whether an element is in sight or close to it, so that its pictures are only kept while they are needed. */
export function useIsNear(element: RefObject<HTMLElement | null>) {
  const [isNear, setIsNear] = useState(false)
  useEffect(() => {
    if (!element.current) return
    const scroller = element.current.closest<HTMLElement>('[data-scroller]')
    // On a narrow window the page scrolls instead of the list.
    const root = scroller && getComputedStyle(scroller).overflowY === 'auto' ? scroller : null
    const observer = new IntersectionObserver((entries) => setIsNear(entries.at(-1)!.isIntersecting), { root, rootMargin: '400px' })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [element])
  return isNear
}
