import { useRef, useState } from 'react'

/** A button and what opens at it. `button` goes on the element it opens at, and `anchor` is that element for as long as it is open. */
export function useAnchor<Anchor extends HTMLElement = HTMLButtonElement>() {
  const button = useRef<Anchor>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return {
    button,
    anchor,
    isOpen: anchor !== null,
    open: () => setAnchor(button.current),
    close: () => setAnchor(null),
    toggle: () => setAnchor((at) => (at ? null : button.current)),
  }
}
