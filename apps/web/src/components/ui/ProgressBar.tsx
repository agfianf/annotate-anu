import type { CSSProperties } from 'react'
import { percent } from '@/lib/format'
import { cn } from '@/lib/utils'

const TICKS = 'repeating-linear-gradient(90deg, currentColor 0 2px, transparent 2px 4px)'

/** How far something is, as a row of ticks that can be counted. The numbers stand next to it, so it says nothing to a screen reader. */
export function ProgressBar({ done, total, isOver, className }: { done: number; total: number; /** Nothing moves any more, so it is grey. */ isOver?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('relative block h-2.5', className)}>
      <span className="absolute inset-0 text-track" style={{ backgroundImage: TICKS }} />
      {/* Whole ticks only, so that the edge of the blue part is never half a tick. A browser without round() shows the plain share. */}
      <span
        className={cn('absolute inset-y-0 left-0 w-(--done) supports-[width:round(down,1%,4px)]:w-[round(down,var(--done),4px)]', isOver ? 'text-others' : 'text-brand-500')}
        style={{ '--done': `${percent(done, total)}%`, backgroundImage: TICKS } as CSSProperties}
      >
        {total > 0 && <span className="absolute -inset-y-[3px] left-full w-0.5 -translate-x-full bg-current" />}
      </span>
    </span>
  )
}

/** The ticks with their numbers above them. `text` says what is counted, where "3 / 10" is not enough. */
export function ProgressLine({ done, total, text, className }: { done: number; total: number; text?: string; className?: string }) {
  return (
    <span className={cn('block min-w-0', className)}>
      <span className="type-figure mb-1.5 block truncate text-gray-900" title={text}>
        {text ?? (
          <>
            {done.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()}</span>
          </>
        )}
      </span>
      <ProgressBar done={done} total={total} />
    </span>
  )
}
