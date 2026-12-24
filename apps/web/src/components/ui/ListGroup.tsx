import type { ComponentType, ReactNode } from 'react'
import { ChevronDown } from '@/components/ui/icons'
import { cn } from '@/lib/utils'

export const CountBadge = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-100 px-1.5 text-xs font-medium tabular-nums text-brand-800">{children}</span>
)

interface ListGroupProps {
  title: string
  count?: number
  icon?: ComponentType<{ className?: string }>
  iconClassName?: string
  /** On the right of the header, such as how much is done. */
  note?: ReactNode
  /** Without this the group cannot be folded. */
  onToggle?: () => void
  isOpen?: boolean
  children?: ReactNode
  className?: string
}

/** A grey header with a count, as in the list of the annotation page, and the rows below it. */
export function ListGroup({ title, count, icon: Icon, iconClassName, note, onToggle, isOpen = true, children, className }: ListGroupProps) {
  const name = (
    <>
      {onToggle && <ChevronDown className={cn('size-3.5 shrink-0 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', !isOpen && '-rotate-90')} />}
      {Icon && <Icon className={cn('size-4 shrink-0 text-gray-600', iconClassName)} />}
      <span className="truncate text-[13px] font-semibold text-gray-900">{title}</span>
      {count !== undefined && <CountBadge>{count.toLocaleString()}</CountBadge>}
    </>
  )
  return (
    <section aria-label={title} className={className}>
      <h2 className="flex h-8 items-center gap-3 border-y border-gray-200 bg-gray-100 px-4 -mt-px">
        {onToggle ? (
          <button type="button" onClick={onToggle} aria-expanded={isOpen} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:-outline-offset-2">
            {name}
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2">{name}</span>
        )}
        {note && <span className="shrink-0 text-xs font-normal tabular-nums text-gray-600">{note}</span>}
      </h2>
      {isOpen && children}
    </section>
  )
}
