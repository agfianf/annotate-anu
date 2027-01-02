import { useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Floating } from '@/components/ui/Floating'
import { Filter } from '@/components/ui/icons'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'

interface FilterMenuProps {
  /** How many of the filters in it are on. The button shows it, so that a short list is never a surprise. */
  count: number
  onClear: () => void
  /** The filters. */
  children: ReactNode
}

/** All filters of a list behind one button. */
export function FilterMenu({ count, onClear, children }: FilterMenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const close = () => setAnchor(null)
  return (
    <>
      <Button
        ref={button}
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        aria-label={count > 0 ? `Filter, ${plural(count, 'filter')} on` : 'Filter'}
        onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn('rounded-none', count > 0 && 'border-brand-600 text-brand-700')}
      >
        <Filter />
        Filter
        {count > 0 && <span className="type-figure text-brand-700">{count}</span>}
      </Button>
      {anchor && (
        <Floating anchor={anchor} onClose={close} most={560} role="dialog" aria-label="Filter" className="w-72 gap-4 overflow-y-auto p-4">
          {children}
          {count > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="-mb-1 w-full text-brand-700"
              onClick={() => {
                onClear()
                close()
              }}
            >
              Clear the filters
            </Button>
          )}
        </Floating>
      )}
    </>
  )
}
