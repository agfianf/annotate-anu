import type { GroupCounts } from '@/lib/dataset-versions-client'

/** How much of a version is new or changed. The numbers stand next to it. */
export function DifferenceBar({ counts }: { counts: GroupCounts }) {
  const total = counts.new + counts.changed + counts.same
  return (
    <span aria-hidden="true" className="flex h-1.5 gap-px overflow-hidden rounded-full bg-gray-200">
      {counts.new > 0 && <span className="min-w-[3px] bg-brand-500" style={{ width: `${(counts.new / total) * 100}%` }} />}
      {counts.changed > 0 && <span className="min-w-[3px] bg-amber-500" style={{ width: `${(counts.changed / total) * 100}%` }} />}
    </span>
  )
}
