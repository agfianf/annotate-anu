import { percent } from '@/lib/format'
import { cn } from '@/lib/utils'

/** How far something is. The numbers stand next to it, so the bar itself says nothing to a screen reader. */
export function ProgressBar({ done, total, isOver, className }: { done: number; total: number; /** Nothing moves any more, so it is grey. */ isOver?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('block h-[5px] overflow-hidden rounded-full bg-gray-200', className)}>
      <span className={cn('block h-full rounded-full', isOver ? 'bg-gray-400' : 'bg-brand-500')} style={{ width: `${percent(done, total)}%` }} />
    </span>
  )
}
