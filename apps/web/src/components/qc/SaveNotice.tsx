import { Button } from '@/components/ui/button'
import { AlertTriangle } from '@/components/ui/icons'
import { plural } from '@/lib/format'
import type { ReviewState } from '@/lib/review-flow'
import { cn } from '@/lib/utils'

/** Stays until everything is saved. */
export function SaveNotice({ state, onRetry, className }: { state: ReviewState; onRetry: () => void; className?: string }) {
  if (state.failed.length === 0) return null
  return (
    <div role="alert" className={cn('z-10 flex w-max max-w-full items-center gap-3 rounded-xs border border-red-300 bg-white py-1.5 pl-3 pr-1.5 text-sm text-gray-900', className)}>
      <AlertTriangle className="size-4 shrink-0 text-red-700" />
      <span className="min-w-0">{plural(state.failed.length, 'verdict')} not saved</span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Save again
      </Button>
    </div>
  )
}
