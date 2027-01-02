import { useEffect, useLayoutEffect, useRef, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { usePopover } from '@/hooks/usePopover'
import { isTopLayer } from '@/lib/layers'
import { placeAt, type PlaceOptions, type Side } from '@/lib/placement'
import { cn } from '@/lib/utils'

interface FloatingProps extends HTMLAttributes<HTMLDivElement>, PlaceOptions {
  /** The button it belongs to. */
  anchor: HTMLElement
  onClose: () => void
  /** At least as wide as the button, and the same width for as long as it is open. */
  isAsWide?: boolean
  /** Without a motion, for what is opened all day long. */
  isStill?: boolean
}

/** Events of React go up through a portal. A press in here is none on the row or the card that the button stands in. */
const keep = (event: SyntheticEvent) => event.stopPropagation()

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]'

/** The surface of every menu, list and small panel. It stays at its button while the page moves, turns to the side with room, and closes with Escape, with a press outside, and when its button goes out of sight. */
export function Floating({ anchor, onClose, side, align, most, wants, isAsWide, isStill, className, style, onKeyDown, children, ...rest }: FloatingProps) {
  const element = usePopover(onClose, anchor)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })

  useLayoutEffect(() => {
    const floating = element.current!
    if (isAsWide) {
      floating.style.setProperty('min-width', `${anchor.offsetWidth}px`)
      floating.style.setProperty('width', `${Math.ceil(floating.getBoundingClientRect().width)}px`)
    }
    let now: Side | undefined
    const place = () => {
      // What it would take, and not what the last place left it
      if (!now) floating.style.setProperty('max-height', '')
      const options = { side: now ?? side, align, most, wants: now ? 0 : wants }
      const found = placeAt(anchor.getBoundingClientRect(), { width: floating.offsetWidth, height: floating.offsetHeight }, { width: innerWidth, height: innerHeight }, options)
      now = found.side
      floating.style.setProperty('left', `${found.left}px`)
      floating.style.setProperty('top', found.top === undefined ? 'auto' : `${found.top}px`)
      floating.style.setProperty('bottom', found.bottom === undefined ? 'auto' : `${found.bottom}px`)
      floating.style.setProperty('max-height', `${Math.max(0, found.maxHeight)}px`)
      floating.style.setProperty('--from', found.side === 'above' ? '4px' : '-4px')
    }
    place()
    const onScroll = ({ target }: Event) => { if (!floating.contains(target as Node)) place() }
    const onResize = () => {
      now = undefined
      place()
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', onResize)
    let wasInSight = false
    const sight = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) wasInSight = true
      else if (wasInSight) close.current()
    })
    sight.observe(anchor)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      sight.disconnect()
    }
  }, [element, anchor, side, align, most, wants, isAsWide])

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented) return
    // Here and not only on the page, where it comes after the components around the button, which may have a use for Escape too
    if (event.key === 'Escape' && isTopLayer(event.currentTarget)) {
      event.preventDefault()
      event.stopPropagation()
      return onClose()
    }
    if (event.key !== 'Tab') return
    // It lies at the end of the page, so Tab would lead out of everything
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.getClientRects().length > 0)
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (event.shiftKey ? at > 0 : at < items.length - 1) return
    event.preventDefault()
    items[event.shiftKey ? items.length - 1 : 0].focus()
  }

  return createPortal(
    <div
      {...rest}
      ref={element}
      onKeyDown={onKey}
      onClick={keep}
      onDoubleClick={keep}
      onPointerDown={keep}
      onMouseDown={keep}
      style={{ maxWidth: 'calc(100vw - 1rem)', ...style } as CSSProperties}
      className={cn('floating flex flex-col overflow-y-auto overscroll-contain text-left text-sm font-normal text-gray-900', !isStill && 'floating-in', className)}
    >
      {children}
    </div>,
    document.body
  )
}
