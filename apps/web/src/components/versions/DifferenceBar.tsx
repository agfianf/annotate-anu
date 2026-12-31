import type { GroupCounts } from '@/lib/dataset-versions-client'
import { cn } from '@/lib/utils'

/** How much of a version is new, changed and the same. The numbers stand next to it. */
export function DifferenceBar({ counts, className }: { counts: GroupCounts; className?: string }) {
  const parts = [
    { count: counts.new, colour: 'bg-brand-500' },
    { count: counts.changed, colour: 'bg-amber-500' },
    { count: counts.same, colour: 'bg-track' },
  ]
  return (
    <span aria-hidden="true" className={cn('flex h-2 gap-0.5', className)}>
      {parts.map(({ count, colour }) => count > 0 && <span key={colour} className={cn('min-w-0.5 rounded-xs', colour)} style={{ flexGrow: count }} />)}
    </span>
  )
}
