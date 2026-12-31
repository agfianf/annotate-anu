/** Verdicts as dots with a word, and as bars. */

import { VERDICTS, type ListedVerdict, type QCStats } from '@/lib/qc-client'
import { countOf, VERDICT_ORDER, verdictText } from '@/lib/review-list'
import { cn } from '@/lib/utils'

/** The dot of a verdict. The word stands next to it. */
export const VerdictDot = ({ verdict, className }: { verdict: ListedVerdict; className?: string }) => (
  <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', VERDICTS[verdict].full, className)} />
)

/** A verdict in words, with its reason. `isOnPicture` puts it on a white ground. */
export function VerdictTag({ verdict, reason, isOnPicture, className }: { verdict: ListedVerdict; reason?: string | null; isOnPicture?: boolean; className?: string }) {
  const text = verdictText(VERDICTS[verdict].label, reason)
  return (
    <span title={text} className={cn('inline-flex h-5 max-w-full items-center gap-1.5 text-xs text-gray-900', isOnPicture && 'rounded-xs bg-white px-1.5', className)}>
      <VerdictDot verdict={verdict} />
      <span className="truncate">{text}</span>
    </span>
  )
}

interface VerdictBarProps {
  stats: QCStats | undefined
  /** What the whole bar stands for: all there is to judge, or all that is judged. Null when that is not known: then the bar is empty. */
  total: number | null
  className?: string
}

/** How something was judged, in one bar. The numbers are in its tooltip. */
export function VerdictBar({ stats, total, className }: VerdictBarProps) {
  const counts = VERDICT_ORDER.map((verdict) => ({ verdict, count: countOf(stats, verdict) })).filter(({ count }) => count > 0)
  const label = counts.map(({ verdict, count }) => `${count.toLocaleString()} ${VERDICTS[verdict].label.toLowerCase()}`).join(', ') || 'Nothing judged yet'
  const judged = stats?.reviewed ?? 0
  return (
    <span role="img" aria-label={total === null || total === judged ? label : `${label}, of ${total.toLocaleString()}`} title={label} className={cn('flex h-1.5 gap-0.5 overflow-hidden', className)}>
      {!!total && counts.map(({ verdict, count }) => <span key={verdict} className={cn('block h-full min-w-[3px]', VERDICTS[verdict].full)} style={{ width: `${(100 * count) / total}%` }} />)}
      {(!total || judged < total) && <span className="h-full flex-1 bg-track" />}
    </span>
  )
}
