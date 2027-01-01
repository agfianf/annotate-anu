import { useRef, useState, type ReactNode } from 'react'
import { Tooltip, TooltipContent } from '@/components/ui/Tooltip'

export interface ToolButtonProps {
  icon: ReactNode
  name: string
  description: string
  shortcut?: string
  onClick: (button: HTMLButtonElement) => void
  /** Set for tools that stay on until another is chosen. */
  isActive?: boolean
  /** The colour of the label that the tool draws with, shown in its corner. */
  swatch?: string
  /** A click also opens a list beside the button. Undefined where there is none. */
  isListOpen?: boolean
  /** Why the tool cannot be used now. It stays reachable, so that the reason can be read. */
  blocked?: string
  /** The tool has a panel beside it, which explains itself while it is open. */
  hasPanel?: boolean
}

/** A tool with an explanation beside it, shown while the pointer or the keyboard is on it. */
export function ToolButton({ icon, name, description, shortcut, onClick, isActive, swatch, isListOpen, blocked, hasPanel }: ToolButtonProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  const look = blocked ? 'text-gray-400 cursor-not-allowed'
    : isActive ? 'bg-primary text-primary-foreground'
      : 'text-gray-600 hover:text-gray-900 hover:bg-band'
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={name}
        aria-pressed={isActive}
        aria-disabled={!!blocked}
        aria-haspopup={isListOpen === undefined ? undefined : 'listbox'}
        aria-expanded={isListOpen}
        aria-description={blocked ?? description}
        onClick={() => {
          // Whoever uses a tool knows it; whoever cannot use it reads why
          setOpen(!!blocked)
          if (!blocked) onClick(button.current!)
        }}
        onPointerEnter={() => setOpen(true)}
        onPointerLeave={() => setOpen(false)}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOpen(true) }}
        onBlur={() => setOpen(false)}
        onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}
        className={`relative w-10 h-10 shrink-0 flex items-center justify-center rounded-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${look}`}
      >
        {icon}
        {swatch && <span aria-hidden="true" className="absolute bottom-1 right-1 size-2 rounded-xs ring-1 ring-primary-foreground" style={{ backgroundColor: swatch }} />}
      </button>
      <Tooltip
        show={open && !isListOpen && !(hasPanel && isActive)} anchorRef={button as React.RefObject<HTMLElement>}
        content={<TooltipContent title={name} description={blocked ?? description} shortcut={shortcut} />}
      />
    </>
  )
}
