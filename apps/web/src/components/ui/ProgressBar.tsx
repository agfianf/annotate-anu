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

/** The bar with the numbers above it. `text` says what is counted, where "3 of 10" is not enough. */
export function ProgressLine({ done, total, text = `${done.toLocaleString()} of ${total.toLocaleString()}`, className }: { done: number; total: number; text?: string; className?: string }) {
  return (
    <span className={cn('block min-w-0', className)}>
      <span className="mb-1 flex justify-between gap-2 text-xs leading-4 tabular-nums text-gray-600">
        <span title={text} className="truncate">
          {text}
        </span>
        <span className="font-medium text-gray-900">{percent(done, total)}%</span>
      </span>
      <ProgressBar done={done} total={total} />
    </span>
  )
}
