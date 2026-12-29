import { useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Filter } from '@/components/ui/icons'
import { usePopover } from '@/hooks/usePopover'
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
  return (
    <span className="relative">
      <Button
        ref={button}
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        aria-label={count > 0 ? `Filter, ${plural(count, 'filter')} on` : 'Filter'}
        onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn(count > 0 && 'border-brand-600 text-brand-700')}
      >
        <Filter />
        Filter
        {count > 0 && <span className="flex size-5 items-center justify-center rounded-full bg-brand-600 text-xs tabular-nums text-white">{count}</span>}
      </Button>
      {anchor && (
        <Panel anchor={anchor} onClose={() => setAnchor(null)}>
          {children}
          {count > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="-mb-1 w-full text-brand-700"
              onClick={() => {
                onClear()
                setAnchor(null)
              }}
            >
              Clear the filters
            </Button>
          )}
        </Panel>
      )}
    </span>
  )
}

function Panel({ anchor, onClose, children }: { anchor: HTMLElement; onClose: () => void; children: ReactNode }) {
  const element = usePopover(onClose, anchor)
  return (
    <div ref={element} role="dialog" aria-label="Filter" className="absolute left-0 top-full z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-xl">
      {children}
    </div>
  )
}
