import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PanelProps {
  /** The name of the panel, three words at most. It stands in the strip, in capitals. */
  title: ReactNode
  id: string
  /** On the right of the strip: a link to where one acts on this, or a legend. */
  end?: ReactNode
  /** Room around the content. Leave it out for rows, which reach the edges. */
  isPadded?: boolean
  className?: string
  children: ReactNode
}

/** A part of a page under a strip with its name. Panels lie next to each other on one sheet and share their lines: put them in a grid or a flex box and give the borders between them there. */
export function Panel({ title, id, end, isPadded, className, children }: PanelProps) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0 bg-white', className)}>
      <PanelStrip>
        <h2 id={id} className="type-column truncate text-gray-600">
          {title}
        </h2>
        {end && <div className="ml-auto flex shrink-0 items-center gap-4 text-sm font-medium text-brand-700">{end}</div>}
      </PanelStrip>
      {isPadded ? <div className="p-4 sm:px-6 sm:py-5">{children}</div> : children}
    </section>
  )
}

/** The strip by itself, for a row of tabs or the names of columns. */
export function PanelStrip({ children, className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('flex h-10 shrink-0 items-center gap-5 border-b border-rule bg-band px-4 sm:px-6', className)}>{children}</div>
}

/** A row in a list of a panel. 16 px between its parts, and a line below it that the last one leaves out. */
export const rowClass = 'flex items-center gap-4 border-b border-rule px-4 py-3 last:border-b-0 hover:bg-band sm:px-6'
