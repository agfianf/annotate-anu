import { Button } from '@/components/ui/button'
import { ChevronLeft, ChevronRight } from '@/components/ui/icons'

/** Says why there are no verdict buttons. */
export const LookOnlyNote = () => <p className="text-[13px] leading-5 text-gray-600">You are a viewer in this project: you can look, but not judge.</p>

interface LookOnlyPagerProps {
  position: number
  count: number
  /** Whether the review holds more images than were loaded. */
  hasMore: boolean
  onMove: (by: number) => void
}

/** Walks through the images of a review without judging them. */
export function LookOnlyPager({ position, count, hasMore, onMove }: LookOnlyPagerProps) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="icon" onClick={() => onMove(-1)} disabled={position === 0} aria-label="Previous image" title="Previous image" aria-keyshortcuts="ArrowLeft">
        <ChevronLeft />
      </Button>
      <span className="min-w-0 flex-1 text-center text-sm tabular-nums text-gray-800" aria-live="polite">
        {(position + 1).toLocaleString()} of {hasMore && 'the first '}
        {count.toLocaleString()}
      </span>
      <Button variant="outline" size="icon" onClick={() => onMove(1)} disabled={position >= count - 1} aria-label="Next image" title="Next image" aria-keyshortcuts="ArrowRight">
        <ChevronRight />
      </Button>
    </div>
  )
}
