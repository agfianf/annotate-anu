import { splitParts } from '@/lib/dataset-versions'
import { cn } from '@/lib/utils'

/** How many images are for training, for checking and for the test, as one bar with its numbers. */
export function SplitBar({ splits }: { splits: Record<string, number> }) {
  const parts = splitParts(splits)
  const total = parts.reduce((sum, { count }) => sum + count, 0)
  return (
    <>
      <span aria-hidden="true" className={cn('flex h-2.5 gap-0.5', total === 0 && 'bg-track')}>
        {parts.map(({ name, colour, count }) => count > 0 && <span key={name} className={cn('min-w-0.5 rounded-xs', colour)} style={{ flexGrow: count }} />)}
      </span>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-sm">
        {parts.map(({ name, colour, count }) => (
          <div key={name} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-xs', colour)} />
            <dt className="text-gray-900">{name}</dt>
            <dd className="type-figure text-gray-900">{count.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
