/** Verdicts as tags, dots and bars. */

import { VERDICTS, type ListedVerdict, type QCStats } from '@/lib/qc-client'
import { countOf, VERDICT_ORDER, verdictText } from '@/lib/review-list'
import { cn } from '@/lib/utils'

export function VerdictTag({ verdict, reason, className }: { verdict: ListedVerdict; reason?: string | null; className?: string }) {
  const { label, soft } = VERDICTS[verdict]
  const text = verdictText(label, reason)
  return (
    <span title={text} className={cn('inline-block h-5 max-w-full truncate rounded-full px-2 text-xs font-medium leading-5', soft, className)}>
      {text}
    </span>
  )
}

export const VerdictDot = ({ verdict }: { verdict: ListedVerdict }) => <span aria-hidden="true" className={cn('size-[9px] shrink-0 rounded-[3px]', VERDICTS[verdict].full)} />

interface VerdictBarProps {
  stats: QCStats | undefined
  /** All there is to judge. Null when that is not known: then the bar is empty. */
  total: number | null
  className?: string
}

/** How much was judged and how, in one bar. */
export function VerdictBar({ stats, total, className }: VerdictBarProps) {
  const counts = VERDICT_ORDER.map((verdict) => ({ verdict, count: countOf(stats, verdict) })).filter(({ count }) => count > 0)
  const label = counts.map(({ verdict, count }) => `${count.toLocaleString()} ${VERDICTS[verdict].label.toLowerCase()}`).join(', ') || 'Nothing judged yet'
  return (
    <span role="img" aria-label={total === null ? label : `${label}, of ${total.toLocaleString()}`} title={label} className={cn('flex h-1.5 gap-[1.5px] overflow-hidden rounded-full bg-gray-200', className)}>
      {!!total &&
        counts.map(({ verdict, count }) => (
          <span key={verdict} className={cn('block h-full min-w-[3px]', VERDICTS[verdict].full)} style={{ width: `${(100 * count) / total}%` }} />
        ))}
    </span>
  )
}
