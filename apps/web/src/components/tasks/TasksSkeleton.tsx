import { TASK_COLUMNS } from './columns'
import { cn } from '@/lib/utils'

export function TasksSkeleton() {
  return (
    <div role="status" aria-label="Loading the tasks" className="@container">
      <div className="h-10 border-b border-rule bg-band @max-[760px]:hidden" />
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className={cn(TASK_COLUMNS, 'border-b border-rule py-3')}>
          <span className="flex items-center gap-4">
            <span className="skeleton h-[50px] w-20 shrink-0 @min-[760px]:h-20 @min-[760px]:w-32" />
            <span className="flex-1 space-y-2">
              <span className="skeleton block h-4 w-36 max-w-full" />
              <span className="skeleton block h-3 w-44 max-w-full" />
            </span>
          </span>
          <span className="skeleton hidden h-4 w-20 @min-[760px]:block" />
          <span className="skeleton hidden h-6 @min-[760px]:block" />
          <span className="skeleton h-9 w-[88px]" />
        </div>
      ))}
    </div>
  )
}
