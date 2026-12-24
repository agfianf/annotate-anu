import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ChevronLeft, ChevronRight } from '@/components/ui/icons'

/** Says why there are no verdict buttons. */
export function LookOnlyNote({ children }: { children?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-gray-200 bg-white px-4 py-3">
      <p className="text-sm text-gray-700">You are a viewer in this project: you can look, but not judge.</p>
      {children}
    </div>
  )
}

interface LookOnlyPagerProps {
  position: number
  count: number
  /** Whether the review holds more images than were loaded. */
  hasMore: boolean
  onMove: (position: number) => void
}

/** Walks through the images of a review without judging them. */
export function LookOnlyPager({ position, count, hasMore, onMove }: LookOnlyPagerProps) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={() => onMove(position - 1)} disabled={position === 0} aria-keyshortcuts="ArrowLeft">
        <ChevronLeft />
        Previous
      </Button>
      <span className="text-sm tabular-nums text-gray-600" aria-live="polite">
        {position + 1} of {hasMore && 'the first '}
        {count.toLocaleString()}
      </span>
      <Button variant="outline" size="sm" onClick={() => onMove(position + 1)} disabled={position >= count - 1} aria-keyshortcuts="ArrowRight">
        Next
        <ChevronRight />
      </Button>
    </div>
  )
}
