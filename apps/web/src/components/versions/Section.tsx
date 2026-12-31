import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface SectionProps {
  title: string
  /** On the right of the name, such as how many there are. */
  end?: ReactNode
  className?: string
  children: ReactNode
}

/** A part of the details, with its name in capitals and a line below it. */
export const Section = ({ title, end, className, children }: SectionProps) => (
  <section aria-label={title} className={cn('border-b border-rule px-6 py-4 last:border-b-0', className)}>
    <h3 className="mb-3 flex items-baseline justify-between gap-3 text-gray-600">
      <span className="type-column">{title}</span>
      {end !== undefined && <span className="type-figure">{end}</span>}
    </h3>
    {children}
  </section>
)

/** Names on the left, and what is known about each on the right. */
export const Facts = ({ children }: { children: ReactNode }) => <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">{children}</dl>

export const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-gray-600">{name}</dt>
    <dd className="min-w-0 break-words text-gray-900">{children}</dd>
  </>
)
