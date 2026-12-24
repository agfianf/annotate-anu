import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { MoreVertical } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
import { cn } from '@/lib/utils'

export interface RowMenuItem {
  name: string
  icon: ReactNode
  onClick: () => void
  isDanger?: boolean
}

/** The menu behind the three dots of a row. There is no button without anything to choose. */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  if (items.length === 0) return null
  return (
    <>
      <Button ref={button} variant="ghost" size="icon" className="size-8" aria-label={label} title="More" aria-haspopup="menu" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}>
        <MoreVertical />
      </Button>
      {anchor && <Menu label={label} items={items} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function Menu({ label, items, anchor, onClose }: { label: string; items: RowMenuItem[]; anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => {
    const { top, bottom, right } = anchor.getBoundingClientRect()
    const height = items.length * 36 + 10
    return { right: innerWidth - right, ...(bottom + height < innerHeight ? { top: bottom + 4 } : { bottom: innerHeight - top + 4 }) }
  })

  // The menu does not move with the page, so scrolling behind it closes it.
  useEffect(() => {
    window.addEventListener('scroll', onClose, true)
    return () => window.removeEventListener('scroll', onClose, true)
  })

  return createPortal(
    <div ref={element} role="menu" aria-label={label} onKeyDown={onMenuKeyDown} style={position} className="fixed z-[9999] min-w-48 rounded-lg border border-gray-200 bg-white py-1 shadow-xl">
      {items.map(({ name, icon, onClick, isDanger }) => (
        <button
          key={name}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            onClick()
          }}
          className={cn(
            'flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 [&_svg]:size-4 [&_svg]:shrink-0',
            isDanger ? 'text-red-700 hover:bg-red-50' : 'text-gray-800 hover:bg-gray-100'
          )}
        >
          {icon}
          {name}
        </button>
      ))}
    </div>,
    document.body
  )
}
