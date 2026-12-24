import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { MoreVertical } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
import { cn } from '@/lib/utils'

export interface ProjectMenuItem {
  icon: ReactNode
  name: string
  isDanger?: boolean
  onClick: () => void
}

interface ProjectMenuProps {
  /** The project it belongs to. */
  name: string
  items: ProjectMenuItem[]
  className?: string
}

/** What can be done with a project, behind three dots on its card. */
export function ProjectMenu({ name, items, className }: ProjectMenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="icon"
        className={className}
        aria-label={`Actions for ${name}`}
        title="Actions"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={() => setAnchor(anchor ? null : button.current)}
      >
        <MoreVertical />
      </Button>
      {anchor && <Menu name={name} items={items} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

const ROW = 36

function Menu({ name, items, anchor, onClose }: Omit<ProjectMenuProps, 'className'> & { anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => {
    const { top, bottom, right } = anchor.getBoundingClientRect()
    const hasRoomBelow = bottom + 4 + items.length * ROW + 16 < innerHeight
    return { right: innerWidth - right, ...(hasRoomBelow ? { top: bottom + 4 } : { bottom: innerHeight - top + 4 }) }
  })

  // It stands still while the page moves, so it would end up at another card.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const onMove = () => close.current()
    window.addEventListener('scroll', onMove, { passive: true })
    window.addEventListener('resize', onMove)
    return () => {
      window.removeEventListener('scroll', onMove)
      window.removeEventListener('resize', onMove)
    }
  }, [])

  return createPortal(
    <div ref={element} role="menu" aria-label={`Actions for ${name}`} onKeyDown={onMenuKeyDown} style={position} className="fixed z-50 min-w-44 rounded-lg border border-gray-200 bg-white py-1 shadow-xl">
      {items.map(({ icon, name: action, isDanger, onClick }) => (
        <button
          key={action}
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
          {action}
        </button>
      ))}
    </div>,
    document.body
  )
}
