import { splitParts } from '@/lib/dataset-versions'
import { cn } from '@/lib/utils'

export function SplitBar({ splits }: { splits: Record<string, number> }) {
  const parts = splitParts(splits)
  const total = parts.reduce((sum, { count }) => sum + count, 0)
  return (
    <>
      <span aria-hidden="true" className="flex h-2 gap-px overflow-hidden rounded-sm bg-gray-200">
        {parts.map(({ name, colour, count }) => count > 0 && <span key={name} className={cn('min-w-[2px]', colour)} style={{ width: `${(count / total) * 100}%` }} />)}
      </span>
      <dl className="mt-2.5 flex flex-wrap justify-between gap-x-5 gap-y-1.5 text-sm leading-5">
        {parts.map(({ name, colour, count }) => (
          <div key={name} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-[9px] shrink-0 rounded-[3px]', colour)} />
            <dt className="text-gray-900">{name}</dt>
            <dd className="font-semibold tabular-nums text-gray-900">{count.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
