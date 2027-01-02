import { cn } from '@/lib/utils'

const TICKS = 24

/** How full something with a limit is, as a circle of ticks. The numbers stand next to it, so it says nothing to a screen reader. */
export function ProgressRing({ done, total, className }: { done: number; total: number; /** Its color is that of the ticks that are filled. */ className?: string }) {
  // One tick as soon as there is anything, and the last one only when it is full
  const share = total > 0 ? Math.min(1, done / total) : 0
  const filled = share === 0 ? 0 : Math.max(1, Math.floor(share * TICKS))
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={cn('size-9 shrink-0 text-brand-500', className)}>
      {Array.from({ length: TICKS }, (_, i) => (
        <line key={i} x1="20" y1="2" x2="20" y2="9" transform={`rotate(${(i * 360) / TICKS} 20 20)`} stroke="currentColor" strokeWidth="2.5" className={i < filled ? undefined : 'text-track'} />
      ))}
    </svg>
  )
}
