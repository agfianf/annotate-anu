import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { MoreVertical } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'

export interface MenuItem {
  icon: ReactNode
  name: string
  isDanger?: boolean
  onClick: () => void
}

/** What is needed seldom, behind three dots. */
export function MoreMenu({ items }: { items: MenuItem[] }) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <Button ref={button} variant="outline" size="icon" aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}>
        <MoreVertical />
      </Button>
      {anchor && <Menu items={items} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function Menu({ items, anchor, onClose }: { items: MenuItem[]; anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => {
    const { bottom, right } = anchor.getBoundingClientRect()
    return { top: bottom + 4, right: innerWidth - right }
  })
  return createPortal(
    <div ref={element} role="menu" aria-label="More actions" onKeyDown={onMenuKeyDown} style={position} className="fixed z-[9999] min-w-56 max-w-[calc(100vw-1rem)] py-1 bg-white border border-gray-200 rounded-lg shadow-xl">
      {items.map(({ icon, name, isDanger, onClick }) => (
        <button
          key={name} role="menuitem"
          onClick={() => {
            onClose()
            onClick()
          }}
          className={`w-full px-3 py-2 flex items-center gap-2 text-sm text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600 [&_svg]:size-4 [&_svg]:shrink-0 ${isDanger ? 'text-red-700 hover:bg-red-50' : 'text-gray-800 hover:bg-gray-100'}`}
        >
          {icon}
          {name}
        </button>
      ))}
    </div>,
    document.body,
  )
}
