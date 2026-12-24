import { useCallback, useRef, type ReactNode } from 'react'
import { SidePanel } from '@/components/ui/SidePanel'
import { useDetailsCover } from '@/components/tasks/details-cover'
import { useDialog } from '@/hooks/useDialog'
import { PANEL_TITLE_ID } from './rows'

interface ConfigPanelProps {
  /** What the panel is about, for screen readers. */
  label: string
  title: ReactNode
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
}

/** The details of the chosen row. Over the page, on a narrow window, it is a dialog: the focus moves in and stays in. */
export function ConfigPanel({ label, title, footer, onClose, children }: ConfigPanelProps) {
  const element = useRef<HTMLDivElement>(null)
  const isCovering = useDetailsCover()
  const closeFromDialog = useCallback(() => {
    // The colour picker closes by itself, and only it.
    if (!document.getElementById('color-picker-portal')) onClose()
  }, [onClose])
  useDialog(element, isCovering, closeFromDialog)

  return (
    <div ref={element} className="contents" {...(isCovering && { role: 'dialog', 'aria-modal': true, 'aria-labelledby': PANEL_TITLE_ID })}>
      <SidePanel
        label={label}
        title={
          // A field would call up the keyboard of a phone, which hides half of the panel.
          <span id={PANEL_TITLE_ID} tabIndex={-1} data-autofocus className="flex min-w-0 items-center gap-2 outline-none">
            {title}
          </span>
        }
        footer={footer}
        onClose={onClose}
        className="overscroll-contain [&>header]:py-1.5"
      >
        {children}
      </SidePanel>
    </div>
  )
}
