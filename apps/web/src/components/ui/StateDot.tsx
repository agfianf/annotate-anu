import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type StateTone = 'good' | 'busy' | 'quiet' | 'warning' | 'bad'

const DOTS: Record<StateTone, string> = {
  good: 'bg-success-600',
  busy: 'bg-amber-500',
  quiet: 'bg-gray-400',
  warning: 'bg-amber-500',
  bad: 'bg-red-600',
}

/** The dot and the word of what is not a task or a job: a bucket, a model, a run, an import. Those two have StatusDot, with the same colours. */
export function StateDot({ tone, children, className }: { tone: StateTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2 whitespace-nowrap text-sm text-gray-900', className)}>
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOTS[tone])} />
      <span className="truncate">{children}</span>
    </span>
  )
}
