import type { ComponentType, ReactNode } from 'react'
import { ChevronDown } from '@/components/ui/icons'
import { cn } from '@/lib/utils'

export const Count = ({ children }: { children: ReactNode }) => (
  <span className="type-figure text-gray-600">{children}</span>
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

/** A group of rows in a list, under a strip with its name and count. For the panels of a page use Panel. */
export function ListGroup({ title, count, icon: Icon, iconClassName, note, onToggle, isOpen = true, children, className }: ListGroupProps) {
  const name = (
    <>
      {onToggle && <ChevronDown className={cn('size-3.5 shrink-0 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', !isOpen && '-rotate-90')} />}
      {Icon && <Icon className={cn('size-4 shrink-0 text-gray-600', iconClassName)} />}
      <span className="type-name truncate text-gray-900">{title}</span>
      {count !== undefined && <Count>{count.toLocaleString()}</Count>}
    </>
  )
  return (
    <section aria-label={title} className={className}>
      <h2 className="flex h-10 items-center gap-3 border-y border-rule bg-band px-4 -mt-px sm:px-6">
        {onToggle ? (
          <button type="button" onClick={onToggle} aria-expanded={isOpen} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:-outline-offset-2">
            {name}
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2">{name}</span>
        )}
        {note && <span className="type-figure shrink-0 text-gray-600">{note}</span>}
      </h2>
      {isOpen && children}
    </section>
  )
}
