import { statusDot, statusLabel } from '@/lib/status'
import { cn } from '@/lib/utils'

/** The status of a task or a job: a dot and a word, quiet enough for a long list. */
export function StatusDot({ status, className }: { status: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap text-sm text-gray-900', className)}>
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', statusDot(status))} />
      {statusLabel(status)}
    </span>
  )
}
