import { useEffect, useRef } from 'react'
import { isDialogOpen, isTyping } from '../lib/shortcuts'

/** `/` moves the focus to the search field that gets this ref, unless somebody types already or a dialog is open. */
export function useSearchKey() {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
      if (!field.current || isTyping(event.target) || isDialogOpen()) return
      event.preventDefault()
      field.current.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  return field
}
