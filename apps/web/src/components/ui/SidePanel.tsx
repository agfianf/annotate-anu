import { useEffect, type ReactNode } from 'react'
import { X } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface SidePanelProps {
  title: ReactNode
  /** What the panel is about, for screen readers. */
  label: string
  /** Next to the title, such as a status. */
  badge?: ReactNode
  onClose?: () => void
  children: ReactNode
  /** Buttons that stay at the lower edge, however long the content is. */
  footer?: ReactNode
  className?: string
}

/**
 * The details of the chosen row, 380 px on the right. Put it next to the list in a `flex` box: from 1024 px on it stands beside the list and scrolls by itself, below that it covers the page.
 */
export function SidePanel({ title, label, badge, onClose, children, footer, className }: SidePanelProps) {
  useEffect(() => {
    if (!onClose) return
    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog or a menu that is open above the panel closes first.
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <aside
      aria-label={label}
      className={cn(
        'overflow-y-auto bg-white max-lg:fixed max-lg:inset-0 max-lg:z-50 lg:sticky lg:top-[69px] lg:h-[calc(100dvh-69px)] lg:w-[380px] lg:shrink-0 lg:border-l lg:border-gray-200',
        footer && 'flex flex-col',
        className
      )}
    >
      <header className="sticky top-0 z-10 flex min-h-[52px] shrink-0 items-center gap-2 border-b border-gray-200 bg-white px-[18px] py-2">
        <h2 className="min-w-0 truncate text-base font-semibold text-gray-900">{title}</h2>
        {badge}
        {onClose && (
          <Button variant="ghost" size="icon" className="-mr-2 ml-auto shrink-0" onClick={onClose} aria-label="Close the details" title="Close (Esc)">
            <X />
          </Button>
        )}
      </header>
      {footer ? <div className="flex-1">{children}</div> : children}
      {footer && <footer className="sticky bottom-0 z-10 flex min-h-[60px] shrink-0 items-center gap-2 border-t border-gray-200 bg-white py-2 pl-3 pr-[18px]">{footer}</footer>}
    </aside>
  )
}
