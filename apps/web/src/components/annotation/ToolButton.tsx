import { useRef, useState, type ReactNode } from 'react'
import { Tooltip, TooltipContent } from '@/components/ui/Tooltip'

const ACTIVE = {
  emerald: 'bg-emerald-600 ring-emerald-500/40',
  purple: 'bg-purple-600 ring-purple-500/40',
  blue: 'bg-blue-600 ring-blue-500/40',
  orange: 'bg-orange-700 ring-orange-500/40',
  violet: 'bg-violet-600 ring-violet-500/40',
  cyan: 'bg-cyan-700 ring-cyan-500/40',
  teal: 'bg-teal-700 ring-teal-500/40',
  indigo: 'bg-indigo-600 ring-indigo-500/40',
}

export interface ToolButtonProps {
  icon: ReactNode
  name: string
  description: string
  shortcut?: string
  onClick: () => void
  /** Set for tools that stay on until another is chosen. */
  isActive?: boolean
  color?: keyof typeof ACTIVE
  /** Why the tool cannot be used now. It stays reachable, so that the reason can be read. */
  blocked?: string
  /** The tool has a panel beside it, which explains itself while it is open. */
  hasPanel?: boolean
}

/** A tool with an explanation beside it, shown while the pointer or the keyboard is on it. */
export function ToolButton({ icon, name, description, shortcut, onClick, isActive, color = 'emerald', blocked, hasPanel }: ToolButtonProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  const look = blocked ? 'text-gray-400 cursor-not-allowed'
    : isActive ? `text-white ring-3 ${ACTIVE[color]}`
      : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={name}
        aria-pressed={isActive}
        aria-disabled={!!blocked}
        aria-description={blocked ?? description}
        onClick={() => {
          // Whoever uses a tool knows it; whoever cannot use it reads why
          setOpen(!!blocked)
          if (!blocked) onClick()
        }}
        onPointerEnter={() => setOpen(true)}
        onPointerLeave={() => setOpen(false)}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOpen(true) }}
        onBlur={() => setOpen(false)}
        onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}
        className={`w-10 h-10 shrink-0 flex items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${look}`}
      >
        {icon}
      </button>
      <Tooltip
        show={open && !(hasPanel && isActive)} anchorRef={button as React.RefObject<HTMLElement>}
        content={<TooltipContent title={name} description={blocked ?? description} shortcut={shortcut} />}
      />
    </>
  )
}
