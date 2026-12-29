import { statusDot, statusLabel } from '@/lib/status'
import { cn } from '@/lib/utils'

/** A status in a list: quieter than StatusBadge, so that many of them do not compete with the way in. */
export function StatusDot({ status, className }: { status: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap text-[13px] leading-5 text-gray-900', className)}>
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', statusDot(status))} />
      {statusLabel(status)}
    </span>
  )
}
